<?php

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        api: __DIR__.'/../routes/api.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
        // rum.js with the site's settings, outside the web group so it never starts a session or sets a cookie.
        then: function () {
            \Illuminate\Support\Facades\Route::get('/rum.js', \App\Http\Controllers\RumScriptController::class)
                ->middleware('throttle:600,1');
            // Clicks and scrolling, fetched only by pages of sites with heatmaps on.
            \Illuminate\Support\Facades\Route::get('/heat.js', \App\Http\Controllers\HeatScriptController::class)
                ->middleware('throttle:600,1');
        },
    )
    ->withMiddleware(function (Middleware $middleware) {
        // Only Cloudflare and private networks may set the visitor's IP (see the class).
        $middleware->replace(\Illuminate\Http\Middleware\TrustProxies::class, \App\Http\Middleware\TrustProxies::class);
        $middleware->append(\App\Http\Middleware\SecurityHeaders::class);
        // Outermost for /mcp: sees every request and the final response (see the class).
        $middleware->prepend(\App\Http\Middleware\McpAccess::class);
        $middleware->redirectGuestsTo(fn () => route('login'));
        $middleware->redirectUsersTo('/');
        // AuthenticateSession: a password change signs the account out everywhere else.
        $middleware->web(append: [\Illuminate\Session\Middleware\AuthenticateSession::class, \App\Http\Middleware\HandleInertiaRequests::class, \App\Http\Middleware\SiteAccess::class, \App\Http\Middleware\RequireTwoFactor::class, \App\Http\Middleware\CanonicalSiteUrl::class]);
        $middleware->alias(['auth.share' => \App\Http\Middleware\AuthOrShareLink::class]);
        // Check access before route model binding, so guests can't probe which site ids exist.
        $middleware->prependToPriorityList(\Illuminate\Routing\Middleware\SubstituteBindings::class, \App\Http\Middleware\AuthOrShareLink::class);
        // People limited to some sites: a 404 for the rest, also before binding.
        $middleware->prependToPriorityList(\Illuminate\Routing\Middleware\SubstituteBindings::class, \App\Http\Middleware\SiteAccess::class);
    })
    ->withExceptions(function (Exceptions $exceptions) {
        // The MCP endpoint answers in JSON (a 401 without a token), never with a redirect to the login page.
        $exceptions->shouldRenderJsonWhen(fn ($request) => $request->is('mcp') || $request->expectsJson());
        // The API's own errors: always JSON, and never anything from the exception itself.
        $exceptions->render(fn (\Throwable $e, \Illuminate\Http\Request $request) => $request->is('api/v1', 'api/v1/*') ? \App\Support\ApiError::from($e) : null);
    })->create();
