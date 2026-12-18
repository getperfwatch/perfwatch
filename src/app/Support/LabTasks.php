<?php

namespace App\Support;

use App\Models\LabFlow;
use App\Models\LabTask;
use App\Models\Site;
use App\Models\User;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\Validator;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;

/**
 * Staging checks and experiments: queue them for the lab worker, then judge
 * the results once they're all in. Results are read from ClickHouse when
 * someone looks (CI polling, or the page), so nothing needs to run on a timer.
 */
class LabTasks
{
    public const CHECK_METRICS = ['score', 'lcp', 'tbt'];

    /** Hosts a check may test: the site's own, plus its staging hosts. */
    public static function allowedHosts(Site $site): array
    {
        return array_values(array_unique(array_merge([$site->host()], $site->staging_hosts ?? [])));
    }

    /** True for localhost and for an IP address in a private, loopback, link-local or reserved range. */
    public static function privateHost(string $host): bool
    {
        $host = strtolower(trim($host, "[] \t."));
        $allow = array_filter(array_map('trim', explode(',', strtolower((string) config('perf.lab_allow_private_hosts')))));
        if ($host === '' || in_array($host, $allow, true)) {
            return false;
        }
        if ($host === 'localhost' || str_ends_with($host, '.localhost')) {
            return true;
        }
        // An address Chrome would read as one, like 2130706433 or 0x7f.1, counts too.
        $ip = filter_var($host, FILTER_VALIDATE_IP) ? $host : (preg_match('/^(0x[0-9a-f]+|\d+)(\.(0x[0-9a-f]+|\d+)){0,3}$/', $host) ? 'numeric' : null);
        if ($ip === null) {
            return false;
        }
        if ($ip === 'numeric') {
            return true;
        }
        // IPv4-mapped IPv6 (::ffff:10.0.0.1) is judged by its IPv4 address.
        if (preg_match('/^::ffff:(\d+\.\d+\.\d+\.\d+)$/', $ip, $m)) {
            $ip = $m[1];
        }
        if (filter_var($ip, FILTER_VALIDATE_IP, FILTER_FLAG_NO_PRIV_RANGE | FILTER_FLAG_NO_RES_RANGE) === false) {
            return true;
        }

        // PHP's flags miss a few ranges the lab also refuses.
        return (bool) preg_match('/^(100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.|169\.254\.|198\.1[89]\.|2(2[4-9]|[3-5]\d)\.|fe[89ab][0-9a-f]:|f[cd][0-9a-f]{2}:|ff[0-9a-f]{2}:|::1?$|64:ff9b:)/', $ip);
    }

    /**
     * Refuse a URL whose host is localhost or a private IP address, with a message
     * that says why. The worker checks again, including what a name resolves to.
     *
     * @throws ValidationException
     */
    public static function assertPublic(string $url, string $field): void
    {
        $host = (string) parse_url($url, PHP_URL_HOST);
        if (self::privateHost($host)) {
            throw ValidationException::withMessages([$field => "\"$host\" is a private or local address, which the lab can't test. Use a public host name; if your staging really is on a private network, an admin can set LAB_ALLOW_PRIVATE_HOSTS."]);
        }
    }

    public static function allowed(Site $site, string $url): bool
    {
        $host = strtolower((string) parse_url($url, PHP_URL_HOST));

        return in_array(parse_url($url, PHP_URL_SCHEME), ['http', 'https'], true) && in_array($host, self::allowedHosts($site), true);
    }

    /**
     * The HTTP auth for a URL on a staging host, for the worker. It answers
     * only those hosts' own auth challenges, so the password never goes to a
     * third party.
     */
    public static function authFor(Site $site, string $url): ?array
    {
        $auth = $site->staging_auth;
        $host = strtolower((string) parse_url($url, PHP_URL_HOST));
        if (! is_array($auth) || ($auth['username'] ?? '') === '' || ! in_array($host, $site->staging_hosts ?? [], true)) {
            return null;
        }

        return ['username' => $auth['username'], 'password' => $auth['password'] ?? '', 'hosts' => array_values($site->staging_hosts)];
    }

