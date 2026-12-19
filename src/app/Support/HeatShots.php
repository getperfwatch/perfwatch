<?php

namespace App\Support;

use App\Models\Site;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;

/**
 * Pictures of a site's pages for the heatmaps: one example page per page type,
 * for each device, and any single page somebody asks for. The lab worker takes them (lab-worker/heat-shot.js),
 * behind lab tests and PDFs, and says where each clicked element is and what
 * it's called. The names come from the worker's own copy of the page, never
 * from a visitor.
 */
class HeatShots
{
    public const DEVICES = ['mobile', 'tablet', 'desktop'];

    /** The `chosen` column: the most viewed page, a page somebody picked as its type's example, or a page pictured only for its own clicks. */
    public const AUTO = 0;

    public const EXAMPLE = 1;

    public const SINGLE = 2;

    /** Page types pictured per site, the most viewed ones. */
    public const MAX_TYPES = 10;

    /** Page views a page type needs on a device before it's pictured on schedule. */
    public const MIN_VIEWS = 10;

    /** How far back the choice of page and elements looks. */
    private const DAYS = 28;

    private const RETAKE_DAYS = 7;

    private const RETRY_DAYS = 1;

    private const MAX_SELECTORS = 200;

    /** After this a queued picture that never came back no longer counts as on its way. */
    private const PENDING_HOURS = 2;

    private ?array $newest = null;

    public function __construct(private ClickHouse $ch, private Site $site) {}

