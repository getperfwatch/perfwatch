<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Concerns\SiteShell;
use App\Support\Crux;
use App\Support\Fmt;
use App\Models\Notice;
use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\LabTasks;
use App\Support\LabCompetitors;
use App\Support\LabThrottling;
use App\Support\Filters;
use App\Support\HeatCompare;
use App\Support\HeatReport;
use App\Support\HeatShots;
use App\Support\Metrics;
use App\Support\Psi;
use App\Support\SiteData;
use App\Support\SystemStatus;
use App\Support\Uptime;
use App\Support\Notices;
use Illuminate\Http\Request;
use Inertia\Inertia;
use Throwable;

/** The per-site dashboard: overview, one page per metric, pages, third parties, lab, CrUX, install. */
class DashboardController extends Controller
{
    use SiteShell;

    public const METRIC_PAGES = ['lcp', 'inp', 'cls', 'fcp', 'ttfb'];

    public function index()
    {
        $sites = Site::visibleTo(auth()->user())->orderBy('name')->get();
        if ($sites->count() === 1) {
            return redirect()->route('site', $sites->first());
        }

        $summaries = [];
        $error = null;
        try {
            $ch = ClickHouse::make();
            $f = new Filters;
            foreach ($sites as $site) {
                $summaries[$site->id] = (new Metrics($ch, $site, $f))->summary();
            }
        } catch (Throwable $e) {
            $error = $e->getMessage();
        }

        $notices = Notices::counts();

        return Inertia::render('Sites', [
            'sites' => $sites->map(fn ($s) => ['id' => $s->id, 'name' => $s->name, 'origin' => $s->origin,
                'href' => route('site', $s, false), 'installHref' => route('site.install', $s, false), 'summary' => $summaries[$s->id] ?? null, 'notices' => $notices[$s->id] ?? 0])->values(),
            'error' => $error,
            'createUrl' => auth()->user()->isAdmin() ? route('site.create', [], false) : null,
            'thresholds' => config('perf.thresholds'),
        ]);
    }

    public function overview(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'overview');

        // A site that has never had a page view gets the setup screen, not a dashboard of dashes.
        if (! $common['hasData']) {
            $base = rtrim(config('app.url'), '/');

            return Inertia::render('Overview', $this->shell($f, $common) + ['setup' => [
                'status' => $m->installStatus(),
                'statusUrl' => route('site.install.status', $site, false),
                'snippet' => $site->snippet($base),
                'src' => $base.'/rum.js?key='.$site->public_key,
                'host' => $site->host(),
            ]]);
        }

        $data = SiteData::overview($site, $f, $m, notices: auth()->check());

