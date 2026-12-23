<?php

namespace App\Support;

use App\Models\Deploy;
use App\Models\LabFlow;
use App\Models\LabTask;
use App\Models\Notice;
use App\Models\ReportMonth;
use App\Models\Setting;
use App\Models\Site;
use App\Support\A11y\Grade;
use Illuminate\Support\Carbon;

/**
 * Everything in the monthly client report: real-visitor numbers against the
 * month before, daily trends, the busiest pages, lab tests with screenshots,
 * budgets, Google's CrUX figures, releases and what to fix next.
 */
class Report
{
    public const SETTING = 'report.brand';

    public const METRICS = ['lcp', 'inp', 'cls', 'fcp', 'ttfb'];

    /**
     * Pages with fewer page views than this are left out of a month's saved figures (ReportMonths). The live
     * report still lists every page the query returns.
     */
    public const PAGE_MIN_VIEWS = 10;

    /** Visits that must have measured a Core Web Vital before it counts in the verdict: the dashboard's "low sample" line (LOW_SAMPLE in fmt.ts). */
    public const CWV_MIN_VISITS = 50;

    /** Days heat rows are kept (the TTL in init.sql). */
    private const HEAT_DAYS = 90;

    /** Page views a month needs before its clicks and scrolling are reported. */
    public const HEAT_MIN_VIEWS = 50;

    /** An element met in fewer page views than this is left out: too few to mean anything, or to show about anybody. */
    public const HEAT_MIN_ELEMENT = 5;

    /** Agency branding, app-wide: name, accent colour, logo and square icon (data: URIs), contact line, and whether it brands the dashboard too (see Brand). */
    public static function brand(): array
    {
        $b = json_decode(Setting::get(self::SETTING) ?? '', true);

        return (is_array($b) ? $b : []) + ['agency' => '', 'accent' => '#2563eb', 'logo' => null, 'contact' => '', 'intro' => '', 'icon' => null, 'dashboard' => false];
    }

    public static function saveBrand(array $brand): void
    {
        Setting::put(self::SETTING, json_encode($brand, JSON_UNESCAPED_SLASHES));
    }

    /** Months that can be reported on, newest first: "2026-11" => "November 2026 (so far)". */
    public static function months(Site $site, int $max = 12): array
    {
        $out = [];
        $first = Carbon::parse($site->created_at ?? now())->startOfMonth()->subMonths(1);
        for ($m = now()->utc()->startOfMonth(), $i = 0; $i < $max && $m->gte($first); $m = $m->copy()->subMonth(), $i++) {
            $out[$m->format('Y-m')] = $m->format('F Y').($i === 0 ? ' (so far)' : '');
        }

        return $out;
    }

    /** [start, end) of a "Y-m" month in UTC, the end capped at now. */
    public static function window(string $month): array
    {
        $start = Carbon::createFromFormat('Y-m-d H:i:s', $month.'-01 00:00:00', 'UTC');
        $end = $start->copy()->addMonth();

        return [$start->getTimestamp(), min($end->getTimestamp(), time())];
    }

    /** Whether a window() stops short of its month's end: the month isn't over. */
    private static function isPartial(int $from, int $to): bool
    {
        return $to < Carbon::createFromTimestamp($from, 'UTC')->addMonth()->getTimestamp();
    }

    /**
     * The first day with page views, when that's after the 1st and the site had none before this month. Null for a
     * site already being measured, however quiet its first days were. Page views are deleted after a while, so
     * earlier months' saved figures count too.
     */
    private static function measuringBegan(Site $site, array $parts, int $from, ClickHouse $ch): ?Carbon
    {
        $first = collect($parts['trend'])->first(fn ($t) => (int) ($t['views'] ?? 0) > 0);
        $day = $first ? Carbon::parse($first['t'], 'UTC')->startOfDay() : null;
        if (! $day || $day->day === 1 || ($parts['previous']['views'] ?? 0) > 0) {
            return null;
        }
        $saved = ReportMonth::where('site_id', $site->id)->where('month', '<', gmdate('Y-m', $from))->get()
            ->contains(fn ($m) => ($m->figures['summary']['views'] ?? 0) > 0);
        if ($saved || $ch->select('SELECT 1 AS found FROM pageviews WHERE site_id = {site:UInt32} AND started_at < toDateTime({from:UInt32}) LIMIT 1',
            ['site' => $site->id, 'from' => $from])) {
            return null;
        }

        return $day;
    }

