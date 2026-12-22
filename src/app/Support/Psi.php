<?php

namespace App\Support;

use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/**
 * Google PageSpeed Insights: Lighthouse run on Google's servers, as a second
 * opinion next to PerfWatch's own lab tests. Uses the same API key as CrUX.
 */
class Psi
{
    public const API = 'PageSpeed Insights API';

    public const ENDPOINT = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';

    private const REQUEST_CACHE = 'perf:psi_requested';

    /** Errors that mean the key itself was refused, rather than the test request. */
    private const KEY_REASONS = [
        'API_KEY_INVALID', 'API_KEY_SERVICE_BLOCKED', 'SERVICE_DISABLED', 'API_KEY_HTTP_REFERRER_BLOCKED',
        'API_KEY_IP_ADDRESS_BLOCKED', 'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED',
    ];

    /**
     * Check a key can call PSI without running a real (slow) test: ask for an
     * invalid URL. Google checks the key first, so a plain "bad URL" error means
     * the key is fine. Returns null when it works, or what's wrong.
     */
    public static function check(string $key): ?string
    {
        try {
            $response = Http::withHeaders(Crux::keyHeader($key))->timeout(20)->get(self::ENDPOINT, ['url' => 'not-a-url']);
        } catch (\Throwable $e) {
            return "Couldn't reach the PageSpeed Insights API: ".$e->getMessage();
        }

        if ($response->successful()) {
            return null;
        }

        $error = $response->json('error') ?? [];
        $reasons = array_column($error['details'] ?? [], 'reason');
        if ($response->status() === 400 && ! array_intersect($reasons, self::KEY_REASONS)) {
            return null;
        }

        return Crux::explain($error, $response->status(), self::API);
    }

    /** Ask the scheduler to run PSI within a minute for a site ("Run tests now"). */
    public static function requestRun(int $siteId): void
    {
        $pending = Cache::get(self::REQUEST_CACHE, []);
        $pending[] = $siteId;
        Cache::put(self::REQUEST_CACHE, array_values(array_unique($pending)), now()->addHour());
    }

    /** Site ids requested since the last call. */
    public static function takeRequested(): array
    {
        return array_map('intval', Cache::pull(self::REQUEST_CACHE, []));
    }

