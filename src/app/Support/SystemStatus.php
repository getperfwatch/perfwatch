<?php

namespace App\Support;

use App\Models\Site;
use App\Models\User;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Redis;
use Throwable;

/**
 * Everything PerfWatch needs to keep collecting data, checked in one place:
 * the databases, the beacon flush, the lab worker, each scheduled job, disk,
 * backups and email. Each check is ok, warn, down (data is being lost or not
 * collected) or off (not set up, or nothing recorded yet).
 */
class SystemStatus
{
    public const LEVELS = ['off' => 0, 'ok' => 1, 'warn' => 2, 'down' => 3];

    /** Scheduled jobs: heartbeat name, label, how often it should succeed, and when it matters. */
    private const JOBS = [
        'lab' => ['Lab test scheduler', 45 * 60, 'Queues each site’s Lighthouse tests every 15 minutes.'],
        'psi' => ['Google PageSpeed Insights', 26 * 3600, 'Daily at 05:07 UTC for sites that turned it on.'],
        'crux' => ['Google CrUX pull', 26 * 3600, 'Daily at 04:17 UTC.'],
        'digest' => ['Weekly summary email', 8 * 86400, 'Mondays at 07:30 UTC, for people who turned it on.'],
        'regressions' => ['Regression alerts', 3 * 3600, 'Hourly: tells people who turned it on (and the Slack or Teams channel) when a site gets clearly slower, for real visitors or in lab tests.'],
        'notices' => ['Page notices', 3 * 3600, 'Hourly: looks for pages that got heavier in lab tests or slower for real visitors, for “What needs attention”.'],
    ];

    /** The lab worker writes this between jobs; a test can take a few minutes, so allow some slack. */
    public const WORKER_STALE = 15 * 60;

    /** @return array{level: string, checks: list<array>, checkedAt: string} */
    public static function check(?int $now = null): array
    {
        $now ??= time();
        $checks = [];
        foreach (['ingest', 'redis', 'clickhouse', 'database', 'worker', 'jobs', 'backup', 'pageviews', 'disk', 'mail'] as $name) {
            try {
                array_push($checks, ...self::$name($now));
            } catch (Throwable $e) {
                $checks[] = self::row($name, ucfirst($name), 'down', 'Couldn’t check: '.mb_substr($e->getMessage(), 0, 200));
            }
        }

        return ['level' => self::worst(array_column($checks, 'level')), 'checks' => $checks, 'checkedAt' => gmdate('Y-m-d H:i:s', $now)];
    }

    /** The overall level, cached briefly: every admin page asks for it to colour the sidebar dot. */
    public static function level(): string
    {
        return Cache::remember('perf:status:level', 30, fn () => self::check()['level']);
    }

    public static function worst(array $levels): string
    {
        $worst = 'ok';
        foreach ($levels as $l) {
            if (self::LEVELS[$l] > self::LEVELS[$worst]) {
                $worst = $l;
            }
        }

        return $worst;
    }

    // ----- Checks ---------------------------------------------------------

    private static function ingest(int $now): array
    {
        $s = Ingest::status($now);
        $summary = $s['ok']
            ? ($s['lastFlush'] ? 'Page views last moved into ClickHouse '.self::ago($now - $s['lastFlush']).' ago' : 'Waiting for the first flush').
                ' · '.$s['queued'].' waiting'
            : $s['problem'];

        $row = self::row('ingest', 'Page views from visitors', $s['ok'] ? 'ok' : 'down', $summary,
            'The beacon endpoint queues each page view in Redis; the flush job moves them into ClickHouse every 10 seconds.');
        $row['actions'] = ['flush', 'clearLocks', 'testBeacon'];
        // Page views received per minute over the last hour, across all sites.
        $row['spark'] = self::perMinute($now);

        return [$row];
    }

    private static function redis(int $now): array
    {
        $ms = self::time(fn () => Redis::ping());

        return [self::row('redis', 'Redis', $ms > 500 ? 'warn' : 'ok', "Answering in {$ms} ms", 'Holds incoming page views, the lab queue, the cache and sessions.')];
    }