    private static function filters(int $from, int $to, array $active = []): Filters
    {
        $f = new Filters;
        $f->from = $from;
        $f->to = $to;
        $f->hours = max(1, (int) ceil(($to - $from) / 3600));
        $f->active = $active;

        return $f;
    }

    public static function build(Site $site, string $month, ?ClickHouse $ch = null): array
    {
        $ch ??= ClickHouse::make();
        [$from, $to] = self::window($month);
        $m = new Metrics($ch, $site, self::filters($from, $to));
        $parts = self::savedParts($site, $month) ?? self::pageViewParts($site, $from, $to, $ch);
        $summary = $parts['summary'];
        $previous = $parts['previous'];
        $devices = $parts['devices'];
        $pages = $parts['pages'];
        $releases = $parts['releases'];
        $lab = self::lab($site, $ch, $from, $to);

        $metrics = [];
        foreach (self::METRICS as $k) {
            [$g, $ni, $poor, $n] = Fmt::split($summary, $k);
            $split = ['good' => $g, 'ni' => $ni, 'poor' => $poor, 'n' => $n];
            $metrics[$k] = [
                'p75' => $summary[$k] ?? null,
                'before' => $previous[$k] ?? null,
                'change' => Fmt::delta($summary, $previous, $k),
                'rating' => Fmt::rating($k, $summary[$k] ?? null),
                'split' => $split,
            ];
        }

        $assess = self::judge($devices['mobile']['now'] ?? [], $summary, self::isPartial($from, $to));
        // The month's own CrUX figures: an old report must not show today's.
        $crux = $m->cruxLatest([$from, $to]);
        $originCrux = array_values(array_filter($crux, fn ($c) => ! $c['competitor'] && $c['target'] === $site->origin));
        try {
            $uptime = Uptime::period($site, $from, $to, $ch);
        } catch (\Throwable) {
            $uptime = null;
        }
        $highlights = self::highlights($metrics, $summary, $previous, $releases, $lab, $assess);
        if ($uptime) {
            // Second, after the Core Web Vitals verdict; the card fits six lines.
            array_splice($highlights, $highlights ? 1 : 0, 0, [self::uptimeHighlight($uptime)]);
            $highlights = array_slice($highlights, 0, 6);
        }
        $months = self::months($site, 24);
        $began = self::measuringBegan($site, $parts, $from, $ch);

        return [
            'site' => ['name' => $site->name, 'origin' => $site->origin, 'host' => $site->host()],
            'brand' => self::brand(),
            'month' => $month,
            'monthLabel' => Carbon::createFromTimestamp($from, 'UTC')->format('F Y'),
            'partial' => self::isPartial($from, $to),
            // The day measuring began, when that was partway through this month: the figures don't cover the days before it.
            'began' => $began?->format('j M'),
            'period' => [($began ?? Carbon::createFromTimestamp($from, 'UTC'))->format('j M'), Carbon::createFromTimestamp($to - 1, 'UTC')->format('j M Y')],
            'generated' => now()->utc()->format('j F Y'),
            'summary' => $summary,
            'previous' => $previous,
            'metrics' => $metrics,
            'devices' => $devices,
            'assessment' => $assess,
            'trend' => $parts['trend'],
            'markers' => array_map(fn ($r) => ['t' => $r['date'], 'release' => $r['release']], $releases),
            'pages' => $pages,
            'types' => $parts['types'],
            'lab' => $lab,
            'crux' => $originCrux,
            'googleResult' => self::googleResult($originCrux),
            // Without a key PerfWatch never asked Google, which isn't the same as Google having no figures.
            'googleConnected' => $originCrux || Crux::keyFor($site) !== null,
            'competitors' => array_values(array_filter($crux, fn ($c) => $c['competitor'])),
            'releases' => $releases,
            'notices' => self::notices($site, $from, $to),
            'checks' => self::checks($site, $from, $to),
            'flows' => self::flows($site, $ch),
            'a11y' => self::accessibility($site, $ch, $to),
            'clicks' => self::clicks($site, $ch, $from, $to),
            'fixes' => self::fixes($lab),
            'highlights' => $highlights,
            'uptime' => $uptime,
            'thresholds' => config('perf.thresholds'),
            'hasPrevious' => ($previous['views'] ?? 0) > 0,
        ];
    }

