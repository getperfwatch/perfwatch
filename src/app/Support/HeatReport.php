<?php

namespace App\Support;

use App\Models\Site;

/**
 * What heat.js recorded, for the Clicks & scrolling page: the elements people
 * click, the clicks that went wrong, and how far down the page they got.
 *
 * It's read as daily totals (HeatDays), so a range always covers whole days, in
 * UTC, and only the filters in FILTERS can narrow it. Fewer than MIN_VIEWS page
 * views are never reported on: that few could say what one visitor did.
 */
class HeatReport
{
    /** The filter-bar filters heat data can answer, all with the column names Filters uses. */
    public const FILTERS = ['device', 'type', 'path', 'release'];

    /** Page views needed before anything about them is shown. */
    public const MIN_VIEWS = 10;

    /** Places drawn on a picture at most; above this, a fair sample of them. */
    public const MAX_POINTS = 10_000;

    /** Clicks are counted in squares of this many CSS pixels before they're sent to be drawn. */
    public const POINT_PX = 4;

    private array $p;

    private string $period = 'site_id = {site:UInt32} AND day >= {from_day:Date} AND day <= {to_day:Date}';

    private string $where;

    /** The days covered, both included. */
    public readonly string $from;

    public readonly string $to;

    /** @param bool $previous look at as many days just before the period instead */
    public function __construct(private ClickHouse $ch, Site $site, Filters $f, bool $previous = false)
    {
        [$from, $to] = self::days($f);
        if ($previous) {
            $length = intdiv($to - $from, 86400) + 1;
            [$from, $to] = [$from - $length * 86400, $from - 86400];
        }
        $this->from = gmdate('Y-m-d', $from);
        $this->to = gmdate('Y-m-d', $to);
        $this->p = ['from_day' => $this->from, 'to_day' => $this->to] + $f->params($site->id);
        $this->where = $this->period.$f->dimensionSql();
    }

    /** The first and last day a period touches, as the Unix time they start. "Last 7 days" is today and the six before. */
    private static function days(Filters $f): array
    {
        $day = fn (int $t) => intdiv($t, 86400) * 86400;
        if ($f->isWindow()) {
            return [$day($f->start()), $day($f->end() - 1)];
        }
        $now = now()->getTimestamp();

        return [$f->hours <= 24 ? $day($now - $f->hours * 3600) : $day($now) - (intdiv($f->hours, 24) - 1) * 86400, $day($now)];
    }

    /** Takes the filters that can't apply here off the page, and returns their labels so the page can say so. */
    public static function dropUnusable(Filters $f): array
    {
        $gone = array_diff_key($f->active, array_flip(self::FILTERS));
        $labels = array_map(fn ($k) => $f->label((string) $k), array_keys($gone));
        $f->active = array_diff_key($f->active, $gone);

        return $labels;
    }

