<?php

namespace App\Providers;

use App\Models\User;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;

class AppServiceProvider extends ServiceProvider
{
    public function register(): void
    {
        //
    }

    public function boot(): void
    {
        // The Node lab worker reads raw Redis keys (perf:lab_jobs), so Laravel
        // must not prefix them.
        config(['database.redis.options.prefix' => '']);

        // Socialite reads services.<provider>; build it from config/perf.php.
        $base = rtrim((string) config('app.url'), '/');
        foreach (['google', 'github'] as $provider) {
            config(["services.$provider" => [
                'client_id' => config("perf.sso.$provider.client_id"),
                'client_secret' => config("perf.sso.$provider.client_secret"),
                'redirect' => "$base/auth/$provider/callback",
            ]]);
        }

        // SMTP settings saved from the Settings page win over MAIL_* in .env.
        \App\Support\MailSettings::apply();
        // In worker mode the app boots once per worker, and each request gets a copy of
        // the config made at boot. Apply the saved settings again per request, so a change
        // on the Settings page reaches every worker. Beacons and scripts never send mail,
        // so they skip the extra cache read.
        \Illuminate\Support\Facades\Event::listen(\Laravel\Octane\Events\RequestReceived::class, function ($event) {
            if (! $event->request->is('api/beacon', 'api/heat', 'rum.js', 'heat.js')) {
                \App\Support\MailSettings::apply();
            }
        });

        // Admins manage sites and users; testers also record accessibility results; viewers see dashboards and can run lab tests.
        Gate::define('admin', fn (User $user) => $user->isAdmin());
        // Admins and accessibility testers: results by hand, issue statuses, evidence.
        Gate::define('a11y-test', fn (User $user) => $user->canTestA11y());

        // The MCP endpoint: about one call a second per token.
        RateLimiter::for('mcp', fn ($request) => Limit::perMinute(60)->by('mcp:'.($request->user()?->currentAccessToken()?->id ?? $request->ip())));
    }
}