    private static function clickhouse(int $now): array
    {
        $ch = ClickHouse::make();
        $ms = self::time(fn () => $ch->select('SELECT 1 AS one'));
        $bytes = (int) ($ch->select('SELECT sum(bytes_on_disk) AS b FROM system.parts WHERE database = currentDatabase() AND active')[0]['b'] ?? 0);

        return [self::row('clickhouse', 'ClickHouse', $ms > 1000 ? 'warn' : 'ok', "Answering in {$ms} ms · ".self::bytes($bytes).' of data',
            'Stores page views, errors, lab results and CrUX history.')];
    }

    private static function database(int $now): array
    {
        $ms = self::time(fn () => DB::select('select 1'));

        return [self::row('database', 'App database', $ms > 500 ? 'warn' : 'ok', "Answering in {$ms} ms", 'Users, sites, settings and release markers.')];
    }

    private static function worker(int $now): array
    {
        $last = Heartbeat::get(['lab-worker'])['lab-worker'];
        $queued = (int) Redis::llen(config('perf.lab_queue'));
        $latest = ClickHouse::make()->select('SELECT toUnixTimestamp(max(run_at)) AS at, argMax(error, run_at) AS error FROM lab_runs WHERE source = {s:String}', ['s' => 'local'])[0] ?? [];

        $level = match (true) {
            $last === null => 'off',
            $now - $last > self::WORKER_STALE => 'down',
            default => 'ok',
        };
        $parts = [$last === null ? 'No sign of the worker yet' : 'Last seen '.self::ago($now - $last).' ago', "$queued tests queued"];
        if (! empty($latest['at'])) {
            $parts[] = 'last test '.self::ago($now - (int) $latest['at']).' ago'.(($latest['error'] ?? '') !== '' ? ' (failed: '.mb_substr($latest['error'], 0, 120).')' : '');
        }

        return [self::row('worker', 'Lab worker', $level, implode(' · ', $parts), 'Runs the Lighthouse tests. If it’s down, lab scores stop updating.'.self::calibration())];
    }

    /** How the worker matched its CPU slowdown to this server's speed, written after each test. */
    private static function calibration(): string
    {
        $c = json_decode((string) Redis::get('perf:lab:calibration'), true);
        if (! is_array($c) || empty($c['index'])) {
            return '';
        }
        $index = (int) round($c['index']);
        $x = rtrim(rtrim(number_format((float) $c['multiplier'], 1), '0'), '.');
        $text = " This server scores {$index} on Lighthouse’s CPU benchmark (a mid-range phone is about ".($c['target'] ?? 450).')'
            .(! empty($c['fixed']) ? ", and mobile tests slow it {$x}× as set in LAB_CPU_MULTIPLIER." : ", so mobile tests slow it {$x}× instead of Lighthouse’s usual 4×.");
        if ($index < 1000) {
            $text .= ' Desktop tests can’t be sped up, so desktop TBT reads higher than on a fast computer.';
        }

        return $text;
    }

    private static function jobs(int $now): array
    {
        $beats = Heartbeat::get(array_keys(self::JOBS));
        $needed = [
            'lab' => Site::query()->exists(),
            'psi' => Site::where('psi_enabled', true)->exists(),
            'crux' => Crux::globalKey() !== null || Site::whereNotNull('crux_key')->exists(),
            'digest' => User::where('digest', true)->exists(),
            'regressions' => User::where('alerts', true)->exists() || AlertWebhook::url() !== null,
            'notices' => Site::query()->exists(),
        ];
        $rows = [];
        foreach (self::JOBS as $job => [$label, $every, $help]) {
            $last = $beats[$job];
            [$level, $summary] = match (true) {
                ! $needed[$job] => ['off', 'Not in use'],
                $last === null => ['off', 'No run recorded yet'],
                $now - $last > $every => ['warn', 'Last ran '.self::ago($now - $last).' ago, later than expected'],
                default => ['ok', 'Last ran '.self::ago($now - $last).' ago'],
            };
            if ($job === 'psi' && $needed[$job]) {
                [$level, $summary] = self::psiResults($now, $level, $summary);
            }
            if ($job === 'regressions' && $needed[$job]) {
                $help .= ' '.self::alertRules();
            }
            $rows[] = self::row("job-$job", $label, $level, $summary, $help);
        }

        return $rows;
    }

