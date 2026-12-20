<?php

namespace App\Support;

use App\Models\Setting;
use App\Models\Site;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Throwable;

/**
 * Single page views are kept 90 days, then deleted. Their monthly figures are kept (ReportMonths),
 * so the client report for any past month still reads the same, and that is all the report needs
 * after 90 days. Ranges, alerts and the weekly email already look back 90 days at most.
 *
 * Nothing is deleted until someone turns the clean-up on in Settings (existing installs), or the
 * install is new. Once on, each night (perf:trim-pageviews) saves any missing monthly reports for a
 * site, and only then deletes its page views before the cut-off. A site whose reports can't be saved
 * keeps its page views, and System status says why.
 */
class PageViewTrim
{
    /** Single page views are kept this many days (UTC days). */
    public const DAYS = 90;

    public const SETTING = 'pageviews.clean';

    private const REQUEST = 'perf:pageviews_trim_requested';

    /** Prefixes on a site's trim error: which step failed, so Settings and System status can say so. */
    public const SAVE_FAILED = "Couldn't save its monthly figures, so its page views were kept: ";
    public const DELETE_FAILED = "Couldn't delete its old page views yet, the next run tries again: ";

    /** Unix time of the first UTC midnight that's still kept: page views started before it are deleted. */
    public static function cutoff(?int $now = null): int
    {
        return Carbon::createFromTimestamp($now ?? time(), 'UTC')->startOfDay()->subDays(self::DAYS)->getTimestamp();
    }

    public static function enabled(): bool
    {
        return Setting::get(self::SETTING) === '1';
    }

    public static function enable(): void
    {
        Setting::put(self::SETTING, '1');
    }

    public static function requestRun(): void
    {
        Cache::put(self::REQUEST, true, now()->addHour());
    }

    public static function takeRequested(): bool
    {
        return (bool) Cache::pull(self::REQUEST);
    }

    public static function isRequested(): bool
    {
        return (bool) Cache::get(self::REQUEST);
    }

    /**
     * What the clean-up would delete now: rows and the first and last day they're from, over the sites that exist.
     * Counted as stored, so a page view that was sent twice can count twice.
     *
     * @return array{days: int, cutoff: string, rows: int, first: ?string, last: ?string}
     */
    public static function plan(?ClickHouse $ch = null): array
    {
        $ch ??= ClickHouse::make();
        $cut = self::cutoff();
        $out = ['days' => self::DAYS, 'cutoff' => gmdate('Y-m-d', $cut), 'rows' => 0, 'first' => null, 'last' => null];
        $ids = Site::query()->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (! $ids) {
            return $out;
        }
        $row = $ch->select('SELECT count() AS rows, toString(min(started_at)) AS first, toString(max(started_at)) AS last
            FROM pageviews WHERE site_id IN {ids:Array(UInt32)} AND started_at < {cut:DateTime}', [
            'ids' => $ids, 'cut' => gmdate('Y-m-d H:i:s', $cut),
        ])[0] ?? [];
        $out['rows'] = (int) ($row['rows'] ?? 0);
        if ($out['rows'] > 0) {
            $out['first'] = substr((string) $row['first'], 0, 10);
            $out['last'] = substr((string) $row['last'], 0, 10);
        }

