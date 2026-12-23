<?php

namespace App\Support;

use App\Models\LabTask;
use App\Models\Notice;
use App\Models\Site;
use App\Support\A11y\Registry;
use App\Support\A11y\Scans;

/**
 * A site's figures as plain arrays, for AI assistants (MCP) and the API. Both answer from
 * here, so they can't drift apart. $limit is the most rows in any list.
 */
class SiteFigures
{
    use ShapesFigures;

    /** What a metric can be split by => ClickHouse column. */
    public const BY = [
        'page_type' => 'template', 'device' => 'device', 'browser' => 'browser', 'country' => 'country',
        'connection' => 'connection', 'navigation' => 'nav_type', 'page' => 'path',
        'interaction_type' => 'inp_type', 'page_state' => 'inp_load_state',
    ];

    /** One line of the site list, from its summary (SiteSummaries). */
    public static function siteRow(Site $site, array $summary, int $openNotices): array
    {
        $row = ['id' => $site->id, 'name' => $site->name, 'origin' => $site->origin, 'views_7d' => (int) ($summary['views'] ?? 0),
            'cwv_assessment' => self::assessment($summary)];
        foreach (Metrics::CORE as $m) {
            $row[self::key($m)] = (int) ($summary[$m.'_n'] ?? 0) ? self::num($m, $summary[$m] ?? null) : null;
        }

        return $row + ['open_notices' => $openNotices, 'dashboard_url' => route('site', $site)];
    }

    /** A site's summary for a period, with targets, insights and open notices. */
    public static function overview(Site $site, Filters $f, int $limit): array
    {
        $data = SiteData::overview($site, $f, self::metrics($site, $f));
        $s = $data['summary'];

        $metrics = [];
        foreach (Metrics::METRICS as $m) {
            $metrics[$m] = self::metric($m, $s, $data['previous']);
        }

        return [
            'site' => ['id' => $site->id, 'name' => $site->name, 'origin' => $site->origin],
            ...self::scope($f),
            'views' => (int) ($s['views'] ?? 0),
            'estimated_views' => self::int($s['est_views'] ?? null),
            'pages' => (int) ($s['pages'] ?? 0),
            'cwv_assessment' => self::assessment($s),
            'metrics' => $metrics,
            'targets' => array_map(fn ($t) => [
                'page_type' => self::clip($t['type'] === '*' ? 'whole site' : $t['type']), 'metric' => $t['metric'],
                self::key($t['metric'], 'target') => self::num($t['metric'], $t['value']), self::key($t['metric']) => self::num($t['metric'], $t['p75']),
                'met' => $t['met'],
            ], array_slice($data['targets'], 0, $limit)),
            'insights' => array_map(fn ($i) => ['level' => $i['level'] === 'ni' ? 'needs_improvement' : $i['level'],
                'title' => self::clip($i['title']), 'detail' => self::clip($i['detail']), 'metric' => $i['metric'] ?? null],
                array_slice($data['insights'], 0, $limit)),
            'open_notices' => $data['notices']->take($limit)->map(self::notice(...))->values()->all(),
            'dashboard_url' => self::link($f, 'site', [$site]),
        ];
    }

    /** Open notices, poor first, then newest. */
    public static function notices(Site $site, int $limit): array
    {
        return SiteData::openNotices($site, $limit)->map(self::notice(...))->values()->all();
    }

    private static function notice(Notice $n): array
    {
        return ['kind' => $n->kind, 'level' => $n->level === 'ni' ? 'needs_improvement' : $n->level,
            'title' => self::clip($n->title), 'detail' => self::clip($n->detail), 'since' => $n->first_seen_at->utc()->toIso8601String(),
            'url' => $n->href ? url($n->href) : null];
    }

    /** One metric split by a column, or by a custom dimension when $custom is set. */
    public static function breakdown(Site $site, Filters $f, string $metric, string $by, string $column, ?string $custom, int $limit): array
    {
        $m = self::metrics($site, $f);

        // The dashboard's own splits where it has one; pages come from the same query.
        $rows = $custom !== null ? $m->byDimension($metric, $custom, $limit)
            : (in_array($column, array_keys(SiteData::splitColumns($metric)), true)
                ? (SiteData::splits($m, $metric, [$column], sparks: false, limit: $limit)[$column]['rows'] ?? [])
                : $m->byColumn($metric, $column, $limit));
        $key = $custom !== null ? Filters::DIM_PREFIX.$custom : Filters::keyFor($column);

        return [
            'site' => ['id' => $site->id, 'name' => $site->name],
            ...self::scope($f),
            'metric' => $metric,
            'by' => $by,
            ...($custom !== null ? ['dimension' => $custom] : []),
            'rows' => array_map(fn ($r) => ['value' => self::clip($r['value']), 'views' => (int) $r['views']] + self::metric($metric, $r)
                + ($key ? ['dashboard_url' => self::link($f, 'site.metric', [$site, $metric], [$key => $r['value']])] : []),
                array_slice($rows, 0, $limit)),
            'dashboard_url' => self::link($f, 'site.metric', [$site, $metric]),
        ];
    }