    /**
     * The page-view figures of a month, as the report uses them and as they're saved once the month's
     * single page views start to be deleted (ReportMonths). Everything else in the report is live.
     */
    public static function pageViewParts(Site $site, int $from, int $to, ClickHouse $ch): array
    {
        $m = new Metrics($ch, $site, self::filters($from, $to));
        $devices = [];
        foreach (['mobile', 'desktop'] as $d) {
            $dm = new Metrics($ch, $site, self::filters($from, $to, ['device' => $d]));
            $devices[$d] = ['now' => $dm->summary(), 'before' => $dm->previousSummary()];
        }
        $pages = $m->pages(10);
        $pagesBefore = $m->pagesPrevious(array_column($pages, 'path'));

        return [
            'summary' => $m->summary(),
            'previous' => $m->previousSummary(),
            'devices' => $devices,
            'pages' => array_map(fn ($p) => $p + ['before' => $pagesBefore[$p['path']] ?? null], $pages),
            'types' => $m->pageTypes(8),
            'trend' => $m->trend(),
            'releases' => self::releases($site, $m, $from, $to),
        ];
    }

    /**
     * A month's saved page-view figures, used once the month or the period before it (which the report
     * compares with) is no longer fully stored. Null while both are, or when nothing was saved: the live
     * figures are then complete. The current month has no saved figures until it's settled.
     */
    public static function savedParts(Site $site, string $month): ?array
    {
        $trimmed = $site->pageviews_trimmed_before?->getTimestamp();
        if ($trimmed === null) {
            return null;
        }
        [$from, $to] = self::window($month);
        $f = self::filters($from, $to);
        $f->keptFrom = $trimmed;
        if ($from >= $trimmed && $f->previousKept()) {
            return null;
        }
        $figures = ReportMonth::where('site_id', $site->id)->where('month', $month)->value('figures');

        return is_array($figures) ? $figures : null;
    }

    /**
     * The verdict for mobile, as Google judges phones and desktops apart. Every device instead when there were no
     * mobile views, or when they didn't measure all three metrics and every device together did: one mobile
     * visit without an interaction must not hide a verdict the overview gives. 'unmeasured' is what mobile lacked.
     */
    public static function judge(array $mobile, array $all, bool $partial = false): array
    {
        $everyone = self::assessment($all, 'all', $partial) + ['unmeasured' => []];
        if (($mobile['views'] ?? 0) <= 0) {
            return $everyone;
        }
        $phones = self::assessment($mobile, 'mobile', $partial) + ['unmeasured' => []];
        $unmeasured = array_keys($phones['metrics'], 'none', true);
        if (! $unmeasured || in_array('none', $everyone['metrics'], true)) {
            return $phones;
        }

        return ['unmeasured' => $unmeasured] + $everyone;
    }

    /** Why an assessment covers every device: "No mobile visits measured", or "No mobile visits measured INP". */
    public static function whyAllDevices(array $assess): string
    {
        return rtrim('No mobile visits measured '.self::labels($assess['unmeasured']));
    }

    /**
     * The Core Web Vitals verdict from PerfWatch's own visitors: 'good' when all three p75s are good, 'none'
     * when any has no measurements (as on the overview and in the weekly email), else 'poor'. A metric measured
     * on fewer than CWV_MIN_VISITS visits can't pass or fail a site: a miss on enough visits still means 'poor',
     * otherwise the result is 'none', with the thin metrics in 'few' and which way they point in 'leaning'.
     * The overview decides it the same way (Overview.tsx).
     * $device says whose figures they are: 'mobile', or 'all' for every device. $partial: the month isn't over.
     */
    public static function assessment(array $row, string $device = 'mobile', bool $partial = false): array
    {
        $metrics = $few = $visits = [];
        foreach (['lcp', 'inp', 'cls'] as $k) {
            $metrics[$k] = ($row[$k.'_n'] ?? 1) ? Fmt::rating($k, $row[$k] ?? null) : 'none';
            if (isset($row[$k.'_n']) && $row[$k.'_n'] < self::CWV_MIN_VISITS) {
                $few[] = $k;
                $visits[$k] = (int) $row[$k.'_n'];
            }
        }
        $missed = array_values(array_diff(array_keys(array_diff($metrics, ['good'])), $few));
        $result = match (true) {
            in_array('none', $metrics, true) => 'none',
            $missed !== [] => 'poor',
            $few !== [] => 'none',
            default => 'good',
        };
        $thin = $result === 'none' && ! in_array('none', $metrics, true);
        $work = array_keys(array_diff($metrics, ['good']));

        return [
            'passed' => $result === 'good',
            'result' => $result,
            // What needs work, when the result is 'poor' or leans that way.
            'missed' => $result === 'poor' ? $missed : ($thin ? $work : []),
            // Every metric was measured, but these on too few visits for a verdict: how many, and which way it points.
            'few' => $thin ? $few : [],
            'visits' => $thin ? $visits : [],
            'leaning' => $thin ? ($work ? 'poor' : 'good') : null,
            'partial' => $partial,
            'device' => $device,
            'metrics' => $metrics,
            'known' => ($row['views'] ?? 0) > 0,
        ];
    }

