<?php

namespace App\Support;

use App\Models\ReportMonth;
use App\Models\Site;
use Illuminate\Support\Carbon;

/**
 * Each month's page-view figures, saved for the client report so it can still be shown once
 * the month's single page views are deleted (PageViewTrim). The saved figures are the live
 * ones, worked out from the same queries and kept as JSON.
 *
 * A month is saved two days after it ends, so late page views are in, and well before its
 * own page views (or the previous month's, which a comparison needs) start to be deleted.
 */
class ReportMonths
{
    /** Months back that are saved: single page views are kept 13 months at most (init.sql). */
    public const MONTHS = 14;

    /** Save every settled month that has page views and no saved figures yet. Returns the months saved. */
    public static function saveMissing(Site $site, ClickHouse $ch): array
    {
        $saved = ReportMonth::where('site_id', $site->id)->pluck('month')->flip()->all();
        $settled = Carbon::now('UTC')->subDays(2)->startOfMonth();
        $out = [];
        for ($m = $settled->copy()->subMonth(), $i = 0; $i < self::MONTHS; $m = $m->copy()->subMonth(), $i++) {
            $month = $m->format('Y-m');
            if (isset($saved[$month])) {
                continue;
            }
            [$from, $to] = Report::window($month);
            if (! self::hasViews($site, $from, $to, $ch)) {
                continue;
            }
            self::save($site, $month, $ch);
            $out[] = $month;
        }

        return $out;
    }

    /**
     * Work out a month's page-view figures now and keep them, replacing any saved ones. Pages with fewer page
     * views than Report::PAGE_MIN_VIEWS are left out of the saved list only, so a saved report can list fewer
     * pages than the live one. Everything else is kept as the live report has it.
     */
    public static function save(Site $site, string $month, ClickHouse $ch): void
    {
        [$from, $to] = Report::window($month);
        $figures = Report::pageViewParts($site, $from, $to, $ch);
        $figures['pages'] = array_values(array_filter($figures['pages'], fn ($p) => (int) $p['views'] >= Report::PAGE_MIN_VIEWS));
        ReportMonth::updateOrCreate(['site_id' => $site->id, 'month' => $month], ['figures' => $figures]);
    }

    /** Whether a site has any page views in [from, to). */
    private static function hasViews(Site $site, int $from, int $to, ClickHouse $ch): bool
    {
        return (bool) $ch->select('SELECT 1 AS x FROM pageviews WHERE site_id = {site:UInt32} AND started_at >= {from:DateTime} AND started_at < {to:DateTime} LIMIT 1', [
            'site' => $site->id, 'from' => gmdate('Y-m-d H:i:s', $from), 'to' => gmdate('Y-m-d H:i:s', $to),
        ]);
    }
}
