<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\Crux;
use App\Support\Psi;
use App\Support\SystemStatus;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\Schedule;
use Illuminate\Support\Sleep;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Google PageSpeed Insights: slow and failing answers, and what people are told about them. */
class PsiTest extends TestCase
{
    private const KEY = 'AIza-made-up-key';

    private const OK = ['lighthouseResult' => ['categories' => ['performance' => ['score' => 0.9]], 'audits' => []]];

    private function site(array $urls = ['https://shop.example/a']): Site
    {
        $site = $this->demoSite(10);
        self::clickhouse('TRUNCATE TABLE lab_runs');
        $site->forceFill(['psi_enabled' => true, 'crux_key' => self::KEY, 'lab_urls' => $urls, 'lab_devices' => ['mobile']])->save();

        return $site;
    }

    /** What cURL says when a request runs out of time, whole address included. */
    private static function timeout(): \Closure
    {
        return fn (Request $r) => Http::failedConnection('cURL error 28: Operation timed out after 75002 milliseconds with 0 bytes received (see https://curl.haxx.se/libcurl/c/libcurl-errors.html) for '.$r->url())($r);
    }

    /** Only Google's APIs are faked: ClickHouse is asked over HTTP too, and stays real. */
    private static function google(\Closure $answer): void
    {
        Http::fake(['*.googleapis.com/*' => $answer]);
    }

    private static function sent(): \Illuminate\Support\Collection
    {
        return Http::recorded(fn (Request $r) => str_contains($r->url(), '.googleapis.com/'));
    }

    /** The page a PSI request asks for. */
    private static function page(Request $r): string
    {
        parse_str((string) parse_url($r->url(), PHP_URL_QUERY), $query);

        return $query['url'];
    }

    private static function rows(): array
    {
        $out = trim(self::clickhouse("SELECT url, score, error FROM lab_runs WHERE source = 'psi' ORDER BY url FORMAT JSONEachRow"));

        return $out === '' ? [] : array_map(fn ($l) => json_decode($l, true), explode("\n", $out));
    }