    /**
     * Google's own whole-site mobile verdict, from the site's CrUX rows, by Google's rule: LCP and CLS must both be
     * there, and INP counts only when Google has enough of it. Null when Google can't assess the site.
     */
    public static function googleResult(array $crux): ?array
    {
        foreach ($crux as $c) {
            if ($c['device'] !== 'mobile' || ! isset($c['lcp'], $c['cls'])) {
                continue;
            }
            $ratings = array_map(fn ($k) => Fmt::rating($k, $c[$k] ?? null), ['lcp', 'cls', 'inp']);

            return ['passed' => ! array_diff($ratings, ['good', 'none']), 'period_end' => $c['period_end']];
        }

        return null;
    }

    /** "Passed", "Not passed yet", "Not enough data"; on too few visits, "Passing so far", or "Passing, on few visits" once the month is over. */
    public static function verdict(array $assess): string
    {
        if ($assess['leaning']) {
            return ($assess['leaning'] === 'good' ? 'Passing' : 'Needs work').($assess['partial'] ? ' so far' : ', on few visits');
        }

        return ['good' => 'Passed', 'poor' => 'Not passed yet', 'none' => 'Not enough data'][$assess['result']];
    }

    /** What a cover's verdict adds in plain words: ", loading speed needs work", or ", 2 of 3 checks need work". */
    public static function needsWork(array $assess): string
    {
        $work = $assess['result'] === 'poor' ? $assess['missed'] : [];

        return match (count($work)) {
            0 => '',
            1 => ', '.['lcp' => 'loads too slowly', 'inp' => 'reacts too slowly', 'cls' => 'page jumps about'][$work[0]],
            default => ', fails '.count($work).' of 3 checks',
        };
    }

    /** "based on 12 visits, too few to be sure", or "only 5 visits measured INP, too few to be sure". */
    public static function fewVisits(array $assess): string
    {
        $n = min($assess['visits']);
        $visits = $n.($n === 1 ? ' visit' : ' visits');
        $fewest = array_keys($assess['visits'], $n, true);

        return (count($fewest) === count($assess['metrics']) ? "based on $visits" : "only $visits measured ".self::labels($fewest)).', too few to be sure';
    }

    /** "LCP, INP and CLS". */
    private static function labels(array $metrics): string
    {
        $names = array_map(fn ($k) => Fmt::LABELS[$k], $metrics);
        $last = array_pop($names);

        return $names ? implode(', ', $names).' and '.$last : (string) $last;
    }

