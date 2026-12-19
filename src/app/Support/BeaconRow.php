<?php

namespace App\Support;

/**
 * Turns a raw rum.js beacon into a pageviews row. Pure PHP with no framework
 * calls, so it can be tested on its own.
 */
class BeaconRow
{
    /**
     * @param  array  $b  decoded beacon
     * @param  array  $site  ['id' => int, 'host' => 'example.com', 'templates' => [['name', 'pattern'], ...],
     *                       'keep_params' => ['utm_*', ...], 'conversions' => bool]
     * @return array|null  null when the beacon is not for this site
     */
    public static function build(array $b, array $site, string $country, string $userAgent, ?int $nowMs = null): ?array
    {
        $parts = parse_url((string) $b['url']);
        $host = $parts['host'] ?? '';
        // Drop beacons from hosts that are not this site's live one (staging copies, translators, scrapers).
        if (Hosts::leftOut($host, $site) !== null) {
            return null;
        }
        $path = $parts['path'] ?? '/';

        $num = fn ($k) => isset($b[$k]) && is_numeric($b[$k]) ? (float) $b[$k] : null;
        $str = fn ($k, $len = 300) => isset($b[$k]) && is_scalar($b[$k]) ? mb_substr((string) $b[$k], 0, $len) : '';

        $scriptUrl = self::withoutQuery($str('inp_script_url', 500));
        $timing = self::serverTiming($b['server_timing'] ?? null);
        $cache = self::cacheStatus($timing);
        // Conversions, and the sessions that link page views to them, are only kept when the site tracks conversions.
        $sessions = ! empty($site['conversions']);
        $conversion = ! $sessions ? '' : trim(mb_substr(preg_replace('/[^\p{L}\p{N} _.:-]/u', '', $str('cv', 60)), 0, 60));
        $scriptHost = (string) (parse_url($scriptUrl, PHP_URL_HOST) ?? '');
        $started = is_numeric($b['started'] ?? null) ? (int) $b['started'] : (int) (microtime(true) * 1000);
        // Clamp clocks that are wildly off.
        $now = $nowMs ?? (int) (microtime(true) * 1000);
        if (abs($now - $started) > 86_400_000) {
            $started = $now;
        }

        $row = [
            'site_id' => $site['id'],
            'pv_id' => mb_substr((string) $b['pv'], 0, 64),
            'started_at' => self::ts($started),
            'received_at' => self::ts($now),
            'url' => mb_substr(self::cleanUrl((string) $b['url'], $site['keep_params'] ?? []), 0, 1000),
            'path' => mb_substr(self::cleanPath($path), 0, 500),
            'template' => self::template($site['templates'], $path, $str('pt', 60)),
            'referrer_host' => (string) (parse_url($str('ref', 500), PHP_URL_HOST) ?? ''),
            'release' => $str('release', 100),
            'device' => in_array($b['device'] ?? '', ['mobile', 'tablet', 'desktop'], true) ? $b['device'] : 'desktop',
            'connection' => $str('conn', 10),
            'rtt' => $num('rtt'),
            'device_memory' => $num('mem'),
            'cpu_cores' => $num('cpu'),
            'country' => strtoupper(substr($country, 0, 2)),
            'currency' => self::currency($b['cur'] ?? null),
            'browser' => self::browser($userAgent),
            'nav_type' => $str('nav', 30),
            // From <meta name="page-cacheable">: can this page come from the full-page cache?
            'cacheable' => match ($b['pc'] ?? '') { '1', 1, true => 'cacheable', '0', 0, false => 'not cacheable', default => '' },
            'cdn_cache' => $cache['cdn'],
            'server_cache' => $cache['server'],
            'sample_rate' => $num('sample') ?? 1,
            'js_errors' => min(65535, (int) ($b['errors'] ?? 0)),

            'ttfb' => $num('ttfb'),
            'fcp' => $num('fcp'),
            'lcp' => $num('lcp'),
            'cls' => $num('cls'),
            'inp' => $num('inp'),

            'lcp_element' => HeatRow::selector($str('lcp_el')),
            'lcp_resource' => self::withoutQuery($str('lcp_url', 500)),
            'lcp_ttfb' => $num('lcp_ttfb'),
            'lcp_load_delay' => $num('lcp_load_delay'),
            'lcp_load_time' => $num('lcp_load_time'),
            'lcp_render_delay' => $num('lcp_render_delay'),

            'cls_element' => HeatRow::selector($str('cls_el')),

            'inp_element' => HeatRow::selector($str('inp_el')),
            'inp_type' => $str('inp_type', 20),
            'inp_time' => $num('inp_time'),
            'inp_load_state' => $str('inp_load_state', 20),
            'inp_input_delay' => $num('inp_input_delay'),
            'inp_processing' => $num('inp_processing'),
            'inp_presentation' => $num('inp_presentation'),
            'inp_script_total' => $num('inp_script_total'),
            'inp_script_url' => $scriptUrl,
            'inp_script_host' => $scriptHost,
            'inp_script_fn' => $str('inp_script_fn', 200),
            // An element and its event ("BUTTON#pay.onclick"), or the address of the script.
            'inp_script_invoker' => str_contains($str('inp_script_invoker', 200), '://') ? self::withoutQuery($str('inp_script_invoker', 200)) : HeatRow::selector($str('inp_script_invoker', 200)),
            'inp_script_dur' => $num('inp_script_dur'),
            'inp_script_subpart' => $str('inp_script_subpart', 30),
            'inp_third_party' => ($scriptHost !== '' && $scriptHost !== $host
                && ! str_ends_with($scriptHost, '.'.$site['host'])) ? 1 : 0,

            'server_timing' => $timing ? mb_substr(json_encode($timing, JSON_UNESCAPED_SLASHES), 0, 2000) : '',

            'session_id' => $sessions && preg_match('/^[A-Za-z0-9-]{8,64}$/', $str('sid', 64)) ? $str('sid', 64) : '',
            'landing' => $sessions && ! empty($b['land']) ? 1 : 0,
            'conversion' => $conversion,
            'conversion_value' => $conversion !== '' && $num('cvv') !== null && abs($num('cvv')) < 1e12 ? $num('cvv') : null,
            // The value's currency; the page's currency when the page didn't say.
            'conversion_currency' => $conversion !== '' && $num('cvv') !== null ? (self::currency($b['cvc'] ?? null) ?: self::currency($b['cur'] ?? null)) : '',
        ] + self::fonts($b['fonts'] ?? null);

        // Maps are only sent when there is something in them: an empty PHP array would reach ClickHouse as [], not {}.
        if ($timings = self::customTimings($b['ct'] ?? null)) {
            $row['custom_timings'] = $timings;
        }
        if ($dims = self::customDims($b['cd'] ?? null)) {
            $row['custom_dims'] = $dims;
        }

        return $row;
    }

