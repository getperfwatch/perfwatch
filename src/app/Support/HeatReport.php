<?php

namespace App\Support;

use App\Models\Site;

/**
 * What heat.js recorded, for the Clicks & scrolling page: the elements people
 * click, the clicks that went wrong, and how far down the page they got.
 *
 * Heat rows stand alone (they aren't tied to a page view record), so only the
 * filters in FILTERS can narrow them.
 */
class HeatReport
{
    /** The filter-bar filters heat rows can answer, all with the column names Filters uses. */
    public const FILTERS = ['device', 'type', 'path', 'release'];

    /** Pixels forgiven when deciding whether a part of the page was reached: browsers round heights and scroll positions. */
    private const ROUNDING_PX = 2;

    private array $p;

    public function __construct(private ClickHouse $ch, Site $site, private Filters $f)
    {
        $this->p = $f->params($site->id);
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
        $row = $this->ch->select("
            SELECT topK(25)(device) AS device, topK(40)(template) AS type, topK(20)(release) AS release
            FROM heat_views FINAL
            WHERE {$this->period()}
        ", $this->p)[0] ?? [];

        return array_map(fn ($values) => array_values(array_filter((array) $values, fn ($v) => $v !== '')), $row);
    }

    /** Page views recorded, and in how many of them somebody clicked, rage clicked or met a dead click. */
    public function summary(): array
    {
        $views = $this->ch->select("SELECT count() AS views FROM heat_views FINAL WHERE {$this->where()}", $this->p)[0] ?? [];
        $clicks = $this->ch->select("
            SELECT count() AS clicks, uniqExact(pv_id) AS clicked, uniqExactIf(pv_id, rage = 1) AS rage, uniqExactIf(pv_id, dead = 1) AS dead
            FROM heat_clicks FINAL
            WHERE {$this->where()}
        ", $this->p)[0] ?? [];

        return array_map('intval', $views + $clicks) + ['views' => 0, 'clicks' => 0, 'clicked' => 0, 'rage' => 0, 'dead' => 0];
    }

    /** The elements clicked in the most page views. `views` is how many page views their page type had. */
    public function elements(int $limit = 50): array
    {
        return $this->ch->select("
            SELECT c.template AS template, c.selector AS selector, count() AS clicks, uniqExact(c.pv_id) AS clicked, any(v.views) AS views
            FROM (SELECT template, selector, pv_id FROM heat_clicks FINAL WHERE {$this->where()}) AS c
            INNER JOIN (SELECT template, count() AS views FROM heat_views FINAL WHERE {$this->where()} GROUP BY template) AS v ON v.template = c.template
            GROUP BY template, selector
            ORDER BY clicked DESC, clicks DESC, selector, template LIMIT $limit
        ", $this->p);
    }

    /** Rage or dead clicks by element, the ones met in the most page views first, with the pages they happen on most. */
    public function trouble(string $kind, int $limit = 30): array
    {
        $flag = $kind === 'rage' ? 'rage' : 'dead';

        return $this->ch->select("
            SELECT template, selector, count() AS clicks, uniqExact(pv_id) AS affected, uniqExact(path) AS page_count, topK(3)(path) AS pages
            FROM heat_clicks FINAL
            WHERE {$this->where()} AND $flag = 1
            GROUP BY template, selector
            ORDER BY affected DESC, clicks DESC, selector, template LIMIT $limit
        ", $this->p);
    }

    /**
     * How many page views reached each tenth of the page. Views whose page height
     * wasn't known are left out. `fold` is how much of the page a typical visitor
     * sees before scrolling, in percent.
     */
    public function scroll(): array
    {
        $tenths = implode(', ', array_map(
            fn ($i) => 'countIf(scroll_px + '.self::ROUNDING_PX." >= page_height * $i / 10) AS d$i", range(1, 10)
        ));
        $row = $this->ch->select("
            SELECT count() AS views, if(count() = 0, 0, round(100 * quantileExact(0.5)(least(1, viewport_height / page_height)))) AS fold, $tenths
            FROM heat_views FINAL
            WHERE {$this->where()} AND page_height > 0
        ", $this->p)[0] ?? [];

        return [
            'views' => (int) ($row['views'] ?? 0),
            'fold' => (int) ($row['fold'] ?? 0),
            'reached' => array_map(fn ($i) => ['depth' => $i * 10, 'views' => (int) ($row["d$i"] ?? 0)], range(1, 10)),
        ];
    }

    private function where(): string
    {
        return str_replace('started_at', 'at', $this->f->where());
    }

    private function period(): string
    {
        return str_replace('started_at', 'at', $this->f->periodWhere());
    }
}
