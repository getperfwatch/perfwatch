<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Builder;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Database\Eloquent\Relations\HasMany;
use App\Support\Exclude;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Str;

class Site extends Model
{
    protected $guarded = [];

    /** Query-string parameters kept on stored URLs for new sites: campaign tags and pagination. */
    public const DEFAULT_QUERY_PARAMS = ['utm_*', 'page', 'p'];

    protected $hidden = ['deploy_token', 'crux_key', 'staging_auth', 'alert_webhook'];

    protected function casts(): array
    {
        return [
            'crux_key' => 'encrypted',
            'alert_webhook' => 'encrypted',
            'sample_rate' => 'float',
            'lab_urls' => 'array',
            'lab_devices' => 'array',
            'competitors' => 'array',
            'psi_enabled' => 'boolean',
            'lab_competitors' => 'boolean',
            'lab_competitors_desktop' => 'boolean',
            'targets' => 'array',
            'query_params' => 'array',
            'conversions_enabled' => 'boolean',
            'capture_console' => 'boolean',
            'spa_enabled' => 'boolean',
            'heatmaps_enabled' => 'boolean',
            'heatmap_sample' => 'float',
            'heatmaps_in_report' => 'boolean',
            'uptime_enabled' => 'boolean',
            'status_page_enabled' => 'boolean',
            'status_page_response_times' => 'boolean',
            'status_page_indexable' => 'boolean',
            'pageviews_trimmed_before' => 'datetime',
            'uptime_changed_at' => 'datetime',
            'uptime_checked_at' => 'datetime',
            'lab_auto_urls' => 'array',
            'cert_expires_at' => 'datetime',
            'cert_checked_at' => 'datetime',
            'report_recipients' => 'array',
            'exclude' => 'array',
            'lab_last_queued_at' => 'datetime',
            'lab_budgets' => 'array',
            'staging_hosts' => 'array',
            'live_hosts' => 'array',
            'staging_auth' => 'encrypted:array',
            'a11y_laws' => 'array',
            'a11y_urls' => 'array',
            'a11y_weekly' => 'boolean',
            'a11y_shared' => 'boolean',
            'a11y_interact' => 'boolean',
            'a11y_flashes' => 'boolean',
            'a11y_on_release' => 'boolean',
            'a11y_absent' => 'array',
            'a11y_last_queued_at' => 'datetime',
        ];
    }

    protected static function booted(): void
    {
        static::creating(function (Site $site) {
            $site->public_key ??= Str::lower(Str::random(20));
            $site->deploy_token ??= Str::random(48);
            $site->lab_devices ??= ['mobile', 'desktop'];
            $site->query_params ??= self::DEFAULT_QUERY_PARAMS;
            $site->origin = rtrim($site->origin, '/');
        });
    }

    /** Only the sites this person may see (all of them for admins and "All sites" accounts). */
    public function scopeVisibleTo(Builder $query, ?User $user): Builder
    {
        $ids = $user?->siteIds();

        return $ids === null ? $query : $query->whereKey($ids);
    }

    public function templates(): HasMany
    {
        return $this->hasMany(Template::class)->orderBy('position')->orderBy('id');
    }

    public function deploys(): HasMany
    {
        return $this->hasMany(Deploy::class);
    }

    public function flows(): HasMany
    {
        return $this->hasMany(LabFlow::class)->orderBy('name');
    }

    public function shareLinks(): HasMany
    {
        return $this->hasMany(ShareLink::class)->latest();
    }

    /** Performance targets, each ['type' => page type or '*', 'metric' => 'lcp', 'value' => 2000]. */
    public function targetList(): array
    {
        return array_values(array_filter($this->targets ?? [], fn ($t) => isset($t['type'], $t['metric'], $t['value'])));
    }

    /**
     * The site in URLs: its id and its name, as in /sites/8-acme-demo/settings, so a
     * URL says which site it is at a glance. Only the id is read back, so renaming a
     * site never breaks a link, and /sites/8/settings still works.
     */
    public function getRouteKey(): string
    {
        $slug = Str::limit(Str::slug((string) $this->name), 60, '');

        return rtrim($this->getKey().'-'.$slug, '-');
    }

    public function resolveRouteBinding($value, $field = null)
    {
        if ($field !== null) {
            return parent::resolveRouteBinding($value, $field);
        }
        $id = self::idFromRouteKey((string) $value);

        return $id === null ? null : $this->whereKey($id)->first();
    }

    /** The id from a {site} URL segment ("8" or "8-acme-demo"), or null when it isn't one. */
    public static function idFromRouteKey(string $value): ?int
    {
        return preg_match('/^([1-9][0-9]{0,9})(?:-[a-z0-9-]*)?$/', $value, $m) ? (int) $m[1] : null;
    }

    public function host(): string
    {
        return (string) parse_url($this->origin, PHP_URL_HOST);
    }

    /**
     * The one-line install snippet. Works pasted into HTML, a tag manager or a CMS.
     * It only carries the key: rum.js is served with the site's settings (sampling,
     * conversions, console messages, single-page app) in front of it, so changing
     * them never means pasting the snippet again.
     */
    public function snippet(string $baseUrl): string
    {
        return sprintf('<script async src="%s/rum.js?key=%s"></script>', rtrim($baseUrl, '/'), $this->public_key);
    }

    /** What rum.js needs to know about the site, served with the script (see RumScriptController). */
    public function rumSettings(): array
    {
        return [
            'sample' => round((float) $this->sample_rate, 3),
            'conv' => $this->conversions_enabled ? 1 : 0,
            'console' => $this->capture_console ? 1 : 0,
            'spa' => $this->spa_enabled ? 1 : 0,
        ];
    }

    /**
     * A site by its public key, as ingest and rum.js need it, cached for a minute so
     * neither touches Postgres. Saving the site's settings clears it (SiteController).
     */
    public static function lookup(string $key): ?array
    {
        if ($key === '' || strlen($key) > 64) {
            return null;
        }

        return Cache::remember("perf:site:$key", 60, function () use ($key) {
            $site = self::with('templates')->where('public_key', $key)->first();

            return $site ? [
                'id' => $site->id,
                'host' => strtolower(preg_replace('/^www\./', '', $site->host())),
                // Which hosts count (App\Support\Hosts): staging copies of a live database keep its key.
                'live_hosts' => $site->live_hosts ?? [],
                'staging_hosts' => $site->staging_hosts ?? [],
                'templates' => $site->templates->map->only(['name', 'pattern'])->all(),
                'keep_params' => $site->query_params ?? [],
                'conversions' => (bool) $site->conversions_enabled,
                'exclude' => Exclude::compile($site->exclude ?? []),
                'rum' => $site->rumSettings(),
                // Heatmaps: the share of page views to record, 0 when off. Not in 'rum', so rum.js is the same without them.
                'heat' => $site->heatmaps_enabled ? round((float) $site->heatmap_sample, 3) : 0,
            ] : null;
        });
    }
}