    /** Most custom timings and dimensions kept for one page view. */
    public const MAX_CUSTOM_TIMINGS = 10;

    public const MAX_CUSTOM_DIMS = 5;

    /** Longest custom timing: two minutes, in milliseconds. */
    public const MAX_CUSTOM_MS = 120_000;

    /** A custom timing or dimension name: lower case, [a-z0-9_.-] for timings and [a-z0-9_-] for dimensions, '' when nothing is left. */
    public static function customName(mixed $name, int $max, bool $dots): string
    {
        if (! is_scalar($name)) {
            return '';
        }
        $n = preg_replace($dots ? '/[^a-z0-9_.-]/' : '/[^a-z0-9_-]/', '_', strtolower(trim((string) $name)));

        return mb_substr((string) $n, 0, $max);
    }

    /** Custom timings from the beacon as name => whole milliseconds (0 to two minutes), at most ten. */
    public static function customTimings(mixed $raw): array
    {
        $out = [];
        foreach (is_array($raw) ? $raw : [] as $name => $ms) {
            $n = self::customName($name, 40, true);
            if ($n === '' || ! is_numeric($ms) || ! is_finite((float) $ms) || $ms < 0 || $ms > self::MAX_CUSTOM_MS) {
                continue;
            }
            if (! isset($out[$n]) && count($out) >= self::MAX_CUSTOM_TIMINGS) {
                continue;
            }
            $out[$n] = (int) round((float) $ms);
        }

        return $out;
    }