    private static function push(array $job): void
    {
        Redis::rpush(config('perf.lab_queue'), json_encode($job + ['throttling' => LabThrottling::current(), 'queued_at' => now()->toIso8601String()], JSON_UNESCAPED_SLASHES));
    }

    /**
     * Test the site's lab pages on another host (staging) before a release.
     * $paths defaults to the site's lab-test paths, $devices to its devices.
     */
    public static function queueCheck(Site $site, string $baseUrl, ?string $release = null, ?array $paths = null, ?array $devices = null, ?User $by = null, bool|string $a11y = false): LabTask
    {
        $base = rtrim($baseUrl, '/');
        $paths = $paths ?: array_values(array_unique(array_map(fn ($u) => (string) (parse_url($u, PHP_URL_PATH) ?: '/'), $site->lab_urls ?? ['/'])));
        $devices = $devices ?: ($site->lab_devices ?: ['mobile']);
        $task = LabTask::create([
            'site_id' => $site->id, 'kind' => 'check', 'name' => $release ? "Release $release" : 'Staging check',
            'spec' => ['base' => $base, 'paths' => $paths, 'devices' => $devices], 'expected' => count($paths) * count($devices),
            'release' => $release, 'created_by' => $by?->id,
        ]);
        foreach ($paths as $path) {
            $url = $base.'/'.ltrim($path, '/');
            foreach ($devices as $device) {
                self::push(['task_id' => $task->id, 'task_kind' => 'check', 'site_id' => $site->id, 'url' => $url, 'device' => $device,
                    'runs' => 3, 'auth' => self::authFor($site, $url)]);
            }
        }
        if ($a11y) {
            $task->update(['spec' => $task->spec + ['a11y' => A11y\Gate::queue($task, $a11y === 'warn' ? 'warn' : 'fail')->id]]);
        }

        return $task;
    }

    /**
     * A staging check from the dashboard or an AI assistant: validates
     * base_url (the site's own host or a staging host) and an optional release.
     *
     * @throws ValidationException
     */
    public static function startCheck(Site $site, array $input, ?User $by = null): LabTask
    {
        $data = Validator::make($input, [
            'base_url' => ['required', 'url:http,https', 'max:255'],
            'release' => ['nullable', 'string', 'max:100'],
            'a11y' => ['nullable', 'boolean'],
        ])->validate();
        self::assertPublic($data['base_url'], 'base_url');
        if (! self::allowed($site, $data['base_url'])) {
            throw ValidationException::withMessages(['base_url' => 'Only '.implode(', ', self::allowedHosts($site)).' can be checked. An admin can add staging hosts on the Checks page.']);
        }

        return self::queueCheck($site, $data['base_url'], $data['release'] ?? null, by: $by, a11y: (bool) ($data['a11y'] ?? false));
    }

    /**
     * An experiment from the dashboard or an AI assistant: name, url (on an
     * allowed host), device, and at least one change: block (URL patterns, one
     * per line), head (HTML to add) or replace ([{find, replace}]).
     *
     * @throws ValidationException
     */
    public static function startExperiment(Site $site, array $input, ?User $by = null): LabTask
    {
        $data = Validator::make($input, [
            'name' => ['required', 'string', 'max:120'],
            'url' => ['required', 'url:http,https', 'max:500'],
            'device' => ['required', Rule::in(['mobile', 'desktop'])],
            'block' => ['nullable', 'string', 'max:3000'],
            'head' => ['nullable', 'string', 'max:5000'],
            'replace' => ['nullable', 'array', 'max:5'],
            'replace.*.find' => ['nullable', 'string', 'max:2000'],
            'replace.*.replace' => ['nullable', 'string', 'max:2000'],
        ])->validate();
        self::assertPublic($data['url'], 'url');
        if (! self::allowed($site, $data['url'])) {
            throw ValidationException::withMessages(['url' => 'Only pages on '.implode(', ', self::allowedHosts($site)).' can be tested.']);
        }
        $block = array_values(array_unique(array_filter(array_map('trim', preg_split('/\r?\n/', (string) ($data['block'] ?? ''))))));
        $replace = array_values(array_filter($data['replace'] ?? [], fn ($r) => ($r['find'] ?? '') !== ''));
        if (! $block && trim((string) ($data['head'] ?? '')) === '' && ! $replace) {
            throw ValidationException::withMessages(['block' => 'Change something: block a URL, add to <head>, or replace some HTML.']);
        }
        if (count($block) > 30) {
            throw ValidationException::withMessages(['block' => 'Up to 30 patterns.']);
        }

        return self::queueExperiment($site, $data['url'], $data['device'], $data['name'], $block, ['head' => $data['head'] ?? '', 'replace' => $replace], $by);
    }

