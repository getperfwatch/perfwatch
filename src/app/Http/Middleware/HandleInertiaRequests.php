<?php

namespace App\Http\Middleware;

use App\Support\Brand;
use App\Support\Ingest;
use App\Support\Releases;
use App\Support\SystemStatus;
use Illuminate\Http\Request;
use Inertia\Middleware;

/** Props every React page gets: who's signed in, flash messages and errors. */
class HandleInertiaRequests extends Middleware
{
    protected $rootView = 'app';

    public function version(Request $request): ?string
    {
        $manifest = public_path('build/manifest.json');

        return is_file($manifest) ? md5_file($manifest) : null;
    }

    public function share(Request $request): array
    {
        // Closures: resolved when the page renders, after route middleware (the share-link check) has run.
        return array_merge(parent::share($request), [
            // The name and icon in the sidebar and on the sign-in page: PerfWatch, or the agency's (see Brand).
            'appBrand' => fn () => Brand::shared(),
            'auth' => fn () => ($u = $request->user()) ? ['id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'admin' => $u->isAdmin()] : null,
            'shareLink' => fn () => ($l = $request->attributes->get('share')) ? ['label' => $l->label, 'site' => $l->site_id] : null,
            'flash' => fn () => ['status' => $request->session()->get('status')],
            // Signed-in users get a banner when page views stop reaching ClickHouse.
            'ingest' => fn () => $request->user() ? Ingest::status() : null,
            // Admins get a dot in the sidebar that links to the status page when something needs a look.
            'health' => fn () => $request->user()?->isAdmin() ? ['level' => SystemStatus::level(), 'url' => route('status', [], false)] : null,
            // Admins get a badge in the sidebar when a newer release is out.
            'update' => fn () => $request->user()?->isAdmin() ? ['available' => (bool) rescue(fn () => Releases::updateAvailable(), false, false), 'url' => route('upgrade', [], false)] : null,
            // Signed-in users see which version this is at the foot of the sidebar; never on shared or public views.
            'appVersion' => fn () => $request->user() ? Releases::current() : null,
            // App-wide pages, for the user menu and the pages outside a site.
            'nav' => fn () => $request->user() ? [
                'sites' => route('sites', [], false),
                'account' => route('account', [], false),
                'users' => route('users', [], false),
                'appSettings' => route('settings', [], false),
                'audit' => route('audit', [], false),
                'apiTokens' => route('api-tokens', [], false),
                'upgrade' => route('upgrade', [], false),
                'newSite' => route('site.create', [], false),
                'logout' => route('logout', [], false),
            ] : null,
        ]);
    }
}