    /**
     * Each tested page's last local run of the month, with its score at the
     * start of the month, budgets and screenshots (final frame and filmstrip).
     */
    public static function lab(Site $site, ClickHouse $ch, int $from, int $to): array
    {
        $rows = $ch->select("
            SELECT url, any(path) AS path, device, count() AS runs,
                argMax(score, run_at) AS score, argMin(score, run_at) AS first_score, avg(score) AS avg_score,
                argMax(lcp, run_at) AS lcp, argMax(fcp, run_at) AS fcp, argMax(tbt, run_at) AS tbt, argMax(cls, run_at) AS cls,
                argMax(ttfb, run_at) AS ttfb, argMax(speed_index, run_at) AS speed_index, argMax(a11y_score, run_at) AS a11y_score,
                argMax(page_bytes, run_at) AS page_bytes, argMax(requests, run_at) AS requests, argMax(weight_by_type, run_at) AS weight_by_type,
                argMax(opportunities, run_at) AS opportunities, argMax(lcp_element, run_at) AS lcp_element,
                argMaxIf(run_id, run_at, run_id != '') AS run_id, formatDateTime(max(run_at), '%e %b %Y') AS last_run,
                groupArray((toUnixTimestamp(run_at), score)) AS history
            FROM lab_runs
            WHERE site_id = {site:UInt32} AND source = 'local' AND error = '' AND run_at >= toDateTime({from:UInt32}) AND run_at < toDateTime({to:UInt32})
            GROUP BY url, device ORDER BY url, device
        ", ['site' => $site->id, 'from' => $from, 'to' => $to]);
        if (! $rows) {
            return [];
        }

        $ids = array_values(array_filter(array_column($rows, 'run_id')));
        $debug = [];
        foreach ($ids ? $ch->select('SELECT run_id, data FROM lab_debug WHERE site_id = {site:UInt32} AND run_id IN {ids:Array(String)}', ['site' => $site->id, 'ids' => $ids]) : [] as $d) {
            $debug[$d['run_id']] = json_decode($d['data'], true) ?: [];
        }
        $budgets = LabBudgets::list($site);
        $out = [];
        foreach ($rows as $r) {
            $d = $debug[$r['run_id']] ?? [];
            $images = $d['images'] ?? [];
            $frames = [];
            foreach (array_slice(self::evenly($d['frames'] ?? [], 6), 0, 6) as $fr) {
                if (isset($images[$fr['img']])) {
                    $frames[] = ['t' => $fr['t'], 'img' => $images[$fr['img']]];
                }
            }
            $history = $r['history'];
            usort($history, fn ($a, $b) => $a[0] <=> $b[0]);
            $r['history'] = array_map(fn ($h) => $h[1] === null ? null : (float) $h[1], $history);
            $r['opportunities'] = json_decode($r['opportunities'] ?: '[]', true) ?: [];
            $r['types'] = json_decode($r['weight_by_type'] ?: 'null', true);
            $r['budgets'] = LabBudgets::check($budgets, $r, $r['path'] ?: '/', $r['device']);
            $r['screenshot'] = isset($d['final']) ? ($images[$d['final']] ?? null) : null;
            $r['frames'] = $frames;
            unset($r['weight_by_type']);
            $out[] = $r;
        }
        // Mobile first, and the pages with pictures first, so the best pages lead.
        usort($out, fn ($a, $b) => [$a['device'] !== 'mobile', $a['path']] <=> [$b['device'] !== 'mobile', $b['path']]);

        return $out;
    }

    /** $n items spread evenly through a list, first and last included. */
    private static function evenly(array $list, int $n): array
    {
        $c = count($list);
        if ($c <= $n) {
            return $list;
        }
        $out = [];
        for ($i = 0; $i < $n; $i++) {
            $out[] = $list[(int) round($i * ($c - 1) / ($n - 1))];
        }

        return $out;
    }

    /** The month's releases, each with its before/after verdict for real visitors. */
    public static function releases(Site $site, Metrics $m, int $from, int $to): array
    {
        $all = Deploy::where('site_id', $site->id)->where('kind', 'release')
            ->whereBetween('deployed_at', [gmdate('Y-m-d H:i:s', $from), gmdate('Y-m-d H:i:s', $to)])
            ->orderBy('deployed_at')->get();
        $out = [];
        foreach ($all as $i => $d) {
            $at = $d->deployed_at->getTimestamp();
            $prev = $all[$i - 1] ?? null;
            $next = $all[$i + 1] ?? null;
            $verdict = null;
            $changes = [];
            if (count($all) <= 15 && $m->kept($at - ReleaseReview::HOURS * 3600)) {
                $c = $m->markerCompare($at, $prev?->deployed_at->getTimestamp(), $next?->deployed_at->getTimestamp(), ReleaseReview::HOURS);
                $metrics = ReleaseReview::metrics($c['before'], $c['after']);
                $verdict = ReleaseReview::overall($metrics);
                foreach (['lcp', 'inp', 'cls'] as $k) {
                    $changes[$k] = $metrics[$k]['verdict'] ?? null;
                }
            }
            $out[] = ['release' => $d->release, 'date' => $d->deployed_at->format('Y-m-d'), 'when' => $d->deployed_at->format('j M, H:i'),
                'verdict' => $verdict, 'changes' => $changes, 'reviewed' => (bool) $d->reviewed_at, 'note' => $d->review_note ?? null];
        }

        return $out;
    }

    private static function notices(Site $site, int $from, int $to): array
    {
        $q = Notice::where('site_id', $site->id)->where('first_seen_at', '<', gmdate('Y-m-d H:i:s', $to))
            ->where(fn ($q) => $q->whereNull('resolved_at')->orWhere('resolved_at', '>=', gmdate('Y-m-d H:i:s', $from)));

        return $q->orderByDesc('first_seen_at')->limit(8)->get()->map(fn ($n) => [
            'title' => $n->title, 'level' => $n->level, 'resolved' => $n->resolved_at !== null && $n->resolved_at->getTimestamp() < $to,
        ])->all();
    }

    private static function checks(Site $site, int $from, int $to): array
    {
        $tasks = LabTask::where('site_id', $site->id)->where('kind', 'check')
            ->whereBetween('created_at', [gmdate('Y-m-d H:i:s', $from), gmdate('Y-m-d H:i:s', $to)])->get();

        return ['total' => $tasks->count(), 'passed' => $tasks->where('verdict', 'passed')->count(), 'failed' => $tasks->where('verdict', 'failed')->count(),
            'experiments' => LabTask::where('site_id', $site->id)->where('kind', 'experiment')
                ->whereBetween('created_at', [gmdate('Y-m-d H:i:s', $from), gmdate('Y-m-d H:i:s', $to)])->where('status', 'done')->latest()->limit(5)->get()
                ->map(fn ($t) => ['name' => $t->name, 'summary' => LabTasks::summaryLine($t)])->all()];
    }

    /**
     * The latest accessibility scan up to the end of the month, at the site's
     * target, with the one before it for comparison. Null when there is none.
     */
    public static function accessibility(Site $site, ClickHouse $ch, int $to): ?array
    {
        // Only when the site has chosen to show accessibility to clients.
        if (! $site->a11y_shared) {
            return null;
        }
        $scans = LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])
            ->where('created_at', '<=', gmdate('Y-m-d H:i:s', $to))->latest()->limit(2)->get();
        if ($scans->isEmpty()) {
            return null;
        }
        try {
            $target = A11y\Registry::siteTarget($site);
            $in = A11y\Scans::gradeInputs($scans[0], $ch);
            if (! $in['pages']) {
                return null;
            }
            $grades = A11y\Scans::grades($site, $in, gmdate('Y-m-d', $to - 1));
            $g = $grades['wcag'][$target];
            $prev = isset($scans[1]) ? A11y\Scans::gradeInputs($scans[1], $ch) : null;
            $before = $prev ? Grade::compute(A11y\Registry::criteriaFor(...explode('-', $target)), $prev['outcomes'], $prev['failures'], $prev['types'], manual: $prev['manual']) : null;
            $inTarget = array_column($g['criteria'], 'id');
            $issues = array_values(array_filter(A11y\Scans::issues($scans[0], $ch, 500), fn ($i) => $i['kind'] === 'fail' && array_intersect($i['criteria'], $inTarget)
                && ! in_array($i['status']['status'] ?? null, A11y\Statuses::NOT_GRADED, true)));
            $fixed = A11y\Scans::fixed($scans[0], $ch);
        } catch (\Throwable) {
            return null;
        }