    /**
     * Test a page as it is, and with a change: some URLs blocked, something
     * added to <head>, or text replaced in the HTML. Both take turns, three runs each.
     */
    public static function queueExperiment(Site $site, string $url, string $device, string $name, array $block, array $html, ?User $by = null): LabTask
    {
        $html = array_filter(['head' => trim($html['head'] ?? ''), 'replace' => array_values(array_filter($html['replace'] ?? [], fn ($r) => ($r['find'] ?? '') !== ''))]);
        $task = LabTask::create([
            'site_id' => $site->id, 'kind' => 'experiment', 'name' => $name,
            'spec' => ['url' => $url, 'device' => $device, 'block' => $block, 'html' => $html], 'expected' => 2, 'created_by' => $by?->id,
        ]);
        // The page goes through the same HTML handling either way, so only the change differs.
        $same = $html ? ['html' => (object) []] : [];
        self::push(['task_id' => $task->id, 'task_kind' => 'experiment', 'site_id' => $site->id, 'url' => $url, 'device' => $device, 'runs' => 3,
            'auth' => self::authFor($site, $url),
            'variants' => [['name' => 'before'] + $same, ['name' => 'after', 'block' => $block] + ($html ? ['html' => $html] : [])]]);

        return $task;
    }

    /** "Run lab tests now": every lab page on every device, the flows, and Google PSI when it's on. Returns the jobs queued. */
    public static function runNow(Site $site): int
    {
        $count = \App\Console\Commands\QueueLabTests::queue($site);
        if ($site->psi_enabled) {
            Psi::requestRun($site->id);
        }

        return $count;
    }

    /** Queue each enabled flow of a site (or just $only, enabled or not), once per device. */
    public static function queueFlows(Site $site, ?LabFlow $only = null): int
    {
        $n = 0;
        $flows = $only ? [$only] : LabFlow::where('site_id', $site->id)->where('enabled', true)->get();
        foreach ($flows as $flow) {
            $start = $flow->startUrl();
            if (! $start) {
                continue;
            }
            foreach ($flow->devices ?: ['mobile'] as $device) {
                self::push(['task_id' => $flow->taskId(), 'task_kind' => 'flow', 'site_id' => $site->id, 'url' => $start, 'device' => $device,
                    'steps' => $flow->steps, 'auth' => self::authFor($site, $start)]);
                $n++;
            }
        }

        return $n;
    }

