<?php

namespace Tests\Feature;

use App\Http\Controllers\LabTaskController;
use App\Models\LabFlow;
use App\Models\LabTask;
use App\Models\Site;
use App\Support\LabBudgets;
use App\Support\LabTasks;
use App\Support\Report;
use Illuminate\Http\UploadedFile;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Facades\URL;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Budgets, staging checks (and their CI API), experiments, user flows and the client report. */
class LabTasksTest extends TestCase
{
    /** @var list<array> */
    private array $queued = [];

    /** @var array<string, int> Redis keys set with a time to live, and the time */
    private array $expiring = [];

    protected function setUp(): void
    {
        parent::setUp();
        self::clickhouse('TRUNCATE TABLE IF EXISTS lab_task_runs');
        $this->queued = [];
        Redis::shouldReceive('rpush')->andReturnUsing(function ($key, $json) {
            $this->queued[] = ['queue' => $key] + json_decode($json, true);

            return count($this->queued);
        });
        $this->expiring = [];
        Redis::shouldReceive('setex')->andReturnUsing(function ($key, $ttl) {
            $this->expiring[$key] = $ttl;

            return true;
        })->byDefault();
    }

    private function site(): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => 'https://www.shop.example', 'lab_urls' => ['https://www.shop.example/', 'https://www.shop.example/basket'],
            'lab_devices' => ['mobile'], 'staging_hosts' => ['staging.shop.example'], 'staging_auth' => ['username' => 'team', 'password' => 'hunter2']]);
    }

    private function prodRuns(Site $site, string $path, float $lcp, int $n = 5): void
    {
        $rows = [];
        for ($i = 0; $i < $n; $i++) {
            $rows[] = sprintf("(%d, '%s', 'https://www.shop.example%s', '%s', 'mobile', 3, 90, %F, 100, '', '', '', 'local')",
                $site->id, gmdate('Y-m-d H:i:s', time() - ($i + 1) * 3600), $path, $path, $lcp);
        }
        self::clickhouse('INSERT INTO lab_runs (site_id, run_at, url, path, device, runs, score, lcp, tbt, lcp_element, opportunities, error, source) VALUES '.implode(',', $rows));
    }

    private function taskRun(LabTask|string $task, Site $site, string $path, array $v, string $variant = '', string $kind = 'check', string $error = ''): void
    {
        $id = is_string($task) ? $task : $task->id;
        self::clickhouse(sprintf(
            "INSERT INTO lab_task_runs (site_id, task_id, task_kind, variant, run_at, url, path, device, runs, score, lcp, tbt, cls, page_bytes, weight_by_type, error) VALUES (%d, '%s', '%s', '%s', now(), 'https://staging.shop.example%s', '%s', 'mobile', 3, %F, %F, %F, 0.01, %d, '%s', '%s')",
            $site->id, $id, $kind, $variant, $path, $path, $v['score'] ?? 90, $v['lcp'] ?? 2000, $v['tbt'] ?? 100, $v['page_bytes'] ?? 900000, $v['weight'] ?? '{"js":300000}', $error));
    }

    public function test_budgets_pick_the_most_specific_rule_and_measure_kilobytes(): void
    {
        $budgets = [
            ['path' => '*', 'device' => '*', 'metric' => 'lcp', 'value' => 4000],
            ['path' => '/', 'device' => 'mobile', 'metric' => 'lcp', 'value' => 2500],
            ['path' => '*', 'device' => '*', 'metric' => 'js', 'value' => 250],
            ['path' => '*', 'device' => '*', 'metric' => 'score', 'value' => 80],
        ];
        $run = ['lcp' => 3000, 'score' => 85, 'weight_by_type' => '{"js": 307200}'];
        $c = collect(LabBudgets::check($budgets, $run, '/', 'mobile'))->keyBy('metric');
        $this->assertSame(2500.0, $c['lcp']['limit']);
        $this->assertFalse($c['lcp']['pass']);
        $this->assertEqualsWithDelta(300, $c['js']['value'], 0.01);
        $this->assertFalse($c['js']['pass']);
        $this->assertTrue($c['score']['pass']);
        // Elsewhere the site-wide limit applies.
        $this->assertTrue(collect(LabBudgets::check($budgets, $run, '/basket', 'mobile'))->firstWhere('metric', 'lcp')['pass']);
    }

    public function test_the_ci_api_starts_a_check_and_judges_it_against_production(): void
    {
        $site = $this->site();
        $site->update(['lab_budgets' => [['path' => '*', 'device' => '*', 'metric' => 'js', 'value' => 400]]]);
        $this->prodRuns($site, '/', 2000);
        $this->prodRuns($site, '/basket', 2000);

        $this->postJson('/api/checks', ['base_url' => 'https://staging.shop.example'])->assertUnauthorized();
        $this->withToken($site->deploy_token)->postJson('/api/checks', ['base_url' => 'https://evil.example'])->assertStatus(422);

        $res = $this->withToken($site->deploy_token)->postJson('/api/checks', ['base_url' => 'https://staging.shop.example', 'release' => 'v9'])->assertStatus(202);
        $task = LabTask::findOrFail($res->json('id'));
        $this->assertSame(2, $task->expected);
        $this->assertCount(2, $this->queued);
        // The login goes with staging jobs, for staging hosts only.
        $this->assertSame('team', $this->queued[0]['auth']['username']);
        $this->assertSame(['staging.shop.example'], $this->queued[0]['auth']['hosts']);

        $this->withToken($site->deploy_token)->get("/api/checks/{$task->id}?format=text")->assertOk()->assertSee('running');

        $this->taskRun($task, $site, '/', ['lcp' => 2050]);
        $this->taskRun($task, $site, '/basket', ['lcp' => 4200, 'weight' => '{"js":512000}']);
        $text = $this->withToken($site->deploy_token)->get("/api/checks/{$task->id}?format=text")->assertOk()->getContent();
        $lines = explode("\n", $text);
        $this->assertSame('failed', $lines[0]);
        $this->assertStringContainsString('PASS / (mobile)', $text);
        $this->assertStringContainsString('FAIL /basket (mobile)', $text);
        $this->assertStringContainsString('Over budget: JavaScript', $text);
        $this->assertStringContainsString('LCP', $text);

        $json = $this->withToken($site->deploy_token)->getJson("/api/checks/{$task->id}")->assertOk();
        $this->assertSame('failed', $json->json('status'));

        // Another site's token can't see it.
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $this->withToken($other->deploy_token)->getJson("/api/checks/{$task->id}")->assertNotFound();
    }

    public function test_ci_giving_up_stops_the_check_and_its_queued_tests(): void
    {
        $site = $this->site();
        $this->prodRuns($site, '/', 2000);
        $res = $this->withToken($site->deploy_token)->postJson('/api/checks', ['base_url' => 'https://staging.shop.example'])->assertStatus(202);
        $task = LabTask::findOrFail($res->json('id'));
        $this->taskRun($task, $site, '/', ['lcp' => 2050]);

        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $this->withToken($other->deploy_token)->deleteJson("/api/checks/{$task->id}")->assertNotFound();
        $this->assertSame('running', $task->fresh()->status);

        // One of two pages in: it finishes now, failed, and the other page's queued test skips itself.
        $this->withToken($site->deploy_token)->deleteJson("/api/checks/{$task->id}")->assertOk()->assertJsonPath('status', 'failed');
        $this->assertSame('timed_out', $task->fresh()->status);
        $this->assertArrayHasKey(LabTasks::STOPPED_PREFIX.$task->id, $this->expiring);
    }

    public function test_checks_compare_with_production_runs_throttled_the_same_way(): void
    {
        $site = $this->site();
        $this->prodRuns($site, '/', 2000); // simulated, the default
        \App\Models\Setting::put(\App\Support\LabThrottling::SETTING, 'devtools');
        $task = LabTasks::queueCheck($site, 'https://staging.shop.example', paths: ['/']);
        $this->assertSame('devtools', $this->queued[0]['throttling']);
        self::clickhouse(sprintf(
            "INSERT INTO lab_task_runs (site_id, task_id, task_kind, variant, run_at, url, path, device, runs, score, lcp, tbt, cls, page_bytes, weight_by_type, error, throttling) VALUES (%d, '%s', 'check', '', now(), 'https://staging.shop.example/', '/', 'mobile', 3, 60, 4200, 100, 0.01, 900000, '{}', '', 'devtools')",
            $site->id, $task->id));
        $task = LabTasks::refresh($task->fresh());
        // No production runs made with applied throttling yet: nothing to compare, so no false failure.
        $this->assertSame('devtools', $task->result['throttling']);
        $this->assertNull($task->result['pages'][0]['compare']['lcp']['production']);
        $this->assertTrue($task->result['pages'][0]['passed']);
    }

    public function test_the_login_is_only_for_staging_hosts(): void
    {
        $site = $this->site();
        $this->assertNotNull(LabTasks::authFor($site, 'https://staging.shop.example/x'));
        $this->assertNull(LabTasks::authFor($site, 'https://www.shop.example/'));
        $site->update(['staging_auth' => null]);
        $this->assertNull(LabTasks::authFor($site, 'https://staging.shop.example/x'));
    }

    public function test_staging_settings_keep_or_remove_the_password(): void
    {
        $site = $this->site();
        $this->actingAs($this->viewer())->put(route('staging.update', $site), ['hosts' => 'x.example'])->assertForbidden();
        $this->actingAs($this->admin());

        $this->put(route('staging.update', $site), ['hosts' => "https://staging.shop.example:8443/path\nuat.shop.example", 'username' => 'team2'])->assertRedirect();
        $site->refresh();
        $this->assertSame(['staging.shop.example', 'uat.shop.example'], $site->staging_hosts);
        $this->assertSame(['username' => 'team2', 'password' => 'hunter2'], $site->staging_auth);

        $this->put(route('staging.update', $site), ['hosts' => 'not a host!'])->assertSessionHasErrors('hosts');

        $this->put(route('staging.update', $site), ['hosts' => 'staging.shop.example', 'username' => 'team', 'remove_auth' => true])->assertRedirect();
        $this->assertNull($site->refresh()->staging_auth);

        // The password is never sent to the page.
        $site->update(['staging_auth' => ['username' => 'team', 'password' => 'hunter2']]);
        $this->get(route('site.checks', $site))->assertOk()->assertDontSee('hunter2')->assertInertia(fn (Assert $p) => $p->component('Checks')
            ->where('staging', fn ($s) => $s['hasPassword'] === true && $s['username'] === 'team')->etc());
    }

    public function test_check_pages_render(): void
    {
        $site = $this->site();
        $this->actingAs($this->viewer());
        $this->post(route('check.store', $site), ['base_url' => 'https://staging.shop.example', 'release' => 'v1'])->assertRedirect();
        $task = LabTask::where('kind', 'check')->firstOrFail();
        $this->get(route('site.check', [$site, $task]))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Check')
            ->where('check', fn ($c) => $c['status'] === 'running' && $c['release'] === 'v1')->etc());
        $this->get(route('site.checks', $site))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Checks')->where('staging', null)->etc());
    }

    public function test_experiments_need_a_change_and_an_allowed_host_and_compare_before_and_after(): void
    {
        $site = $this->site();
        $this->actingAs($this->viewer());
        $base = ['name' => 'Preload', 'url' => 'https://www.shop.example/', 'device' => 'mobile'];

        $this->post(route('experiment.store', $site), $base)->assertSessionHasErrors('block');
        $this->post(route('experiment.store', $site), ['url' => 'https://evil.example/', 'block' => 'x'] + $base)->assertSessionHasErrors('url');
        $this->post(route('experiment.store', $site), $base + ['head' => '<link rel="preload" as="image" href="/hero.jpg">', 'replace' => [['find' => '', 'replace' => '']]])->assertRedirect();

        $task = LabTask::where('kind', 'experiment')->firstOrFail();
        $job = $this->queued[0];
        $this->assertSame(['before', 'after'], array_column($job['variants'], 'name'));
        $this->assertStringContainsString('preload', $job['variants'][1]['html']['head']);
        $this->assertArrayNotHasKey('replace', $task->spec['html']);

        $this->taskRun($task, $site, '/', ['lcp' => 3000], 'before', 'experiment');
        $this->taskRun($task, $site, '/', ['lcp' => 2400], 'after', 'experiment');
        $this->get(route('site.experiment', [$site, $task]))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Experiment')
            ->where('changes', fn ($c) => abs($c['lcp']['diff'] + 600) < 1)->etc());
    }

    public function test_lcp_image_urls_are_made_absolute(): void
    {
        $page = 'https://www.shop.example/shoes/runner';
        $this->assertSame('https://www.shop.example/img/a.jpg', LabTaskController::lcpImage('<img class="x" src="/img/a.jpg">', $page));
        $this->assertSame('https://www.shop.example/shoes/b.jpg', LabTaskController::lcpImage('<img src="b.jpg">', $page));
        $this->assertSame('https://cdn.example/c.jpg', LabTaskController::lcpImage('<div style="background: url(\'//cdn.example/c.jpg\')">', $page));
        $this->assertNull(LabTaskController::lcpImage('<img src="data:image/png;base64,xx">', $page));
        $this->assertNull(LabTaskController::lcpImage('<h1>Hello</h1>', $page));
    }

    public function test_flows_are_validated_saved_and_queued(): void
    {
        $site = $this->site();
        $this->actingAs($this->viewer())->post(route('flow.store', $site), [])->assertForbidden();
        $this->actingAs($this->admin());

        $steps = [['action' => 'visit', 'url' => '/'], ['action' => 'type', 'selector' => '#q', 'text' => 'shoes'], ['action' => 'click', 'selector' => 'button', 'navigates' => true]];
        $this->post(route('flow.store', $site), ['name' => 'Search', 'devices' => ['mobile'], 'steps' => [['action' => 'click', 'selector' => 'a']]])->assertSessionHasErrors('steps.0.action');
        $this->post(route('flow.store', $site), ['name' => 'Search', 'devices' => ['mobile'], 'steps' => [['action' => 'visit', 'url' => 'https://evil.example/']]])->assertSessionHasErrors('steps.0.url');
        $this->post(route('flow.store', $site), ['name' => 'Search', 'devices' => ['mobile'], 'steps' => [['action' => 'visit', 'url' => '/'], ['action' => 'click']]])->assertSessionHasErrors('steps.1.selector');
        $this->post(route('flow.store', $site), ['name' => 'Search', 'devices' => ['mobile', 'desktop'], 'steps' => $steps])->assertRedirect()->assertSessionHasNoErrors();

        $flow = LabFlow::firstOrFail();
        $this->assertSame('https://www.shop.example/', $flow->steps[0]['url']);
        $this->assertTrue($flow->steps[2]['navigates']);

        $this->assertSame(2, LabTasks::queueFlows($site));
        $this->assertSame(['mobile', 'desktop'], array_column($this->queued, 'device'));
        $this->assertSame('flow-'.$flow->id, $this->queued[0]['task_id']);
        // Disabled flows only run when asked for by name.
        $flow->update(['enabled' => false]);
        $this->assertSame(0, LabTasks::queueFlows($site));
        $this->post(route('flow.run', [$site, $flow]))->assertRedirect();
        $this->assertCount(4, $this->queued);

        $this->get(route('site.flows', $site))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Flows')
            ->where('flows', fn ($f) => count($f) === 1 && $f[0]['name'] === 'Search')->etc());
    }

    public function test_the_client_report_renders_and_only_by_signed_link(): void
    {
        $site = $this->demoSite(400);
        $month = gmdate('Y-m');

        $r = Report::build($site, $month);
        $this->assertSame($month, $r['month']);
        $this->assertGreaterThan(0, $r['summary']['views']);
        $this->assertArrayHasKey('lcp', $r['metrics']);
        $this->assertNotEmpty($r['highlights']);

        $this->get(route('report.render', ['site' => $site, 'month' => $month]))->assertForbidden();
        $path = URL::temporarySignedRoute('report.render', now()->addMinutes(5), ['site' => $site, 'month' => $month], absolute: false);
        $this->get($path)->assertOk()->assertSee('Website performance report')->assertSee($site->name)->assertSee('How the month went', false);

        $this->actingAs($this->admin());
        $this->get(route('site.report', $site))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Report')
            ->where('month', $month)->where('brand', fn ($b) => $b['accent'] === '#2563eb')->etc());
    }

    public function test_report_branding_is_admin_only_and_stores_the_logo_inline(): void
    {
        $this->actingAs($this->viewer())->post(route('settings.report'), ['accent' => '#112233'])->assertForbidden();
        $this->actingAs($this->admin());
        $this->post(route('settings.report'), ['accent' => 'red'])->assertSessionHasErrors('accent');
        $this->post(route('settings.report'), ['agency' => 'Northwind', 'accent' => '#7C3AED',
            'logo' => UploadedFile::fake()->createWithContent('logo.png', base64_decode('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII='))])
            ->assertRedirect()->assertSessionHasNoErrors();
        $b = Report::brand();
        $this->assertSame('Northwind', $b['agency']);
        $this->assertSame('#7c3aed', $b['accent']);
        $this->assertStringStartsWith('data:image/png;base64,', $b['logo']);

        $this->post(route('settings.report'), ['agency' => 'Northwind', 'accent' => '#7c3aed', 'remove_logo' => true])->assertRedirect();
        $this->assertNull(Report::brand()['logo']);
    }

    public function test_a_pdf_is_queued_and_only_its_owner_can_fetch_it(): void
    {
        $site = $this->site();
        $admin = $this->admin();
        $store = [];
        Redis::shouldReceive('setex')->andReturnUsing(function ($k, $ttl, $v) use (&$store) {
            $store[$k] = $v;

            return true;
        });
        Redis::shouldReceive('get')->andReturnUsing(function ($k) use (&$store) {
            return $store[$k] ?? null;
        });

        $res = $this->actingAs($admin)->postJson(route('report.pdf', $site), ['month' => gmdate('Y-m')])->assertStatus(202);
        $job = collect($this->queued)->firstWhere('queue', 'perf:pdf_jobs');
        $this->assertStringStartsWith('/report-render/'.$site->getRouteKey().'?', $job['path']);
        $this->getJson($res->json('url'))->assertStatus(202);

        $store["perf:pdf:{$job['id']}:data"] = base64_encode('%PDF-1.7 test');
        $this->get($res->json('url'))->assertOk()->assertHeader('Content-Type', 'application/pdf')
            ->assertHeader('Content-Disposition', 'attachment; filename="shop-performance-'.gmdate('Y-m').'.pdf"');

        $this->actingAs($this->viewer())->get($res->json('url'))->assertNotFound();
    }

    public function test_private_and_local_hosts_are_refused_for_staging_and_experiments(): void
    {
        $site = $this->site();
        $this->actingAs($this->admin());
        foreach (['localhost', 'app.localhost', '127.0.0.1', '10.0.0.5', '172.20.0.3', '192.168.1.9', '169.254.169.254', '100.64.0.1', '0.0.0.0', '2130706433', '0x7f.1', '[::1]', '[fd00::1]', '[::ffff:10.0.0.1]'] as $host) {
            $this->assertTrue(LabTasks::privateHost(trim($host, '[]')), $host);
            $this->put(route('staging.update', $site), ['hosts' => $host])->assertSessionHasErrors('hosts');
        }
        foreach (['93.184.216.34', 'staging.shop.example', '2606:4700::1111'] as $host) {
            $this->assertFalse(LabTasks::privateHost($host), $host);
        }

        $site->update(['staging_hosts' => ['staging.shop.example', '10.0.0.5']]);
        $this->post(route('check.store', $site), ['base_url' => 'http://10.0.0.5/'])->assertSessionHasErrors('base_url');
        $this->post(route('experiment.store', $site), ['name' => 'x', 'url' => 'http://169.254.169.254/latest', 'device' => 'mobile', 'head' => '<meta>'])->assertSessionHasErrors('url');
        $this->assertSame([], $this->queued);

        $flow = ['name' => 'Basket', 'devices' => ['mobile'], 'steps' => [['action' => 'visit', 'url' => 'http://10.0.0.5/']]];
        $this->post(route('flow.store', $site), $flow)->assertSessionHasErrors('steps.0.url');
        $this->assertSame(0, $site->flows()->count());
    }

    public function test_the_check_api_refuses_a_private_address(): void
    {
        $site = $this->site();
        $site->update(['staging_hosts' => ['10.0.0.5']]);
        $this->withToken($site->deploy_token)->postJson('/api/checks', ['base_url' => 'http://10.0.0.5'])->assertStatus(422)->assertJsonPath('error', fn ($m) => str_contains($m, 'private'));
        $this->assertSame([], $this->queued);
    }

    public function test_an_allow_listed_private_host_is_accepted(): void
    {
        config(['perf.lab_allow_private_hosts' => 'Staging.Internal, 10.0.0.5']);
        $this->assertFalse(LabTasks::privateHost('10.0.0.5'));
        $this->assertFalse(LabTasks::privateHost('staging.internal'));
        $this->assertTrue(LabTasks::privateHost('10.0.0.6'));
    }
}
