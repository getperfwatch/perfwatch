<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\BelongsTo;
use Illuminate\Database\Eloquent\Relations\BelongsToMany;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\IpUtils;

/**
 * Lets another system read the API (/api/v1). Only the token's hash is stored. Kept apart from
 * the personal tokens for AI assistants, so neither kind can ever work in place of the other.
 */
class ApiToken extends Model
{
    public const PREFIX = 'pwi_';

    public const DEFAULT_RATE = 120;

    protected $guarded = [];

    protected $hidden = ['token_hash'];

    protected $attributes = ['all_sites' => false, 'conversions' => false, 'rate_limit' => self::DEFAULT_RATE];

    protected function casts(): array
    {
        return ['all_sites' => 'boolean', 'conversions' => 'boolean', 'allowed_ips' => 'array', 'rate_limit' => 'integer',
            'expires_at' => 'datetime', 'last_used_at' => 'datetime'];
    }

    public function sites(): BelongsToMany
    {
        return $this->belongsToMany(Site::class);
    }

    public function creator(): BelongsTo
    {
        return $this->belongsTo(User::class, 'created_by');
    }

    /** Create a token and return [model, plain token]. The plain token is not stored, so show it now. */
    public static function issue(array $attributes, array $siteIds = []): array
    {
        $plain = self::PREFIX.Str::random(40);
        $token = self::create($attributes + ['token_hash' => hash('sha256', $plain), 'hint' => substr($plain, -4)]);
        $token->sites()->sync($token->all_sites ? [] : $siteIds);

        return [$token, $plain];
    }

    public static function findByPlain(string $plain): ?self
    {
        return preg_match('/^'.self::PREFIX.'[A-Za-z0-9]{40}$/D', $plain) ? self::where('token_hash', hash('sha256', $plain))->first() : null;
    }

    public function isExpired(): bool
    {
        return $this->expires_at !== null && $this->expires_at->isPast();
    }

    /** Any address when none are listed. */
    public function allowsIp(string $ip): bool
    {
        return ! $this->allowed_ips || IpUtils::checkIp($ip, $this->allowed_ips);
    }

    /** The sites this token may read. A token whose sites have all been deleted reads none, never all. */
    public function visibleSites(): Builder
    {
        return $this->all_sites ? Site::query() : Site::query()->whereIn('id', $this->sites()->select('sites.id'));
    }
}