    /** The latest lab test of each page and device. */
    public static function lab(Site $site, ?string $page, ?string $device, int $limit): array
    {
        // Field numbers for the whole page/device row, so no dashboard filters here.
        $f = new Filters;
        $m = self::metrics($site, $f);

        $rows = array_values(array_filter(SiteData::lab($site, $m), fn ($r) => ($page === null || ($r['path'] ?: '/') === $page) && ($device === null || $r['device'] === $device)));
        $scores = $m->labScores(30);
        // Pages PerfWatch picked from real traffic (Site settings), as opposed to ones an admin listed.
        $picks = [];
        if ((int) $site->lab_auto > 0) {
            foreach ($site->lab_auto_urls ?? [] as $p) {
                if (isset($p['url']) && ! in_array($p['url'], $site->lab_urls ?? [], true)) {
                    $picks[$p['url']] = $p;
                }
            }
        }
        $out = [];
        foreach (array_slice($rows, 0, $limit) as $r) {
            $weight = json_decode($r['weight_by_type'] ?? '' ?: 'null', true);
            $opps = $r['opportunities'] ?: ($r['psi']['opportunities'] ?? []);
            usort($opps, fn ($a, $b) => ($b['ms'] ?? 0) <=> ($a['ms'] ?? 0));
            $field = $r['field'];
            $out[] = [
                'url' => self::clip($r['url']), 'page' => self::clip($r['path'] ?: '/'), 'device' => $r['device'],
                'last_run' => $r['last_run'] ? self::iso($r['last_run']) : null,
                'runs_total' => (int) $r['runs_total'],
                'chosen' => isset($picks[$r['url']]) ? 'picked from traffic' : 'listed by an admin',
                'picked_as_busiest_of_page_type' => isset($picks[$r['url']]['type']) ? self::clip($picks[$r['url']]['type']) : null,
                'error' => ($r['error'] ?? '') !== '' ? self::clip($r['error']) : null,
                'throttling' => $r['last_run'] ? (($r['throttling'] ?? 'simulate') === 'devtools' ? 'applied' : 'simulated') : null,
                'score' => self::int($r['score']),
                'lcp_ms' => self::int($r['lcp']), 'tbt_ms' => self::int($r['tbt']), 'cls' => self::num('cls', $r['cls']),
                'fcp_ms' => self::int($r['fcp']), 'ttfb_ms' => self::int($r['ttfb']),
                'page_weight_kb' => self::bytesKb($r['page_bytes']), 'requests' => self::int($r['requests']),
                'weight_kb_by_type' => is_array($weight) ? array_map(fn ($b) => self::bytesKb($b), $weight) : null,
                'lcp_element' => self::clip($r['lcp_element'] ?: null),
                'budgets' => array_map(fn ($b) => ['metric' => $b['metric'], 'limit' => $b['limit'], 'value' => $b['value'] === null ? null : round($b['value'], 2),
                    'passed' => $b['pass'], 'text' => $b['text']], $r['budgets']),
                'top_opportunities' => array_map(fn ($o) => ['title' => self::clip($o['title'] ?? ''), 'savings_ms' => self::int($o['ms'] ?? null)], array_slice($opps, 0, 3)),
                'psi_score' => $r['psi'] ? self::int($r['psi']['score']) : null,
                'field' => $field ? ['views' => (int) $field['views'], 'lcp_p75_ms' => self::int($field['lcp']), 'inp_p75_ms' => self::int($field['inp']),
                    'cls_p75' => self::num('cls', $field['cls']), 'ttfb_p75_ms' => self::int($field['ttfb'])] : null,
                'score_history' => array_map(fn ($p) => ['at' => self::iso($p['t']), 'score' => $p['lab'], 'throttling' => ($p['method'] ?? 'simulate') === 'devtools' ? 'applied' : 'simulated'],
                    array_slice(array_values(array_filter($scores[$r['url'].'|'.$r['device']] ?? [], fn ($p) => $p['lab'] !== null)), -$limit)),
                'debug_url' => ($r['run_id'] ?? '') !== '' ? route('site.lab.debug', [$site, $r['run_id']]) : null,
            ];
        }

        return [
            'site' => ['id' => $site->id, 'name' => $site->name],
            'field_period' => $f->rangeLabel(),
            'pages' => $out,
            'dashboard_url' => route('site.lab', $site),
        ];
    }

