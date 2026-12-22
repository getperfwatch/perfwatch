<?php

namespace App\Http\Controllers;

use App\Support\Brand;
use App\Mail\WeeklyDigest;
use App\Support\Audit;
use App\Models\Site;
use App\Models\User;
use App\Support\Digest;
use App\Support\Sso;
use App\Support\Totp;
use App\Support\TwoFactor;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\Rules\Password;
use Inertia\Inertia;

class UserController extends Controller
{
    /** How long a new assistant token lasts, in days (0 = never) and the labels for the choice. */
    public const TOKEN_EXPIRY = [30 => '30 days', 90 => '90 days', 365 => '1 year', 0 => 'Never'];

    public const TOKEN_DEFAULT_DAYS = 90;

    public function index()
    {
        $me = auth()->user();

        return Inertia::render('Users', [
            'users' => User::with('sites:id')->orderBy('name')->get()->map(fn ($u) => [
                'id' => $u->id, 'name' => $u->name, 'email' => $u->email, 'role' => $u->role, 'me' => $u->is($me),
                'allSites' => $u->all_sites !== false, 'siteIds' => $u->sites->pluck('id')->map(fn ($id) => (int) $id)->values(),
                'twoFactor' => $u->hasTwoFactor(), 'twoFactorUrl' => route('user.two-factor.reset', $u, false),
                'lastLogin' => $u->last_login_at ? $u->last_login_at->diffForHumans() : 'Never',
                'url' => route('user.update', $u, false),
            ])->values(),
            'roles' => User::ROLES,
            'sites' => Site::orderBy('name')->get(['id', 'name']),
            'providers' => array_map(fn ($p) => Sso::LABELS[$p], Sso::providers()),
            'domains' => config('perf.sso.domains', []),
            'callback' => rtrim(config('app.url'), '/').'/auth/google/callback',
            'storeUrl' => route('user.store', [], false),
        ]);
    }

