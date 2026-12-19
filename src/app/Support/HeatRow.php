<?php

namespace App\Support;

/**
 * Turns one send from heat.js into a heat_views row and its heat_clicks rows.
 * The browser sends a page view's scroll depth and clicks in parts; every part
 * carries the same view id and numbers its clicks, so a repeat replaces itself.
 *
 * Nothing here can hold what a visitor read or typed: a click is an element's
 * selector, a position inside it and a time.
 */
class HeatRow
{
    /** Most clicks kept for one page view. */
    public const MAX_CLICKS = 100;

    /** Longest page view or page height believed. */
    private const MAX_MS = 86_400_000;
    private const MAX_PX = 1_000_000;

    /**
     * @param  array  $b  decoded body: pv, url, pt, release, device, started, sample, vw, vh, ph (page height),
     *                    sd (deepest pixel seen) and clicks [{n, s, x, y, t, r, d}]
     * @param  array  $site  from Site::lookup()
     * @return array{view: array, clicks: array}|null  null when it isn't for this site or makes no sense
     */
    public static function build(array $b, array $site, ?int $nowMs = null): ?array
    {
        $parts = is_string($b['url'] ?? null) ? parse_url($b['url']) : false;
        if (! is_array($parts) || Hosts::leftOut($parts['host'] ?? '', $site) !== null) {
            return null;
        }
        $pv = $b['pv'] ?? '';
        if (! is_string($pv) || ! preg_match('/^[A-Za-z0-9-]{8,64}$/', $pv)) {
            return null;
        }
        $str = fn ($k, $len) => is_scalar($b[$k] ?? null) ? mb_substr((string) $b[$k], 0, $len) : '';
        $px = fn ($k) => is_numeric($b[$k] ?? null) ? (int) max(0, min(self::MAX_PX, (float) $b[$k])) : 0;

        $now = $nowMs ?? (int) (microtime(true) * 1000);
        $started = is_numeric($b['started'] ?? null) ? (float) $b['started'] : $now;
        // Clamp clocks that are wildly off.
        if (abs($now - $started) > self::MAX_MS) {
            $started = $now;
        }
        $started = (int) $started;
        $path = $parts['path'] ?? '/';
        $height = $px('ph');
        $sample = is_numeric($b['sample'] ?? null) ? (float) $b['sample'] : 1.0;

        $common = [
            'site_id' => $site['id'],
            'pv_id' => $pv,
            'received_at' => BeaconRow::ts($now),
            'path' => mb_substr(BeaconRow::cleanPath($path), 0, 500),
            'template' => BeaconRow::template($site['templates'], $path, $str('pt', 60)),
            'release' => $str('release', 100),
            'device' => in_array($b['device'] ?? '', ['mobile', 'tablet', 'desktop'], true) ? $b['device'] : 'desktop',
        ];

        $clicks = [];
        foreach (is_array($b['clicks'] ?? null) ? array_slice($b['clicks'], 0, self::MAX_CLICKS) : [] as $c) {
            $click = is_array($c) ? self::click($c) : null;
            if ($click !== null) {
                // The view's start, not the click's own time, so a repeat always lands on the same row.
                $clicks[$click['n']] = $common + ['at' => BeaconRow::ts($started)] + $click;
            }
        }

        return [
            'view' => $common + [
                'at' => BeaconRow::ts($started),
                'viewport_width' => min(65535, $px('vw')),
                'viewport_height' => min(65535, $px('vh')),
                'page_height' => $height,
                'scroll_px' => $height > 0 ? min($px('sd'), $height) : $px('sd'),
                'sample_rate' => max(0.001, min(1, $sample)),
            ],
            'clicks' => array_values($clicks),
        ];
    }

    private static function click(array $c): ?array
    {
        $selector = is_string($c['s'] ?? null) ? self::selector($c['s']) : '';
        if ($selector === '' || ! is_int($c['n'] ?? null) || $c['n'] < 0 || $c['n'] >= self::MAX_CLICKS
            || ! is_numeric($c['x'] ?? null) || ! is_numeric($c['y'] ?? null)) {
            return null;
        }
        $fraction = fn ($v) => round(max(0, min(1, (float) $v)), 4);

        return [
            'n' => $c['n'],
            'selector' => $selector,
            'x' => $fraction($c['x']),
            'y' => $fraction($c['y']),
            'offset_ms' => is_numeric($c['t'] ?? null) ? (int) max(0, min(self::MAX_MS, (float) $c['t'])) : 0,
            'rage' => empty($c['r']) ? 0 : 1,
            'dead' => empty($c['d']) ? 0 : 1,
        ];
    }

    /** A selector without what could name a person or an order: emails and long numbers become *. */
    public static function selector(string $s): string
    {
        $s = (string) preg_replace('/[\x00-\x1F\x7F]+/', ' ', $s);
        $s = preg_replace('/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i', '*', $s);
        $s = preg_replace('/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/i', '*', $s);
        $s = preg_replace('/\d{5,}/', '*', $s);

        return mb_substr(trim(mb_scrub($s)), 0, 300);
    }
}
