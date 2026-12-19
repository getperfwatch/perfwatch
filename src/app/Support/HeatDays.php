<?php

namespace App\Support;

/**
 * Clicks and scrolling as daily totals. What a single visit did is only kept
 * while its day can still change (today and yesterday); after that a day is
 * added up into heat_view_days and heat_click_days and the visits are deleted.
 * Totals hold no visit ids and no times, and each figure is counted on its own,
 * so they can't be put back together into visits.
 *
 * Reading goes through views() and clicks(), which add the last two days up in
 * the same way as they go, so the pages don't care which days are finished.
 */
class HeatDays
{
    /** Where in an element a click was, in squares of 1% of its width and height. */
    public const GRID = 100;

    /** Pixels forgiven when deciding whether a part of the page was reached: browsers round heights and scroll positions. */
    private const ROUNDING_PX = 2;

    private const VIEW_COLUMNS = 'site_id, day, path, template, release, device, views, clicked, rage, dead, sized, depths, folds, screens';

    private const CLICK_COLUMNS = 'site_id, day, path, template, release, device, selector, clicks, clicked, rage, rage_views, dead, dead_views, points';

    /** One insert writes one part, so a day's totals appear all at once or not at all. */
    private const ONE_PART = 'max_insert_threads = 1, min_insert_block_size_rows = 1000000000, min_insert_block_size_bytes = 0';

    /** The first day whose visits are still kept one by one (UTC). */
    public static function openFrom(): string
    {
        return now()->utc()->subDay()->format('Y-m-d');
    }

    /** Page views per day, page, type, release and device, as a table to select from. $where may use those columns, site_id and day. */
    public static function views(string $where): string
    {
        $open = '(site_id, day) NOT IN (SELECT site_id, day FROM heat_view_days WHERE site_id = {site:UInt32})';

        return '(SELECT '.self::VIEW_COLUMNS." FROM heat_view_days FINAL WHERE $where UNION ALL ".self::addUpViews("$where AND $open").')';
    }

    /** Clicks per day, page, type, release, device and element, as a table to select from. */
    public static function clicks(string $where): string
    {
        $open = '(site_id, day) NOT IN (SELECT site_id, day FROM heat_click_days WHERE site_id = {site:UInt32})';

        return '(SELECT '.self::CLICK_COLUMNS." FROM heat_click_days FINAL WHERE $where UNION ALL ".self::addUpClicks("$where AND $open").')';
    }

    /**
     * Add up every finished day and delete its visits. Safe to run again: a day
     * already added up is left as it is. A failure deletes nothing, and the next
     * run carries on.
     *
     * @return int days added up, over all sites
     */
    public static function rollUp(?ClickHouse $ch = null): int
    {
        $ch ??= ClickHouse::make();
        $open = self::openFrom();
        $days = $ch->select('
            SELECT DISTINCT site_id, toDate(at) AS day FROM heat_views
            WHERE day < {open:Date} AND (site_id, day) NOT IN (SELECT site_id, day FROM heat_view_days)
            ORDER BY day, site_id
        ', ['open' => $open]);
        foreach ($days as $d) {
            $p = ['site' => $d['site_id'], 'day' => $d['day']];
            $where = 'site_id = {site:UInt32} AND day = {day:Date}';
            // Views last: a day counts as done once it has them.
            $ch->statement('INSERT INTO heat_click_days ('.self::CLICK_COLUMNS.') SETTINGS '.self::ONE_PART.' '.self::addUpClicks($where), $p);
            $ch->statement('INSERT INTO heat_view_days ('.self::VIEW_COLUMNS.') SETTINGS '.self::ONE_PART.' '.self::addUpViews($where), $p);
        }
        foreach (['heat_clicks', 'heat_views'] as $table) {
            if ($ch->select("SELECT 1 FROM $table WHERE toDate(at) < {open:Date} LIMIT 1", ['open' => $open])) {
                // Rewrites the files, so the rows are gone from the disk and not only hidden.
                $ch->statement("ALTER TABLE $table DELETE WHERE toDate(at) < {open:Date} SETTINGS mutations_sync = 1", ['open' => $open]);
            }
        }

        return count($days);
    }

    private static function addUpViews(string $where): string
    {
        $px = self::ROUNDING_PX;

        return "SELECT v.site_id AS site_id, v.day AS day, v.path AS path, v.template AS template, v.release AS release, v.device AS device,
                toUInt64(count()) AS views, toUInt64(countIf(c.any_click = 1)) AS clicked, toUInt64(countIf(c.any_rage = 1)) AS rage, toUInt64(countIf(c.any_dead = 1)) AS dead,
                toUInt64(countIf(v.page_height > 0)) AS sized,
                CAST(sumMapIf(map(toUInt8(least(100, intDiv((v.scroll_px + $px) * 100, greatest(1, v.page_height)))), toUInt64(1)), v.page_height > 0), 'Map(UInt8, UInt64)') AS depths,
                CAST(sumMapIf(map(toUInt8(least(100, round(100 * v.viewport_height / greatest(1, v.page_height)))), toUInt64(1)), v.page_height > 0), 'Map(UInt8, UInt64)') AS folds,
                CAST(sumMapIf(map(toUInt16(round(v.viewport_height / 10) * 10), toUInt64(1)), v.viewport_height > 0), 'Map(UInt16, UInt64)') AS screens
            FROM (SELECT *, toDate(at) AS day FROM heat_views FINAL WHERE $where) AS v
            LEFT JOIN (
                SELECT site_id, toDate(at) AS day, pv_id, 1 AS any_click, max(rage) AS any_rage, max(dead) AS any_dead
                FROM heat_clicks FINAL WHERE $where GROUP BY site_id, day, pv_id
            ) AS c ON c.site_id = v.site_id AND c.day = v.day AND c.pv_id = v.pv_id
            GROUP BY site_id, day, path, template, release, device";
    }

    private static function addUpClicks(string $where): string
    {
        $grid = self::GRID;
        $last = $grid - 1;

        return "SELECT site_id, toDate(at) AS day, path, template, release, device, selector,
                toUInt64(count()) AS clicks, toUInt64(uniqExact(pv_id)) AS clicked,
                toUInt64(countIf(c.rage = 1)) AS rage, toUInt64(uniqExactIf(pv_id, c.rage = 1)) AS rage_views,
                toUInt64(countIf(c.dead = 1)) AS dead, toUInt64(uniqExactIf(pv_id, c.dead = 1)) AS dead_views,
                CAST(sumMap(map(toUInt16(least($last, floor(x * $grid)) + $grid * least($last, floor(y * $grid))), toUInt64(1))), 'Map(UInt16, UInt64)') AS points
            FROM heat_clicks AS c FINAL WHERE $where
            GROUP BY site_id, day, path, template, release, device, selector";
    }
}