    public function store(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'email' => ['required', 'email', 'max:255', Rule::unique('users', 'email')],
            'role' => ['required', Rule::in(array_keys(User::ROLES))],
            ...self::siteRules(),
        ]);

        $password = Str::password(16, symbols: false);
        $user = User::create([
            'name' => $data['name'],
            'email' => strtolower($data['email']),
            'role' => $data['role'],
            'password' => $password,
            'all_sites' => $data['all_sites'] ?? true,
        ]);
        $user->sites()->sync($data['sites'] ?? []);
        Audit::record('user.created', $user, ['email' => $user->email, 'role' => $user->role, 'all_sites' => $user->all_sites, 'sites' => array_map('intval', $data['sites'] ?? [])]);

        return redirect()->route('users')
            ->with('status', "Added {$data['name']}. Send them their temporary password (shown once): $password. They can change it on their account page.");
    }

    public function update(Request $request, User $user)
    {
        // The sites a person can see: "All sites", or a picked list.
        if (! $request->has('role')) {
            $data = $request->validate(['all_sites' => ['required', 'boolean'], ...self::siteRules()]);
            $before = ['all_sites' => (bool) $user->all_sites, 'sites' => $user->sites()->pluck('sites.id')->map(fn ($i) => (int) $i)->sort()->values()->all()];
            $user->update(['all_sites' => (bool) $data['all_sites']]);
            $user->sites()->sync($data['sites'] ?? []);
            Audit::record('user.updated', $user, Audit::diff($before, ['all_sites' => (bool) $data['all_sites'], 'sites' => collect($data['sites'] ?? [])->map(fn ($i) => (int) $i)->sort()->values()->all()]));
            $names = $user->sites()->orderBy('name')->pluck('name');

            return back()->with('status', match (true) {
                $user->isAdmin() => "{$user->name} is an admin, so they see every site whatever is ticked.",
                $user->all_sites => "{$user->name} can see every site, including ones added later.",
                $names->isEmpty() => "{$user->name} can't see any site until you tick one.",
                default => "{$user->name} can see ".$names->join(', ', ' and ').'.',
            });
        }

        $data = $request->validate(['role' => ['required', Rule::in(array_keys(User::ROLES))]]);

        if ($user->isAdmin() && $data['role'] !== 'admin' && User::where('role', 'admin')->count() === 1) {
            return back()->withErrors(['role' => Brand::name().' needs at least one admin.']);
        }

        $before = $user->role;
        $user->update(['role' => $data['role']]);
        $before !== $data['role'] && Audit::record('user.updated', $user, ['role' => Audit::change($before, $data['role'])]);

        return back()->with('status', "{$user->name} is now ".strtolower(User::ROLES[$data['role']]).'.');
    }

    private static function siteRules(): array
    {
        return [
            'all_sites' => ['sometimes', 'boolean'],
            'sites' => ['sometimes', 'array'],
            'sites.*' => ['integer', 'exists:sites,id'],
        ];
    }

    public function destroy(Request $request, User $user)
    {
        if ($user->is($request->user())) {
            return back()->withErrors(['user' => "You can't remove your own account."]);
        }

        Audit::record('user.deleted', $user, ['email' => $user->email, 'role' => $user->role]);
        $user->delete();

        return back()->with('status', "Removed {$user->name}.");
    }

    /** Someone lost their phone and recovery codes: turn their two-factor off so they can sign in and set it up again. */
    public function resetTwoFactor(Request $request, User $user)
    {
        if ($user->is($request->user())) {
            return back()->withErrors(['user' => 'Turn off your own two-factor from your account page.']);
        }
        TwoFactor::disable($user);
        Audit::record('user.2fa_reset', $user);

        return back()->with('status', "Two-factor reset for {$user->name}. They can sign in with their password and set it up again.");
    }

    public function account(Request $request)
    {
        $u = $request->user();
        // Encrypted in the browser's history, so a new token can't be read with the Back button after signing out.
        Inertia::encryptHistory();

        return Inertia::render('Account', [
            'user' => ['name' => $u->name, 'email' => $u->email, 'role' => User::ROLES[$u->role] ?? $u->role, 'digest' => (bool) $u->digest, 'alerts' => (bool) $u->alerts,
                'alertSites' => $u->alert_sites],
            'sites' => Site::visibleTo($u)->orderBy('name')->get(['id', 'name']),
            'mailReady' => Digest::mailReady(),
            'mcp' => [
                'url' => url('/mcp'),
                'canRun' => $u->canRunLab(),
                // Shown once, straight after it's made.
                'newToken' => $request->session()->get('mcp_token'),
                'tokens' => $u->tokens()->orderByDesc('id')->get()->map(fn ($t) => [
                    'id' => $t->id, 'name' => $t->name, 'canRun' => in_array('mcp:run', $t->abilities ?? [], true),
                    'created' => $t->created_at?->format('j M Y'), 'lastUsed' => $t->last_used_at?->diffForHumans(),
                    'expires' => $t->expires_at?->format('j M Y'),
                    // 'expired', 'soon' (within 7 days) or null.
                    'expiry' => match (true) {
                        $t->expires_at === null => null,
                        $t->expires_at->isPast() => 'expired',
                        $t->expires_at->lte(now()->addDays(7)) => 'soon',
                        default => null,
                    },
                    'revoke' => route('account.tokens.destroy', $t->id, false),
                ]),
                'store' => route('account.tokens.store', [], false),
                'expiryChoices' => self::TOKEN_EXPIRY,
            ],
            'twoFactor' => self::twoFactorProps($u, $request),
            'urls' => [
                'digest' => route('account.digest', [], false),
                'alerts' => route('account.alerts', [], false),
                'preview' => route('account.digest.preview', [], false),
                'password' => route('account.password', [], false),
                'twoFactor' => route('account.two-factor.begin', [], false),
                'twoFactorConfirm' => route('account.two-factor.confirm', [], false),
                'twoFactorDisable' => route('account.two-factor.disable', [], false),
                'recoveryCodes' => route('account.two-factor.codes', [], false),
            ],
        ]);
    }

    /** What the account page needs for two-factor. The secret is only sent while setting up. */
    private static function twoFactorProps(User $u, Request $request): array
    {
        $setup = ! $u->hasTwoFactor() && $u->two_factor_secret !== null;

        return [
            'on' => $u->hasTwoFactor(),
            'required' => TwoFactor::mustSetUp($u),
            'setup' => $setup ? ['secret' => $u->two_factor_secret, 'uri' => Totp::uri($u->two_factor_secret, $u->email, Brand::name())] : null,
            // Shown once, straight after they're made.
            'recoveryCodes' => $request->session()->get('recovery_codes'),
            'recoveryLeft' => TwoFactor::recoveryLeft($u),
        ];
    }

    /** A personal token for an AI assistant (MCP). The plain token is flashed once. */
    public function storeToken(Request $request)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'run' => ['nullable', 'boolean'],
            'expires' => ['nullable', Rule::in(array_keys(self::TOKEN_EXPIRY))],
        ]);
        // Days until it stops working: 90 unless they choose (0 = never).
        $days = (int) ($data['expires'] ?? self::TOKEN_DEFAULT_DAYS);
        $u = $request->user();
        if ($u->tokens()->count() >= 20) {
            return back()->withErrors(['name' => 'Up to 20 tokens. Revoke one you no longer use first.']);
        }
        $abilities = ['mcp:read'];
        if (($data['run'] ?? false) && $u->canRunLab()) {
            $abilities[] = 'mcp:run';
        }
        $token = $u->createToken($data['name'], $abilities, $days > 0 ? now()->addDays($days) : null);
        Audit::record('token.created', $u, ['name' => $data['name'], 'abilities' => $abilities, 'expires_days' => $days ?: null], $data['name']);

        return back()->with('mcp_token', ['name' => $data['name'], 'token' => $token->plainTextToken])
            ->with('status', 'Token created. Copy it now: it won’t be shown again.');
    }

    public function destroyToken(Request $request, int $token)
    {
        // Only the signed-in user's own tokens.
        $tok = $request->user()->tokens()->whereKey($token)->first();
        if ($tok) {
            Audit::record('token.revoked', $request->user(), ['name' => $tok->name], $tok->name);
            $tok->delete();
        }

        return back()->with('status', 'Token revoked.');
    }

    public function updatePassword(Request $request)
    {
        $data = $request->validate([
            'current_password' => ['required', 'current_password'],
            'password' => ['required', 'confirmed', Password::min(10)],
        ]);

        $request->user()->update(['password' => $data['password']]);
        // Sign out every other browser (AuthenticateSession sees the new hash) and keep this one.
        Auth::logoutOtherDevices($data['password']);
        Audit::record('auth.password_changed', $request->user());

        return back()->with('status', 'Password changed. Any other browsers signed in to this account have been signed out.');
    }

    public function updateDigest(Request $request)
    {
        $request->user()->update(['digest' => $request->boolean('digest')]);

        return back()->with('status', $request->boolean('digest') ? 'Weekly email turned on. It goes out on Monday mornings.' : 'Weekly email turned off.');
    }

    public function updateAlerts(Request $request)
    {
        $data = $request->validate([
            'alerts' => ['sometimes', 'boolean'],
            'sites' => ['sometimes', 'nullable', 'array'],
            'sites.*' => ['integer', 'exists:sites,id',
                // Only sites this person can see; others get the same answer as a missing site.
                fn ($attr, $value, $fail) => $request->user()->canSee((int) $value) ? null : $fail('The selected site is invalid.')],
        ]);
        $user = $request->user();
        if (array_key_exists('alerts', $data)) {
            $user->update(['alerts' => (bool) $data['alerts']]);

            return back()->with('status', $user->alerts ? 'Regression alerts turned on.' : 'Regression alerts turned off.');
        }
        if (array_key_exists('sites', $data)) {
            // Null means every site, including ones added later.
            $sites = $data['sites'] === null ? null : array_values(array_unique(array_map('intval', $data['sites'])));
            $user->update(['alert_sites' => $sites]);

            return back()->with('status', $sites === null ? 'You get alerts for every site.'
                : ($sites ? 'Alerts limited to '.Site::whereIn('id', $sites)->orderBy('name')->pluck('name')->join(', ', ' and ').'.'
                    : 'No sites picked, so no alert emails will come.'));
        }

        return back()->with('status', 'Nothing changed.');
    }

    /** The weekly email as it would look now, in the browser. */
    public function previewDigest(Request $request)
    {
        return new WeeklyDigest($request->user(), Site::visibleTo($request->user())->orderBy('name')->get()->map(fn ($s) => Digest::forSite($s))->all());
    }
}
