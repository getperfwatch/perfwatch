<?php

namespace App\Support;

use App\Models\Setting;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Str;
use Throwable;

/**
 * Which PerfWatch this is, and whether a newer release is out. A daily check
 * asks GitHub's public releases API (no token, nothing about this install is
 * sent) and keeps the answer in settings, so pages never wait on GitHub.
 */
class Releases
{
    /** The releases we kept from the last check: newest first, drafts and pre-releases left out. */
    public const KEY = 'releases';

    public const CHECKED_KEY = 'releases_checked_at';

    /** The newest release's version on its own, read on every admin page for the sidebar badge. */
    public const LATEST_KEY = 'releases_latest';

    /** How many releases to keep. */
    public const KEEP = 30;

    public static function current(): string
    {
        return (string) config('perf.version', 'dev');
    }

    /**
     * 1.2.3 → ['1.2.3', 0]; 1.2.3-4-gabc1234 (four commits after 1.2.3) → ['1.2.3', 4];
     * anything else (dev, a bare commit) → null: we can't tell where it stands.
     *
     * @return array{0: string, 1: int}|null
     */
    public static function parse(?string $version): ?array
    {
        if ($version && preg_match('/^v?(\d+\.\d+\.\d+)(?:-(\d+)-g[0-9a-f]+)?$/i', trim($version), $m)) {
            return [$m[1], (int) ($m[2] ?? 0)];
        }

        return null;
    }

    /** Ask GitHub for the releases and keep them. Returns an error message, or null when it worked. */
    public static function check(): ?string
    {
        $repo = (string) config('perf.release_repo');
        if (! preg_match('#^[\w.-]+/[\w.-]+$#', $repo)) {
            return 'PERFWATCH_RELEASE_REPO should look like owner/repo.';
        }
        try {
            $res = Http::timeout(10)->withUserAgent('PerfWatch')->acceptJson()
                ->get("https://api.github.com/repos/$repo/releases", ['per_page' => self::KEEP]);
        } catch (Throwable $e) {
            return 'Couldn’t reach GitHub: '.mb_substr($e->getMessage(), 0, 200);
        }
        if (! $res->successful() || ! is_array($res->json())) {
            return "GitHub answered {$res->status()}.";
        }

        $kept = [];
        foreach ($res->json() as $r) {
            if (! is_array($r) || ($r['draft'] ?? false) || ($r['prerelease'] ?? false) || ! self::parse($r['tag_name'] ?? null)) {
                continue;
            }
            $kept[] = [
                'version' => self::parse($r['tag_name'])[0],
                'tag' => (string) $r['tag_name'],
                'name' => mb_substr((string) ($r['name'] ?: $r['tag_name']), 0, 200),
                'body' => mb_substr((string) ($r['body'] ?? ''), 0, 20000),
                'published_at' => $r['published_at'] ?? null,
                'url' => str_starts_with((string) ($r['html_url'] ?? ''), 'https://github.com/') ? $r['html_url'] : null,
            ];
        }
        usort($kept, fn ($a, $b) => version_compare($b['version'], $a['version']));
        $kept = array_slice($kept, 0, self::KEEP);

        Setting::put(self::KEY, json_encode($kept));
        Setting::put(self::LATEST_KEY, $kept[0]['version'] ?? null);
        Setting::put(self::CHECKED_KEY, (string) time());

        return null;
    }

    /** @return list<array{version: string, tag: string, name: string, body: string, published_at: ?string, url: ?string}> */
    public static function known(): array
    {
        $list = json_decode((string) Setting::get(self::KEY), true);

        return is_array($list) ? $list : [];
    }

    /** Is a newer release out than the one running? Null when we can't tell (not checked, or a dev build). */
    public static function updateAvailable(?string $latest = null): ?bool
    {
        $latest ??= Setting::get(self::LATEST_KEY);
        $current = self::parse(self::current());
        if (! $latest || ! $current) {
            return null;
        }

        return version_compare($latest, $current[0], '>');
    }

    /** For the Upgrade page: where this install stands, and the notes for every release after it. */
    public static function state(): array
    {
        $known = self::known();
        $current = self::parse(self::current());
        $latest = $known[0]['version'] ?? null;
        $checked = Setting::get(self::CHECKED_KEY);

        $newer = $current ? array_values(array_filter($known, fn ($r) => version_compare($r['version'], $current[0], '>'))) : [];

        return [
            'current' => self::current(),
            'currentBase' => $current[0] ?? null,
            'ahead' => $current[1] ?? 0,
            'latest' => $latest,
            'available' => self::updateAvailable($latest),
            'checkedAt' => $checked ? date(DATE_ATOM, (int) $checked) : null,
            'checkEnabled' => (bool) config('perf.update_check'),
            'repo' => (string) config('perf.release_repo'),
            'newer' => array_map(fn ($r) => self::present($r), $newer),
        ];
    }

    /** A release as the page shows it: its notes as HTML (raw HTML in them escaped, unsafe links dropped). */
    public static function present(array $r): array
    {
        return [
            'version' => $r['version'], 'name' => $r['name'], 'published_at' => $r['published_at'], 'url' => $r['url'],
            'html' => self::markdown($r['body']),
        ];
    }

    public static function markdown(string $md): string
    {
        return trim($md) === '' ? '' : Str::markdown($md, ['html_input' => 'escape', 'allow_unsafe_links' => false]);
    }

    /** The changelog that came with this build (CHANGELOG.md), or the release notes we know when it's missing. */
    public static function changelog(): string
    {
        $file = base_path('CHANGELOG.md');
        if (is_file($file)) {
            return self::markdown((string) file_get_contents($file));
        }
        $md = "# Changelog\n";
        foreach (self::known() as $r) {
            $date = $r['published_at'] ? ' ('.substr($r['published_at'], 0, 10).')' : '';
            $md .= "\n## {$r['version']}$date\n\n".trim($r['body'])."\n";
        }

        return self::markdown($md);
    }
}