    /** Custom dimensions from the beacon as key => value (values cut at 100 characters, control characters removed), at most five. */
    public static function customDims(mixed $raw): array
    {
        $out = [];
        foreach (is_array($raw) ? $raw : [] as $key => $value) {
            $k = self::customName($key, 32, false);
            $v = is_scalar($value) ? trim(mb_substr((string) preg_replace('/[\x00-\x1F\x7F]/u', ' ', (string) $value), 0, 100)) : '';
            if ($k === '' || $v === '' || (! isset($out[$k]) && count($out) >= self::MAX_CUSTOM_DIMS)) {
                continue;
            }
            $out[$k] = $v;
        }

        return $out;
    }

    /** Web fonts from the beacon as parallel arrays for the font_* columns. */
    public static function fonts(mixed $raw): array
    {
        $out = ['font_urls' => [], 'font_start' => [], 'font_end' => [], 'font_bytes' => []];
        foreach (is_array($raw) ? array_slice($raw, 0, 8) : [] as $f) {
            if (! is_array($f) || ! is_string($f['u'] ?? null) || ! preg_match('#^https?://#', $f['u'])
                || ! is_numeric($f['s'] ?? null) || ! is_numeric($f['e'] ?? null)) {
                continue;
            }
            $out['font_urls'][] = mb_substr(self::withoutQuery($f['u']), 0, 500);
            $out['font_start'][] = max(0, (float) $f['s']);
            $out['font_end'][] = max(0, (float) $f['e']);
            $out['font_bytes'][] = is_numeric($f['z'] ?? null) ? (int) max(0, min(4_000_000_000, $f['z'])) : 0;
        }

        return $out;
    }

    /** Kinds of problem rum.js reports, in the order the Errors page groups them. */
    public const ERROR_KINDS = [
        'error' => 'JavaScript error', 'rejection' => 'Unhandled promise rejection', 'console' => 'console.error',
        'warning' => 'console.warn', 'resource' => 'Failed to load', 'http' => 'HTTP error',
        'csp' => 'Blocked by CSP', 'deprecation' => 'Deprecation', 'intervention' => 'Browser intervention',
    ];

    /** JavaScript errors proper, as opposed to failed requests and browser reports. */
    public const JS_KINDS = ['error', 'rejection', 'console'];

    /**
     * errors rows for a page view: one per distinct problem the beacon carried.
     * Messages and stacks are cleaned (see scrub()), URLs lose their query
     * strings, and the fingerprint ignores line numbers and build hashes so the
     * same error groups together across releases.
     */
    public static function errors(array $b, array $row, array $site): array
    {
        if (! is_array($b['errs'] ?? null)) {
            return [];
        }
        $out = [];
        foreach (array_slice($b['errs'], 0, 10) as $e) {
            if (! is_array($e) || ! isset(self::ERROR_KINDS[$e['k'] ?? ''])) {
                continue;
            }
            $kind = $e['k'];
            $message = self::scrub(is_scalar($e['m'] ?? null) ? (string) $e['m'] : '', 300);
            if ($message === '') {
                continue;
            }
            $source = is_string($e['f'] ?? null) && preg_match('#^https?://#', $e['f']) ? mb_substr(self::cleanUrl($e['f'], []), 0, 500) : ''; // can be the page itself
            $stack = implode("\n", array_slice(array_map(fn ($l) => self::scrub($l, 300), explode("\n", is_string($e['s'] ?? null) ? $e['s'] : '')), 0, 8));
            $srcHost = (string) (parse_url($source, PHP_URL_HOST) ?? '');
            $own = $srcHost === '' || $srcHost === $site['host'] || str_ends_with($srcHost, '.'.$site['host']);

            $fingerprint = self::fingerprint($kind, $message, $source);
            $count = is_numeric($e['n'] ?? null) ? (int) max(1, min(65535, $e['n'])) : 1;
            // One row per problem per page view (the table keeps one): the same error from two lines adds up.
            if (isset($out[$fingerprint])) {
                $out[$fingerprint]['count'] = min(65535, $out[$fingerprint]['count'] + $count);

                continue;
            }
            $out[$fingerprint] = [
                'site_id' => $row['site_id'],
                'pv_id' => $row['pv_id'],
                'at' => $row['started_at'],
                'received_at' => $row['received_at'],
                'fingerprint' => $fingerprint,
                'kind' => $kind,
                'message' => $message,
                'source' => $source,
                'line' => is_numeric($e['l'] ?? null) ? (int) max(0, min(4_000_000_000, $e['l'])) : 0,
                'col' => is_numeric($e['c'] ?? null) ? (int) max(0, min(4_000_000_000, $e['c'])) : 0,
                'stack' => mb_substr(trim($stack), 0, 1500),
                'third_party' => $own ? 0 : 1,
                'count' => $count,
                'path' => $row['path'],
                'template' => $row['template'],
                'release' => $row['release'],
                'device' => $row['device'],
                'browser' => $row['browser'],
            ];
        }

        return array_values($out);
    }

