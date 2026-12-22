<?php

namespace App\Support;

/**
 * Metrics::summary() for many sites in one query: with 50 sites, about ten times
 * faster than one query each. Same figures, same shape; a test keeps them in step.
 */
class SiteSummaries
{
    /**
     * @param  iterable<\App\Models\Site>  $sites
     * @return array<int, array> site id => summary, with zeros and nulls for a site with no page views
     */
    public static function current(ClickHouse $ch, iterable $sites, Filters $f): array
    {
        return self::run($ch, collect($sites)->pluck('id')->all(), $f, $f->siteless($f->where()),
            'round(sum(1 / greatest(sample_rate, 0.001))) AS est_views, uniqExact(path) AS pages, ', ['est_views' => 0, 'pages' => 0]);
    }

    /** The period just before, for the sites that still have all of it. @return array<int, array> */
    public static function previous(ClickHouse $ch, iterable $sites, Filters $f): array
    {
        $kept = collect($sites)->filter(function ($site) use ($f) {
            $own = clone $f;
            $own->keptFrom = $site->pageviews_trimmed_before?->getTimestamp();

            return $own->previousKept();
        });

        return self::run($ch, $kept->pluck('id')->all(), $f, $f->siteless($f->previousWhere()), '', []);
    }

    private static function run(ClickHouse $ch, array $ids, Filters $f, string $where, string $columns, array $zeros): array
    {
        if (! $ids) {
            return [];
        }
        $ids = array_map('intval', $ids);
        $rows = $ch->select("
            SELECT site_id, count() AS views, $columns".Metrics::ratingColumns()."
            FROM pageviews FINAL WHERE site_id IN {sites:Array(UInt32)} AND $where
            GROUP BY site_id
        ", ['sites' => $ids] + $f->params(0));

        $empty = ['views' => 0] + $zeros;
        foreach (Metrics::METRICS as $m) {
            $empty += [$m => null, "{$m}_n" => 0, "{$m}_good" => 0, "{$m}_poor" => 0];
        }
        $out = array_fill_keys($ids, $empty);
        foreach ($rows as $r) {
            $id = (int) $r['site_id'];
            unset($r['site_id']);
            $out[$id] = $r;
        }

        return $out;
    }
}
