<?php

namespace App\Support;

use App\Models\Setting;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Process;

/**
 * Nightly backups: Postgres (sites, users, settings) and ClickHouse (all the
 * performance data) into /backups/<timestamp>/, the last few kept, then an
 * optional copy to S3-compatible storage (Cloudflare R2, Backblaze B2, AWS S3)
 * or Google Drive with rclone. Set up from Settings; values are encrypted.
 */
class Backup
{
    /**
     * Every ClickHouse table that is backed up and restored. lab_debug is left
     * out on purpose: it is throwaway debug output with a 30-day TTL. A test
     * (BackupTablesTest) fails when a table in init.sql is in neither list.
     */
    public const TABLES = ['pageviews', 'lab_runs', 'lab_task_runs', 'crux', 'errors', 'uptime_checks', 'a11y_scans', 'a11y_instances', 'heat_view_days', 'heat_click_days'];

    /** Tables deliberately not backed up. */
    // lab_debug and a11y_shots: screenshots, big and replaced by the next run (pictures last 90 days anyway).
    // a11y_readouts: screen reader transcripts, remade by every scan (also kept 90 days).
    // heat_shots: page pictures for the heatmaps, retaken weekly.
    // heat_views, heat_clicks: single visits, deleted within two days. A backup would keep them for longer.
    public const SKIPPED_TABLES = ['lab_debug', 'a11y_shots', 'a11y_readouts', 'heat_shots', 'heat_views', 'heat_clicks'];

    /** Setting keys. Secrets are only ever written, never sent back to the page. */
    public const FIELDS = [
        'backup_dest' => false,         // '', 's3' or 'drive'
        'backup_keep' => false,
        'backup_provider' => false,     // Cloudflare, AWS or Other (Backblaze B2, Wasabi...)
        'backup_endpoint' => false,
        'backup_region' => false,
        'backup_bucket' => false,
        'backup_path' => false,
        'backup_key' => false,
        'backup_secret' => true,
        'backup_drive_token' => true,
        'backup_drive_folder' => false,
    ];

    private const LAST = 'backup_last';

    private const REQUEST_CACHE = 'perf:backup_requested';

    public static function dir(): string
    {
        return rtrim((string) config('perf.backup_dir', '/backups'), '/');
    }

    /** The saved settings, secrets included (server side only). */
    public static function settings(): array
    {
        $out = [];
        foreach (array_keys(self::FIELDS) as $key) {
            $out[substr($key, 7)] = Setting::get($key) ?? '';
        }
        $out['keep'] = max(1, min(60, (int) ($out['keep'] ?: 7)));

        return $out;
    }

    public static function save(array $values): void
    {
        foreach (self::FIELDS as $key => $secret) {
            $short = substr($key, 7);
            if (! array_key_exists($short, $values)) {
                continue;
            }
            // An empty secret field means "keep the saved one".
            if ($secret && ($values[$short] === null || $values[$short] === '')) {
                continue;
            }
            Setting::put($key, $values[$short] === null ? null : (string) $values[$short]);
        }
        if (($values['dest'] ?? null) === '') {
            foreach (self::FIELDS as $key => $secret) {
                if ($secret) {
                    Setting::put($key, null);
                }
            }
        }
    }

