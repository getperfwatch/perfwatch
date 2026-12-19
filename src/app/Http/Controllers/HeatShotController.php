<?php

namespace App\Http\Controllers;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\HeatShots;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/** The page pictures behind the heatmaps. Signed-in people only, like the page they're on. */
class HeatShotController extends Controller
{
    /** A new picture of a type's example page (the most viewed one, or a busy one somebody picked), or with `only` of one page for its own clicks. */
    public function store(Request $request, Site $site)
    {
        abort_unless((bool) $site->heatmaps_enabled, 404);
        $data = $request->validate([
            'type' => ['required', 'string', 'max:100'],
            'device' => ['required', Rule::in(HeatShots::DEVICES)],
            'path' => ['nullable', 'string', 'max:2000', 'required_if_accepted:only'],
            'only' => ['boolean'],
        ]);
        $only = $request->boolean('only');
        $shots = new HeatShots(ClickHouse::make(), $site);
        // Only pages visitors opened: the lab doesn't fetch an address somebody typed in.
        $path = $data['path'] ?? null;
        $pages = $only ? ($shots->opened($data['type'], $data['device'], $path) ? [$path] : []) : $shots->pages($data['type'], $data['device']);
        if ($pages === [] || ($path !== null && ! in_array($path, $pages, true))) {
            throw ValidationException::withMessages(['path' => 'Pick one of the pages in the list.']);
        }
        if (HeatShots::pretend($site) || ! $shots->queue($data['type'], $data['device'], $path ?? $pages[0], $only ? HeatShots::SINGLE : ($path !== null ? HeatShots::EXAMPLE : HeatShots::AUTO))) {
            throw ValidationException::withMessages(['path' => "The lab can't open this site's address."]);
        }

        return back()->with('status', 'Picture requested. It waits behind any lab tests, so it can take a few minutes.');
    }

    public function show(Site $site, string $shot)
    {
        abort_unless((bool) $site->heatmaps_enabled, 404);
        $image = (new HeatShots(ClickHouse::make(), $site))->image($shot) ?? abort(404);

        return response($image, 200, [
            'Content-Type' => 'image/webp', 'Cache-Control' => 'private, max-age=86400', 'X-Content-Type-Options' => 'nosniff',
        ]);
    }
}