        return [
            'at' => $scans[0]->created_at->utc()->format('j M Y'), 'pages' => $in['pages'], 'types' => $in['types'],
            'target' => A11y\Registry::targets()[$target]['label'],
            'grade' => $g['grade'], 'score' => $g['score'], 'counts' => $g['counts'], 'coverage' => $g['coverage'],
            'before' => $before ? ['grade' => $before['grade'], 'score' => $before['score'], 'at' => $scans[1]->created_at->utc()->format('j M')] : null,
            'laws' => array_map(fn ($l) => ['name' => $l['short'] ?? $l['name'], 'grade' => $l['target'] ? $grades['wcag'][$l['target']]['grade'] : null,
                'standard' => $l['target'] ? A11y\Registry::targets()[$l['target']]['label'] : null,
                'next' => ($u = $l['upcoming'][0] ?? null) ? ($u['from'] ? 'from '.\Illuminate\Support\Carbon::parse($u['from'])->format('M Y') : 'expected').': '.A11y\Registry::targets()[$u['target']]['label'] : null], $grades['laws']),
            'issues' => array_map(fn ($i) => ['help' => $i['help'], 'impact' => $i['impact'], 'pages' => $i['pages'], 'elements' => $i['elements'],
                'criteria' => $i['criteria'], 'new' => $i['change'] === 'new'], array_slice($issues, 0, 8)),
            'total' => count($issues),
            'new' => count(array_filter($issues, fn ($i) => $i['change'] === 'new')),
            'fixed' => count($fixed),
            'compared' => isset($scans[1]),
        ];
    }

    /**
     * How visitors use the site: the most clicked elements, clicks that went wrong
     * and how far down people get. Totals only. Null unless the site has chosen to
     * put it in the report, and for a month with few page views or whose data has
     * started to expire. Elements are listed only when a picture gave them a name.
     */
    public static function clicks(Site $site, ClickHouse $ch, int $from, int $to): ?array
    {
        if (! $site->heatmaps_enabled || ! $site->heatmaps_in_report || $from < time() - self::HEAT_DAYS * 86400) {
            return null;
        }
        $heat = new HeatReport($ch, $site, self::filters($from, $to));
        $summary = $heat->summary();
        if ($summary['views'] < self::HEAT_MIN_VIEWS) {
            return null;
        }
        $names = (new HeatShots($ch, $site))->names();
        $listed = fn (array $rows, string $count) => array_values(array_filter(
            array_map(fn ($r) => $r + ['name' => $names[$r['template']][$r['selector']] ?? ''], $rows),
            fn ($r) => $r['name'] !== '' && $r['template'] !== '' && (int) $r[$count] >= self::HEAT_MIN_ELEMENT,
        ));

        // The most viewed page types, and what's clicked most on each.
        $types = [];
        foreach ($listed($heat->elements(500), 'clicked') as $e) {
            $types[$e['template']] ??= ['type' => $e['template'], 'views' => (int) $e['views'], 'elements' => []];
            if (count($types[$e['template']]['elements']) < 3) {
                $types[$e['template']]['elements'][] = ['name' => $e['name'], 'share' => 100 * $e['clicked'] / max(1, $e['views'])];
            }
        }
        usort($types, fn ($a, $b) => $b['views'] <=> $a['views']);
        $trouble = fn (string $kind) => array_map(fn ($r) => ['name' => $r['name'], 'type' => $r['template'], 'affected' => (int) $r['affected']],
            array_slice($listed($heat->trouble($kind, 100), 'affected'), 0, 4));

        return ['summary' => $summary, 'types' => array_slice($types, 0, 3), 'rage' => $trouble('rage'), 'dead' => $trouble('dead'), 'scroll' => $heat->scroll()];
    }

    private static function flows(Site $site, ClickHouse $ch): array
    {
        $flows = LabFlow::where('site_id', $site->id)->where('enabled', true)->orderBy('name')->get();
        if ($flows->isEmpty()) {
            return [];
        }
        $runs = \App\Http\Controllers\LabTaskController::flowRuns($site, $flows->map->taskId()->all(), $ch, 1);
        $out = [];
        foreach ($flows as $fl) {
            foreach ($runs[$fl->taskId()] ?? [] as $r) {
                $out[] = ['name' => $fl->name, 'device' => $r['device'], 'error' => $r['error'], 'steps' => $r['steps']];
            }
        }

        return $out;
    }

    /** The biggest savings Lighthouse found across the tested pages. */
    public static function fixes(array $lab, int $limit = 6): array
    {
        $by = [];
        foreach ($lab as $r) {
            foreach ($r['opportunities'] as $o) {
                $t = $o['title'] ?? '';
                if ($t === '' || ($o['ms'] ?? 0) < 50) {
                    continue;
                }
                $by[$t] ??= ['title' => $t, 'ms' => 0, 'pages' => []];
                $by[$t]['ms'] = max($by[$t]['ms'], (float) $o['ms']);
                $by[$t]['pages'][] = ($r['path'] ?: '/').' ('.$r['device'].')';
            }
        }
        usort($by, fn ($a, $b) => [count($b['pages']), $b['ms']] <=> [count($a['pages']), $a['ms']]);

        return array_slice(array_map(fn ($x) => $x + ['pages' => array_values(array_unique($x['pages']))], $by), 0, $limit);
    }

    /** Plain-English headline points for the summary page. */
    /** "Online 99.98% of the time: 2 short outages, 14 minutes in all." */
    public static function uptimeHighlight(array $u): array
    {
        $text = 'The site answered '.Uptime::pct($u['availability']).' of uptime checks';
        if ($u['outages']) {
            $text .= ': '.($u['outages'] === 1 ? 'one outage' : "{$u['outages']} outages").', '.Fmt::duration($u['down_seconds']).($u['outages'] === 1 ? '' : ' in all');
        } else {
            $text .= ', with no outages';
        }

        return ['tone' => $u['availability'] >= 99.9 ? 'good' : ($u['availability'] < 99.5 ? 'poor' : 'neutral'), 'text' => $text.'.'];
    }

    public static function highlights(array $metrics, array $now, array $before, array $releases, array $lab, array $assess): array
    {
        $out = [];
        if ($assess['known']) {
            $who = $assess['device'] === 'mobile' ? 'on mobile' : 'across all devices';
            $rated = fn (array $ratings) => array_keys(array_filter($assess['metrics'], fn ($r) => in_array($r, $ratings, true)));
            $work = $assess['missed'];
            $out[] = match ($assess['result']) {
                'good' => ['tone' => 'good', 'text' => "Core Web Vitals passed for real visitors $who: LCP, INP and CLS are all good for at least 75% of visits."],
                'none' => ['tone' => 'neutral', 'text' => match ($assess['leaning']) {
                    'good' => "Core Web Vitals look good $who: ".self::fewVisits($assess).'.',
                    'poor' => "Core Web Vitals look like they need work $who (".self::labels($work).'): '.self::fewVisits($assess).'.',
                    default => "Not enough data to judge Core Web Vitals $who: no visits measured ".self::labels($rated(['none'])).'.',
                }],
                default => ['tone' => 'poor', 'text' => "Core Web Vitals not passed yet for real visitors $who: ".self::labels($work).(count($work) === 1 ? ' needs' : ' need').' work.'],
            };
        }
        $moves = [];
        foreach (['lcp', 'inp', 'cls'] as $k) {
            $c = $metrics[$k]['change'];
            if ($c === null || abs($c) < 5) {
                continue;
            }
            $moves[] = ['k' => $k, 'c' => $c];
        }
        usort($moves, fn ($a, $b) => abs($b['c']) <=> abs($a['c']));
        foreach (array_slice($moves, 0, 2) as $mv) {
            $better = $mv['c'] < 0;
            $out[] = ['tone' => $better ? 'good' : 'poor', 'text' => Fmt::NAMES[$mv['k']].' '.($better ? 'improved' : 'got worse').' by '.round(abs($mv['c'])).'% on the month before, to '
                .Fmt::value($mv['k'], $metrics[$mv['k']]['p75']).' at the 75th percentile.'];
        }
        $views = (int) ($now['est_views'] ?? $now['views'] ?? 0);
        if ($views > 0) {
            $good = $metrics['lcp']['split']['n'] ? round($metrics['lcp']['split']['good']) : null;
            $out[] = ['tone' => 'neutral', 'text' => Fmt::pageViews($views).' measured'.($good !== null && $views > 1 ? ", $good% of them with a good LCP" : '').'.'];
        }
        if ($releases) {
            $worse = count(array_filter($releases, fn ($r) => $r['verdict'] === 'worse'));
            $out[] = ['tone' => $worse ? 'poor' : 'neutral', 'text' => count($releases).' release'.(count($releases) === 1 ? '' : 's').' this month'
                .($worse ? ", $worse of which made the site slower for visitors" : ', none made the site measurably slower').'.'];
        }
        $missed = 0;
        foreach ($lab as $r) {
            $missed += count(array_filter($r['budgets'], fn ($b) => $b['pass'] === false));
        }
        if ($missed) {
            $out[] = ['tone' => 'poor', 'text' => "$missed lab budget".($missed === 1 ? ' is' : 's are').' currently missed.'];
        }

        return $out;
    }
}