    /** rclone settings as environment variables for a remote called "dest", and the path on it. */
    public static function remote(?array $s = null): ?array
    {
        $s ??= self::settings();
        $env = [];
        switch ($s['dest']) {
            case 's3':
                if ($s['bucket'] === '' || $s['key'] === '' || $s['secret'] === '') {
                    return null;
                }
                // Plain AWS S3 needs no endpoint. Ignore a leftover one (from R2, say) so it can't break the copy.
                if ($s['provider'] === 'AWS') {
                    $s['endpoint'] = '';
                }
                $env = [
                    'RCLONE_CONFIG_DEST_TYPE' => 's3',
                    'RCLONE_CONFIG_DEST_PROVIDER' => $s['provider'] ?: 'Other',
                    'RCLONE_CONFIG_DEST_ACCESS_KEY_ID' => $s['key'],
                    'RCLONE_CONFIG_DEST_SECRET_ACCESS_KEY' => $s['secret'],
                    'RCLONE_CONFIG_DEST_ENDPOINT' => $s['endpoint'],
                    'RCLONE_CONFIG_DEST_REGION' => $s['region'] ?: ($s['provider'] === 'Cloudflare' ? 'auto' : ''),
                    // Bucket-scoped keys (R2's, or an AWS IAM policy limited to one bucket) can't
                    // create or look up buckets, so don't try. The bucket must already exist.
                    'RCLONE_CONFIG_DEST_NO_CHECK_BUCKET' => 'true',
                    // Never pick up credentials from the container's own environment.
                    'RCLONE_CONFIG_DEST_ENV_AUTH' => 'false',
                ];
                $path = trim($s['bucket'].'/'.trim($s['path'], '/'), '/');
                break;
            case 'drive':
                if ($s['drive_token'] === '') {
                    return null;
                }
                $env = [
                    'RCLONE_CONFIG_DEST_TYPE' => 'drive',
                    'RCLONE_CONFIG_DEST_TOKEN' => $s['drive_token'],
                ];
                $path = trim($s['drive_folder'] ?: 'PerfWatch backups', '/');
                break;
            default:
                return null;
        }

        return ['env' => array_filter($env, fn ($v) => $v !== '') + ['RCLONE_CONFIG' => '/dev/null'], 'path' => "dest:$path"];
    }

    /** Human description of the destination, e.g. "Cloudflare R2: perf-backups/demo". */
    public static function describe(?array $s = null): ?string
    {
        $s ??= self::settings();

        return match ($s['dest']) {
            's3' => ($s['provider'] === 'Cloudflare' ? 'Cloudflare R2' : ($s['provider'] === 'AWS' ? 'Amazon S3' : 'S3 storage')).': '.trim($s['bucket'].'/'.trim($s['path'], '/'), '/'),
            'drive' => 'Google Drive: '.($s['drive_folder'] ?: 'PerfWatch backups'),
            default => null,
        };
    }

    /** Write, read and delete a small file at the destination. Returns an error message, or null when it works. */
    public static function check(?array $s = null): ?string
    {
        $remote = self::remote($s);
        if (! $remote) {
            return 'The destination is missing details.';
        }
        $file = $remote['path'].'/.perfwatch-check';
        $steps = [
            ['rclone', 'mkdir', $remote['path']],
            ['rclone', 'rcat', $file],
            ['rclone', 'deletefile', $file],
        ];
        foreach ($steps as $i => $cmd) {
            $p = Process::env($remote['env'])->timeout(60)->input($i === 1 ? 'ok' : null)->run($cmd);
            if (! $p->successful()) {
                return self::rcloneError($p->errorOutput() ?: $p->output());
            }
        }

        return null;
    }

    /** Make a backup now. Returns the status that was recorded. */
    public static function run(bool $upload = true): array
    {
        $started = microtime(true);
        $name = gmdate('Ymd-His');
        $dir = self::dir()."/$name";
        $status = ['at' => gmdate('c'), 'ok' => false, 'name' => $name, 'size' => 0, 'uploaded' => null, 'error' => null];

        try {
            if (! is_dir($dir) && ! @mkdir($dir, 0750, true)) {
                throw new \RuntimeException("Can't create $dir. Is the backups folder mounted?");
            }
            self::dumpPostgres("$dir/postgres.sql.gz");
            foreach (self::TABLES as $table) {
                self::dumpClickHouse($table, "$dir/clickhouse-$table.native.gz");
            }
            $status['size'] = array_sum(array_map('filesize', glob("$dir/*") ?: []));
            self::prune(self::settings()['keep']);

            if ($upload && ($remote = self::remote())) {
                $p = Process::env($remote['env'])->timeout(3600)
                    ->run(['rclone', 'sync', self::dir(), $remote['path'], '--exclude', '*.log', '--exclude', '.*']);
                if (! $p->successful()) {
                    throw new \RuntimeException('Saved on the server, but the copy to '.self::describe().' failed: '.self::rcloneError($p->errorOutput()));
                }
                $status['uploaded'] = self::describe();
            }
            $status['ok'] = true;
        } catch (\Throwable $e) {
            $status['error'] = $e->getMessage();
        }

        $status['seconds'] = round(microtime(true) - $started, 1);
        Setting::put(self::LAST, json_encode($status));

        return $status;
    }