        return Inertia::render('Overview', $this->shell($f, $common) + [
            'targets' => $data['targets'],
            'summary' => $data['summary'],
            'previous' => $data['previous'],
            'trend' => $m->trend(),
            'previousTrend' => $m->previousTrend(),
            'heatmap' => $m->heatmap(),
            'pageTypes' => $m->pageTypes(),
            'countries' => $m->countries(),
            'insights' => $data['insights'],
            'notices' => $data['notices']->map(fn (Notice $n) => $n->props($site))->values(),
            'accessibility' => \App\Support\A11y\Scans::headline($site),
            // Install problems, for people who can fix them (not share links).
            'setupChecks' => auth()->check() ? \App\Support\SetupChecks::for($site) : [],
        ]);
    }

    public function metric(Request $request, Site $site, string $metric)
    {
        abort_unless(in_array($metric, self::METRIC_PAGES, true), 404);
        [$f, $m, $common] = $this->setup($request, $site, $metric);

        $splits = SiteData::splits($m, $metric);
        $data = SiteData::diagnosis($m, $metric);

        return Inertia::render('Metric', $this->shell($f, $common) + $data + [
            'metric' => $metric,
            'about' => Fmt::ABOUT[$metric],
            'summary' => $m->summary(),
            'previous' => $m->previousSummary(),
            'trend' => $m->trend(),
            'previousTrend' => $m->previousTrend(),
            'histogram' => $m->histogram($metric),
            'splits' => array_values($splits),
        ]);
    }

    public function pages(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'pages');

        $pages = $m->pages();
        $slower = [];
        if (auth()->check()) {
            foreach (Notice::open()->where('site_id', $site->id)->where('kind', 'page_slower')->orderBy('first_seen_at')->get() as $n) {
                $slower[$n->data['path'] ?? ''][] = ['metric' => $n->data['metric'] ?? null, 'title' => $n->title, 'since' => $n->first_seen_at->diffForHumans()];
            }
        }

        return Inertia::render('Pages', $this->shell($f, $common) + [
            'pages' => $pages,
            'previous' => (object) $m->pagesPrevious(array_slice(array_column($pages, 'path'), 0, 200)),
            'slower' => (object) $slower,
        ]);
    }

    public function thirdParties(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'third');

        return Inertia::render('ThirdParties', $this->shell($f, $common) + ['scripts' => $m->scriptHosts(50)]);
    }

    /** How often pages come from the CDN or the server's page cache, and what a miss costs. */
    public function cache(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'cache');

        return Inertia::render('Cache', $this->shell($f, $common) + [
            'summary' => $m->cacheSummary(),
            'trend' => $m->cacheTrend(),
            'types' => $m->cacheByType(),
            'misses' => $m->cacheMisses(),
        ]);
    }

    /** Whether the site answers: availability, response time and outages from the uptime checks. */
    /** The timings and dimensions the site sends itself (PerfWatch.timing, performance.measure('pw:...'), PerfWatch.dimension). */
    public function custom(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'custom');

        $timings = $m->customTimings();
        $dimensions = $m->customDimensions();
        $names = array_column($timings, 'name');
        $timing = BeaconRow::customName($request->query('timing', ''), 40, true);
        if (! in_array($timing, $names, true)) {
            $timing = $names[0] ?? '';
        }
        $keys = array_column($dimensions, 'key');
        $by = BeaconRow::customName($request->query('by', ''), 32, false);
        if (! in_array($by, $keys, true)) {
            $by = $keys[0] ?? '';
        }

        return Inertia::render('Custom', $this->shell($f, $common) + [
            'timings' => $timings,
            'dimensions' => $dimensions,
            'timing' => $timing,
            'by' => $by,
            'trend' => $timing !== '' ? $m->customTimingTrend($timing) : [],
            'breakdown' => $timing !== '' && $by !== '' ? $m->customTimingBy($timing, $by) : [],
        ]);
    }

    public function uptime(Request $request, Site $site)
    {
        [$f, , $common] = $this->setup($request, $site, 'uptime', options: false);
        $window = array_key_exists((string) $request->query('window'), Uptime::WINDOWS) ? (string) $request->query('window') : '7d';
        $report = null;
        $error = null;
        if ($site->uptime_enabled || $site->uptime_checked_at) {
            try {
                $report = Uptime::report($site, $window);
            } catch (Throwable $e) {
                report($e);
                $error = 'Uptime history is unavailable right now (ClickHouse didn’t answer).';
            }
        }

        return Inertia::render('Uptime', $this->shell($f, $common) + [
            'enabled' => (bool) $site->uptime_enabled,
            'url' => Uptime::url($site),
            'interval' => (int) $site->uptime_interval,
            'state' => $site->uptime_state,
            'since' => $site->uptime_changed_at?->toIso8601String(),
            'lastCheck' => $site->uptime_checked_at?->diffForHumans(),
            'lastError' => $site->uptime_error,
            'cert' => $site->cert_expires_at ? [
                'expires' => $site->cert_expires_at->utc()->format('j M Y'),
                'days' => \App\Support\Certificate::daysLeft($site->cert_expires_at, now()),
                'issuer' => $site->cert_issuer,
            ] : null,
            'window' => $window,
            'windows' => collect(Uptime::WINDOWS)->map(fn ($w) => $w[2]),
            'report' => $report,
            'error' => $error,
            'settingsUrl' => auth()->user()?->isAdmin() ? route('site.settings', $site, false).'#s-uptime' : null,
        ]);
    }

    /** Conversion rate against how fast the landing page was. */
    public function conversions(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'conversions');
        $summary = $m->conversionSummary();
        $has = $summary['sessions'] > 0;

        return Inertia::render('Conversions', $this->shell($f, $common) + [
            'enabled' => (bool) $site->conversions_enabled,
            'summary' => $summary,
            'byRating' => $has ? (object) $m->conversionByRating() : (object) [],
            'buckets' => $has ? collect(['lcp', 'inp', 'cls', 'ttfb'])->mapWithKeys(fn ($x) => [$x => $m->conversionBuckets($x)]) : (object) [],
            'types' => $has ? $m->conversionByType() : [],
            'settingsUrl' => auth()->user()?->isAdmin() ? route('site.settings', $site, false) : null,
        ]);
    }

    /** JavaScript errors, failed requests and browser reports from real visitors, grouped. */
    public function errors(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'errors');
        $groups = $m->errorGroups('', 150);
        $latest = $common['deploys']->where('kind', '!=', 'note')->last();
        $since = $latest ? $latest->deployed_at->getTimestamp() : null;

        return Inertia::render('Errors', $this->shell($f, $common) + [
            'summary' => $m->errorSummary(),
            'trend' => $m->errorTrend(),
            'groups' => array_map(fn ($g) => $g + ['new' => $since !== null && $g['first_ts'] !== null && $g['first_ts'] >= $since], $groups),
            'latestRelease' => $latest ? ['release' => $latest->release, 't' => $latest->deployed_at->utc()->format('Y-m-d H:i')] : null,
            'fonts' => $m->fontTimings(),
            'consoleEnabled' => (bool) $site->capture_console,
            'settingsUrl' => auth()->user()?->isAdmin() ? route('site.settings', $site, false) : null,
        ]);
    }

    /**
     * Clicks & scrolling, for sites that turned it on. Signed-in people only: it's
     * a record of what visitors did, so client share links don't get it.
     */
    public function clicks(Request $request, Site $site)
    {
        [$f, , $common] = $this->setup($request, $site, 'clicks', options: false);
        $ignored = HeatReport::dropUnusable($f);
        $heat = new HeatReport(ClickHouse::make(), $site, $f);
        // Nothing is read while it's off, so an old link doesn't show what the site stopped collecting.
        $on = (bool) $site->heatmaps_enabled;
        $common['options'] = $on ? $heat->filterOptions() : [];
        $summary = $on ? $heat->summary() : null;
        $enough = $on && $summary['views'] >= HeatReport::MIN_VIEWS;
        $shots = new HeatShots(ClickHouse::make(), $site);
        $names = $enough ? $shots->names() : [];
        $named = fn (array $rows) => array_map(fn ($r) => $r + ['name' => $names[$r['template']][$r['selector']] ?? ''], $rows);
        $vs = $enough ? HeatCompare::build(ClickHouse::make(), $site, $f, $heat, $summary, (string) $request->query('vs', '')) : null;

        return Inertia::render('Clicks', $this->shell($f, $common) + [
            'enabled' => $on,
            'ignoredFilters' => $ignored,
            'sample' => (float) $site->heatmap_sample,
            'days' => ['from' => $heat->from, 'to' => $heat->to],
            'minViews' => HeatReport::MIN_VIEWS,
            'summary' => $summary,
            'elements' => $named($enough ? $heat->elements(places: $shots->places()) : []),
            'rage' => $named($enough ? $heat->trouble('rage') : []),
            'dead' => $named($enough ? $heat->trouble('dead') : []),
            'heatmap' => $enough ? $this->heatmap($site, $f, $heat, $shots) : null,
            'scroll' => $enough ? $heat->scroll() : null,
            'compareOptions' => $enough ? HeatCompare::options($f, $common['options']['release'] ?? []) : [],
            'compare' => isset($vs['elements']) ? ['elements' => $named($vs['elements'])] + $vs : $vs,
            'settingsUrl' => auth()->user()?->isAdmin() ? route('site.settings', $site, false) : null,
        ]);
    }

    /** One page type's clicks, or one page's when filtered to it, over a picture; null when there are no page views. */
    private function heatmap(Site $site, Filters $f, HeatReport $heat, HeatShots $shots): ?array
    {
        $tries = $shots->tries();
        $pick = $heat->busiest(array_filter($tries, fn ($t) => (int) $t['good'] > 0));
        if ($pick === null) {
            return null;
        }
        ['type' => $type, 'device' => $device] = $pick;
        $narrow = clone $f;
        $narrow->active = ['type' => $type, 'device' => $device] + $f->active;
        $path = $f->active['path'] ?? null;
        // Until a single page has a picture of its own, its clicks go on its type's example.
        $shot = ($path !== null ? $shots->latest($type, $device, $path) : null) ?? $shots->latest($type, $device);
        $try = ($path !== null ? $shots->tries($path) : $tries)[HeatShots::key($type, $device)] ?? null;
        $sample = HeatShots::pretend($site);

        return $pick + [
            'page' => $path,
            // A made-up site: its picture came with it and can't be retaken.
            'sample' => $sample,
            'shot' => $shot ? [
                'url' => route('heat.shot', [$site, $shot['shot_id']], false), 'path' => $shot['path'], 'takenAt' => (int) $shot['taken'],
                'width' => (int) $shot['width'], 'height' => (int) $shot['height'], 'pageHeight' => (int) $shot['page_height'],
            ] : null,
            // Only when the newest try is the one that failed.
            'error' => ! $sample && $try && $try['why'] !== '' ? ['at' => (int) $try['taken'], 'path' => $try['page'], 'message' => HeatShots::reason($try['why'])] : null,
            'pending' => ! $sample && $shots->pending($type, $device, $try['id'] ?? null, $path),
            'pages' => $shots->pages($type, $device),
            'chosen' => $try && (int) $try['picked'] === HeatShots::EXAMPLE ? $try['page'] : null,
            'retakeUrl' => auth()->check() && ! $sample ? route('heat.shot.store', $site, false) : null,
            'squarePx' => HeatReport::POINT_PX,
        ] + ($shot ? (new HeatReport(ClickHouse::make(), $site, $narrow))->onPicture($shot) : []);
    }

    public function lab(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'lab', options: false);
        $mins = $site->lab_interval_minutes;

        return Inertia::render('Lab', $this->shell($f, $common) + [
            'lab' => array_map(fn ($r) => $r + [
                'debugUrl' => ($r['run_id'] ?? '') !== '' ? route('site.lab.debug', [$site, $r['run_id']], false) : null,
            ], SiteData::lab($site, $m)),
            'scores' => (object) $m->labScores(90),
            'weights' => (object) $m->labWeights(90),
            // Releases over the whole history shown, not just the dashboard range.
            'labDeploys' => $site->deploys()->where('deployed_at', '>=', now()->subDays(90))->orderBy('deployed_at')->get(['release', 'kind', 'deployed_at'])
                ->map(fn ($d) => ['t' => $d->deployed_at->utc()->format('Y-m-d H:i'), 'release' => $d->release, 'kind' => $d->kind]),
            'interval' => $mins >= 60 ? ($mins / 60).' hours' : $mins.' minutes',
            'psiEnabled' => (bool) $site->psi_enabled,
            'psiHealth' => $site->psi_enabled ? self::psiHealth($site) : null,
            'throttling' => LabThrottling::current(),
            // Pages added from real traffic (Site settings), by URL, so the cards can say why they're there.
            'labPicks' => (object) collect((int) $site->lab_auto > 0 ? ($site->lab_auto_urls ?? []) : [])
                ->filter(fn ($p) => isset($p['url'], $p['type']) && ! in_array($p['url'], $site->lab_urls ?? [], true))
                ->mapWithKeys(fn ($p) => [$p['url'] => ['type' => $p['type'], 'views' => (int) ($p['views'] ?? 0)]])->all(),
            'runUrl' => auth()->check() ? route('site.lab.run', $site, false) : null,
            'competitorLab' => LabCompetitors::compare($site, ClickHouse::make()),
        ]);
    }

    /** PSI's failures over the last 7 days for the Lab page, or null when there's nothing to say. */
    private static function psiHealth(Site $site): ?array
    {
        $h = Psi::health([$site->id]);
        if (! $h['failed'] && ($h['total'] || ! $h['lastSuccess'])) {
            return null;
        }

        return ['lastSuccess' => $h['lastSuccess'] ? SystemStatus::ago(max(0, time() - $h['lastSuccess'])) : null] + $h;
    }

    /** One lab run's timeline: filmstrip, screenshot, waterfall, fonts and console. */
    public function labRun(Request $request, Site $site, string $run)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'lab', options: false);
        $r = $m->labRun($run) ?? abort(404);

        return Inertia::render('LabRun', $this->shell($f, $common) + [
            'run' => $r,
            'others' => array_map(fn ($o) => $o + ['href' => route('site.lab.debug', [$site, $o['run_id']], false)],
                $m->labRunsWithTimeline($r['url'], $r['device'])),
            'reportUrl' => $r['has_report'] ? route('site.lab.report', [$site, $run], false) : null,
            'currentUrl' => route('site.lab.debug', [$site, $run], false),
        ]);
    }

    /** The full Lighthouse report for a run, to open in Lighthouse's own viewer. */
    public function labReport(Site $site, string $run)
    {
        $m = new Metrics(ClickHouse::make(), $site, new Filters);
        $json = $m->labReport($run) ?? abort(404);
        $meta = $m->labRun($run);
        $name = 'lighthouse-'.trim(preg_replace('/[^a-z0-9]+/', '-', strtolower(($meta['path'] ?? 'page').'-'.($meta['device'] ?? ''))), '-')
            .'-'.str_replace([' ', ':'], ['-', ''], $meta['run_at'] ?? 'run').'.json';

        return response($json, 200, [
            'Content-Type' => 'application/json',
            'Content-Disposition' => 'attachment; filename="'.$name.'"',
        ]);
    }

    public function crux(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'crux', options: false);
        $device = ($f->active['device'] ?? 'mobile') === 'desktop' ? 'desktop' : 'mobile';
        $crux = $m->cruxLatest();
        $source = Crux::sourceFor($site);
        $last = $source && ! $crux ? Crux::lastPull($site->id) : null;

        return Inertia::render('Crux', $this->shell($f, $common) + [
            'crux' => $crux,
            'history' => $m->cruxHistory($device),
            'device' => $device,
            'origin' => $site->origin,
            'hasKey' => (bool) $source,
            'lastPull' => $last ? $last + ['ago' => \Illuminate\Support\Carbon::parse($last['at'])->diffForHumans()] : null,
            'pullUrl' => $source && auth()->user()?->isAdmin() ? route('settings.crux.pull', [], false) : null,
        ]);
    }

    public function install(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'install', options: false);
        $base = rtrim(config('app.url'), '/');
        $status = $m->installStatus();

        return Inertia::render('Install', $this->shell($f, $common) + [
            'status' => $status + ['ago' => ! empty($status['last_seen']) && ($status['views_24h'] ?? 0)
                ? \Illuminate\Support\Carbon::parse($status['last_seen'], 'UTC')->diffForHumans() : null],
            'statusUrl' => route('site.install.status', $site, false),
            'snippet' => $site->snippet($base),
            'src' => $base.'/rum.js?key='.$site->public_key,
            'base' => $base,
            'host' => $site->host(),
            'appHost' => parse_url($base, PHP_URL_HOST),
            'samplePct' => round($site->sample_rate * 100),
            // The deploy token is a secret: only admins see the pipeline command.
            'deployToken' => $request->user()->isAdmin() ? $site->deploy_token : null,
        ]);
    }

    /** Polled by the install page to show "receiving data". */
    public function installStatus(Site $site)
    {
        return response()->json((new Metrics(ClickHouse::make(), $site, new Filters))->installStatus());
    }

    public function runLab(Site $site)
    {
        $count = LabTasks::runNow($site);

        return back()->with('status', "Queued $count lab tests".($site->psi_enabled ? ' and Google PageSpeed Insights' : '').'. Results appear here in a few minutes.');
    }

}