    public function filterOptions(): array
    {
        $row = $this->ch->select('
            SELECT topKWeighted(25)(device, views) AS device, topKWeighted(40)(template, views) AS type, topKWeighted(20)(release, views) AS release
            FROM '.HeatDays::views($this->period), $this->p)[0] ?? [];

        return array_map(fn ($values) => array_values(array_filter((array) $values, fn ($v) => $v !== '')), $row);
    }

    /** Page views recorded, and in how many of them somebody clicked, rage clicked or met a dead click. */
    public function summary(): array
    {
        $v = $this->ch->select('SELECT sum(views) AS views, sum(clicked) AS clicked, sum(rage) AS rage, sum(dead) AS dead FROM '.HeatDays::views($this->where), $this->p)[0] ?? [];
        $c = $this->ch->select('SELECT sum(clicks) AS clicks FROM '.HeatDays::clicks($this->where), $this->p)[0] ?? [];

        return ['views' => (int) ($v['views'] ?? 0), 'clicks' => (int) ($c['clicks'] ?? 0), 'clicked' => (int) ($v['clicked'] ?? 0),
            'rage' => (int) ($v['rage'] ?? 0), 'dead' => (int) ($v['dead'] ?? 0)];
    }

    /**
     * The elements clicked in the most page views. `views` is how many page views
     * their page type had. `reached` estimates how many of those got as far as the
     * element, and `reach_clicked` how many of them clicked it, on the devices
     * where $places (HeatShots::places()) knows where it is; null when none does.
     */
    public function elements(int $limit = 50, array $places = []): array
    {
        $types = $this->types();
        $rows = $types === [] ? [] : $this->ch->select('
            SELECT template, selector, sum(t.clicks) AS clicks, sum(t.clicked) AS clicked, sumMap(map(toString(device), t.clicked)) AS by_device
            FROM '.HeatDays::clicks($this->where)." AS t
            WHERE template IN {types:Array(String)}
            GROUP BY template, selector
            ORDER BY sum(t.clicked) DESC, sum(t.clicks) DESC, selector, template LIMIT $limit
        ", $this->p + ['types' => array_map('strval', array_keys($types))]);
        $depths = $places && $rows ? $this->depths() : [];

        return array_map(function ($r) use ($places, $depths, $types) {
            $reached = $clicked = 0;
            foreach ($r['by_device'] as $device => $n) {
                $place = $places[$r['template']][$device][$r['selector']] ?? null;
                $seen = $place === null ? null : self::reached($depths[$r['template']][$device] ?? null, $place);
                if ($seen !== null) {
                    $reached += $seen;
                    $clicked += (int) $n;
                }
            }

            return ['template' => $r['template'], 'selector' => $r['selector'], 'clicks' => (int) $r['clicks'], 'clicked' => (int) $r['clicked'],
                'views' => $types[$r['template']]] + self::ofThoseWhoReachedIt($reached, $clicked);
        }, $rows);
    }

    /** Page views by page type, for the types with enough of them. */
    public function types(): array
    {
        return array_map('intval', array_column($this->ch->select($this->bigEnough(), $this->p), 'views', 'template'));
    }

    /** Rage or dead clicks by element, the ones met in the most page views first, with the pages they happen on most. */
    public function trouble(string $kind, int $limit = 30): array
    {
        $flag = $kind === 'rage' ? 'rage' : 'dead';

        return $this->ch->select("
            SELECT template, selector, sum(t.$flag) AS clicks, sum({$flag}_views) AS affected, uniqExact(path) AS page_count, topKWeighted(3)(path, t.$flag) AS pages
            FROM ".HeatDays::clicks($this->where)." AS t
            WHERE t.$flag > 0 AND template IN (SELECT template FROM ({$this->bigEnough()}))
            GROUP BY template, selector
            ORDER BY affected DESC, sum(t.$flag) DESC, selector, template LIMIT $limit
        ", $this->p);
    }

    /**
     * How many page views reached each tenth of the page. Views whose page height
     * wasn't known are left out. `fold` is how much of the page a typical visitor
     * sees before scrolling, in percent.
     */
    public function scroll(): array
    {
        $row = $this->ch->select('SELECT sum(sized) AS views, sumMap(depths) AS depths, sumMap(folds) AS folds FROM '.HeatDays::views($this->where), $this->p)[0] ?? [];
        $depths = $row['depths'] ?? [];

        return [
            'views' => (int) ($row['views'] ?? 0),
            'fold' => self::middle($row['folds'] ?? []) ?? 0,
            'reached' => array_map(fn ($i) => ['depth' => $i * 10, 'views' => self::atLeast($depths, $i * 10)], range(1, 10)),
        ];
    }

    /**
     * The page type and device to draw first: the ones filtered to, otherwise the
     * most viewed type, on whichever device it's viewed on most.
     * Types with a picture ($pictured, as HeatShots::key() => anything) come first.
     */
    public function busiest(array $pictured = []): ?array
    {
        $rows = $this->ch->select('
            SELECT template, device, sum(views) AS total FROM '.HeatDays::views($this->where)."
            WHERE template != '' GROUP BY template, device ORDER BY total DESC, template, device
        ", $this->p);
        $types = [];
        foreach ($rows as $r) {
            $types[$r['template']] = ($types[$r['template']] ?? 0) + (int) $r['total'];
        }
        if ($types === []) {
            return null;
        }
        $ready = array_filter($types, fn ($t) => array_filter(HeatShots::DEVICES, fn ($d) => isset($pictured[HeatShots::key((string) $t, $d)])) !== [], ARRAY_FILTER_USE_KEY);
        $types = $ready ?: $types;
        $type = (string) array_search(max($types), $types, true);

        return ['type' => $type, 'device' => array_values(array_filter($rows, fn ($r) => $r['template'] === $type))[0]['device']];
    }

    /**
     * The clicks of one page type and device lined up with a picture of it ($shot,
     * from HeatShots::latest()). The filters must already be narrowed to that type
     * and device. Every click counts towards `clicks`, placed or not, so the share
     * drawn is an honest one. Too few page views give the count and nothing else.
     */
    public function onPicture(array $shot): array
    {
        $seen = $this->ch->select('SELECT sum(views) AS n, sum(sized) AS sized, sumMap(depths) AS depths, sumMap(screens) AS screens FROM '.HeatDays::views($this->where), $this->p)[0] ?? [];
        $views = (int) ($seen['n'] ?? 0);
        if ($views < self::MIN_VIEWS) {
            return ['views' => $views, 'few' => true];
        }
        $screens = $seen['screens'];
        $depths = ['views' => $views, 'sized' => (int) $seen['sized'], 'depths' => $seen['depths']];
        $rows = $this->ch->select('
            SELECT selector, sum(t.clicks) AS n, sum(t.clicked) AS clicked, sum(n) OVER () AS total
            FROM '.HeatDays::clicks($this->where).' AS t
            GROUP BY selector ORDER BY n DESC, selector LIMIT 1000
        ', $this->p);
        $found = array_column($shot['elements'], null, 's');
        $elements = $unplaced = [];
        foreach ($rows as $r) {
            $e = $found[$r['selector']] ?? ['why' => 'new'];
            $row = ['selector' => $r['selector'], 'name' => $e['name'] ?? '', 'clicks' => (int) $r['n'], 'clicked' => (int) $r['clicked']];
            if (isset($e['box'])) {
                $elements[] = $row + ['box' => $e['box']] + self::ofThoseWhoReachedIt(self::reached($depths, HeatShots::place($e, (int) $shot['page_height'])) ?? 0, $row['clicked']);
            } else {
                $unplaced[] = $row + ['why' => $e['why'] ?? 'missing'];
            }
        }
        $points = $this->points(array_column($elements, 'box', 'selector'), (int) $shot['width'], (int) $shot['height']);

        return [
            'views' => $views,
            'few' => false,
            // Where visitors' screens ended before scrolling: the middle one, and the middle half of them.
            'fold' => $screens ? ['low' => self::middle($screens, 0.25), 'typical' => self::middle($screens), 'high' => self::middle($screens, 0.75)] : null,
            'clicks' => (int) ($rows[0]['total'] ?? 0), 'placed' => array_sum(array_column($elements, 'clicks')),
            'elements' => $elements, 'unplaced' => $unplaced,
        ] + $points;
    }

    /**
     * Clicks as [x, y, how many], in squares of POINT_PX across the picture.
     *
     * @param  array  $boxes  selector => [x, y, width, height]
     * @return array{points: array, sampled: bool}
     */
    private function points(array $boxes, int $width, int $height): array
    {
        if ($boxes === []) {
            return ['points' => [], 'sampled' => false];
        }
        // Ordered by a hash of the place, so a sample is spread evenly and stays the same on every load.
        $rows = $this->ch->select('
            SELECT selector, cell, sum(n) AS total FROM '.HeatDays::clicks($this->where).' ARRAY JOIN mapKeys(points) AS cell, mapValues(points) AS n
            WHERE has({placed:Array(String)}, selector)
            GROUP BY selector, cell ORDER BY cityHash64(selector, cell) LIMIT '.(self::MAX_POINTS + 1),
            $this->p + ['placed' => array_map('strval', array_keys($boxes))]);
        $squares = [];
        foreach (array_slice($rows, 0, self::MAX_POINTS) as $r) {
            [$left, $top, $w, $h] = $boxes[$r['selector']];
            $cell = (int) $r['cell'];
            $x = $left + ($cell % HeatDays::GRID + 0.5) / HeatDays::GRID * $w;
            $y = $top + (intdiv($cell, HeatDays::GRID) + 0.5) / HeatDays::GRID * $h;
            if ($x < 0 || $y < 0 || $x >= $width || $y >= $height) {
                continue; // Part of the element is off the picture.
            }
            $key = intdiv((int) $x, self::POINT_PX).','.intdiv((int) $y, self::POINT_PX);
            $squares[$key] = ($squares[$key] ?? 0) + (int) $r['total'];
        }

        return ['points' => array_map(fn ($k, $n) => [...array_map('intval', explode(',', $k)), $n], array_keys($squares), $squares), 'sampled' => count($rows) > self::MAX_POINTS];
    }

    /** page type => device => how far down its page views got. */
    private function depths(): array
    {
        $out = [];
        foreach ($this->ch->select('
            SELECT template, device, sum(views) AS total, sum(sized) AS known, sumMap(depths) AS reached FROM '.HeatDays::views($this->where).' GROUP BY template, device
        ', $this->p) as $r) {
            $out[$r['template']][$r['device']] = ['views' => (int) $r['total'], 'sized' => (int) $r['known'], 'depths' => $r['reached']];
        }

        return $out;
    }

    /** About how many page views got $place percent down the page; null when no heights are known. */
    private static function reached(?array $d, float $place): ?float
    {
        return ! $d || $d['sized'] === 0 ? null : $d['views'] * self::atLeast($d['depths'], (int) $place) / $d['sized'];
    }

    /** Too few to say anything about are left blank. An estimate can come out below the clicks, so it's never more than all of them. */
    private static function ofThoseWhoReachedIt(float $reached, int $clicked): array
    {
        $reached = max((int) round($reached), $clicked);

        return $reached >= self::MIN_VIEWS ? ['reached' => $reached, 'reach_clicked' => $clicked] : ['reached' => null, 'reach_clicked' => null];
    }

    /** How many are at $value or above, in a map of value => how many. */
    private static function atLeast(array $counts, int $value): int
    {
        return (int) array_sum(array_filter($counts, fn ($k) => $k >= $value, ARRAY_FILTER_USE_KEY));
    }

    /** The middle value (or another quantile) of a map of value => how many. */
    private static function middle(array $counts, float $level = 0.5): ?int
    {
        ksort($counts);
        $rank = floor($level * array_sum($counts));
        foreach ($counts as $value => $n) {
            if (($rank -= $n) < 0) {
                return (int) $value;
            }
        }

        return null;
    }

    private function bigEnough(): string
    {
        return 'SELECT template, sum(t.views) AS views FROM '.HeatDays::views($this->where).' AS t GROUP BY template HAVING sum(t.views) >= '.self::MIN_VIEWS;
    }
}