    public static function last(): ?array
    {
        $json = Setting::get(self::LAST);

        return $json ? json_decode($json, true) : null;
    }

    /** True when the last good backup is under $hours old (so the nightly cron and the scheduler don't both run one). */
    public static function recent(int $hours = 20): bool
    {
        $last = self::last();

        return $last && $last['ok'] && strtotime($last['at']) > time() - $hours * 3600;
    }

    /** Backups on this server, newest first: [name, size in bytes]. */
    public static function local(): array
    {
        $out = [];
        foreach (glob(self::dir().'/*', GLOB_ONLYDIR) ?: [] as $d) {
            if (preg_match('/^\d{8}-\d{6}$/', basename($d))) {
                $out[] = ['name' => basename($d), 'size' => array_sum(array_map('filesize', glob("$d/*") ?: []))];
            }
        }
        usort($out, fn ($a, $b) => strcmp($b['name'], $a['name']));

        return $out;
    }

    public static function requestRun(): void
    {
        Cache::put(self::REQUEST_CACHE, true, now()->addHour());
    }

    public static function takeRequested(): bool
    {
        return (bool) Cache::pull(self::REQUEST_CACHE);
    }

    public static function isRequested(): bool
    {
        return (bool) Cache::get(self::REQUEST_CACHE);
    }

    private static function prune(int $keep): void
    {
        foreach (array_slice(self::local(), $keep) as $old) {
            Process::run(['rm', '-rf', self::dir().'/'.$old['name']]);
        }
    }

    private static function dumpPostgres(string $file): void
    {
        $db = config('database.connections.pgsql');
        self::pipe('pg_dump --clean --if-exists --no-owner | gzip > "$OUT"', [
            'PGHOST' => $db['host'], 'PGPORT' => (string) $db['port'], 'PGUSER' => $db['username'],
            'PGPASSWORD' => (string) $db['password'], 'PGDATABASE' => $db['database'], 'OUT' => $file,
        ], 'Postgres');
    }

    private static function dumpClickHouse(string $table, string $file): void
    {
        $c = config('perf.clickhouse');
        self::pipe('curl -sS --fail-with-body -H "X-ClickHouse-User: $CH_USER" -H "X-ClickHouse-Key: $CH_KEY" --data-binary "SELECT * FROM $CH_TABLE FORMAT Native" "$CH_URL" | gzip > "$OUT"', [
            'CH_USER' => $c['user'], 'CH_KEY' => (string) $c['password'], 'CH_TABLE' => $table,
            'CH_URL' => rtrim($c['url'], '/').'/?'.http_build_query(['database' => $c['database']]), 'OUT' => $file,
        ], "ClickHouse $table");
    }

    /** Run a shell pipeline with values passed as environment variables (never in the command line). */
    private static function pipe(string $script, array $env, string $what): void
    {
        $p = Process::env($env)->timeout(3600)->run(['bash', '-o', 'pipefail', '-c', $script]);
        if (! $p->successful()) {
            throw new \RuntimeException("$what backup failed: ".trim(mb_substr($p->errorOutput() ?: $p->output(), 0, 300)));
        }
    }

    /** The useful line of an rclone error. */
    private static function rcloneError(string $out): string
    {
        $lines = array_values(array_filter(array_map('trim', explode("\n", $out))));
        $line = end($lines) ?: 'unknown error';
        $line = preg_replace('/^\d{4}\/\d\d\/\d\d \d\d:\d\d:\d\d (ERROR|NOTICE|CRITICAL)\s*:\s*/', '', $line);

        return mb_substr($line, 0, 300);
    }
}
