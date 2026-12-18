<?php

namespace App\Http\Middleware;

use App\Http\Controllers\ShareController;
use App\Models\ShareLink;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;

/**
 * Signed-in people get through as usual. Anyone else gets through only with a
 * live share link for this route's site, and only for reading (GET).
 */
class AuthOrShareLink
{
    public function handle(Request $request, Closure $next)
    {
        if (Auth::check()) {
            return $next($request);
        }

        $id = $request->session()->get(ShareController::SESSION);
        $link = $id ? ShareLink::with('site')->find($id) : null;
        if (! $link || ! $link->isActive()) {
            $request->session()->forget(ShareController::SESSION);

            return redirect()->guest(route('login'));
        }

        $site = $request->route('site');
        $siteId = $site instanceof \App\Models\Site ? $site->id : \App\Models\Site::idFromRouteKey((string) $site);
        abort_unless($request->isMethod('GET') && $siteId === $link->site_id, 403, 'This share link only covers '.$link->site->name.'.');

        // On the request, not View::share: a long-running worker would keep shared view data for the next visitor.
        $request->attributes->set('share', $link);

        return $next($request);
    }
}
