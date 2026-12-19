<?php

namespace App\Support;

use App\Models\Site;
use Throwable;

/**
 * Lab pages picked from real traffic: the most-visited URL of each of the
 * site's busiest page types over the last 7 days. Refreshed once a day (and
 * when the setting changes), so the picks stay put long enough for lab
 * trends to mean something.
 */
class LabPages
{
    /** How many page types to pick from: off, or the top 3, 5 or 10. */
    public const CHOICES = [0, 3, 5, 10];

    /** @return list<array{type: string, url: string, views: int}> */
    public static function pick(Site $site, ?ClickHouse $ch = null): array
    {
        $n = (int) $site->lab_auto;
        if ($n <= 0) {
            return [];
        }
        $rows = ($ch ?? ClickHouse::make())->select("
            SELECT template, argMax(path, views) AS top_path, max(views) AS top_views, sum(views) AS total
            FROM (
                SELECT template, path, count() AS views FROM pageviews
                WHERE site_id = {site:UInt32} AND started_at >= now() - INTERVAL 7 DAY AND template != '' AND path != '' AND ".BeaconRow::REAL_PATH_SQL."
                GROUP BY template, path
            )
            GROUP BY template ORDER BY total DESC, template LIMIT {n:UInt32}", ['site' => $site->id, 'n' => $n]);

        // A page already on the manual list isn't picked twice.
        $manual = array_map(fn ($u) => (string) (parse_url($u, PHP_URL_PATH) ?: '/'), $site->lab_urls ?? []);
        $picks = [];
        foreach ($rows as $r) {
            $path = '/'.ltrim((string) $r['top_path'], '/');
            if (in_array($path, $manual, true)) {
                continue;
            }
            $picks[] = ['type' => (string) $r['template'], 'url' => rtrim($site->origin, '/').$path, 'views' => (int) $r['top_views']];
        }

        return $picks;
    }

    /** Pick again and save. Keeps the old picks if ClickHouse can't be reached. */
    public static function refresh(Site $site, ?ClickHouse $ch = null): ?array
    {
        if ((int) $site->lab_auto <= 0) {
            $site->forceFill(['lab_auto_urls' => null])->save();

            return null;
        }
        try {
            $picks = self::pick($site, $ch);
        } catch (Throwable $e) {
            report($e);

            return $site->lab_auto_urls;
        }
        $site->forceFill(['lab_auto_urls' => $picks])->save();

        return $picks;
    }

    /** Every page the scheduled lab run tests: the manual list, then the picks. */
    public static function urls(Site $site): array
    {
        $urls = $site->lab_urls ?? [];
        if ((int) $site->lab_auto > 0) {
            foreach ($site->lab_auto_urls ?? [] as $p) {
                if (isset($p['url']) && ! in_array($p['url'], $urls, true)) {
                    $urls[] = $p['url'];
                }
            }
        }

        return $urls;
    }
}