    /** The task's result rows so far. */
    public static function rows(LabTask $task, ClickHouse $ch): array
    {
        return $ch->select("
            SELECT variant, url, path, device, formatDateTime(run_at, '%Y-%m-%d %H:%i') AS run_at, runs, score, a11y_score, fcp, lcp, cls, tbt, ttfb,
                speed_index, page_bytes, requests, weight_by_type, lcp_element, opportunities, error, run_id, throttling
            FROM lab_task_runs WHERE site_id = {site:UInt32} AND task_id = {task:String}
            ORDER BY path, device, variant
        ", ['site' => $task->site_id, 'task' => $task->id]);
    }

    /** Lab jobs of a finished task, still queued, skip themselves while this is set (lab-worker reads it). */
    public const STOPPED_PREFIX = 'perf:lab:stopped:';

    /**
     * Finish the task if all its results are in (or it timed out), and return it.
     * $stop finishes it now with what's in, as when CI gives up waiting.
     */
    public static function refresh(LabTask $task, ?ClickHouse $ch = null, bool $stop = false): LabTask
    {
        if ($task->status !== 'running') {
            return $task;
        }
        if ($task->kind === 'a11y' || $task->kind === A11y\Gate::KIND) {
            return A11y\Scans::refresh($task, $ch);
        }
        $ch ??= ClickHouse::make();
        $rows = self::rows($task, $ch);
        $late = $stop || $task->created_at->lt(now()->subMinutes(LabTask::TIMEOUT_MINUTES));
        if (count($rows) < $task->expected && ! $late) {
            return $task;
        }
        // A check with an accessibility step waits for its scans too (they time out on their own).
        $gate = $task->kind === 'check' && isset($task->spec['a11y']) ? LabTask::where('site_id', $task->site_id)->find($task->spec['a11y']) : null;
        if (! $stop && $gate && A11y\Scans::refresh($gate, $ch)->status === 'running') {
            return $task;
        }
        $result = $task->kind === 'check' ? self::judgeCheck($task, $rows, $ch) : self::judgeExperiment($rows);
        if ($gate) {
            $result['a11y'] = A11y\Gate::judge($gate, $ch);
        }
        $failed = $task->kind === 'check' && ($result['failed'] || count($rows) < $task->expected || ($gate && ! $result['a11y']['passed']));
        $task->update([
            'status' => count($rows) < $task->expected ? 'timed_out' : 'done',
            'verdict' => $task->kind === 'check' ? ($failed ? 'failed' : 'passed') : null,
            'result' => $result, 'finished_at' => now(),
        ]);
        if (count($rows) < $task->expected) {
            // Its jobs still queued would otherwise test whatever staging serves later, such as the next pull request.
            Redis::setex(self::STOPPED_PREFIX.$task->id, 86400, '1');
        }

        return $task;
    }

    /**
     * Each staging page against production's recent lab tests of the same
     * path and device (the alert rules, applied to one run), and the budgets.
     */
    public static function judgeCheck(LabTask $task, array $rows, ClickHouse $ch): array
    {
        $site = $task->site;
        $budgets = LabBudgets::list($site);
        $baseN = max(1, (int) config('perf.alerts.lab.baseline_runs'));
        // Production runs made the same way as this check's, or the comparison would be the method, not the release.
        $method = $rows[0]['throttling'] ?? LabThrottling::current();
        $prod = [];
        foreach ($ch->select("
            SELECT path, device, arraySlice(arrayReverseSort(t -> t.1, groupArray((toUnixTimestamp(run_at), score, lcp, tbt))), 1, $baseN) AS runs
            FROM lab_runs
            WHERE site_id = {site:UInt32} AND source = 'local' AND error = '' AND run_at >= now() - INTERVAL 14 DAY
              AND throttling = {method:String}
            GROUP BY path, device
        ", ['site' => $site->id, 'method' => $method]) as $r) {
            $prod[$r['path'].'|'.$r['device']] = [
                'score' => array_values(array_filter(array_column($r['runs'], 1), fn ($v) => $v !== null)),
                'lcp' => array_values(array_filter(array_column($r['runs'], 2), fn ($v) => $v !== null)),
                'tbt' => array_values(array_filter(array_column($r['runs'], 3), fn ($v) => $v !== null)),
            ];
        }

        $pages = [];
        $failed = 0;
        foreach ($rows as $r) {
            $path = $r['path'] ?: '/';
            $problems = [];
            $compare = [];
            if ($r['error'] !== '') {
                $problems[] = 'The test failed: '.mb_substr($r['error'], 0, 200);
            } else {
                $base = $prod[$path.'|'.$r['device']] ?? null;
                foreach (self::CHECK_METRICS as $m) {
                    $before = $base ? LabRegressions::median($base[$m]) : null;
                    $v = $base && $r[$m] !== null ? LabRegressions::verdict($m, [(float) $r[$m]], $base[$m], 1, $baseN) : null;
                    $compare[$m] = ['staging' => $r[$m], 'production' => $base && $base[$m] ? $before : null, 'status' => $v['status'] ?? null];
                    if (($v['status'] ?? null) === 'alert') {
                        $problems[] = $m === 'score'
                            ? 'Lighthouse score '.round($v['after']).', production '.round($v['before'])
                            : Fmt::LABELS[$m].' '.LabBudgets::fmt($m, $v['after']).', production '.LabBudgets::fmt($m, $v['before']).' ('.round($v['change'] * 100).'% worse)';
                    }
                }
            }
            $checks = $r['error'] === '' ? LabBudgets::check($budgets, $r, $path, $r['device']) : [];
            foreach ($checks as $c) {
                if ($c['pass'] === false) {
                    $problems[] = 'Over budget: '.$c['text'];
                }
            }
            $failed += $problems ? 1 : 0;
            $pages[] = ['path' => $path, 'url' => $r['url'], 'device' => $r['device'], 'run_id' => $r['run_id'], 'error' => $r['error'],
                'values' => array_intersect_key($r, array_flip(['score', 'lcp', 'tbt', 'cls', 'fcp', 'ttfb', 'page_bytes', 'requests'])),
                'compare' => $compare, 'budgets' => $checks, 'problems' => $problems, 'passed' => ! $problems];
        }

        return ['failed' => $failed, 'pages' => $pages, 'throttling' => $method];
    }

    /** Before and after, metric by metric. */
    public static function judgeExperiment(array $rows): array
    {
        $by = array_column($rows, null, 'variant');
        $before = $by['before'] ?? null;
        $after = $by['after'] ?? null;
        $changes = [];
        foreach (['score', 'lcp', 'fcp', 'tbt', 'cls', 'speed_index', 'page_bytes', 'requests'] as $m) {
            $b = $before[$m] ?? null;
            $a = $after[$m] ?? null;
            $changes[$m] = ['before' => $b, 'after' => $a, 'diff' => $a !== null && $b !== null ? $a - $b : null,
                'change' => $a !== null && $b ? $a / $b - 1 : null];
        }

        return ['before' => $before, 'after' => $after, 'changes' => $changes];
    }

    /** One line for CI logs and lists. */
    public static function summaryLine(LabTask $task): string
    {
        if ($task->status === 'running') {
            return 'Running';
        }
        if ($task->kind === 'a11y' || $task->kind === A11y\Gate::KIND) {
            $done = (int) ($task->result['done'] ?? 0);

            return "Scanned $done of {$task->expected} pages and viewports".($task->status === 'timed_out' ? ', the rest didn’t finish' : '');
        }
        if ($task->kind === 'check') {
            $pages = $task->result['pages'] ?? [];
            $failed = count(array_filter($pages, fn ($p) => ! $p['passed']));
            $missing = $task->expected - count($pages);

            return ($task->verdict === 'passed' ? 'Passed' : 'Failed').': '.(count($pages) - $failed).' of '.$task->expected.' pages passed'
                .($missing > 0 ? ", $missing didn’t finish" : '')
                .(isset($task->result['a11y']) ? '. '.A11y\Gate::line($task->result['a11y']) : '');
        }
        $c = $task->result['changes'] ?? [];
        $lcp = $c['lcp']['diff'] ?? null;
        $score = $c['score']['diff'] ?? null;

        return $lcp === null ? 'No result' : 'LCP '.($lcp <= 0 ? '−' : '+').LabBudgets::fmt('lcp', abs($lcp)).', score '.($score >= 0 ? '+' : '−').abs(round($score));
    }
}