    /**
     * Remove what could identify a person from an error message: query strings,
     * emails, long numbers (order ids, card and phone numbers), UUIDs and long
     * tokens. Whitespace is collapsed and the text cut short.
     */
    public static function scrub(string $text, int $max = 300): string
    {
        $t = preg_replace('~(https?://[^\s?#"\'<>()]+)[?#][^\s"\'<>()]*~u', '$1', $text);
        $t = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu', '<email>', $t);
        $t = preg_replace('/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i', '<id>', $t);
        $t = preg_replace('/\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9._-]+/', '<token>', $t);
        // Long runs of letters and digits mixed (API keys, session ids), but not file names or words.
        $t = preg_replace('/(?<![\w.\/-])(?=[A-Za-z0-9_-]*\d)(?=[A-Za-z0-9_-]*[A-Za-z])[A-Za-z0-9_-]{24,}(?![\w.\/-])/', '<token>', $t);
        // Five or more digits, possibly split by spaces or dashes (card, phone and order numbers).
        $t = preg_replace('/(?<![\w.:])\+?\d(?:[ -]?\d){4,}(?![\w.])/', '<number>', $t);
        $t = trim(preg_replace('/\s+/u', ' ', (string) $t));

        return mb_substr($t, 0, $max);
    }

    /** The same problem across page views and releases: numbers, quoted values and build hashes don't count. */
    public static function fingerprint(string $kind, string $message, string $source): string
    {
        $m = preg_replace(['/\d+/', '/"[^"]*"|\'[^\']*\'/'], ['N', '""'], $message);
        $file = preg_replace('/[.-][0-9a-f]{6,}(?=\.\w+$)/i', '', preg_replace('#^https?://#', '', $source));
        // Failed requests group by the file; errors by message and the file they came from.
        $key = in_array($kind, ['resource', 'http'], true) ? "$kind|$m|$file" : "$kind|$m|".($kind === 'csp' ? '' : $file);

        return substr(hash('xxh128', $key), 0, 16);
    }

    /**
     * The page URL with only the query parameters the site keeps. Anything else
     * (emails, reset tokens, order numbers, search terms) never reaches storage.
     * Patterns are names with * as a wildcard; a lone * keeps everything.
     */
    public static function cleanUrl(string $url, array $keep): string
    {
        $url = strtok($url, '#') ?: '';
        $q = strpos($url, '?');
        $base = (string) preg_replace_callback('~^([a-z][a-z0-9+.-]*://[^/]*)(/.*)$~is', fn ($m) => $m[1].self::cleanPath($m[2]), $q === false ? $url : substr($url, 0, $q));
        if ($q === false) {
            return $base;
        }
        $kept = [];
        foreach (explode('&', substr($url, $q + 1)) as $pair) {
            if ($pair === '') {
                continue;
            }
            $name = urldecode(explode('=', $pair, 2)[0]);
            foreach ($keep as $pattern) {
                if (fnmatch(strtolower(trim((string) $pattern)), strtolower($name))) {
                    $kept[] = $pair;
                    break;
                }
            }
        }

        return $kept ? $base.'?'.preg_replace(self::EMAIL_IN_URL, '*', implode('&', $kept)) : $base;
    }

