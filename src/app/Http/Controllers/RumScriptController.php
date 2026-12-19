<?php

namespace App\Http\Controllers;

use App\Models\Site;
use App\Support\ScriptFile;
use Illuminate\Http\Request;

/**
 * Serves rum.js with the site's settings in front of it:
 *
 *   (window.__perfwatchSites=window.__perfwatchSites||{})["key"]={"sample":1,"conv":1,...};
 *
 * so the snippet only needs the key and never changes when the settings do.
 * Browsers and CDNs may keep it for five minutes, so a change reaches visitors
 * within about that. An unknown key gets the script alone, which sends nothing
 * the beacon endpoint would keep.
 *
 * Sites with heatmaps on also get a few lines that fetch heat.js once the page has
 * loaded. Everyone else gets exactly what they would if heatmaps didn't exist.
 */
class RumScriptController extends Controller
{
    public const MAX_AGE = ScriptFile::MAX_AGE;

    public function __invoke(Request $request)
    {
        $bundle = ScriptFile::read(config('perf.rum_script'));
        abort_if($bundle === null, 404);

        $key = (string) $request->query('key', '');
        $site = preg_match('/^[A-Za-z0-9_-]{1,64}$/', $key) ? Site::lookup($key) : null;
        if (! $site) {
            return ScriptFile::respond($request, $bundle);
        }

        $body = '(window.__perfwatchSites=window.__perfwatchSites||{})['.json_encode($key).']='.json_encode($site['rum'] ?? (object) []).";\n";
        if (! empty($site['heat'])) {
            $body .= self::heatLoader($key, (float) $site['heat']);
        }

        return ScriptFile::respond($request, $body.$bundle);
    }

    /** rum/src/heat-loader.js with this site's key and sample rate filled in. Nothing if it wasn't built. */
    private static function heatLoader(string $key, float $sample): string
    {
        return strtr((string) ScriptFile::read(config('perf.heat_loader_script')), [
            '__HEAT_KEY__' => json_encode($key),
            '__HEAT_SAMPLE__' => json_encode($sample),
        ]);
    }
}
