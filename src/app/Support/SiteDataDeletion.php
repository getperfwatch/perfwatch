<?php

namespace App\Support;

use App\Models\Site;
use Illuminate\Support\Facades\DB;
use Throwable;

/**
 * Deleting a site deletes its collected data from ClickHouse too.
 *
 * The site goes from Postgres at once; its ClickHouse rows go in the background
 * (perf:delete-site-data, every minute), so the page never waits on a big delete
 * and a ClickHouse outage only delays it. A daily sweep then removes rows for any
 * site that no longer exists: late arrivals (page views still in the Redis queue,
 * lab or accessibility results still being worked on) and sites deleted before
 * this existed.
 */
class SiteDataDeletion
{
    /** Every ClickHouse table with a site_id. A test fails when init.sql has one that isn't here. */
    public const TABLES = [
        'pageviews', 'errors', 'lab_runs', 'lab_task_runs', 'lab_debug', 'crux', 'uptime_checks',
        'a11y_scans', 'a11y_instances', 'a11y_shots', 'a11y_readouts',
        'heat_views', 'heat_clicks', 'heat_view_days', 'heat_click_days', 'heat_shots',
    ];

    private const PENDING = 'site_data_deletions';

    /** Mark a site's data for deletion. Call it before deleting the site, in the same request. */
    public static function queue(Site $site): void
    {
        DB::table(self::PENDING)->insertOrIgnore([
            'site_id' => $site->id, 'name' => $site->name, 'created_at' => now(), 'updated_at' => now(),
        ]);
    }

    /** Sites whose data is still waiting to be deleted. */
    public static function pending(): int
    {
        return DB::table(self::PENDING)->count();
    }

    /** Delete one site's rows from every table. Safe to run again. */
    public static function deleteSite(int $siteId, ?ClickHouse $ch = null): void
    {
        $ch ??= ClickHouse::make();
        foreach (self::TABLES as $table) {
            $ch->statement("DELETE FROM $table WHERE site_id = {site:UInt32}", ['site' => $siteId]);
        }
    }

    /**
     * Work through the queue. A site whose delete fails stays queued for the next run.
     *
     * @return array{deleted: int, failed: int, error: ?string}
     */
    public static function runPending(?ClickHouse $ch = null): array
    {
        $ch ??= ClickHouse::make();
        $deleted = $failed = 0;
        $error = null;
        foreach (DB::table(self::PENDING)->orderBy('created_at')->get() as $row) {
            // A site with this id exists again (a backup restored over it): its data is live, so leave it.
            if (Site::whereKey($row->site_id)->exists()) {
                DB::table(self::PENDING)->where('site_id', $row->site_id)->delete();

                continue;
            }
            try {
                self::deleteSite((int) $row->site_id, $ch);
                DB::table(self::PENDING)->where('site_id', $row->site_id)->delete();
                $deleted++;
            } catch (Throwable $e) {
                $failed++;
                $error = $e->getMessage();
                DB::table(self::PENDING)->where('site_id', $row->site_id)->update([
                    'attempts' => DB::raw('attempts + 1'), 'last_error' => mb_substr($error, 0, 1000), 'updated_at' => now(),
                ]);
            }
        }

        return ['deleted' => $deleted, 'failed' => $failed, 'error' => $error];
    }

    /**
     * Remove rows for sites that no longer exist. Never touches live data: the site
     * list is read after the ids found in ClickHouse (so a site added meanwhile is
     * kept), and nothing happens if Postgres can't be read or has no sites at all.
     *
     * @return array{sites: list<int>, skipped: ?string}
     */
    public static function sweep(?ClickHouse $ch = null): array
    {
        $ch ??= ClickHouse::make();
        $found = [];
        foreach (self::TABLES as $table) {
            foreach ($ch->select("SELECT DISTINCT site_id FROM $table") as $row) {
                $found[(int) $row['site_id']] = true;
            }
        }
        if (! $found) {
            return ['sites' => [], 'skipped' => null];
        }

        // Read after ClickHouse. A failure here throws before anything is deleted.
        $live = Site::query()->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (! $live) {
            return ['sites' => [], 'skipped' => 'Postgres has no sites, so nothing was deleted.'];
        }

        $orphans = array_values(array_diff(array_keys($found), $live));
        sort($orphans);
        foreach ($orphans as $id) {
            self::deleteSite($id, $ch);
        }

        return ['sites' => $orphans, 'skipped' => null];
    }
}
