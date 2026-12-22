<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\ApiToken;
use App\Models\Site;
use App\Support\A11y\Registry;
use App\Support\ApiError;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use App\Support\Notices;
use App\Support\Report;
use App\Support\ShapesFigures;
use App\Support\SiteFigures;
use App\Support\SiteHeadlines;
use App\Support\SiteSummaries;
use Closure;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * The read-only data API for other systems. ApiAccess has already checked the token; everything
 * here goes through site(), so a site the token can't read looks the same as one that isn't there.
 * Figures come from SiteFigures, the same as the MCP server's.
 */
class V1Controller extends Controller
{
    use ShapesFigures;

    /** Seconds an answer is reused for. */
    private const CACHE = 60;

    /** Most rows in a list. */
    private const LIMIT = 50;

    /** Raise when the shape of an answer changes, so none cached before an upgrade is served after it. */
    private const SHAPE = 1;

    private const FLAGS = JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_INVALID_UTF8_SUBSTITUTE;

    /** The token itself: what it can read and until when. A cheap call for "test the connection". */
    public function index(Request $request): JsonResponse
    {
        $this->input($request, []);
        $t = $this->token($request);

        return $this->json(['api' => 'v1', 'perfwatch_version' => config('perf.version'), 'token' => [
            'name' => $t->name, 'expires_at' => $t->expires_at?->utc()->toIso8601String(), 'rate_limit_per_minute' => $t->rate_limit,
            'all_sites' => $t->all_sites, 'sites' => $t->visibleSites()->count(), 'conversions' => $t->conversions,
        ]]);
    }

    public function openapi(Request $request)
    {
        $this->input($request, []);

        return response(file_get_contents(resource_path('api/v1.json')), headers: ['Content-Type' => 'application/json']);
    }

    /** Every site the token can read, on one page: a bird's-eye view. */
    public function sites(Request $request): JsonResponse
    {
        $in = $this->input($request, ['range' => $this->filterRules()['range']]);
        $sites = $this->token($request)->visibleSites()->orderBy('name')->orderBy('id')->get();

        return $this->answer($request, $sites->modelKeys(), $in, function () use ($sites, $in) {
            $f = $this->filters($in);
            $ch = ClickHouse::make();
            $now = SiteSummaries::current($ch, $sites, $f);
            $before = SiteSummaries::previous($ch, $sites, $f);
            $headlines = SiteHeadlines::for($ch, $sites);
            $notices = Notices::counts();

            // As for a single site: no figures from only a few page views, which could show what one visitor did.
            foreach ($now as $id => $row) {
                if ($row['views'] < Filters::SHARE_MIN_VIEWS) {
                    foreach (Metrics::METRICS as $m) {
                        $now[$id] = [$m => null, "{$m}_n" => 0, "{$m}_good" => 0, "{$m}_poor" => 0] + $now[$id];
                    }
                    unset($before[$id]);
                }
            }

            return self::scope($f) + ['sites' => $sites->map(fn (Site $s) => [
                'id' => $s->id, 'name' => $s->name, 'origin' => $s->origin,
                'views' => (int) $now[$s->id]['views'],
                'cwv_assessment' => self::assessment($now[$s->id]),
                'metrics' => collect(Metrics::CORE)->mapWithKeys(fn ($m) => [$m => self::metric($m, $now[$s->id], $before[$s->id] ?? [])])->all(),
                ...$headlines[$s->id],
                'open_notices' => $notices[$s->id] ?? 0,
                'dashboard_url' => route('site', $s),
            ])->all()];
        });
    }

    public function site(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, $this->filterRules());