    /** An email address in a URL, where @ may be written %40. Not image@2x.png. */
    private const EMAIL_IN_URL = '~[^/@=&?;,]+(?:@|%40)(?!\d+x\.)[^/@=&?;,%]+\.[a-z]{2,}~i';

    /** The part of a path after which a number or code is about one person or order. */
    private const PERSONAL_SEGMENT = '(?:orders?|order_id|invoices?|customers?|customer_id|users?|user_id|accounts?|members?|profiles?|guests?|carts?|quotes?|returns?|subscriptions?)';

    /**
     * A page path without what could identify a visitor: emails, long random
     * tokens, and order, customer and account numbers become *. Product numbers
     * stay, as pages would otherwise run together. A name in plain words can't
     * be told from any other page, so it stays too (docs/privacy.md says so).
     */
    public static function cleanPath(string $path): string
    {
        $p = preg_replace(self::EMAIL_IN_URL, '*', $path);
        $p = preg_replace('~\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9._-]+~', '*', $p);
        $p = preg_replace('~(?<![A-Za-z0-9])(?=[A-Za-z]*\d)[A-Za-z0-9]{32,}(?![A-Za-z0-9])~', '*', $p);

        return (string) preg_replace('~(/'.self::PERSONAL_SEGMENT.'/(?:(?:view|show|details?|edit|track|tracking|print|status)/)?)(?:\d+(?=/|$)|(?=(?:[^/]*\d){4})[^/]+)~i', '$1*', $p);
    }

    /** SQL: leave out paths cleanPath() changed. They aren't real addresses, so the lab can't open them. */
    public const REAL_PATH_SQL = "position(path, '*') = 0";

    /** A three-letter ISO 4217 code such as GBP, or '' for anything else. */
    public static function currency(mixed $code): string
    {
        $code = is_string($code) ? strtoupper(trim($code)) : '';

        return preg_match('/^[A-Z]{3}$/', $code) ? $code : '';
    }

    /** Resource and script URLs lose their query string: it's usually a cache-buster or a signed token. */
    public static function withoutQuery(string $url): string
    {
        return $url === '' ? '' : (string) strtok(strtok($url, '#'), '?');
    }

    /** Server-Timing entries from the beacon as [['n' => name, 'd' => ms, 's' => description], ...]. */
    public static function serverTiming(mixed $raw): array
    {
        if (! is_array($raw)) {
            return [];
        }
        $out = [];
        foreach (array_slice($raw, 0, 10) as $e) {
            if (! is_array($e) || ! isset($e['n']) || ! is_scalar($e['n'])) {
                continue;
            }
            $entry = ['n' => mb_substr((string) $e['n'], 0, 60), 'd' => isset($e['d']) && is_numeric($e['d']) ? (float) $e['d'] : null];
            if (isset($e['s']) && is_scalar($e['s']) && $e['s'] !== '') {
                $entry['s'] = mb_substr((string) $e['s'], 0, 40);
            }
            $out[] = $entry;
        }

        return $out;
    }

    /** Server-Timing names that carry a CDN's cache result, lower case. */
    public const CDN_NAMES = ['cfcachestatus', 'cf-cache-status', 'cf_cache_status', 'cf-cache', 'cdn-cache', 'cdn_cache', 'cdn-cache-status', 'cdn'];

    /** Server-Timing names that carry Varnish's or the app's full-page cache result. */
    public const SERVER_NAMES = ['cache', 'varnish', 'fpc', 'page-cache', 'page_cache', 'pagecache', 'x-cache', 'origin-cache', 'magento-cache'];

