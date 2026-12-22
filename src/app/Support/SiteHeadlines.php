<?php

namespace App\Support;

use App\Models\LabTask;
use App\Models\Site;
use App\Support\A11y\Scans;
use Illuminate\Support\Collection;
use Illuminate\Support\Facades\Cache;

/** Lab score, uptime and accessibility grade for many sites at once, for a view across all of them. */
class SiteHeadlines
{
    /**
     * @param  Collection<int, Site>  $sites
     * @return array<int, array{lab: ?array, uptime: ?array, accessibility: ?array}>
     */
    public static function for(ClickHouse $ch, Collection $sites): array
    {
        $ids = $sites->pluck('id')->map(fn ($id) => (int) $id)->all();
        if (! $ids) {
            return [];
        }
        $out = array_fill_keys($ids, ['lab' => null, 'uptime' => null, 'accessibility' => null]);

        // The average of each page's latest score, from pages tested in the last 30 days.
        foreach ($ch->select("
            SELECT site_id, device, round(avg(latest)) AS avg_score, count() AS pages, max(tested) AS last_tested
            FROM (
                SELECT site_id, url, device, argMax(score, run_at) AS latest, argMax(error, run_at) AS failed, max(run_at) AS tested
                FROM lab_runs
                WHERE site_id IN {sites:Array(UInt32)} AND source NOT IN ('competitor', 'psi') AND run_at >= now() - INTERVAL 30 DAY
                GROUP BY site_id, url, device
            )
            WHERE failed = '' AND latest IS NOT NULL
            GROUP BY site_id, device ORDER BY site_id, device
        ", ['sites' => $ids]) as $r) {
            $lab = $out[$r['site_id']]['lab'] ?? ['mobile_score' => null, 'desktop_score' => null, 'pages' => 0, 'last_run' => null];
            if (in_array($r['device'], ['mobile', 'desktop'], true)) {
                $lab[$r['device'].'_score'] = (int) $r['avg_score'];
            }
            $lab['pages'] = max($lab['pages'], (int) $r['pages']);
            $lab['last_run'] = max($lab['last_run'] ?? '', str_replace(' ', 'T', $r['last_tested']).'Z');
            $out[$r['site_id']]['lab'] = $lab;
        }

        $availability = [];
        foreach ($ch->select('
            SELECT site_id, count() AS checks, countIf(ok) AS answered FROM uptime_checks
            WHERE site_id IN {sites:Array(UInt32)} AND checked_at >= now() - INTERVAL 30 DAY GROUP BY site_id
        ', ['sites' => $ids]) as $r) {
            $availability[$r['site_id']] = round(100 * (int) $r['answered'] / (int) $r['checks'], 3);
        }

        $scans = LabTask::whereIn('site_id', $ids)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])
            ->orderBy('created_at')->pluck('id', 'site_id');
        $tasks = LabTask::whereKey($scans->values())->get()->keyBy('site_id');
        foreach ($sites as $site) {
            if ($site->uptime_enabled) {
                $out[$site->id]['uptime'] = ['state' => $site->uptime_state ?? 'not_checked_yet',
                    'since' => $site->uptime_changed_at?->utc()->toIso8601String(), 'availability_30d_pct' => $availability[$site->id] ?? null];
            }
            if ($task = $tasks->get($site->id)) {
                // Grading a scan takes several queries, so a view across many sites keeps each grade for ten minutes.
                $grade = fn () => Scans::gradeOf($site, $task, $ch) ?? false;
                $g = count($ids) > 1 ? Cache::remember("api:a11y:{$task->id}:".sha1(json_encode([$site->a11y_laws, $site->updated_at])), 600, $grade) : $grade();
                $out[$site->id]['accessibility'] = $g ? ['grade' => $g['grade'], 'score' => $g['score'], 'standard' => $g['target'],
                    'failing_criteria' => $g['failing'], 'scanned_at' => $task->created_at->utc()->toIso8601String()] : null;
            }
        }

        return $out;
    }
}