        return $this->answer($request, $site->id, $in, function () use ($site, $in) {
            $f = $this->filters($in, $site);

            return ['too_few_views' => $f->tooFew] + SiteFigures::overview($site, $f, self::LIMIT)
                + SiteHeadlines::for(ClickHouse::make(), collect([$site]))[$site->id];
        });
    }

    public function metricDetail(Request $request, string $site, string $metric): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, $this->filterRules() + [
            'by' => ['sometimes', Rule::in([...array_keys(SiteFigures::BY), 'custom_dimension'])],
            'dimension' => ['required_if:by,custom_dimension', 'prohibited_unless:by,custom_dimension', 'string', 'regex:/^[a-z0-9_-]{1,32}$/D'],
        ]);
        $by = $in['by'] ?? null;
        $custom = $in['dimension'] ?? null;
        if (in_array($by, ['interaction_type', 'page_state'], true) && $metric !== 'inp') {
            throw ValidationException::withMessages(['by' => "$by only applies to inp."]);
        }

        return $this->answer($request, $site->id, $in + ['metric' => $metric], function () use ($site, $in, $metric, $by, $custom) {
            $f = $this->filters($in, $site);
            $m = self::metrics($site, $f);
            $breakdown = null;
            if ($by !== null) {
                $rows = SiteFigures::breakdown($site, $f, $metric, $by, SiteFigures::BY[$by] ?? '', $custom, self::LIMIT)['rows'];
                // A line for only a few page views could show what one visitor did.
                $kept = array_values(array_filter($rows, fn ($r) => $r['views'] >= Filters::SHARE_MIN_VIEWS));
                $breakdown = ['by' => $by, 'dimension' => $custom, 'rows' => $kept, 'rows_left_out' => count($rows) - count($kept)];
            }

            return ['site' => ['id' => $site->id, 'name' => $site->name], 'too_few_views' => $f->tooFew, ...self::scope($f), 'metric' => $metric,
                'summary' => self::metric($metric, $m->summary(), $m->previousSummary()),
                'trend' => array_map(fn ($r) => ['at' => strlen($r['t']) > 10 ? self::iso(substr($r['t'], 0, 16)) : $r['t'],
                    'views' => (int) $r['views']] + self::metric($metric, $r), $m->trend()),
                'breakdown' => $breakdown,
                'dashboard_url' => self::link($f, 'site.metric', [$site, $metric])];
        });
    }

    public function lab(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, ['page' => $this->text(500), 'device' => ['sometimes', Rule::in(['mobile', 'desktop'])]]);

        return $this->answer($request, $site->id, $in, fn () => SiteFigures::lab($site, $in['page'] ?? null, $in['device'] ?? null, self::LIMIT));
    }

    public function crux(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, ['device' => ['sometimes', Rule::in(['mobile', 'desktop'])]]);

        return $this->answer($request, $site->id, $in, fn () => SiteFigures::crux($site, $in['device'] ?? null, self::LIMIT));
    }

    public function uptime(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, []);

        // The same fields whether or not checks have ever run.
        return $this->answer($request, $site->id, $in, fn () => SiteFigures::uptime($site, self::LIMIT) + [
            'state' => 'off', 'since' => null, 'last_check' => null, 'last_error' => null, 'interval_minutes' => (int) $site->uptime_interval,
            'availability_pct' => ['24h' => null, '7d' => null, '30d' => null], 'median_response_ms_24h' => null, 'outages_30d_total' => 0, 'outages_30d' => [],
        ]);
    }

    public function accessibility(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, ['standard' => ['sometimes', Rule::in(array_keys(Registry::targets()))],
            'include_review' => ['sometimes', Rule::in(['0', '1'])]]);

        return $this->answer($request, $site->id, $in,
            // The same fields whether or not a scan has ever finished.
            fn () => SiteFigures::accessibility($site, $in['standard'] ?? null, ($in['include_review'] ?? '0') === '1', 2 * self::LIMIT) + [
                'running_scan' => null, 'scan' => null, 'showing' => $in['standard'] ?? Registry::siteTarget($site), 'grade' => null, 'score' => null, 'counts' => null,
                'coverage' => null, 'path_to_A' => [], 'all_grades' => null, 'laws' => [], 'questions_left_for_a_person' => null, 'not_on_pages_scanned' => [],
                'failing_criteria' => [], 'issues' => [], 'issues_total' => 0, 'csv_url' => null,
            ]);
    }

    public function releases(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, ['kind' => ['sometimes', Rule::in(['release', 'note', 'all'])]]);

        return $this->answer($request, $site->id, $in, function () use ($site, $in) {
            $data = SiteFigures::releases($site, new Filters, $in['kind'] ?? 'release', self::LIMIT);
            // Who released or signed off is a colleague's name: nothing another system needs.
            foreach ($data['markers'] as &$m) {
                unset($m['by']);
                $m['signed_off_at'] = $m['signed_off']['at'] ?? null;
                unset($m['signed_off']);
            }

            return $data;
        });
    }

    public function notices(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, []);

        return $this->answer($request, $site->id, $in, fn () => ['site' => ['id' => $site->id, 'name' => $site->name],
            'notices' => SiteFigures::notices($site, self::LIMIT), 'dashboard_url' => route('site', $site)]);
    }

    /** Conversions and what they were worth. Business figures, so the token needs its own permission. */
    public function conversions(Request $request, string $site)
    {
        $site = $this->findSite($request, $site);
        if (! $this->token($request)->conversions) {
            return ApiError::make(403, 'conversions_not_allowed', 'This token may not read conversions. An admin can allow it in PerfWatch.');
        }
        $in = $this->input($request, $this->filterRules());

        return $this->answer($request, $site->id, $in, function () use ($site, $in) {
            $f = $this->filters($in, $site);
            $s = self::metrics($site, $f)->conversionSummary();

            return ['site' => ['id' => $site->id, 'name' => $site->name], 'too_few_views' => $f->tooFew, ...self::scope($f),
                'enabled' => (bool) $site->conversions_enabled, 'visits' => $s['sessions'], 'converted_visits' => $s['conversions'],
                'conversion_rate_pct' => self::pct($s['conversions'], $s['sessions']),
                'values' => array_map(fn ($v) => ['currency' => self::clip($v['currency']) ?: null, 'value' => round($v['value'], 2), 'conversions' => $v['conversions']], $s['values']),
                'names' => array_map(fn ($n) => ['name' => self::clip($n['name']), 'count' => (int) $n['n']], $f->tooFew ? [] : $s['names']),
                'dashboard_url' => self::link($f, 'site.conversions', [$site])];
        });
    }

    /** The months a report can be read for, newest first. */
    public function reports(Request $request, string $site): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $this->input($request, []);
        $months = Report::months($site, 24);

        return $this->json(['site' => ['id' => $site->id, 'name' => $site->name],
            'months' => array_map(fn ($m, $label) => ['month' => $m, 'label' => $label, 'dashboard_url' => SiteFigures::reportUrl($site, $m)], array_keys($months), $months)]);
    }

    public function report(Request $request, string $site, string $month): JsonResponse
    {
        $site = $this->findSite($request, $site);
        $in = $this->input($request, []);
        abort_unless(isset(Report::months($site, 24)[$month]), 404);

        return $this->answer($request, $site->id, $in + ['month' => $month], fn () => SiteFigures::report($site, $month, self::LIMIT));
    }

    // ----- Input ---------------------------------------------------------

    private function token(Request $request): ApiToken
    {
        return $request->attributes->get('api_token') ?? abort(401);
    }

    private function findSite(Request $request, string $id): Site
    {
        return $this->token($request)->visibleSites()->whereKey((int) $id)->first() ?? abort(404);
    }

    /**
     * The query string, checked. A parameter that isn't known is an error rather than ignored:
     * a misspelt filter would otherwise return figures for the whole site as if they were filtered.
     */
    private function input(Request $request, array $rules): array
    {
        $query = $request->query();
        $unknown = array_diff(array_keys($query), array_keys($rules));
        if ($unknown) {
            throw ValidationException::withMessages(['parameters' => 'Unknown parameter. This address accepts: '.(implode(', ', array_keys($rules)) ?: 'none').'.']);
        }
        $in = Validator::make($query, $rules)->validate();
        ksort($in);

        return $in;
    }

    private function text(int $max): array
    {
        return ['sometimes', 'bail', 'string', "max:$max", function ($field, $value, $fail) {
            if (! mb_check_encoding($value, 'UTF-8') || preg_match('/[\x00-\x1F\x7F]/', $value)) {
                $fail("The $field field has characters that are not allowed.");
            }
        }];
    }

    private function filterRules(): array
    {
        return [
            'range' => ['sometimes', 'prohibits:from,to', Rule::in(array_keys(Filters::RANGES))],
            // Not "sometimes": that would skip the check that both are there, and quietly use the default period.
            'from' => ['bail', 'required_with:to', 'date_format:Y-m-d,Y-m-d\TH:i', 'before:now'],
            'to' => ['bail', 'required_with:from', 'date_format:Y-m-d,Y-m-d\TH:i', 'after:from', function ($field, $value, $fail) {
                $from = request()->query('from');
                if (is_string($from) && strtotime("$value UTC") - (int) strtotime("$from UTC") > 90 * 86400) {
                    $fail('The period can be at most 90 days.');
                }
            }],
            'device' => ['sometimes', Rule::in(['mobile', 'desktop', 'tablet'])],
            'page_type' => $this->text(100),
            'browser' => $this->text(100),
            'country' => ['sometimes', 'bail', 'string', 'regex:/^[A-Z]{2}$/D'],
            'connection' => $this->text(20),
            'navigation' => $this->text(30),
            'release' => $this->text(100),
            'page' => $this->text(500),
        ];
    }

    /** Filters from checked input, read the way the dashboard reads its own links so the figures match. */
    private function filters(array $in, ?Site $site = null): Filters
    {
        $query = array_intersect_key($in, ['range' => 1, 'from' => 1, 'to' => 1]);
        foreach (self::FILTERS as $name => $key) {
            if (isset($in[$name])) {
                $query[$key] = $in[$name];
            }
        }
        $f = Filters::fromRequest(Request::create('/', 'GET', $query));
        // As on a share link: nothing is shown for only a few page views, whether a filter, a short period or a quiet site left so few.
        if ($site) {
            $f->hideFew(self::metrics($site, $f)->views());
        }

        return $f;
    }

    // ----- Output --------------------------------------------------------

    /**
     * Links in an answer start with the address it was asked at, which the caller picks (the Host header),
     * so that's part of the key: a made-up one must never reach anybody else.
     *
     * @param  int|array<int>  $sites  what the answer is about, so tokens for different sites never share one
     */
    private function answer(Request $request, int|array $sites, array $in, Closure $build): JsonResponse
    {
        $key = 'api:v1:'.hash('sha256', json_encode([self::SHAPE, $request->root(), $request->route()->getName(), $sites, $in], JSON_THROW_ON_ERROR));
        [$at, $data] = Cache::remember($key, self::CACHE, fn () => [now()->utc()->toIso8601String(), $build()]);

        return $this->json($data, $at);
    }

    private function json(array $data, ?string $at = null): JsonResponse
    {
        return response()->json(['data' => $data, 'meta' => ['generated_at' => $at ?? now()->utc()->toIso8601String()]], options: self::FLAGS);
    }
}