    /** The PSI job runs even when Google fails every test, so add how the tests themselves went. */
    private static function psiResults(int $now, string $level, string $summary): array
    {
        try {
            $h = Psi::health(Site::where('psi_enabled', true)->pluck('id')->all());
        } catch (Throwable) {
            return [$level, $summary]; // ClickHouse has its own row here.
        }
        if (! $h['total']) {
            return $h['lastSuccess'] ? ['warn', $summary.' · no tests in the last 7 days'] : [$level, $summary];
        }
        if (! $h['failed']) {
            return [$level, $summary.' · all '.$h['total'].' tests in the last 7 days worked'];
        }
        $summary .= " · {$h['failed']} of {$h['total']} tests failed in the last 7 days · "
            .($h['lastSuccess'] ? 'last worked '.self::ago($now - $h['lastSuccess']).' ago' : 'none has worked yet')
            .' · most common error: '.mb_substr($h['error'], 0, 160);

        return [$h['failed'] * 2 >= $h['total'] ? 'warn' : $level, $summary];
    }

    /** The alert thresholds in a sentence, then this week's near misses, to show whether they're set right. */
    private static function alertRules(): string
    {
        $a = config('perf.alerts');
        $text = sprintf('It alerts at %d%% worse and at least %s LCP, %s INP or %s CLS, with %d page views in the last day; lab tests at a %d-point score drop. Change these with the ALERT_ settings in .env.',
            round($a['min_change'] * 100), Regressions::amount('lcp', $a['min_absolute']['lcp']), Regressions::amount('inp', $a['min_absolute']['inp']),
            Regressions::amount('cls', $a['min_absolute']['cls']), $a['min_views_recent'], $a['lab']['score_drop']);
        $near = array_values(NearMisses::all());
        if (! $near) {
            return $text.' No near misses in the last 7 days.';
        }
        $list = array_map(fn ($n) => "{$n['site']} {$n['what']} {$n['change']}: {$n['why']}", array_slice($near, 0, 3));

        return $text.' Near misses in the last 7 days ('.count($near).'): '.implode('; ', $list).(count($near) > 3 ? '; …' : '').'.';
    }

    private static function backup(int $now): array
    {
        $last = Backup::last();
        $offsite = Backup::remote() !== null;
        [$level, $summary] = match (true) {
            $last === null => ['warn', 'No backup yet'],
            ! $last['ok'] => ['warn', 'The last backup failed'.(isset($last['error']) ? ': '.mb_substr((string) $last['error'], 0, 160) : '')],
            strtotime($last['at']) < $now - 26 * 3600 => ['warn', 'Last backup '.Carbon::parse($last['at'])->diffForHumans()],
            default => ['ok', 'Last backup '.Carbon::parse($last['at'])->diffForHumans()],
        };
        $summary .= $offsite ? ' · copied to '.Backup::describe() : ' · kept on this server only';
        if (! $offsite && $level === 'ok') {
            $level = 'warn';
        }

        $row = self::row('backup', 'Backups', $level, $summary, 'Nightly at 03:47 UTC. A copy off the server survives the server being lost.');
        $row['link'] = ['label' => 'Backup settings', 'href' => route('settings', [], false).'#backups'];

        return [$row];
    }

