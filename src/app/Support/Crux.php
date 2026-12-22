<?php

namespace App\Support;

use App\Models\Setting;
use App\Models\Site;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;

/** Which CrUX API key a site uses, and checking that a key works. */
class Crux
{
    public const SETTING = 'crux_key';

    private const REQUEST_CACHE = 'perf:crux_requested';

    /** The site's own key, else the global key from Settings, else CRUX_API_KEY in .env. */
    public static function keyFor(Site $site): ?string
    {
        return $site->crux_key ?: static::globalKey();
    }

    public static function globalKey(): ?string
    {
        return Setting::get(self::SETTING) ?: (config('perf.crux_key') ?: null);
    }

    /** Where a site's key comes from: "site", "settings", "env" or null when there's none. */
    public static function sourceFor(Site $site): ?string
    {
        if ($site->crux_key) {
            return 'site';
        }

        return static::globalSource();
    }

    public static function globalSource(): ?string
    {
        if (Setting::get(self::SETTING)) {
            return 'settings';
        }

        return config('perf.crux_key') ? 'env' : null;
    }

    /** "…a1B2" so people can tell keys apart without seeing them. */
    public static function mask(?string $key): string
    {
        return $key ? '…'.substr($key, -4) : '';
    }

    /**
     * The key goes to Google in a header, never in the address: a failed request's
     * error message quotes the whole address, and those are stored, shown and logged.
     */
    public static function keyHeader(string $key): array
    {
        return ['X-Goog-Api-Key' => $key];
    }

    /**
     * Make one small CrUX request with the key. Returns null when the key works,
     * or Google's error message when it doesn't.
     */
    public static function check(string $key): ?string
    {
        try {
            $response = Http::withHeaders(self::keyHeader($key))->timeout(15)->post(
                'https://chromeuxreport.googleapis.com/v1/records:queryRecord',
                ['origin' => 'https://www.google.com', 'formFactor' => 'PHONE', 'metrics' => ['largest_contentful_paint']],
            );
        } catch (\Throwable $e) {
            return "Couldn't reach the CrUX API: ".$e->getMessage();
        }

        // 404 only means no data for the origin, which still proves the key works.
        if ($response->successful() || $response->status() === 404) {
            return null;
        }

        return static::explain($response->json('error') ?? [], $response->status());
    }

    /** Turn Google's error into what to change in Google Cloud. $api names the API the key was used for. */
    public static function explain(array $error, int $status, string $api = 'Chrome UX Report API'): string
    {
        $message = $error['message'] ?? "$api returned HTTP $status.";
        $reason = null;
        $meta = [];
        foreach ($error['details'] ?? [] as $detail) {
            if (! empty($detail['reason'])) {
                $reason = $detail['reason'];
                $meta = $detail['metadata'] ?? [];
                break;
            }
        }

        $fix = match ($reason) {
            'SERVICE_DISABLED' => "The $api isn't enabled in this key's Google Cloud project. Enable it"
                .(! empty($meta['activationUrl']) ? ' at '.$meta['activationUrl'] : ' under APIs & Services > Library')
                .', wait a minute, then save again.',
            'API_KEY_SERVICE_BLOCKED' => "This key is restricted to other APIs. In Google Cloud, go to APIs & Services > Credentials, edit the key, and add \"$api\" under API restrictions (or choose \"Don't restrict key\").",
            'RATE_LIMIT_EXCEEDED' => "The key's Google Cloud project has used up its $api quota for now. Try again later, or raise the quota in Google Cloud.",
            'API_KEY_HTTP_REFERRER_BLOCKED' => 'This key only works from certain websites. PerfWatch calls Google from its server, so under Application restrictions choose "None" or "IP addresses" with your server\'s IP.',
            'API_KEY_IP_ADDRESS_BLOCKED' => 'This key only works from certain IP addresses, and this server isn\'t one of them. Add the server\'s public IP under Application restrictions.',
            'API_KEY_ANDROID_APP_BLOCKED', 'API_KEY_IOS_APP_BLOCKED' => 'This key is restricted to a mobile app. Under Application restrictions choose "None" or "IP addresses".',
            'API_KEY_INVALID' => 'Google doesn\'t recognise this key. Check it was copied in full.',
            default => null,
        };

        return trim($message.($fix ? " $fix" : '').($reason && ! $fix ? " ($reason)" : ''));
    }

    /** Remember how the last pull for a site went, so the CrUX page can explain an empty result. */
    public static function recordPull(int $siteId, array $result): void
    {
        Cache::put("perf:crux_last:$siteId", $result + ['at' => now()->toIso8601String()], now()->addDays(30));
    }

    /** ['at', 'rows', 'targets', 'not_found' => [...], 'errors' => [...]] or null. */
    public static function lastPull(int $siteId): ?array
    {
        return Cache::get("perf:crux_last:$siteId");
    }

    /** Ask the scheduler to pull CrUX within a minute, for one site or all of them. */
    public static function requestPull(?int $siteId = null): void
    {
        $pending = Cache::get(self::REQUEST_CACHE, []);
        $pending[] = $siteId ?? 'all';
        Cache::put(self::REQUEST_CACHE, array_values(array_unique($pending)), now()->addHour());
    }

    /** Site ids requested since the last call (null = all sites), or false when nothing was requested. */
    public static function takeRequested(): array|false|null
    {
        $pending = Cache::pull(self::REQUEST_CACHE, []);
        if (! $pending) {
            return false;
        }

        return in_array('all', $pending, true) ? null : array_map('intval', $pending);
    }
}
