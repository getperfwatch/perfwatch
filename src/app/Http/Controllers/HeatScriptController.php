<?php

namespace App\Http\Controllers;

use App\Support\ScriptFile;
use Illuminate\Http\Request;

/**
 * Serves heat.js, the same file for every site. Only pages of sites with
 * heatmaps on ask for it (see RumScriptController::heatLoader).
 */
class HeatScriptController extends Controller
{
    public function __invoke(Request $request)
    {
        $script = ScriptFile::read(config('perf.heat_script'));
        abort_if($script === null, 404);

        return ScriptFile::respond($request, $script);
    }
}
