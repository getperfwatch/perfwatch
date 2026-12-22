<?php

namespace App\Support\A11y;

use App\Models\LabTask;
use App\Models\Site;
use App\Models\User;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\LabPages;
use App\Support\LabTasks;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Accessibility scans: which pages to scan, queueing them for the lab worker
 * (each page at desktop and mobile), and reading the results back. A scan is
 * a lab_tasks row of kind "a11y"; its rows are in ClickHouse a11y_scans and
 * a11y_instances under the task's id.
 */
class Scans
{
    public const DEVICES = ['desktop', 'mobile'];

    /** Pages per scan, at most. Each is scanned twice (desktop and mobile). */
    public const MAX_PAGES = 500;

    public const SAMPLE_CHOICES = [0, 1, 3, 5, 10, 25];

    /** Most visited pages per page type taken from real traffic, before sampling. */
    private const TRAFFIC_PER_TYPE = 25;

    public const WEEK_DAYS = 7;

    /**
     * How much of each page is checked, by its place among the pages of its type
     * (the worker's TIERS say what each leaves out): every check on the first two
     * (the second in case the first fails), all but the three slowest up to the
     * fifth, then light. Most of what's left out looks at what a template does,
     * which the earlier pages have shown; measured on 10 public sites, a light page
     * takes about half the time of a standard one.
     */
    public const FULL_PER_TYPE = 2;

    public const STANDARD_PER_TYPE = 5;