        return $out;
    }

    /** What Settings shows: whether the clean-up is on, what the button would delete, and sites it couldn't clean. */
    public static function status(?ClickHouse $ch = null): array
    {
        $on = self::enabled();
        try {
            $plan = $on ? null : self::plan($ch);
            $planError = null;
        } catch (Throwable $e) {
            $plan = null;
            $planError = mb_substr($e->getMessage(), 0, 200);
        }

        return [
            'on' => $on,
            'days' => self::DAYS,
            'requested' => self::isRequested(),
            'plan' => $plan,
            'planError' => $planError,
            'failing' => Site::whereNotNull('pageviews_trim_error')->orderBy('name')->get(['name', 'pageviews_trim_error'])
                ->map(fn ($s) => ['name' => $s->name, 'error' => $s->pageviews_trim_error])->values()->all(),
        ];
    }

    /**
     * Save missing monthly reports for every site and, once the clean-up is on, delete each site's page views
     * before the cut-off. The cut-off is recorded after the reports are saved and before anything is deleted, so
     * a delete that times out (ClickHouse may still apply it) never leaves rows missing that the site still
     * calls stored: reads for earlier periods use the saved figures from then on. A site that fails keeps the
     * reason on its row, saying whether the figures or the delete failed.
     *
     * @return array{sites: int, failed: int, months: int, rows: int, errors: list<string>}
     */
    public static function run(?ClickHouse $ch = null): array
    {
        $ch ??= ClickHouse::make();
        $cut = self::cutoff();
        $clean = self::enabled();
        $out = ['sites' => 0, 'failed' => 0, 'months' => 0, 'rows' => 0, 'errors' => []];

        foreach (Site::orderBy('id')->get() as $site) {
            try {
                $out['months'] += count(ReportMonths::saveMissing($site, $ch));
            } catch (Throwable $e) {
                $out = self::failed($out, $site, self::SAVE_FAILED.mb_substr($e->getMessage(), 0, 200));

                continue;
            }
            if ($clean) {
                Site::whereKey($site->id)->update(['pageviews_trimmed_before' => Carbon::createFromTimestamp($cut, 'UTC')]);
                try {
                    $out['rows'] += self::deleteBefore($site, $cut, $ch);
                } catch (Throwable $e) {
                    $out = self::failed($out, $site, self::DELETE_FAILED.mb_substr($e->getMessage(), 0, 200));

                    continue;
                }
            }
            Site::whereKey($site->id)->update(['pageviews_trim_error' => null]);
            $out['sites']++;
        }
        if ($clean) {
            try {
                self::freeDeletedRows($ch);
            } catch (Throwable $e) {
                $out['errors'][] = 'Deleted page views may still be on the disk, the next run tries again: '.mb_substr($e->getMessage(), 0, 200);
            }
        }

        return $out;
    }

    /**
     * Take deleted rows off the disk. DELETE only hides them until ClickHouse next merges the part they're in,
     * which may never happen for an old month. This rewrites those parts in the background (not waited for, so
     * the client timeout doesn't matter), and covers page views of deleted sites too.
     */
    private static function freeDeletedRows(ClickHouse $ch): void
    {
        $left = $ch->select("SELECT count() AS n FROM system.parts WHERE database = currentDatabase() AND table = 'pageviews' AND active AND has_lightweight_delete");
        if ((int) ($left[0]['n'] ?? 0) > 0) {
            $ch->statement('ALTER TABLE pageviews APPLY DELETED MASK SETTINGS mutations_sync = 0');
        }
    }

    /** @param array{sites: int, failed: int, months: int, rows: int, errors: list<string>} $out */
    private static function failed(array $out, Site $site, string $reason): array
    {
        $out['failed']++;
        $out['errors'][] = $site->name.': '.$reason;
        Site::whereKey($site->id)->update(['pageviews_trim_error' => $reason]);

        return $out;
    }

    /**
     * Delete one site's page views started before the cut-off, as SiteDataDeletion does: a lightweight delete
     * that's applied at once, so it doesn't wait for a mutation to rewrite the parts (which a 30 second client
     * timeout would cut short). Rows it leaves behind are deleted by the next run, and freeDeletedRows() takes the
     * deleted ones off the disk. Returns the rows counted first.
     */
    private static function deleteBefore(Site $site, int $cut, ClickHouse $ch): int
    {
        $p = ['site' => $site->id, 'cut' => gmdate('Y-m-d H:i:s', $cut)];
        $rows = (int) ($ch->select('SELECT count() AS n FROM pageviews WHERE site_id = {site:UInt32} AND started_at < {cut:DateTime}', $p)[0]['n'] ?? 0);
        if ($rows > 0) {
            $ch->statement('DELETE FROM pageviews WHERE site_id = {site:UInt32} AND started_at < {cut:DateTime}', $p);
        }

        return $rows;
    }
}