    /**
     * How PSI has been doing for these sites: tests and failures in the last 7 days,
     * the most common error among them, and when a test last worked (at any time).
     *
     * @param  list<int>  $siteIds
     * @return array{total: int, failed: int, error: string, lastSuccess: ?int}
     */
    public static function health(array $siteIds): array
    {
        $r = $siteIds ? ClickHouse::make()->select("
            SELECT countIf(recent) AS total, countIf(recent AND error != '') AS failed,
                topKIf(1)(error, recent AND error != '')[1] AS common,
                toUnixTimestamp(maxIf(run_at, error = '')) AS last_success
            FROM (SELECT error, run_at, run_at >= now() - INTERVAL 7 DAY AS recent
                FROM lab_runs WHERE source = 'psi' AND site_id IN ({sites:Array(UInt32)}))
        ", ['sites' => '['.implode(',', array_map('intval', $siteIds)).']'])[0] ?? [] : [];

        return [
            'total' => (int) ($r['total'] ?? 0),
            'failed' => (int) ($r['failed'] ?? 0),
            'error' => (string) ($r['common'] ?? ''),
            'lastSuccess' => ((int) ($r['last_success'] ?? 0)) ?: null,
        ];
    }

    /** Turn a PSI response into a lab_runs row, matching what the lab worker writes. */
    public static function toRow(int $siteId, string $url, string $device, ?array $lhr, string $error = ''): array
    {
        $a = $lhr['audits'] ?? [];
        $num = fn ($id) => is_numeric($a[$id]['numericValue'] ?? null) ? (float) $a[$id]['numericValue'] : null;
        $score = $lhr['categories']['performance']['score'] ?? null;
        $a11y = $lhr['categories']['accessibility']['score'] ?? null;
        $lcpEl = $a['largest-contentful-paint-element']['details']['items'][0]['items'][0]['node']['selector'] ?? null;
        if ($lcpEl === null) {
            foreach ($a['lcp-breakdown-insight']['details']['items'] ?? [] as $item) {
                if (($item['type'] ?? null) === 'node') {
                    $lcpEl = $item['selector'] ?? null;
                    break;
                }
            }
        }
        $requests = count($a['network-requests']['details']['items'] ?? []);

        return [
            'site_id' => $siteId,
            'run_at' => gmdate('Y-m-d H:i:s'),
            'url' => $url,
            'path' => parse_url($url, PHP_URL_PATH) ?: '/',
            'device' => $device,
            'runs' => 1,
            'score' => is_numeric($score) ? round($score * 100) : null,
            'a11y_score' => is_numeric($a11y) ? round($a11y * 100) : null,
            'fcp' => $num('first-contentful-paint'),
            'lcp' => $num('largest-contentful-paint'),
            'cls' => $num('cumulative-layout-shift'),
            'tbt' => $num('total-blocking-time'),
            'ttfb' => $num('server-response-time'),
            'speed_index' => $num('speed-index'),
            'page_bytes' => $num('total-byte-weight') !== null ? (int) round($num('total-byte-weight')) : null,
            'requests' => $requests ?: null,
            'weight_by_type' => $lhr && empty($lhr['runtimeError']) ? json_encode(self::weightByType($lhr)) : '',
            'lcp_element' => mb_substr((string) $lcpEl, 0, 300),
            'opportunities' => json_encode($lhr ? self::opportunities($lhr) : [], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            'a11y_issues' => json_encode($lhr ? self::a11yIssues($lhr) : [], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE),
            'error' => mb_substr($error ?: (string) ($lhr['runtimeError']['message'] ?? ''), 0, 1000),
            'source' => 'psi',
        ];
    }

    /** Transferred bytes per resource type (same groups as the lab worker's weightByType). */
    public static function weightByType(array $lhr): array
    {
        $group = ['Document' => 'html', 'Script' => 'js', 'Stylesheet' => 'css', 'Image' => 'img', 'Font' => 'font', 'Media' => 'media'];
        $out = ['html' => 0, 'js' => 0, 'css' => 0, 'img' => 0, 'font' => 0, 'media' => 0, 'other' => 0];
        foreach ($lhr['audits']['network-requests']['details']['items'] ?? [] as $r) {
            $out[$group[$r['resourceType'] ?? ''] ?? 'other'] += (int) round((float) ($r['transferSize'] ?? 0));
        }

        return $out;
    }

    /** Failed accessibility checks with how many elements each affects (same rules as the lab worker). */
    public static function a11yIssues(array $lhr): array
    {
        $out = [];
        foreach ($lhr['categories']['accessibility']['auditRefs'] ?? [] as $ref) {
            $a = $lhr['audits'][$ref['id']] ?? null;
            if (! $a || ($a['score'] ?? null) !== 0 || empty($ref['weight'])) {
                continue;
            }
            $out[] = ['id' => $a['id'] ?? $ref['id'], 'title' => $a['title'] ?? $ref['id'], 'count' => count($a['details']['items'] ?? []), 'weight' => $ref['weight']];
        }
        usort($out, fn ($x, $y) => [$y['weight'], $y['count']] <=> [$x['weight'], $x['count']]);

        return array_map(fn ($o) => array_diff_key($o, ['weight' => 1]), array_slice($out, 0, 12));
    }

    /** Failed performance audits with the time they could save (same rules as the lab worker). */
    private static function opportunities(array $lhr): array
    {
        $out = [];
        foreach ($lhr['categories']['performance']['auditRefs'] ?? [] as $ref) {
            $a = $lhr['audits'][$ref['id']] ?? null;
            if (! $a || ! isset($a['score']) || $a['score'] >= 0.9 || in_array($a['scoreDisplayMode'] ?? '', ['informative', 'manual'], true)) {
                continue;
            }
            if (in_array($ref['group'] ?? '', ['metrics', 'diagnostics'], true) || ($ref['weight'] ?? 0) > 0) {
                continue;
            }
            $ms = $a['details']['overallSavingsMs'] ?? null;
            if ($ms === null) {
                $savings = array_filter($a['metricSavings'] ?? [], fn ($v, $k) => $k !== 'CLS' && is_numeric($v), ARRAY_FILTER_USE_BOTH);
                $ms = $savings ? max(0, ...array_values($savings)) : 0;
            }
            $out[] = ['id' => $a['id'] ?? $ref['id'], 'title' => $a['title'] ?? $ref['id'], 'ms' => (int) round($ms)];
        }
        usort($out, fn ($x, $y) => $y['ms'] <=> $x['ms']);

        return array_slice($out, 0, 8);
    }
}