    /** A scan row's tier; rows from before tiers had only `heavy` (and before that, every check ran). */
    public const TIER_SQL = "if(JSONExtractString(signals, 'tier') != '', JSONExtractString(signals, 'tier'),
        if(JSONHas(signals, 'heavy') AND NOT JSONExtractBool(signals, 'heavy'), 'standard', 'full'))";

    /** The tier for the nth page (from 0) of a page type. Pages with no type can't be compared, so they get every check. */
    public static function tierFor(string $pageType, int $nth): string
    {
        return match (true) {
            $pageType === '', $nth < self::FULL_PER_TYPE => 'full',
            $nth < self::STANDARD_PER_TYPE => 'standard',
            default => 'light',
        };
    }

    /**
     * An issue's id: the component id (the same bug in the same component on
     * any page type, so a shared header is one issue), or the per-page-type
     * fingerprint for rows from before components were recorded.
     */
    public const KEY = "if(component = '', fingerprint, component)";

    /**
     * The pages a scan covers. Lab-test pages always; then imported pages and
     * the busiest pages from real traffic, up to `a11y_sample` per page type
     * (0 = all of them), busiest first.
     *
     * @return list<array{url: string, page_type: string, source: string}>
     */
    public static function pages(Site $site, ?ClickHouse $ch = null): array
    {
        $templates = $site->templates->map(fn ($t) => ['pattern' => $t->pattern, 'name' => $t->name])->all();
        $type = fn (string $url) => BeaconRow::template($templates, (string) (parse_url($url, PHP_URL_PATH) ?: '/'));
        $out = [];
        $add = function (string $url, string $pageType, string $source) use (&$out, $site) {
            if (! isset($out[$url]) && LabTasks::allowed($site, $url)) {
                $out[$url] = ['url' => $url, 'page_type' => $pageType, 'source' => $source];
            }
        };

        foreach (LabPages::urls($site) as $url) {
            $add($url, $type($url), 'lab');
        }

        $candidates = [];
        try {
            $rows = ($ch ?? ClickHouse::make())->select("
                SELECT template, path, views FROM (
                    SELECT template, path, count() AS views FROM pageviews
                    WHERE site_id = {site:UInt32} AND started_at >= now() - INTERVAL 7 DAY AND path != '' AND ".\App\Support\BeaconRow::REAL_PATH_SQL."
                    GROUP BY template, path
                ) ORDER BY template, views DESC LIMIT {n:UInt32} BY template", ['site' => $site->id, 'n' => self::TRAFFIC_PER_TYPE]);
            foreach ($rows as $r) {
                $candidates[] = [rtrim($site->origin, '/').'/'.ltrim((string) $r['path'], '/'), (string) $r['template'] ?: $type((string) $r['path']), 'traffic'];
            }
        } catch (Throwable $e) {
            report($e);
        }
        foreach ($site->a11y_urls ?? [] as $url) {
            $candidates[] = [$url, $type($url), 'import'];
        }

        $sample = (int) $site->a11y_sample;
        $perType = [];
        foreach ($out as $p) {
            $perType[$p['page_type']] = ($perType[$p['page_type']] ?? 0) + 1;
        }
        foreach ($candidates as [$url, $pageType, $source]) {
            if (count($out) >= self::MAX_PAGES) {
                break;
            }
            if ($sample > 0 && ($perType[$pageType] ?? 0) >= $sample) {
                continue;
            }
            $before = count($out);
            $add($url, $pageType, $source);
            if (count($out) > $before) {
                $perType[$pageType] = ($perType[$pageType] ?? 0) + 1;
            }
        }

        return array_values(array_slice($out, 0, self::MAX_PAGES));
    }

    /**
     * The pages the latest finished scan reached, with their page types and
     * tiers: what a release scan compares against, checked the same way. Empty
     * when there's no such scan. A page whose scan failed has no tier ('').
     *
     * @return list<array{url: string, page_type: string, source: string, tier: string}>
     */
    public static function pagesOf(Site $site, ?ClickHouse $ch = null): array
    {
        if (! $task = self::latestDone($site)) {
            return [];
        }
        $tier = self::TIER_SQL;
        try {
            $rows = ($ch ?? ClickHouse::make())->select("SELECT url, any(page_type) AS page_type, anyIf($tier, error = '') AS tier FROM a11y_scans
                WHERE site_id = {site:UInt32} AND task_id = {task:String} GROUP BY url ORDER BY min(run_at), url LIMIT {n:UInt32}",
                ['site' => $site->id, 'task' => $task->id, 'n' => self::MAX_PAGES]);
        } catch (Throwable $e) {
            report($e);

            return [];
        }
        // In the order the scan queued its pages: the order rows were written in is when the worker finished each one.
        // Scans from before the order was saved keep the order they were written in.
        if ($order = array_flip($task->spec['urls'] ?? [])) {
            usort($rows, fn ($a, $b) => ($order[$a['url']] ?? PHP_INT_MAX) <=> ($order[$b['url']] ?? PHP_INT_MAX) ?: strcmp($a['url'], $b['url']));
        }

        return array_values(array_filter(array_map(fn ($r) => ['url' => (string) $r['url'], 'page_type' => (string) $r['page_type'], 'source' => 'previous', 'tier' => (string) ($r['tier'] ?? '')], $rows),
            fn ($p) => LabTasks::allowed($site, $p['url'])));
    }

    /** Queue a scan of every page at desktop and mobile. Null when there's nothing to scan. */
    public static function queue(Site $site, ?User $by = null, string $trigger = 'manual'): ?LabTask
    {
        // A release scan looks at the pages the scan before it did, so the release page can compare like with like.
        $pages = ($trigger === 'release' ? self::pagesOf($site) : []) ?: self::pages($site);
        if (! $pages) {
            return null;
        }
        $task = LabTask::create([
            'site_id' => $site->id, 'kind' => 'a11y', 'name' => 'Accessibility scan',
            'spec' => ['pages' => count($pages), 'devices' => self::DEVICES, 'trigger' => $trigger,
                'types' => count(array_unique(array_column($pages, 'page_type'))),
                // The order pages were queued in, which sets the tier of a page the next release scan has no tier for.
                'urls' => array_column($pages, 'url')],
            'expected' => count($pages) * count(self::DEVICES), 'created_by' => $by?->id,
        ]);
        $jobs = [];
        $typed = [];
        foreach ($pages as $p) {
            // A release scan checks each page as the scan it's compared with did.
            $tier = in_array($p['tier'] ?? '', ['full', 'standard', 'light'], true) ? $p['tier'] : self::tierFor($p['page_type'], $typed[$p['page_type']] ?? 0);
            $typed[$p['page_type']] = ($typed[$p['page_type']] ?? 0) + 1;
            foreach (self::DEVICES as $device) {
                $jobs[] = json_encode(['task_id' => $task->id, 'site_id' => $site->id, 'url' => $p['url'], 'device' => $device,
                    'page_type' => $p['page_type'], 'auth' => LabTasks::authFor($site, $p['url']), 'interact' => $site->a11y_interact !== false, 'flashes' => (bool) $site->a11y_flashes, 'tier' => $tier, 'heavy' => $tier === 'full', 'queued_at' => now()->toIso8601String()], JSON_UNESCAPED_SLASHES);
            }
        }
        foreach (array_chunk($jobs, 200) as $chunk) {
            Redis::rpush(config('perf.a11y_queue'), ...$chunk);
        }
        $site->forceFill(['a11y_last_queued_at' => now()])->save();

        return $task;
    }

    /** Minutes to wait for a scan before calling it timed out: about 30 s a page and viewport, plus slack. */
    public static function timeoutMinutes(LabTask $task): int
    {
        return 30 + (int) ceil($task->expected * 0.5);
    }

    /** Mark a running scan done once every page has reported, or timed out when it's waited long enough. */
    public static function refresh(LabTask $task, ?ClickHouse $ch = null): LabTask
    {
        if ($task->status !== 'running') {
            return $task;
        }
        $done = self::done($task, $ch ?? ClickHouse::make());
        $late = $task->created_at->lt(now()->subMinutes(self::timeoutMinutes($task)));
        if ($done >= $task->expected || $late) {
            $task->update(['status' => $done >= $task->expected ? 'done' : 'timed_out', 'finished_at' => now(), 'result' => ['done' => $done]]);
            try {
                Statuses::carryOver($task, $ch ?? ClickHouse::make());
            } catch (Throwable $e) {
                report($e);
            }
            // A release went out while this scan ran: scan again for it, now this one's out of the way.
            if (! empty($task->spec['then_scan']) && $task->site) {
                self::queue($task->site, trigger: 'release');
            }
        }

        return $task;
    }

    public static function done(LabTask $task, ClickHouse $ch): int
    {
        return (int) ($ch->select('SELECT count() AS n FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {task:String}',
            ['site' => $task->site_id, 'task' => $task->id])[0]['n'] ?? 0);
    }

    public static function latest(Site $site): ?LabTask
    {
        return LabTask::where('site_id', $site->id)->where('kind', 'a11y')->latest()->first();
    }

    /** The latest finished scan. */
    public static function latestDone(Site $site): ?LabTask
    {
        return LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])->latest()->first();
    }

    /** Earlier scans of the site, newest first, for comparing issues. */
    public static function earlier(LabTask $task, int $limit = 20): array
    {
        return LabTask::where('site_id', $task->site_id)->where('kind', 'a11y')->where('created_at', '<', $task->created_at)
            ->latest()->limit($limit)->pluck('id')->all();
    }

    /**
     * What grading needs from a scan: each criterion's rule outcomes across
     * pages, its failures (worst impact, page types, element count), and how
     * many page types were scanned.
     */
    public static function gradeInputs(LabTask $task, ClickHouse $ch): array
    {
        // Issues marked "not a real problem" are left out of the grade.
        $skip = Statuses::keys($task->site_id, Statuses::NOT_GRADED);
        $p = ['site' => $task->site_id, 'task' => $task->id, 'skip' => $skip];
        $key = self::KEY;
        // The checks made across pages first: once the scan has finished, they save their elements, which the failures below count.
        $cross = CrossPage::outcomes($task, $ch);
        $outcomes = [];
        foreach ($ch->select("
            SELECT c, groupUniqArray(o) AS outcomes FROM (
                SELECT JSONExtractString(r, 'outcome') AS o, JSONExtract(r, 'criteria', 'Array(String)') AS cs
                FROM a11y_scans ARRAY JOIN JSONExtractArrayRaw(rules) AS r
                WHERE site_id = {site:UInt32} AND task_id = {task:String} AND error = ''
            ) ARRAY JOIN cs AS c GROUP BY c", $p) as $r) {
            $outcomes[$r['c']] = $r['outcomes'];
        }
        foreach ($cross as $c => $o) {
            $outcomes[$c] = array_values(array_unique([...($outcomes[$c] ?? []), $o]));
        }
        $failures = [];
        foreach ($ch->select("
            SELECT c, ['minor', 'moderate', 'serious', 'critical'][max(multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1))] AS worst,
                groupUniqArray(page_type) AS types, count() AS elements
            FROM a11y_instances ARRAY JOIN criteria AS c
            WHERE site_id = {site:UInt32} AND task_id = {task:String} AND kind = 'fail' AND NOT has({skip:Array(String)}, $key)
            GROUP BY c", $p) as $r) {
            $failures[$r['c']] = ['impact' => $r['worst'], 'types' => $r['types'], 'elements' => (int) $r['elements']];
        }
        // A criterion whose every failing element was marked not a real problem passes instead.
        $excluded = 0;
        if ($skip) {
            foreach ($ch->select("
                SELECT c, count() AS n FROM a11y_instances ARRAY JOIN criteria AS c
                WHERE site_id = {site:UInt32} AND task_id = {task:String} AND kind = 'fail' AND has({skip:Array(String)}, $key)
                GROUP BY c", $p) as $r) {
                $excluded += (int) $r['n'];
                if (! isset($failures[$r['c']]) && in_array('fail', $outcomes[$r['c']] ?? [], true)) {
                    $outcomes[$r['c']] = array_values(array_unique([...array_diff($outcomes[$r['c']], ['fail']), 'pass']));
                }
            }
        }
        $pages = $ch->select("
            SELECT uniqExactIf(page_type, error = '') AS types, uniqExactIf(url, error = '') AS pages, countIf(error != '') AS errors, count() AS scans,
                any(axe_version) AS axe, uniqExactIf(url, device = 'desktop' AND error = '' AND JSONHas(signals, 'notChecked', 'pw-sensory')) AS not_english,
                countIf(error = '' AND JSONLength(signals, 'unfinished') > 0) AS unfinished
            FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {task:String}", $p)[0] ?? [];

        $absent = self::absentOnPages($task, $ch, (int) ($pages['pages'] ?? 0));
        foreach ($absent as $c => $why) {
            // Only where the scan decided nothing else: a hint it flagged still goes to a person.
            if (! array_diff($outcomes[$c] ?? [], ['looked', 'na'])) {
                $outcomes[$c] = [...($outcomes[$c] ?? []), 'absent'];
            } else {
                unset($absent[$c]);
            }
        }

        return ['outcomes' => $outcomes, 'failures' => $failures, 'types' => (int) ($pages['types'] ?? 0), 'pages' => (int) ($pages['pages'] ?? 0),
            'absent' => $absent,
            'errors' => (int) ($pages['errors'] ?? 0), 'scans' => (int) ($pages['scans'] ?? 0), 'axe' => (string) ($pages['axe'] ?? ''), 'excluded' => $excluded, 'notEnglish' => (int) ($pages['not_english'] ?? 0),
            'unfinished' => (int) ($pages['unfinished'] ?? 0),
            'manual' => ManualChecks::forTask($task, $skip)];
    }

    /** Presence counts from the worker (signals.present) → the criteria about them, and what wasn't there. */
    public const ABSENT = [
        'fields' => [['1.3.5', '3.3.2'], 'No form fields'],
        'formFields' => [['3.3.1', '3.3.3', '3.3.4', '3.3.5', '3.3.6', '3.3.7'], 'No forms (other than search or filters)'],
        'drag' => [['2.5.1', '2.5.7'], 'Nothing to drag or swipe (no sliders, carousels or draggable elements)'],
        'motion' => [['2.5.4'], 'Nothing listens for the device being shaken or tilted'],
        'keys' => [['2.1.4'], 'No page-wide keyboard shortcuts (no key listeners on the page itself)'],
    ];

    /**
     * What the scan counted on every page and found none of: form fields,
     * things to drag, motion and page-wide key listeners. The criteria about
     * them are "not on the pages scanned", never a pass, and a person's
     * result overrides it. A page that wasn't measured (an older worker, or a
     * check that didn't finish) means nothing is decided.
     *
     * @return array<string, string> criterion → why
     */
    public static function absentOnPages(LabTask $task, ClickHouse $ch, int $pages): array
    {
        if ($pages < 1) {
            return [];
        }
        $out = [];
        foreach ($ch->select("
            SELECT k, uniqExact(url) AS pages, min(v) AS lo, max(v) AS hi FROM (
                SELECT url, k, JSONExtractInt(signals, 'present', k) AS v
                FROM a11y_scans ARRAY JOIN JSONExtractKeys(signals, 'present') AS k
                WHERE site_id = {site:UInt32} AND task_id = {task:String} AND error = ''
            ) GROUP BY k", ['site' => $task->site_id, 'task' => $task->id]) as $r) {
            [$criteria, $what] = self::ABSENT[$r['k']] ?? [[], ''];
            if ($criteria && (int) $r['pages'] >= $pages && (int) $r['lo'] === 0 && (int) $r['hi'] === 0) {
                foreach ($criteria as $c) {
                    $out[$c] = "$what on the $pages ".($pages === 1 ? 'page' : 'pages').' scanned.';
                }
            }
        }

        return $out;
    }

    /** Grades for every WCAG version and level, and for each law the site is checked against. */
    public static function grades(Site $site, array $in, ?string $date = null): array
    {
        $date ??= now()->toDateString();
        $wcag = [];
        foreach (Registry::targets() as $key => $t) {
            $criteria = Registry::criteriaFor($t['wcag'], $t['level']);
            $wcag[$key] = ['label' => $t['label']] + Grade::compute($criteria, $in['outcomes'], $in['failures'], $in['types'], manual: $in['manual'] ?? [])
                + ['path' => Grade::path($criteria, $in['outcomes'], $in['failures'], $in['types'], $in['manual'] ?? [])];
        }
        $laws = [];
        foreach (Registry::siteLaws($site) as $id) {
            $law = Registry::law($id);
            $now = Registry::current($law, $date);
            $row = ['id' => $id, 'name' => $law['name'], 'short' => $law['short'], 'jurisdiction' => $law['jurisdiction'], 'summary' => $law['summary'],
                'instrument' => $law['instrument'] ?? null, 'sources' => $law['sources'], 'verified_at' => $law['verified_at'], 'deadlines' => $law['deadlines'],
                'current' => $now, 'target' => $now ? "{$now['wcag']}-{$now['level']}" : null, 'upcoming' => []];
            foreach (Registry::upcoming($law, $date) as $o) {
                $key = "{$o['wcag']}-{$o['level']}";
                $extra = array_values(array_diff(Registry::criteriaFor($o['wcag'], $o['level']), $now ? Registry::criteriaFor($now['wcag'], $now['level']) : []));
                $failingExtra = array_values(array_filter($wcag[$key]['criteria'], fn ($c) => in_array($c['id'], $extra, true) && $c['status'] === 'fail'));
                $row['upcoming'][] = $o + ['target' => $key, 'extra' => count($extra), 'extraFailing' => array_column($failingExtra, 'id'), 'grade' => $wcag[$key]['grade']];
            }
            $laws[] = $row;
        }

        return ['wcag' => $wcag, 'laws' => $laws];
    }

    /**
     * Issues: elements grouped by fingerprint (one row for the same bug on 300
     * pages), with how many pages and elements, and whether each is new since
     * the previous scan, still there, or back after being fixed.
     */
    public static function issues(LabTask $task, ClickHouse $ch, int $limit = 2000): array
    {
        $key = self::KEY;
        $rows = $ch->select("
            SELECT $key AS issue_key, any(rule) AS rule_id, min(kind) AS result, any(help) AS help_text, any(help_url) AS help_link, any(criteria) AS wcag,
                max(multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1)) AS severity, ['minor', 'moderate', 'serious', 'critical'][severity] AS worst,
                count() AS elements, uniqExact(url) AS pages, groupUniqArray(page_type) AS types, groupUniqArray(device) AS devices,
                any(selector) AS sel, any(html) AS snippet, any(summary) AS what, any(url) AS example_url, groupUniqArray(state) AS states
            FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {task:String}
            GROUP BY issue_key
            ORDER BY result = 'fail' DESC, severity DESC, pages DESC, elements DESC
            LIMIT {n:UInt32}", ['site' => $task->site_id, 'task' => $task->id, 'n' => $limit]);

        $earlier = self::earlier($task);
        $seen = [];
        if ($earlier) {
            foreach ($ch->select("
                SELECT $key AS issue_key, max(task_id = {prev:String}) AS in_prev FROM a11y_instances
                WHERE site_id = {site:UInt32} AND task_id IN {ids:Array(String)} AND kind = 'fail' GROUP BY issue_key",
                ['site' => $task->site_id, 'prev' => $earlier[0], 'ids' => $earlier]) as $r) {
                $seen[$r['issue_key']] = (int) $r['in_prev'] ? 'still' : 'back';
            }
        }
        $statuses = Statuses::forSite($task->site_id);
        $shots = array_flip(self::shotKeys($task, $ch));
        $rows = array_map(fn ($r) => ['fingerprint' => $r['issue_key'], 'states' => array_values(array_filter($r['states'])), 'rule' => $r['rule_id'], 'kind' => $r['result'], 'help' => $r['help_text'],
            'help_url' => $r['help_link'], 'criteria' => $r['wcag'], 'impact' => $r['worst'], 'elements' => $r['elements'], 'pages' => $r['pages'],
            'types' => $r['types'], 'devices' => $r['devices'], 'selector' => $r['sel'], 'html' => $r['snippet'], 'summary' => $r['what'], 'example_url' => $r['example_url']], $rows);
        foreach ($rows as &$r) {
            $r['elements'] = (int) $r['elements'];
            $r['pages'] = (int) $r['pages'];
            $r['change'] = $r['kind'] !== 'fail' ? null : ($earlier ? ($seen[$r['fingerprint']] ?? 'new') : null);
            $r['status'] = $statuses[$r['fingerprint']] ?? null;
            $r['shot'] = isset($shots[$r['fingerprint']]);
            $r['byHand'] = null;
        }

        // Failures found by hand are issues too, listed first: a person confirmed them.
        return [...ManualChecks::issues($task, $statuses), ...$rows];
    }

    /** Issue ids of the elements a scan flagged to check on one criterion. */
    public static function reviewKeys(LabTask $task, ClickHouse $ch, string $criterion): array
    {
        $key = self::KEY;

        return array_column($ch->select("SELECT DISTINCT $key AS issue_key FROM a11y_instances
            WHERE site_id = {site:UInt32} AND task_id = {task:String} AND kind = 'review' AND has(criteria, {c:String})",
            ['site' => $task->site_id, 'task' => $task->id, 'c' => $criterion]), 'issue_key');
    }

    /** Issues failing in the previous scan that this one didn't find. */
    public static function fixed(LabTask $task, ClickHouse $ch, int $limit = 200): array
    {
        $prev = self::earlier($task, 1)[0] ?? null;
        if (! $prev) {
            return [];
        }
        $key = self::KEY;

        $rows = $ch->select("
            SELECT $key AS issue_key, any(rule) AS rule_id, any(help) AS help_text, any(criteria) AS wcag, ['minor', 'moderate', 'serious', 'critical'][max(multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1))] AS worst, uniqExact(url) AS pages, any(selector) AS sel
            FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {prev:String} AND kind = 'fail'
                AND $key NOT IN (SELECT $key FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {task:String})
            GROUP BY issue_key ORDER BY pages DESC LIMIT {n:UInt32}",
            ['site' => $task->site_id, 'prev' => $prev, 'task' => $task->id, 'n' => $limit]);

        return array_map(fn ($r) => ['fingerprint' => $r['issue_key'], 'rule' => $r['rule_id'], 'help' => $r['help_text'], 'criteria' => $r['wcag'],
            'impact' => $r['worst'], 'pages' => (int) $r['pages'], 'selector' => $r['sel']], $rows);
    }

    /** Every element of one issue (or of the whole scan), for the list and the export. */
    public static function elements(LabTask $task, ClickHouse $ch, ?string $fingerprint = null, int $limit = 500): array
    {
        $key = self::KEY;
        $where = $fingerprint !== null ? " AND $key = {fp:String}" : '';

        $rows = $ch->select("
            SELECT $key AS issue_key, rule, kind, impact, criteria, url, path, page_type, device, state, selector, html, summary, help, help_url
            FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {task:String}$where
            ORDER BY kind = 'fail' DESC, multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1) DESC, rule, url, device
            LIMIT {n:UInt32}", ['site' => $task->site_id, 'task' => $task->id, 'fp' => (string) $fingerprint, 'n' => $limit]);

        return array_map(function ($r) {
            $r['fingerprint'] = $r['issue_key'];
            unset($r['issue_key']);

            return $r;
        }, $rows);
    }

    /**
     * Releases between the previous scan and this one: where new issues most
     * likely came from. Newest first, linked to each release's review.
     */
    public static function releasesBetween(LabTask $task, int $limit = 10): array
    {
        $prev = LabTask::where('site_id', $task->site_id)->where('kind', 'a11y')->where('created_at', '<', $task->created_at)->latest()->first();
        if (! $prev) {
            return [];
        }

        return \App\Models\Deploy::where('site_id', $task->site_id)->where('kind', 'release')
            ->whereBetween('deployed_at', [$prev->created_at, $task->created_at])->latest('deployed_at')->limit($limit)->get()
            ->map(fn ($d) => ['release' => $d->release, 'at' => $d->deployed_at->format('j M, H:i'), 'href' => route('site.release', [$task->site, $d], false)])->all();
    }

    /**
     * What a release changed for accessibility: the first scan after it against
     * the last finished one before it. New failures and fixed ones, leaving out
     * issues people marked as not a problem. Null when there's nothing to say
     * (no scans, or a share link that keeps accessibility off).
     */
    public static function forRelease(Site $site, \App\Models\Deploy $deploy, ClickHouse $ch): ?array
    {
        if (! auth()->check() && ! $site->a11y_shared) {
            return null;
        }
        $scans = LabTask::where('site_id', $site->id)->where('kind', 'a11y');
        // Released while a scan ran: the scan for this release starts when that one finishes (refresh starts it).
        $held = (clone $scans)->where('status', 'running')->where('created_at', '<', $deploy->deployed_at)->get()
            ->filter(fn (LabTask $t) => ! empty($t->spec['then_scan']))->each(fn (LabTask $t) => self::refresh($t, $ch));
        $after = (clone $scans)->where('created_at', '>=', $deploy->deployed_at)->oldest()->first();
        $before = (clone $scans)->whereIn('status', ['done', 'timed_out'])->where('created_at', '<', $deploy->deployed_at)->latest()->first();
        $waiting = ! $after && $held->contains(fn (LabTask $t) => $t->status === 'running');
        if (! $after && ! $before && ! $waiting) {
            return null;
        }
        $out = ['href' => route('site.a11y', $site, false), 'auto' => (bool) $site->a11y_on_release,
            'before' => $before?->created_at->format('j M, H:i'), 'after' => $after?->created_at->format('j M, H:i')];
        // A later release before the "after" scan means the changes can't all be put down to this one.
        $out['alsoAfter'] = $after ? $site->deploys()->where(fn ($q) => $q->whereNull('kind')->orWhere('kind', '!=', 'note'))->where('id', '!=', $deploy->id)
            ->where('deployed_at', '>', $deploy->deployed_at)->where('deployed_at', '<=', $after->created_at)->oldest('deployed_at')->value('release') : null;
        if (! $after || ! $before) {
            return $out + ['state' => $waiting ? 'running' : ($after ? ($after->status === 'running' ? 'running' : 'first') : 'none')];
        }
        if (self::refresh($after, $ch)->status === 'running') {
            return $out + ['state' => 'running'];
        }
        $key = self::KEY;
        $skip = Statuses::keys($site->id, Statuses::NOT_GRADED);
        // Only pages both scans reached, checked the same way: a page one scan didn't get to (a different sample, or a scan that
        // stopped early), or checked more lightly in one (its tier), isn't new or fixed.
        $tier = self::TIER_SQL;
        $both = "(url, device) IN (SELECT url, device FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id IN ({before:String}, {after:String}) AND error = ''
            GROUP BY url, device HAVING uniqExact(task_id) = 2 AND uniqExact($tier) = 1)";
        $inBoth = "(url, device) IN (SELECT url, device FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id IN ({before:String}, {after:String}) AND error = ''
            GROUP BY url, device HAVING uniqExact(task_id) = 2)";
        $ids = ['site' => $site->id, 'before' => $before->id, 'after' => $after->id];
        $diff = fn (string $in, string $notIn) => array_values(array_filter($ch->select("
            SELECT $key AS issue_key, any(help) AS help_text, any(criteria) AS wcag, uniqExact(url) AS pages,
                ['minor', 'moderate', 'serious', 'critical'][max(multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1))] AS worst
            FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {in:String} AND kind = 'fail' AND $both
                AND $key NOT IN (SELECT $key FROM a11y_instances WHERE site_id = {site:UInt32} AND task_id = {not:String})
            GROUP BY issue_key ORDER BY max(multiIf(impact = 'critical', 4, impact = 'serious', 3, impact = 'moderate', 2, 1)) DESC, pages DESC LIMIT 200",
            $ids + ['in' => $in, 'not' => $notIn]), fn ($r) => ! in_array($r['issue_key'], $skip, true)));
        $pairs = fn (string $p) => (int) ($ch->select("SELECT uniqExact(url, device) AS n FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {".$p.":String} AND error = ''", $ids)[0]['n'] ?? 0);
        $out['compared'] = (int) ($ch->select("SELECT uniqExact(url, device) AS n FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {after:String} AND error = '' AND $both", $ids)[0]['n'] ?? 0);
        $reachedBoth = (int) ($ch->select("SELECT uniqExact(url, device) AS n FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {after:String} AND error = '' AND $inBoth", $ids)[0]['n'] ?? 0);
        $out['reachedOnlyOnce'] = $pairs('before') + $pairs('after') - 2 * $reachedBoth;
        $out['checkedDifferently'] = $reachedBoth - $out['compared'];
        $new = $diff($after->id, $before->id);
        $fixed = $diff($before->id, $after->id);
        $row = fn ($r) => ['fingerprint' => $r['issue_key'], 'help' => $r['help_text'], 'criteria' => $r['wcag'], 'impact' => $r['worst'], 'pages' => (int) $r['pages']];

        return $out + ['state' => 'done', 'newCount' => count($new), 'fixedCount' => count($fixed),
            'new' => array_map($row, array_slice($new, 0, 5)), 'fixed' => array_map($row, array_slice($fixed, 0, 3))];
    }

    /** The latest scan's grade at the site's target, for the Overview card. Null before the first scan, or on a share link the site keeps it off. */
    public static function headline(Site $site, ?ClickHouse $ch = null): ?array
    {
        if (! auth()->check() && ! $site->a11y_shared) {
            return null;
        }
        $task = LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])->latest()->first();
        if (! $task) {
            return null;
        }
        $g = self::gradeOf($site, $task, $ch);

        return $g ? ['grade' => $g['grade'], 'score' => $g['score'], 'failing' => $g['failing'], 'review' => $g['review'], 'label' => $g['label'],
            'pages' => $g['pages'], 'ago' => $task->created_at->diffForHumans(), 'href' => route('site.a11y', $site, false)] : null;
    }

    /** One finished scan's grade at the site's target. Null when no page could be scanned. */
    public static function gradeOf(Site $site, LabTask $task, ?ClickHouse $ch = null): ?array
    {
        try {
            $in = self::gradeInputs($task, $ch ?? ClickHouse::make());
            if (! $in['scans']) {
                return null;
            }
            $target = Registry::siteTarget($site);
            $t = Registry::targets()[$target];
            $g = Grade::compute(Registry::criteriaFor($t['wcag'], $t['level']), $in['outcomes'], $in['failures'], $in['types'], manual: $in['manual']);
        } catch (Throwable $e) {
            report($e);

            return null;
        }

        return ['target' => $target, 'label' => $t['label'], 'grade' => $g['grade'], 'score' => $g['score'],
            'failing' => $g['counts']['fail'], 'review' => $g['counts']['review'], 'pages' => $in['pages']];
    }

    /** Issue ids in a scan that have a picture of a failing element. */
    public static function shotKeys(LabTask $task, ClickHouse $ch): array
    {
        try {
            return array_column($ch->select('SELECT DISTINCT component FROM a11y_shots WHERE site_id = {site:UInt32} AND task_id = {task:String}',
                ['site' => $task->site_id, 'task' => $task->id]), 'component');
        } catch (Throwable $e) {
            report($e);

            return [];
        }
    }

    /** A picture of one issue's failing element (a JPEG data URI), or null. */
    public static function shot(LabTask $task, ClickHouse $ch, string $key): ?array
    {
        $r = $ch->select('SELECT image, url, device FROM a11y_shots WHERE site_id = {site:UInt32} AND task_id = {task:String} AND component = {key:String} LIMIT 1',
            ['site' => $task->site_id, 'task' => $task->id, 'key' => $key])[0] ?? null;

        return $r && str_starts_with($r['image'], 'data:image/jpeg;base64,') ? $r : null;
    }

    /** Pages scanned, with their counts or the error that stopped them, the checks that didn't finish, and whether the page was scanned twice. */
    public static function pageRows(LabTask $task, ClickHouse $ch): array
    {
        return $ch->select("
            SELECT url, path, page_type, device, violations, incomplete, error, formatDateTime(run_at, '%Y-%m-%d %H:%i') AS at,
                JSONExtractKeys(signals, 'unfinished') AS unfinished, toUInt32(length(JSONExtractKeys(signals, 'steps'))) AS checks,
                JSONHas(signals, 'retried') AS retried, JSONExtract(signals, 'retried', 'changed', 'Array(String)') AS changed
            FROM a11y_scans WHERE site_id = {site:UInt32} AND task_id = {task:String}
            ORDER BY error != '' DESC, violations DESC, url, device LIMIT 2000", ['site' => $task->site_id, 'task' => $task->id]);
    }

    /** Scores of recent finished scans at a target, for the trend. */
    public static function history(Site $site, string $target, ClickHouse $ch, int $limit = 12): array
    {
        $t = Registry::targets()[$target] ?? Registry::targets()[Registry::DEFAULT_TARGET];
        $out = [];
        foreach (LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])->latest()->limit($limit)->get()->reverse() as $task) {
            $in = self::gradeInputs($task, $ch);
            if (! $in['scans']) {
                continue;
            }
            $g = Grade::compute(Registry::criteriaFor($t['wcag'], $t['level']), $in['outcomes'], $in['failures'], $in['types'], manual: $in['manual']);
            $out[] = ['id' => $task->id, 'at' => $task->created_at->format('j M'), 'score' => $g['score'], 'grade' => $g['grade'], 'failing' => $g['counts']['fail']];
        }

        return $out;
    }
}