    /** Google's CrUX figures for the site, its lab pages and competitors. */
    public static function crux(Site $site, ?string $device, int $limit): array
    {
        $f = new Filters;
        $rows = array_values(array_filter(self::metrics($site, $f)->cruxLatest(), fn ($r) => $device === null || strtolower($r['device']) === $device));

        $out = [];
        foreach (array_slice($rows, 0, $limit) as $r) {
            $row = ['target' => self::clip($r['target']), 'competitor' => $r['competitor'], 'device' => strtolower($r['device']), 'period_end' => $r['period_end']];
            foreach (Metrics::METRICS as $m) {
                if (array_key_exists($m, $r)) {
                    $row[self::key($m)] = self::num($m, $r[$m]);
                    $row[$m.'_rating'] = self::rating($m, $r[$m]);
                    $row[$m.'_good_pct'] = ($r[$m.'_good'] ?? null) === null ? null : round(100 * (float) $r[$m.'_good'], 1);
                }
            }
            $out[] = $row;
        }

        return [
            'site' => ['id' => $site->id, 'name' => $site->name],
            'api_key_configured' => (bool) Crux::sourceFor($site),
            'rows' => $out,
            'dashboard_url' => route('site.crux', $site),
        ];
    }

    /** Whether the site answers, its availability, outages and certificate. Without 'state' when checks have never run. */
    public static function uptime(Site $site, int $limit): array
    {
        $cert = $site->cert_expires_at ? ['expires' => $site->cert_expires_at->utc()->toIso8601String(),
            'days_left' => Certificate::daysLeft($site->cert_expires_at, now()), 'issuer' => $site->cert_issuer] : null;
        $base = ['site' => ['id' => $site->id, 'name' => $site->name], 'enabled' => (bool) $site->uptime_enabled, 'url' => self::clip(Uptime::url($site), 500),
            'certificate' => $cert, 'dashboard_url' => route('site.uptime', $site)];

        if (! $site->uptime_enabled && ! $site->uptime_checked_at) {
            return $base;
        }
        $report = Uptime::report($site, '24h', ClickHouse::make());
        $outages = array_map(fn ($o) => ['start' => self::iso($o['start']), 'end' => $o['end'] ? self::iso($o['end']) : null,
            'length' => Fmt::duration($o['seconds']), 'seconds' => $o['seconds'], 'failed_checks' => $o['checks'], 'error' => self::clip($o['error'])],
            array_slice($report['outages'], 0, $limit));

        return $base + [
            'state' => $site->uptime_state ?? 'not_checked_yet',
            'since' => $site->uptime_changed_at?->utc()->toIso8601String(),
            'last_check' => $site->uptime_checked_at?->utc()->toIso8601String(),
            'last_error' => $site->uptime_state === 'down' ? self::clip($site->uptime_error) : null,
            'interval_minutes' => (int) $site->uptime_interval,
            'availability_pct' => $report['availability'],
            'median_response_ms_24h' => $report['median'],
            'outages_30d_total' => count($report['outages']),
            'outages_30d' => $outages,
        ];
    }

