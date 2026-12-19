<?php

namespace App\Http\Controllers;

use App\Support\BeaconGate;
use App\Support\BeaconRow;
use App\Support\Geo;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Redis;

/**
 * Receives one page-view beacon from rum.js, normalises it into a warehouse
 * row and pushes it onto a Redis list. perf:flush moves the list into
 * ClickHouse in batches, so this request stays cheap.
 */
class BeaconController extends Controller
{
    public const CORS = [
        'Access-Control-Allow-Origin' => '*',
        'Access-Control-Allow-Methods' => 'POST, OPTIONS',
        'Access-Control-Allow-Headers' => 'Content-Type',
        'Access-Control-Max-Age' => '86400',
    ];

    /** Beacons accepted per IP per minute. One visitor sends one per page view, so this only stops floods. */
    public const PER_IP_PER_MINUTE = 120;

    public function __invoke(Request $request)
    {
        $done = response('', 204)->withHeaders(self::CORS);

        // Dropped quietly: a 429 or an error would only show up in visitors' consoles.
        $in = BeaconGate::pass($request, 'beacon', self::PER_IP_PER_MINUTE, 32_000, recordLeftOut: true);
        if ($in === null) {
            return $done;
        }
        ['body' => $b, 'site' => $site, 'ip' => $ip] = $in;

        $row = BeaconRow::build(
            $b,
            $site,
            // Cloudflare's header when there is one, else DB-IP's database. Only the country is kept, never the address.
            self::country($request, $ip),
            (string) $request->userAgent(),
        );
        if ($row === null) {
            return $done;
        }
        // perf:flush splits these off into the errors table.
        $row['_errors'] = BeaconRow::errors($b, $row, $site);

        Redis::rpush(config('perf.beacon_queue'), json_encode($row, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE));

        return $done;
    }

    /** XX is Cloudflare's "unknown" and T1 its Tor code; both mean no country. */
    public static function country(Request $request, string $ip): string
    {
        $header = strtoupper(trim((string) ($request->header('CF-IPCountry') ?? $request->header('X-Country') ?? '')));
        if (preg_match('/^[A-Z]{2}$/', $header) && $header !== 'XX' && $header !== 'T1') {
            return $header;
        }

        return Geo::country($ip);
    }

    public static function isTestBrowser(string $userAgent): bool
    {
        return BeaconGate::isTestBrowser($userAgent);
    }
}
