<?php

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Models\User;
use App\Support\Digest;
use App\Support\Sso;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;

class AuthController extends Controller
{
    /** Failed sign-ins for one email in 15 minutes before it's locked for the rest of them. */
    public const FAILS_PER_ACCOUNT = 10;

    public const SETUP_HELP = 'Use the link the setup script printed, or run: docker compose exec app php artisan perf:setup-link. '
        .'You can also create the admin from the server: docker compose exec app php artisan perf:user you@example.com --admin';

    /**
     * Whether this request may create the first admin. In production it needs SETUP_TOKEN (from the setup link), so
     * whoever finds a new server first can't claim it; with no SETUP_TOKEN set, only perf:user can. Once a user
     * exists /setup is gone, so a leaked link is useless. Other environments (local, testing) need no token.
     */
    public static function setupAllowed(string $given): bool
    {
        if (! app()->environment('production')) {
            return true;
        }
        $token = (string) config('perf.setup_token');

        return $token !== '' && $given !== '' && hash_equals($token, $given);
    }

    public function showLogin(Request $request)
    {
        // Fresh install: create the first admin instead.
        if (! User::query()->exists()) {
            return redirect()->route('setup');
        }

        $request->session()->forget(TwoFactorController::PENDING);

        return Inertia::render('Login', [
            'providers' => array_map(fn ($p) => ['label' => Sso::LABELS[$p], 'href' => route('sso.redirect', $p, false)], Sso::providers()),
            // "Forgot password" only shows when the server can send the email.
            'canReset' => Digest::mailReady(),
        ]);
    }

    public function login(Request $request)
    {
        $credentials = $request->validate([
            'email' => ['required', 'email'],
            'password' => ['required', 'string'],
        ]);
        $credentials['email'] = strtolower($credentials['email']);

        // Per account as well as per IP (the route's throttle), so guessing one password from many addresses stalls too.
        $key = 'login:'.sha1($credentials['email']);
        if (RateLimiter::tooManyAttempts($key, self::FAILS_PER_ACCOUNT)) {
            $minutes = (int) ceil(RateLimiter::availableIn($key) / 60);

            return back()
                ->withErrors(['email' => "Too many failed sign-ins for this account. Try again in $minutes minutes, or ask an admin to reset your password."])
                ->onlyInput('email');
        }

        // Check the password without signing in yet: a person with two-factor still has a code to give.
        if (! Auth::validate($credentials)) {
            RateLimiter::hit($key, 15 * 60);
            Audit::record('auth.login_failed', null, ['email' => $credentials['email']]);

            return back()
                ->withErrors(['email' => "That email and password don't match an account."])
                ->onlyInput('email');
        }

        RateLimiter::clear($key);
        $user = Auth::getLastAttempted();

        if ($user->hasTwoFactor()) {
            // Not signed in: just the id and when, until a code is given (TwoFactorController).
            $request->session()->put(TwoFactorController::PENDING, [
                'id' => $user->id, 'remember' => $request->boolean('remember'), 'at' => now()->timestamp,
            ]);

            return redirect()->route('two-factor');
        }

        Auth::login($user, $request->boolean('remember'));

        return $this->signedIn($request, 'password');
    }

    public function logout(Request $request)
    {
        Audit::record('auth.logout', $request->user());
        Auth::logout();
        $request->session()->invalidate();
        $request->session()->regenerateToken();
        // Pages with a new token on them are encrypted in the browser's history: throw away the key.
        Inertia::clearHistory();

        return redirect()->route('login');
    }

    public function showSetup(Request $request)
    {
        abort_if(User::query()->exists(), 404);
        $token = (string) $request->query('token', '');

        return Inertia::render('Setup', self::setupAllowed($token) ? ['token' => $token] : ['locked' => true]);
    }

    public function setup(Request $request)
    {
        abort_if(User::query()->exists(), 404);
        if (! self::setupAllowed((string) $request->input('token', ''))) {
            Audit::record('auth.setup_refused', null, []);

            return back()->withErrors(['token' => self::SETUP_HELP]);
        }

        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'email' => ['required', 'email', 'max:255'],
            'password' => ['required', 'confirmed', Password::min(10)],
        ]);

        $user = User::create([
            'name' => $data['name'],
            'email' => strtolower($data['email']),
            'password' => $data['password'],
            'role' => 'admin',
        ]);

        Auth::login($user, true);

        return $this->signedIn($request, 'password')->with('status', 'Your admin account is ready. Add your first site to get started.');
    }

    /** Shared by SSO and the two-factor step. $via is 'sso' or 'password' (SSO skips two-factor: the provider handles it). */
    public static function finishSignIn(Request $request, User $user, bool $remember = true, string $via = 'sso')
    {
        Auth::login($user, $remember);

        return (new self)->signedIn($request, $via);
    }

    private function signedIn(Request $request, string $via)
    {
        $request->session()->regenerate();
        Auth::user()->forceFill(['last_login_at' => now(), 'last_login_via' => $via])->save();
        Audit::record('auth.login', Auth::user(), ['via' => $via]);

        return redirect()->intended(route('sites'));
    }
}
