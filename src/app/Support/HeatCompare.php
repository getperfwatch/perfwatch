<?php

namespace App\Support;

use App\Models\Site;

/**
 * Two sets of clicks and scrolling beside each other: this period and the one
 * before it, or two releases over the same days. Picked with ?vs=previous or
 * ?vs=release:v1.2 on the Clicks & scrolling page.
 */
class HeatCompare
{
    public const PREVIOUS = 'previous';

    private const RELEASE = 'release:';

    /** Elements listed, the ones clicked in the largest share on either side. */
    private const ROWS = 30;

    /** What can be compared with: the days before, and, with one release filtered to, each other release. */
    public static function options(Filters $f, array $releases): array
    {
        $options = [['value' => self::PREVIOUS, 'label' => 'The days before']];
        if (($mine = $f->active['release'] ?? null) !== null) {
            foreach ($releases as $r) {
                if ($r !== $mine) {
                    $options[] = ['value' => self::RELEASE.$r, 'label' => "Release $r"];
                }
            }
        }

        return $options;
    }

    /** null when $vs isn't one of options(), so an old link just shows no comparison. */
    public static function build(ClickHouse $ch, Site $site, Filters $f, HeatReport $now, array $summary, string $vs): ?array
    {
        if ($vs === self::PREVIOUS) {
            $other = new HeatReport($ch, $site, $f, previous: true);
        } elseif (str_starts_with($vs, self::RELEASE) && isset($f->active['release'])) {
            $theirs = clone $f;
            $theirs->active['release'] = substr($vs, strlen(self::RELEASE));
            $other = new HeatReport($ch, $site, $theirs);
        } else {
            return null;
        }
        $before = $other->summary();
        $about = ['value' => $vs, 'from' => $other->from, 'to' => $other->to, 'release' => $vs === self::PREVIOUS ? null : $theirs->active['release'],
            'views' => $before['views'], 'few' => min($summary['views'], $before['views']) < HeatReport::MIN_VIEWS];
        if ($about['few']) {
            return $about;
        }

        return $about + [
            'summary' => array_map(fn ($k) => ['key' => $k] + self::pair([$summary[$k], $summary['views']], [$before[$k], $before['views']]), ['clicked', 'rage', 'dead']),
            'scroll' => self::scroll($now->scroll(), $other->scroll()),
            'elements' => self::elements($now, $other),
        ];
    }

    private static function scroll(array $now, array $other): array
    {
        return [
            'fold' => [$now['fold'], $other['fold']],
            'reached' => min($now['views'], $other['views']) < HeatReport::MIN_VIEWS ? [] : array_map(
                fn ($a, $b) => ['depth' => $a['depth']] + self::pair([$a['views'], $now['views']], [$b['views'], $other['views']]),
                $now['reached'], $other['reached'],
            ),
        ];
    }

    /** Only on page types both sides have enough page views of, so a missing element really wasn't clicked. */
    private static function elements(HeatReport $now, HeatReport $other): array
    {
        $types = [$now->types(), $other->types()];
        $clicked = [];
        foreach ([$now, $other] as $side => $report) {
            foreach ($report->elements(5000) as $e) {
                if (isset($types[0][$e['template']], $types[1][$e['template']])) {
                    $clicked[$e['template']."\n".$e['selector']][$side] = $e['clicked'];
                }
            }
        }
        $rows = [];
        foreach ($clicked as $key => $n) {
            [$template, $selector] = explode("\n", $key, 2);
            $rows[] = ['template' => $template, 'selector' => $selector]
                + self::pair([$n[0] ?? 0, $types[0][$template]], [$n[1] ?? 0, $types[1][$template]]);
        }
        $share = fn (array $r) => max($r['now'][0] / $r['now'][1], $r['other'][0] / $r['other'][1]);
        usort($rows, fn ($a, $b) => [$share($b), $a['selector'], $a['template']] <=> [$share($a), $b['selector'], $b['template']]);

        return array_slice($rows, 0, self::ROWS);
    }

    /**
     * Two counts, each [how many, out of how many], and whether they differ by
     * more than chance would explain 19 times out of 20 (a two-proportion z-test).
     */
    private static function pair(array $now, array $other): array
    {
        $all = ($now[0] + $other[0]) / ($now[1] + $other[1]);
        $error = sqrt($all * (1 - $all) * (1 / $now[1] + 1 / $other[1]));

        return ['now' => $now, 'other' => $other, 'clear' => $error > 0 && abs($now[0] / $now[1] - $other[0] / $other[1]) / $error >= 1.96];
    }
}
