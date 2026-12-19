<?php

namespace App\Support;

use App\Models\Site;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;

/**
 * The checks every request from a visitor's browser goes through before it's
 * stored, shared by page views (/api/beacon) and heatmaps (/api/heat) so the
 * two can't drift apart: a limit per visitor, no lab browsers, a known site, the
 * site's own exclusions, and no staging copies.
 */
class BeaconGate
{
    /**
     * @param  string  $bucket  names the rate limit, so one kind of request can't use up another's
     * @param  bool  $recordLeftOut  remember staging hosts, so Site settings can offer to count them
     * @return array{body: array, site: array, ip: string}|null  null: drop it quietly
     */
    public static function pass(Request $request, string $bucket, int $perMinute, int $maxBytes, bool $recordLeftOut = false): ?array
    {
        // The visitor's own address, not the Cloudflare edge shared by many visitors (and not a header anyone can send).
        $ip = ClientIp::of($request);
        if (! RateLimiter::attempt($bucket.':'.$ip, $perMinute, fn () => true, 60)) {
            return null;
        }

        if (self::isTestBrowser((string) $request->userAgent())) {
            return null;
        }

        $raw = $request->getContent();
        if ($raw === '' || strlen($raw) > $maxBytes) {
            return null;
        }

        $b = json_decode($raw, true);
        if (! is_array($b) || empty($b['key']) || empty($b['pv']) || empty($b['url'])) {
            return null;
        }

        $site = Site::lookup((string) $b['key']);
        if (! $site) {
            return null;
        }
        // The site's own exclusions: the owner's office, a monitoring service.
        if (isset($site['exclude']) && Exclude::matches($site['exclude'], $ip, (string) $request->userAgent())) {
            return null;
        }

        // A staging copy of the live database still sends with the live key: leave it out, and
        // remember the host so Site settings can offer to count it (a demo store, say).
        $host = strtolower((string) (parse_url((string) $b['url'], PHP_URL_HOST) ?? ''));
        if (Hosts::leftOut($host, $site) === 'staging') {
            if ($recordLeftOut) {
                Hosts::recordLeftOut($site['id'], $host);
            }

            return null;
        }

        return ['body' => $b, 'site' => $site, 'ip' => $ip];
    }

    /**
     * Lab tools load the page like a visitor and run rum.js, but their numbers aren't
     * real visits: Lighthouse grows the viewport for its full-page screenshot, which
     * makes LCP land 20-50 s late. Our lab worker marks itself as PerfWatch-Lab;
     * Google PSI says Chrome-Lighthouse; WebPageTest says PTST.
     */
    public static function isTestBrowser(string $userAgent): bool
    {
        return (bool) preg_match('/PerfWatch-Lab|Chrome-Lighthouse|HeadlessChrome|\bPTST\//i', $userAgent);
    }
}