    private static function store(int $siteId, string $error, string $ago): void
    {
        self::clickhouse("INSERT INTO lab_runs (site_id, run_at, url, path, device, runs, score, lcp_element, opportunities, error, source)
            VALUES ($siteId, now() - INTERVAL $ago, 'https://shop.example/a', '/a', 'mobile', 1, ".($error === '' ? '90' : 'NULL').", '', '[]', '".addslashes($error)."', 'psi')");
    }

    public function test_a_timeout_is_tried_once_more_and_the_second_answer_counts(): void
    {
        Sleep::fake();
        $site = $this->site(['https://shop.example/a', 'https://shop.example/b']);
        $calls = [];
        self::google(function (Request $r) use (&$calls) {
            $url = self::page($r);
            $calls[$url] = ($calls[$url] ?? 0) + 1;

            return $url === 'https://shop.example/a' && $calls[$url] === 1 ? self::timeout()($r) : Http::response(self::OK);
        });

        $this->artisan('perf:psi', ['site' => $site->id])->expectsOutputToContain('2 PSI results')->assertSuccessful();

        $this->assertSame(['https://shop.example/a' => 2, 'https://shop.example/b' => 1], $calls);
        $this->assertSame(['', ''], array_column(self::rows(), 'error'));
        Sleep::assertSleptTimes(1);
    }

    public function test_the_key_is_in_a_header_and_never_in_a_stored_error(): void
    {
        Sleep::fake();
        $site = $this->site();
        $sent = [];
        self::google(function (Request $r) use (&$sent) {
            $sent[] = $r;

            return self::timeout()($r);
        });

        $this->artisan('perf:psi', ['site' => $site->id])->expectsOutputToContain('tried twice')->assertSuccessful();

        $this->assertCount(2, $sent);
        foreach ($sent as $r) {
            $this->assertTrue($r->hasHeader('X-Goog-Api-Key', self::KEY));
            $this->assertStringNotContainsString(self::KEY, $r->url());
            $this->assertStringContainsString('category=performance&category=accessibility', $r->url());
        }
        $this->assertSame("PageSpeed Insights didn't answer within 75 seconds (tried twice)", self::rows()[0]['error']);
    }

    public function test_server_errors_are_retried_but_refusals_are_not(): void
    {
        Sleep::fake();
        $site = $this->site(['https://shop.example/a', 'https://shop.example/b', 'https://shop.example/c', 'https://shop.example/d']);
        self::google(fn (Request $r) => match (self::page($r)) {
            'https://shop.example/a' => Http::response(['error' => ['message' => 'Backend error']], 500),
            'https://shop.example/b' => Http::response(['error' => ['message' => 'Bad page']], 400),
            'https://shop.example/c' => Http::response([]),
            default => Http::response(self::OK),
        });

        $this->artisan('perf:psi', ['site' => $site->id])->expectsOutputToContain('4 PSI results, 3 failed')->assertSuccessful();

        $this->assertCount(5, self::sent());
        $this->assertSame(['Backend error (tried twice)', 'Bad page', 'PageSpeed Insights answered without a result.', ''], array_column(self::rows(), 'error'));
    }

    public function test_key_checks_and_crux_pulls_keep_the_key_out_of_the_address(): void
    {
        $site = $this->site();
        self::google(fn () => Http::response(['error' => ['message' => 'No data']], 404));
        Crux::check(self::KEY);
        Psi::check(self::KEY);
        $this->artisan('perf:crux', ['site' => $site->id])->assertSuccessful();

        $this->assertGreaterThan(2, self::sent()->count());
        foreach (self::sent() as [$r]) {
            $this->assertStringNotContainsString(self::KEY, $r->url());
            $this->assertTrue($r->hasHeader('X-Goog-Api-Key', self::KEY));
        }
    }

    public function test_keys_in_stored_errors_are_removed(): void
    {
        $site = $this->site();
        self::store($site->id, 'PageSpeed Insights request failed: cURL error 28 for https://g.test/run?url=a&key=AIza-old_1&category=performance', '1 HOUR');
        self::store($site->id, 'Something else', '2 HOUR');

        (require database_path('migrations/2026_12_22_000001_remove_google_keys_from_psi_errors.php'))->up();

        for ($i = 0; $i < 50 && str_contains(implode(array_column(self::rows(), 'error')), 'AIza'); $i++) {
            usleep(100_000);
        }
        $errors = array_column(self::rows(), 'error');
        sort($errors);
        $this->assertSame(['PageSpeed Insights request failed: cURL error 28 for https://g.test/run?url=a&key=removed&category=performance', 'Something else'], $errors);
    }

    public function test_the_lab_page_says_how_often_google_fails(): void
    {
        $site = $this->site();
        $page = fn () => $this->actingAs($this->user ??= $this->admin())->get(route('site.lab', $site))->assertOk();

        // Nothing run yet, then all working: nothing to say.
        $page()->assertInertia(fn (Assert $p) => $p->where('psiHealth', null)->etc());
        self::store($site->id, '', '3 HOUR');
        $page()->assertInertia(fn (Assert $p) => $p->where('psiHealth', null)->etc());

        self::store($site->id, 'Slow', '1 HOUR');
        self::store($site->id, 'Slow', '1 DAY');
        self::store($site->id, 'Other', '2 DAY');
        self::store($site->id, 'Old', '8 DAY');
        $page()->assertInertia(fn (Assert $p) => $p->where('psiHealth.total', 4)->where('psiHealth.failed', 3)
            ->where('psiHealth.error', 'Slow')->where('psiHealth.lastSuccess', '3 h')->etc());

        // It used to work, then stopped being run.
        self::clickhouse('TRUNCATE TABLE lab_runs');
        self::store($site->id, '', '9 DAY');
        $page()->assertInertia(fn (Assert $p) => $p->where('psiHealth.total', 0)->where('psiHealth.lastSuccess', '9 days')->etc());

        $site->forceFill(['psi_enabled' => false])->save();
        $page()->assertInertia(fn (Assert $p) => $p->where('psiHealth', null)->etc());
    }

    private $user = null;

    public function test_system_status_warns_when_half_the_tests_fail(): void
    {
        $site = $this->site();
        Redis::shouldReceive('get')->andReturn((string) time());
        Redis::shouldReceive('llen')->andReturn(0);
        Redis::shouldReceive('ping')->andReturn(true);
        Redis::shouldReceive('mget')->andReturnUsing(fn (array $keys) => array_fill(0, count($keys), (string) time()));
        $psi = fn () => collect(SystemStatus::check()['checks'])->firstWhere('key', 'job-psi');

        $this->assertSame('ok', $psi()['level']);
        self::store($site->id, '', '3 HOUR');
        self::store($site->id, '', '4 HOUR');
        self::store($site->id, 'Slow', '1 HOUR');
        $this->assertSame('ok', $psi()['level']);
        $this->assertStringContainsString('1 of 3 tests failed in the last 7 days · last worked 3 h ago · most common error: Slow', $psi()['summary']);
        self::store($site->id, 'Slow', '2 HOUR');
        $this->assertSame('warn', $psi()['level']);
    }

    public function test_every_scheduled_job_writes_to_the_container_log(): void
    {
        exec('[ -w /proc/1/fd/1 ]', result_code: $denied);
        if ($denied !== 0) {
            $this->markTestSkipped('No container log to write to here.');
        }
        $this->artisan('schedule:list')->assertSuccessful(); // loads routes/console.php
        $events = Schedule::events();
        $this->assertGreaterThan(20, count($events));
        foreach ($events as $event) {
            $this->assertSame('/proc/1/fd/1', $event->output, $event->command);
            $this->assertTrue($event->shouldAppendOutput, $event->command);
        }
    }
}