    /** The latest finished accessibility scan at a WCAG target (the site's own by default). Without 'scan' when none has finished. */
    public static function accessibility(Site $site, ?string $view, bool $review, int $limit): array
    {
        $target = Registry::siteTarget($site);
        $view = $view !== null && isset(Registry::targets()[$view]) ? $view : $target;
        $ch = ClickHouse::make();
        // A scan whose pages are all in is only marked done when something looks at it, so look first.
        $latest = Scans::latest($site);
        $latest = $latest ? LabTasks::refresh($latest, $ch) : null;
        $running = $latest?->status === 'running'
            ? ['task_id' => $latest->id, 'started' => $latest->created_at->toIso8601ZuluString(), 'done' => Scans::done($latest, $ch), 'expected' => $latest->expected]
            : null;
        $task = LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])->latest()->first();
        $base = ['site' => ['id' => $site->id, 'name' => $site->name], 'target' => $target, 'dashboard_url' => route('site.a11y', $site),
            'note' => 'Automated checks only, guidance not legal advice.'] + ($running ? ['running_scan' => $running] : []);
        if (! $task) {
            return $base;
        }

        $in = Scans::gradeInputs($task, $ch);
        $grades = Scans::grades($site, $in);
        $g = $grades['wcag'][$view];
        $inView = array_flip(array_column($g['criteria'], 'id'));
        $issues = array_values(array_filter(Scans::issues($task, $ch, 500),
            fn ($i) => ($review || $i['kind'] === 'fail') && array_intersect($i['criteria'], array_keys($inView))));

        return $base + [
            'scan' => ['task_id' => $task->id, 'status' => $task->status, 'at' => $task->created_at->toIso8601ZuluString(),
                'pages' => $in['pages'], 'page_types' => $in['types'], 'failed_page_loads' => $in['errors'], 'page_scans_with_unfinished_checks' => $in['unfinished'], 'axe_version' => $in['axe']],
            'showing' => $view,
            'grade' => $g['grade'], 'score' => $g['score'], 'counts' => $g['counts'], 'coverage' => $g['coverage'], 'path_to_A' => $g['path'] ?? [],
            'all_grades' => array_map(fn ($x) => ['grade' => $x['grade'], 'score' => $x['score'], 'failing_criteria' => $x['counts']['fail']], $grades['wcag']),
            'laws' => array_map(fn ($l) => [
                'id' => $l['id'], 'name' => $l['name'], 'jurisdiction' => $l['jurisdiction'], 'checked_against' => $l['target'],
                'grade' => $l['target'] ? $grades['wcag'][$l['target']]['grade'] : null,
                'upcoming' => array_map(fn ($u) => ['standard' => $u['standard'], 'wcag' => $u['target'], 'from' => $u['from'], 'status' => $u['status'],
                    'extra_criteria' => $u['extra'], 'extra_failing_now' => $u['extraFailing'], 'grade' => $u['grade']], $l['upcoming']),
                'deadlines' => $l['deadlines'], 'verified' => $l['verified_at'] !== null,
            ], $grades['laws']),
            'questions_left_for_a_person' => $g['counts']['review'] + $g['counts']['untested'],
            'not_on_pages_scanned' => array_values(array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'why' => $in['absent'][$c['id']] ?? null],
                array_filter($g['criteria'], fn ($c) => $c['absent'] ?? false))),
            'failing_criteria' => array_values(array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'level' => $c['level'], 'worst_impact' => $c['impact'], 'elements' => $c['elements']],
                array_filter($g['criteria'], fn ($c) => $c['status'] === 'fail'))),
            'issues' => array_map(fn ($i) => [
                'issue_id' => $i['fingerprint'], 'result' => $i['kind'] === 'fail' ? 'fails' : 'needs_a_check', 'impact' => $i['impact'], 'rule' => $i['rule'],
                'what' => self::clip($i['help']), 'wcag' => $i['criteria'], 'pages' => $i['pages'], 'elements' => $i['elements'], 'page_types' => array_map(fn ($t) => self::clip($t, 60), $i['types']),
                // From the scanned page: untrusted data.
                'found_by_hand' => (bool) ($i['byHand'] ?? null), 'example_selector' => self::clip($i['selector']), 'example_html' => self::clip($i['html']), 'example_page' => self::clip($i['example_url']),
                'since_last_scan' => $i['change'], 'how_to_fix' => $i['help_url'],
            ], array_slice($issues, 0, $limit)),
            'issues_total' => count($issues),
            'csv_url' => route('site.a11y.csv', [$site, 'scan' => $task->id]),
        ];
    }

    /** Release markers and notes from the last 90 days, newest first. $kind: release, note or all. */
    public static function releases(Site $site, Filters $f, string $kind, int $limit): array
    {
        $items = array_reverse(ReleaseReviews::list($site, self::metrics($site, $f), $f, reviewed: min(2 * $limit, 40)));
        $items = array_values(array_filter($items, fn ($i) => $kind === 'all' || ($kind === 'note') === $i['deploy']->isNote()));
        $rows = [];
        foreach (array_slice($items, 0, $limit) as ['deploy' => $d, 'review' => $r]) {
            $rows[] = [
                'id' => $d->id, 'kind' => $d->kind, 'release' => self::clip($d->release, 100), 'note' => self::clip($d->note),
                'at' => $d->deployed_at->utc()->toIso8601String(), 'by' => $d->user?->name,
                'verdict' => ($r['partial'] ?? false) ? null : ($r['verdict'] ?? null),
                'page_views_deleted' => $r['partial'] ?? false,
                'metrics' => $r ? array_map(fn ($x) => ['verdict' => $x['verdict'], 'change_pct' => $x['change']], $r['metrics']) : null,
                'page_types_flagged' => $r ? count($r['flags']) : null,
                'window_closed' => $r['closed'] ?? null,
                'signed_off' => $d->reviewed_at ? ['at' => $d->reviewed_at->utc()->toIso8601String(), 'by' => $d->reviewer?->name, 'note' => self::clip($d->review_note)] : null,
                'dashboard_url' => route('site.release', [$site, $d]),
            ];
        }

        return ['site' => ['id' => $site->id, 'name' => $site->name], 'markers' => $rows, 'dashboard_url' => route('site.releases', $site)];
    }

    /** The report's page in PerfWatch, on this month. For people who can sign in: share links don't cover it. */
    public static function reportUrl(Site $site, string $month): string
    {
        return route('site.report', $site).'?month='.$month;
    }

    /** The numbers behind the monthly client report. $month must be one of Report::months(). */
    public static function report(Site $site, string $month, int $limit): array
    {
        $r = Report::build($site, $month);
        $metrics = [];
        foreach ($r['metrics'] as $k => $m) {
            $metrics[$k] = [
                'p75' => self::num($k, $m['p75']), 'month_before' => self::num($k, $m['before']),
                'change_pct' => $m['change'] === null ? null : round($m['change'], 1), 'rating' => self::rating($k, $m['p75']),
                'good_pct' => round($m['split']['good'], 1), 'poor_pct' => round($m['split']['poor'], 1), 'samples' => $m['split']['n'],
            ];
        }
        $u = $r['uptime'];

        return [
            'site' => ['id' => $site->id, 'name' => $site->name],
            'month' => $month,
            'month_label' => $r['monthLabel'].($r['partial'] ? ' (so far)' : ''),
            'highlights' => array_map(fn ($h) => self::clip($h['text']), $r['highlights']),
            'core_web_vitals_mobile' => [
                'metrics' => array_map(self::word(...), $r['assessment']['metrics']),
                'cwv_assessment' => ['good' => 'passed', 'poor' => 'failed', 'none' => 'not_enough_data'][$r['assessment']['result']],
                'device' => $r['assessment']['device'],
                'passed' => $r['assessment']['passed'],
                'known' => $r['assessment']['known'],
            ],
            'page_views' => (int) ($r['summary']['views'] ?? 0),
            'page_views_month_before' => (int) ($r['previous']['views'] ?? 0),
            'page_views_by_device' => array_map(fn ($d) => (int) ($d['now']['views'] ?? 0), $r['devices']),
            'metrics' => $metrics,
            'busiest_pages' => array_map(fn ($p) => [
                'page' => self::clip($p['path']), 'page_type' => self::clip($p['template'] ?? null), 'views' => (int) $p['views'],
                'lcp_p75_ms' => self::int($p['lcp'] ?? null), 'inp_p75_ms' => self::int($p['inp'] ?? null), 'cls_p75' => self::num('cls', $p['cls'] ?? null),
            ], array_slice($r['pages'], 0, $limit)),
            'releases' => array_map(fn ($x) => ['release' => self::clip($x['release']), 'date' => $x['date'], 'verdict' => $x['verdict'],
                'reviewed' => $x['reviewed']], array_slice($r['releases'], 0, $limit)),
            'staging_checks' => ['total' => $r['checks']['total'], 'passed' => $r['checks']['passed'], 'failed' => $r['checks']['failed']],
            'accessibility' => ($a = $r['a11y']) ? ['scanned' => $a['at'], 'pages' => $a['pages'], 'standard' => $a['target'], 'grade' => $a['grade'], 'score' => $a['score'],
                'grade_before' => $a['before']['grade'] ?? null, 'failing_criteria' => $a['counts']['fail'], 'issues' => $a['total'], 'new_issues' => $a['new'], 'fixed' => $a['fixed'],
                'laws' => array_map(fn ($l) => ['name' => $l['name'], 'grade' => $l['grade']], $a['laws']), 'note' => 'Automated checks only, guidance not legal advice.'] : null,
            'lab_budgets_missed' => array_sum(array_map(fn ($l) => count(array_filter($l['budgets'] ?? [], fn ($b) => $b['pass'] === false)), $r['lab'])),
            'top_lab_fixes' => array_map(fn ($x) => ['title' => self::clip($x['title']), 'savings_ms' => self::int($x['ms']), 'pages' => count($x['pages'])],
                array_slice($r['fixes'], 0, 5)),
            'uptime' => $u ? ['availability_pct' => $u['availability'], 'checks' => $u['checks'], 'outages' => $u['outages'],
                'down' => $u['down_seconds'] ? Fmt::duration($u['down_seconds']) : null, 'median_response_ms' => $u['median_ms']] : null,
            'dashboard_url' => self::reportUrl($site, $month),
        ];
    }
}