    /**
     * hit / stale / miss / bypass for the CDN and for the server cache, from
     * entries like `cdn-cache;desc=HIT` or `varnish;desc=MISS`. '' when the page
     * didn't say. A description can also be the name itself (`cache-hit`).
     */
    public static function cacheStatus(array $timing): array
    {
        $out = ['cdn' => '', 'server' => ''];
        foreach ($timing as $e) {
            $name = strtolower((string) $e['n']);
            $desc = strtolower((string) ($e['s'] ?? ''));
            // "cache-hit" / "cache_miss" style: the status is in the name.
            if ($desc === '' && preg_match('/^(.*?)[-_](hit|miss|stale|bypass|pass)$/', $name, $m)) {
                [$name, $desc] = [$m[1], $m[2]];
            }
            $layer = in_array($name, self::CDN_NAMES, true) ? 'cdn' : (in_array($name, self::SERVER_NAMES, true) ? 'server' : null);
            if ($layer === null || $out[$layer] !== '') {
                continue;
            }
            $out[$layer] = self::normaliseCache($desc);
        }

        return $out;
    }

    public static function normaliseCache(string $desc): string
    {
        $d = strtolower(trim($desc, " \"'"));

        return match (true) {
            $d === '' => '',
            str_contains($d, 'stale') || str_contains($d, 'expired') || str_contains($d, 'revalidated') || str_contains($d, 'updating') => 'stale',
            str_contains($d, 'hit') => 'hit',
            str_contains($d, 'miss') => 'miss',
            in_array($d, ['bypass', 'dynamic', 'pass', 'no-cache', 'uncacheable', 'none', 'private'], true) => 'bypass',
            default => '',
        };
    }

    /** Milliseconds since epoch to a UTC DateTime64(3) string. */
    public static function ts(int $ms): string
    {
        return gmdate('Y-m-d H:i:s', intdiv($ms, 1000)).sprintf('.%03d', $ms % 1000);
    }

    /**
     * Page type for a URL path: the site's own template rules win, then the
     * page type the page declares (meta tag / data attribute / global), then
     * an automatic grouping of the URL.
     */
    public static function template(array $templates, string $path, string $declared = ''): string
    {
        foreach ($templates as $t) {
            if (self::matches($t['pattern'], $path)) {
                return $t['name'];
            }
        }

        $declared = trim($declared);
        if ($declared !== '') {
            return $declared;
        }

        return self::autoGroup(self::cleanPath($path));
    }

    /**
     * Group URLs without any setup: "/" is Home, and deeper paths collapse to
     * their first segment, so /products/red-shoe-42 becomes "/products/*".
     * Single-segment paths that look like ids or dated slugs collapse too.
     */
    public static function autoGroup(string $path): string
    {
        $segments = array_values(array_filter(explode('/', strtolower($path)), fn ($s) => $s !== ''));
        if (! $segments) {
            return 'Home';
        }

        $first = $segments[0];
        if (preg_match('/^(\d+|[0-9a-f-]{16,}|\d{4}-\d{2}(-\d{2})?)$/', $first)) {
            return '/*';
        }
        // Language or region prefixes such as /en/ or /en-gb/ are kept as part of the group.
        if (preg_match('/^[a-z]{2}(-[a-z]{2})?$/', $first) && count($segments) > 1) {
            return count($segments) > 2 ? "/$first/{$segments[1]}/*" : "/$first/{$segments[1]}";
        }

        return count($segments) > 1 ? "/$first/*" : "/$first";
    }

    /** Glob on the path (* within a segment, ** across segments), or a regex when the pattern starts with ~. */
    public static function matches(string $pattern, string $path): bool
    {
        if (str_starts_with($pattern, '~')) {
            return @preg_match('~'.str_replace('~', '\\~', substr($pattern, 1)).'~', $path) === 1;
        }

        $regex = preg_quote($pattern, '#');
        $regex = str_replace(['\\*\\*', '\\*'], ['.*', '[^/]*'], $regex);

        return preg_match('#^'.$regex.'/?$#', $path) === 1;
    }

    public static function browser(string $ua): string
    {
        return match (true) {
            str_contains($ua, 'Edg/') => 'Edge',
            str_contains($ua, 'SamsungBrowser') => 'Samsung',
            str_contains($ua, 'OPR/') => 'Opera',
            str_contains($ua, 'Firefox/') => 'Firefox',
            str_contains($ua, 'Chrome/') || str_contains($ua, 'CriOS') => 'Chrome',
            str_contains($ua, 'Safari/') => 'Safari',
            default => 'Other',
        };
    }
}
