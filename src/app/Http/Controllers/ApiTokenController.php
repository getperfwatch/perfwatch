<?php

namespace App\Http\Controllers;

use App\Models\ApiToken;
use App\Models\Site;
use App\Support\Audit;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Symfony\Component\HttpFoundation\IpUtils;

/** Integration tokens for the API (admins only): which systems may read PerfWatch, and which sites. */
class ApiTokenController extends Controller
{
    /** Days until a new token stops working (0 = never). */
    public const EXPIRY = [90 => '90 days', 365 => '1 year', 730 => '2 years', 0 => 'Never'];

    public const DEFAULT_DAYS = 365;

    public const RATES = ['min' => 10, 'max' => 600];

    private const MOST = 50;

    public function index(Request $request)
    {
        // The browser keeps each page for its Back button. Encrypted, a new token can't be read there after signing out.
        Inertia::encryptHistory();

        return Inertia::render('ApiTokens', [
            'tokens' => ApiToken::with(['sites:id', 'creator:id,name'])->orderByDesc('id')->get()->map(fn (ApiToken $t) => [
                'id' => $t->id, 'name' => $t->name, 'hint' => ApiToken::PREFIX.'…'.$t->hint,
                'allSites' => $t->all_sites, 'siteIds' => $t->sites->pluck('id')->map(fn ($id) => (int) $id)->values(),
                'conversions' => $t->conversions, 'allowedIps' => $t->allowed_ips ?? [], 'rateLimit' => $t->rate_limit,
                'created' => $t->created_at->format('j M Y'), 'createdBy' => $t->creator?->name,
                'lastUsed' => $t->last_used_at?->diffForHumans(), 'lastUsedIp' => $t->last_used_ip,
                'expires' => $t->expires_at?->format('j M Y'),
                'expiry' => match (true) {
                    $t->expires_at === null => null,
                    $t->isExpired() => 'expired',
                    $t->expires_at->lte(now()->addDays(14)) => 'soon',
                    default => null,
                },
                'url' => route('api-tokens.update', $t, false),
            ])->values(),
            'sites' => Site::orderBy('name')->get(['id', 'name']),
            // Shown once, straight after it's made.
            'newToken' => $request->session()->get('api_token'),
            'apiUrl' => url('/api/v1'),
            'expiryChoices' => collect(self::EXPIRY)->map(fn ($label, $days) => ['days' => (string) $days, 'label' => $label])->values(),
            'defaults' => ['expires' => (string) self::DEFAULT_DAYS, 'rateLimit' => ApiToken::DEFAULT_RATE],
            'rates' => self::RATES,
            'storeUrl' => route('api-tokens.store', [], false),
        ]);
    }

    public function store(Request $request)
    {
        $days = $request->validate(['expires' => ['required', Rule::in(array_keys(self::EXPIRY))]])['expires'];
        [$fields, $sites] = $this->fields($request);
        if (ApiToken::count() >= self::MOST) {
            throw ValidationException::withMessages(['name' => 'Up to '.self::MOST.' tokens. Revoke one that is no longer used first.']);
        }

        [$token, $plain] = ApiToken::issue($fields + ['expires_at' => (int) $days ? now()->addDays((int) $days) : null, 'created_by' => $request->user()->id], $sites);
        Audit::record('api_token.created', $token, $this->auditable($token) + ['expires_days' => (int) $days ?: null]);

        return redirect()->route('api-tokens')->with('api_token', ['name' => $token->name, 'token' => $plain])
            ->with('status', 'Token created. Copy it now: it won’t be shown again.');
    }

    /** What a token may read can change; the token itself and its expiry can't, so a leaked one is never given longer. */
    public function update(Request $request, ApiToken $token)
    {
        [$fields, $sites] = $this->fields($request);
        $before = $this->auditable($token);
        $token->update($fields);
        $token->sites()->sync($token->all_sites ? [] : $sites);
        if ($changes = Audit::diff($before, $this->auditable($token->refresh()))) {
            Audit::record('api_token.updated', $token, $changes);
        }

        return back()->with('status', "Saved {$token->name}.");
    }

    public function destroy(ApiToken $token)
    {
        Audit::record('api_token.revoked', $token, $this->auditable($token));
        $token->delete();

        return back()->with('status', "Revoked {$token->name}. Anything using it has stopped working.");
    }

    /** @return array{0: array, 1: array<int>} the token's fields, and the sites picked for it */
    private function fields(Request $request): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'all_sites' => ['required', 'boolean'],
            'sites' => ['array', Rule::requiredIf(! $request->boolean('all_sites'))],
            'sites.*' => ['integer', 'distinct', 'exists:sites,id'],
            'conversions' => ['required', 'boolean'],
            'allowed_ips' => ['nullable', 'string', 'max:2000', $this->addresses(...)],
            'rate_limit' => ['required', 'integer', 'min:'.self::RATES['min'], 'max:'.self::RATES['max']],
        ], ['sites.required' => 'Pick at least one site, or all sites.']);

        return [[
            'name' => $data['name'], 'all_sites' => (bool) $data['all_sites'], 'conversions' => (bool) $data['conversions'],
            'allowed_ips' => self::split($data['allowed_ips'] ?? '') ?: null, 'rate_limit' => (int) $data['rate_limit'],
        ], array_map('intval', $data['sites'] ?? [])];
    }

    /** One address or range per line. A mistake must not end up letting everyone in, or no one. */
    private function addresses(string $field, mixed $value, Closure $fail): void
    {
        $list = self::split((string) $value);
        if (count($list) > 50) {
            $fail('Up to 50 addresses.');
        }
        foreach ($list as $entry) {
            [$ip, $bits] = explode('/', $entry, 2) + [1 => null];
            $v6 = filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_IPV6) !== false;
            $valid = filter_var($ip, FILTER_VALIDATE_IP) !== false
                && ($bits === null || (preg_match('/^[0-9]{1,3}$/D', $bits) && (int) $bits >= 1 && (int) $bits <= ($v6 ? 128 : 32)))
                && IpUtils::checkIp($ip, $entry);
            if (! $valid) {
                $fail('“'.mb_substr($entry, 0, 50).'” is not an address or range, such as 203.0.113.7 or 203.0.113.0/24. Leave this empty to allow any address.');

                return;
            }
        }
    }

    private static function split(string $list): array
    {
        return array_values(array_unique(preg_split('/[\s,]+/', $list, -1, PREG_SPLIT_NO_EMPTY)));
    }

    private function auditable(ApiToken $t): array
    {
        return ['name' => $t->name, 'all_sites' => $t->all_sites, 'sites' => $t->sites()->orderBy('sites.id')->pluck('sites.id')->map(fn ($id) => (int) $id)->all(),
            'conversions' => $t->conversions, 'allowed_ips' => $t->allowed_ips ?? [], 'rate_limit' => $t->rate_limit];
    }
}
