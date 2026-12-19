<?php

namespace App\Http\Controllers;

use App\Support\BeaconGate;
use App\Support\HeatRow;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Receives clicks and scroll depth from heat.js, for sites that turned heatmaps
 * on. They wait in a Redis list of their own, with a maximum length, until
 * perf:flush-heat moves them into ClickHouse: whatever goes wrong here, page
 * views keep arriving.
 */
class HeatController extends Controller
{
    /** Sends accepted per IP per minute, counted apart from page views. */
    public const PER_IP_PER_MINUTE = 120;

    /** heat.js keeps each send under this. */
    public const MAX_BYTES = 8192;

    public function __invoke(Request $request)
    {
        $done = response('', 204)->withHeaders(BeaconController::CORS);

        $in = BeaconGate::pass($request, 'heat', self::PER_IP_PER_MINUTE, self::MAX_BYTES);
        // Checked here as well as in the script, so turning it off works at once.
        if ($in === null || empty($in['site']['heat'])) {
            return $done;
        }
        $row = HeatRow::build($in['body'], $in['site']);
        if ($row === null) {
            return $done;
        }

        try {
            $queue = config('perf.heat_queue');
            // Full (ClickHouse down for a while, or a flood): drop the new ones rather than fill Redis, which page views need too.
            if ((int) Redis::llen($queue) < config('perf.heat_queue_max')) {
                Redis::rpush($queue, json_encode($row, JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE));
            }
        } catch (Throwable $e) {
            report($e);
        }

        return $done;
    }
}
