<?php

namespace App\Http\Controllers;

use App\Models\Site;
use App\Support\A11y\Scans;
use App\Support\ClickHouse;
use App\Support\HeatShots;
use Illuminate\Http\Request;
use Illuminate\Support\Carbon;

/**
 * Release marker from CI:
 *   curl -X POST https://perf.example.com/api/deploys \
 *     -H "Authorization: Bearer $PERFWATCH_DEPLOY_TOKEN" \
 *     -d release=v1.42.0 -d note="Checkout refactor"
 */
class DeployController extends Controller
{
    public function __invoke(Request $request)
    {
        $token = (string) $request->bearerToken();
        $site = $token !== '' ? Site::where('deploy_token', $token)->first() : null;

        if (! $site) {
            return response()->json(['error' => 'Unknown deploy token'], 401);
        }

        $data = $request->validate([
            'release' => ['required', 'string', 'max:100'],
            'note' => ['nullable', 'string', 'max:255'],
            'deployed_at' => ['nullable', 'date'],
        ]);

        $deploy = $site->deploys()->create([
            'release' => $data['release'],
            'note' => $data['note'] ?? null,
            'deployed_at' => isset($data['deployed_at']) ? Carbon::parse($data['deployed_at']) : now(),
        ]);

        // Scan accessibility too, if the site asks for it, so the release page can say what this release changed.
        // When a scan is still running, it started before this release went out: another starts when it finishes.
        $scan = null;
        if ($site->a11y_on_release) {
            $running = Scans::latest($site);
            if ($running && Scans::refresh($running)->status === 'running') {
                $running->update(['spec' => ['then_scan' => true] + $running->spec]);
            } else {
                $scan = Scans::queue($site, trigger: 'release');
            }
        }

        // New pictures for the heatmaps, as the page may look different now. Never a reason for a deploy call to fail.
        if ($site->heatmaps_enabled) {
            rescue(fn () => (new HeatShots(ClickHouse::make(), $site))->queueDue(released: true));
        }

        return response()->json(['id' => $deploy->id] + ($scan ? ['a11y_scan' => $scan->id] : []), 201);
    }
}