    /** The newest picture of a page type's example, or of one page ($path), without the image itself; null when there isn't one. */
    public function latest(string $template, string $device, ?string $path = null): ?array
    {
        $row = $this->ch->select("
            SELECT shot_id, toUnixTimestamp(taken_at) AS taken, path, chosen, width, height, page_height, elements
            FROM heat_shots
            WHERE site_id = {site:UInt32} AND template = {template:String} AND device = {device:String} AND error = '' AND {$this->scope($path)}
            ORDER BY taken_at DESC LIMIT 1
        ", ['site' => $this->site->id, 'template' => $template, 'device' => $device, 'path' => (string) $path])[0] ?? null;

        return $row ? ['elements' => json_decode($row['elements'], true) ?: []] + $row : null;
    }

    /** The WebP itself; null when it isn't this site's or is gone. */
    public function image(string $shotId): ?string
    {
        $row = $this->ch->select("
            SELECT image FROM heat_shots WHERE site_id = {site:UInt32} AND shot_id = {shot:String} AND error = '' LIMIT 1
        ", ['site' => $this->site->id, 'shot' => $shotId])[0] ?? null;

        return $row ? (base64_decode($row['image'], true) ?: null) : null;
    }

    /** The elements in each newest picture. A type's example comes before its single pages. */
    private function newest(): array
    {
        return $this->newest ??= array_map(fn ($r) => ['found' => json_decode($r['found'], true) ?: []] + $r, $this->ch->select("
            SELECT template, device, chosen = ".self::SINGLE." AS single, max(taken_at) AS last, argMax(elements, taken_at) AS found, argMax(page_height, taken_at) AS height
            FROM heat_shots WHERE site_id = {site:UInt32} AND error = ''
            GROUP BY template, device, single, if(single, path, '') ORDER BY template, single, device DESC, last DESC
        ", ['site' => $this->site->id]));
    }

    /** How far down the page each element is, on its type's example: page type => device => selector => percent. */
    public function places(): array
    {
        $places = [];
        foreach ($this->newest() as $row) {
            foreach ($row['single'] ? [] : $row['found'] as $e) {
                if (isset($e['box'])) {
                    $places[$row['template']][$row['device']][$e['s']] = self::place($e, (int) $row['height']);
                }
            }
        }

        return $places;
    }

    /** How far down a page its middle is, in percent. Something fixed to the window, like a chat button, is seen by everyone. */
    public static function place(array $element, int $pageHeight): float
    {
        [, $top, , $height] = $element['box'];

        return ! empty($element['fixed']) || $pageHeight <= 0 ? 0 : max(0, min(100, 100 * ($top + $height / 2) / $pageHeight));
    }

    /** What each element is called in the newest pictures: page type => selector => name. The type's example goes before single pages. */
    public function names(): array
    {
        $names = [];
        foreach ($this->newest() as $row) {
            foreach ($row['found'] as $e) {
                if (($e['name'] ?? '') !== '') {
                    $names[$row['template']][$e['s']] ??= $e['name'];
                }
            }
        }

        return $names;
    }

    /** The last try at each page type's example on each device, or at one page ($path), worked or not, keyed by self::key(). */
    public function tries(?string $path = null): array
    {
        $rows = $this->ch->select("
            SELECT template, device, max(taken_at) AS last, toUnixTimestamp(last) AS taken,
                argMax(shot_id, taken_at) AS id, argMax(error, taken_at) AS why, argMax(path, taken_at) AS page, argMax(chosen, taken_at) AS picked,
                countIf(error = '') AS good
            FROM heat_shots WHERE site_id = {site:UInt32} AND {$this->scope($path)}
            GROUP BY template, device
        ", ['site' => $this->site->id, 'path' => (string) $path]);

        return array_column(array_map(fn ($r) => ['key' => self::key($r['template'], $r['device'])] + $r, $rows), null, 'key');
    }

    /** The page types worth a picture, with their most viewed pages, busiest types first. */
    public function wanted(): array
    {
        $rows = $this->ch->select("
            SELECT template, device, sum(t.views) AS views, topKWeightedIf(1)(path, t.views, ".BeaconRow::REAL_PATH_SQL.")[1] AS page
            FROM ".HeatDays::views($this->recent()." AND template != ''").' AS t
            GROUP BY template, device
        ', $this->p());
        $types = [];
        foreach ($rows as $r) {
            $types[$r['template']] = ($types[$r['template']] ?? 0) + (int) $r['views'];
        }
        arsort($types);
        $order = array_flip(array_map('strval', array_keys(array_slice($types, 0, self::MAX_TYPES, true))));
        $rows = array_values(array_filter($rows, fn ($r) => isset($order[$r['template']]) && in_array($r['device'], self::DEVICES, true) && (int) $r['views'] >= self::MIN_VIEWS && $r['page'] !== ''));
        $device = array_flip(self::DEVICES);
        usort($rows, fn ($a, $b) => [$order[$a['template']], $device[$a['device']]] <=> [$order[$b['template']], $device[$b['device']]]);

        return $rows;
    }

    /** The most viewed pages of one type on one device, for choosing which to picture. */
    public function pages(string $template, string $device, int $limit = 50): array
    {
        return array_column($this->ch->select("
            SELECT path, sum(t.views) AS total FROM ".HeatDays::views($this->recent().' AND template = {template:String} AND device = {device:String} AND '.BeaconRow::REAL_PATH_SQL)." AS t
            GROUP BY path ORDER BY total DESC, path LIMIT $limit
        ", $this->p() + ['template' => $template, 'device' => $device]), 'path');
    }

    /** Whether visitors opened this page, as this type and on this device. */
    public function opened(string $template, string $device, string $path): bool
    {
        return $this->ch->select('SELECT 1 FROM '.HeatDays::views($this->recent().' AND template = {template:String} AND device = {device:String} AND path = {path:String}').' LIMIT 1',
            $this->p() + ['template' => $template, 'device' => $device, 'path' => $path]) !== [];
    }

    /** Whether a picture has been asked for and hasn't come back. $lastId is the last try's id. $path: one page's own picture. */
    public function pending(string $template, string $device, ?string $lastId, ?string $path = null): bool
    {
        $id = Cache::get($this->cacheKey($template, $device, $path));

        return $id !== null && $id !== $lastId;
    }

    /** Ask for one picture. False when the page isn't one the lab may open. */
    public function queue(string $template, string $device, string $path, int $chosen = self::AUTO): bool
    {
        $url = rtrim((string) $this->site->origin, '/').'/'.ltrim($path, '/');
        if (! LabTasks::allowed($this->site, $url) || LabTasks::privateHost((string) parse_url($url, PHP_URL_HOST))) {
            return false;
        }
        $only = $chosen === self::SINGLE ? $path : null;
        $where = $this->recent().' AND template = {template:String} AND device = {device:String}'.($only !== null ? ' AND path = {path:String}' : '');
        $selectors = array_column($this->ch->select('
            SELECT selector, sum(t.clicks) AS total FROM '.HeatDays::clicks($where).' AS t
            GROUP BY selector ORDER BY total DESC, selector LIMIT '.self::MAX_SELECTORS,
            $this->p() + ['template' => $template, 'device' => $device, 'path' => $path]), 'selector');
        $id = (string) Str::uuid();
        // Before the job goes in, so a quick worker can't finish it first.
        Cache::put($this->cacheKey($template, $device, $only), $id, now()->addHours(self::PENDING_HOURS));
        Redis::rpush(config('perf.a11y_queue'), json_encode([
            'kind' => 'heat_shot', 'site_id' => $this->site->id, 'shot_id' => $id, 'template' => $template, 'device' => $device,
            'path' => $path, 'chosen' => $chosen, 'url' => $url, 'selectors' => $selectors,
            'auth' => LabTasks::authFor($this->site, $url), 'queued_at' => now()->toIso8601String(),
        ], JSON_UNESCAPED_SLASHES));

        return true;
    }

    /**
     * Queue every picture that's missing or old: a week after the last one, or
     * a day after a try that failed. After a release ($released), anything over
     * a day old. An example somebody picked stays the one pictured. Single
     * pages are only retaken when somebody asks.
     */
    public function queueDue(bool $released = false): int
    {
        if (self::pretend($this->site)) {
            return 0;
        }
        $tries = $this->tries();
        $queued = 0;
        foreach ($this->wanted() as $w) {
            $last = $tries[self::key($w['template'], $w['device'])] ?? null;
            $days = $released || ($last && $last['why'] !== '') ? self::RETRY_DAYS : self::RETAKE_DAYS;
            // An hour's grace, so an hourly check keeps each site at about the same time of day.
            if ($last && (int) $last['taken'] > now()->subDays($days)->addHour()->getTimestamp()) {
                continue;
            }
            if ($this->pending($w['template'], $w['device'], $last['id'] ?? null)) {
                continue;
            }
            $chosen = $last && (int) $last['picked'] === self::EXAMPLE;
            $queued += (int) $this->queue($w['template'], $w['device'], $chosen ? $last['page'] : $w['page'], $chosen ? self::EXAMPLE : self::AUTO);
        }

        return $queued;
    }

    /** Names kept for examples never lead to a real site (the demo shop uses one), so there's nothing to picture. */
    public static function pretend(Site $site): bool
    {
        return (bool) preg_match('/\.(example|invalid|test)$/i', (string) $site->host());
    }

    /** Why a try failed, in words rather than the browser's codes. */
    public static function reason(string $error): string
    {
        return match (true) {
            str_contains($error, 'ERR_NAME_NOT_RESOLVED') => "That address couldn't be found",
            (bool) preg_match('/ERR_(CERT|SSL)/', $error) => "The site's security certificate was refused",
            str_contains($error, 'ERR_TOO_MANY_REDIRECTS') => 'The page kept redirecting',
            (bool) preg_match('/ERR_(CONNECTION|ADDRESS|TIMED_OUT|EMPTY_RESPONSE)/', $error) => "The site didn't answer",
            (bool) preg_match('/Navigation timeout/i', $error) => 'The page took too long to load',
            (bool) preg_match('/net::(ERR_\w+)/', $error, $m) => "The page couldn't be opened ($m[1])",
            default => rtrim($error, '.'),
        };
    }

    public static function key(string $template, string $device): string
    {
        return $device.':'.$template;
    }

    private function cacheKey(string $template, string $device, ?string $path = null): string
    {
        return "heat_shot:{$this->site->id}:".md5(self::key($template, $device).($path === null ? '' : "\n$path"));
    }

    /** The type's example, or any picture of one page: an example serves its own page too. */
    private function scope(?string $path): string
    {
        return $path === null ? 'chosen != '.self::SINGLE : 'path = {path:String}';
    }

    private function recent(): string
    {
        return 'site_id = {site:UInt32} AND day >= {since:Date}';
    }

    private function p(): array
    {
        return ['site' => $this->site->id, 'since' => now()->utc()->subDays(self::DAYS)->format('Y-m-d')];
    }
}