    /** Page views past 90 days: deleted nightly once turned on, and kept where a site's monthly reports couldn't be saved. */
    private static function pageviews(int $now): array
    {
        $label = 'Page views past 90 days';
        $help = 'Each month’s figures are saved for the client report, then page views older than 90 days are deleted. Turn it on in Settings.';
        $failing = Site::whereNotNull('pageviews_trim_error')->orderBy('name')->get(['name', 'pageviews_trim_error']);
        if ($failing->isNotEmpty()) {
            $summary = ($failing->count() === 1 ? $failing->first()->name.' keeps its page views' : $failing->count().' sites keep their page views')
                .' past 90 days. '.mb_substr((string) $failing->first()->pageviews_trim_error, 0, 200);

            return [self::row('pageviews', $label, 'warn', $summary, $help)];
        }
        if (! PageViewTrim::enabled()) {
            return [self::row('pageviews', $label, 'off', 'Kept for 13 months. The 90-day clean-up is not on yet.', $help)];
        }
        $last = Heartbeat::get(['trim'])['trim'];
        if ($last === null) {
            return [self::row('pageviews', $label, 'off', 'The clean-up is on and waiting for its first run (03:37 UTC).', $help)];
        }
        $level = $now - $last > 26 * 3600 ? 'warn' : 'ok';

        return [self::row('pageviews', $label, $level, 'Clean-up last ran '.self::ago($now - $last).' ago · older page views deleted nightly', $help)];
    }

    private static function disk(int $now): array
    {
        $path = storage_path();
        $free = @disk_free_space($path) ?: 0;
        $total = @disk_total_space($path) ?: 0;
        if ($total <= 0) {
            return [self::row('disk', 'Disk space', 'off', 'Couldn’t read the disk size')];
        }
        $pct = $free / $total * 100;
        $level = $pct < 5 ? 'down' : ($pct < 15 ? 'warn' : 'ok');

        return [self::row('disk', 'Disk space', $level, self::bytes((int) $free).' free of '.self::bytes((int) $total).' ('.round($pct).'%)',
            'When the disk fills, ClickHouse stops accepting page views.')];
    }

    private static function mail(int $now): array
    {
        $ready = self::mailReady();
        $row = self::row('mail', 'Email', $ready ? 'ok' : 'off',
            $ready ? 'Set up · sent from '.(config('mail.from.address') ?: 'the default address') : 'Not set up, so outage alerts and weekly summaries can’t be sent',
            'Admins get an email when something here goes down, and again when it recovers.');
        $row['actions'] = $ready ? ['testMail'] : [];
        $row['link'] = ['label' => 'Email settings', 'href' => route('settings', [], false).'#email'];

        return [$row];
    }

    public static function mailReady(): bool
    {
        return MailSettings::saved() || ! in_array(config('mail.default'), ['log', 'array', null], true);
    }

    // ----- Helpers --------------------------------------------------------

    private static function row(string $key, string $label, string $level, string $summary, ?string $help = null): array
    {
        return ['key' => $key, 'label' => $label, 'level' => $level, 'summary' => $summary, 'help' => $help];
    }

    /** @return list<array{t: string, n: int}> the last 60 minutes, oldest first, gaps filled with 0 */
    private static function perMinute(int $now): array
    {
        try {
            $rows = ClickHouse::make()->select('
                SELECT toUnixTimestamp(toStartOfMinute(received_at)) AS t, count() AS n
                FROM pageviews WHERE received_at >= now() - INTERVAL 60 MINUTE AND started_at >= now() - INTERVAL 1 DAY
                GROUP BY t
            ');
        } catch (Throwable) {
            return [];
        }
        $by = array_column($rows, 'n', 't');
        $start = intdiv($now, 60) * 60 - 59 * 60;
        $out = [];
        for ($t = $start; $t <= $start + 59 * 60; $t += 60) {
            $out[] = ['t' => gmdate('H:i', $t), 'n' => (int) ($by[$t] ?? 0)];
        }

        return $out;
    }

    private static function time(callable $fn): int
    {
        $t = hrtime(true);
        $fn();

        return (int) round((hrtime(true) - $t) / 1e6);
    }

    public static function ago(int $seconds): string
    {
        return match (true) {
            $seconds < 90 => $seconds.' s',
            $seconds < 5400 => round($seconds / 60).' min',
            $seconds < 172800 => round($seconds / 3600).' h',
            default => round($seconds / 86400).' days',
        };
    }

    private static function bytes(int $b): string
    {
        foreach (['TB' => 1e12, 'GB' => 1e9, 'MB' => 1e6, 'KB' => 1e3] as $unit => $size) {
            if ($b >= $size) {
                return round($b / $size, $b >= 10 * $size ? 0 : 1)." $unit";
            }
        }

        return "$b B";
    }
}
