<?php

namespace Tests\Feature;

use App\Http\Controllers\HeatController;
use App\Models\Site;
use App\Support\HeatRow;
use Illuminate\Support\Facades\Redis;
use Tests\TestCase;

/** Heatmaps: nothing changes for sites that don't turn them on, and nothing about them can hurt page views. */
class HeatmapsTest extends TestCase
{
    private const FORM = ['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360];

    private array $files = [];

    protected function setUp(): void
    {
        parent::setUp();
        foreach (['rum_script' => '/* rum */', 'heat_script' => '/* heat */', 'heat_loader_script' => 'load(__HEAT_KEY__,__HEAT_SAMPLE__);'."\n"] as $key => $js) {
            $this->files[] = $file = tempnam(sys_get_temp_dir(), 'js');
            file_put_contents($file, $js);
            config(["perf.$key" => $file]);
        }
    }

    protected function tearDown(): void
    {
        array_map('unlink', $this->files);
        parent::tearDown();
    }

    private function site(array $with = ['heatmaps_enabled' => true]): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => 'https://shop.example'] + $with);
    }

    private function body(Site $site, array $with = []): array
    {
        return $with + ['key' => $site->public_key, 'pv' => 'heat-view-1', 'url' => 'https://shop.example/p/mug', 'pt' => 'product', 'release' => 'v1',
            'device' => 'mobile', 'started' => (int) (microtime(true) * 1000), 'sample' => 0.5, 'vw' => 390, 'vh' => 800, 'ph' => 4000, 'sd' => 1200,
            'clicks' => [['n' => 0, 's' => '#buy', 'x' => 0.25, 'y' => 0.5, 't' => 900, 'r' => 0, 'd' => 1]]];
    }

    private function send(array|string $body, array $server = []): void
    {
        $this->call('POST', '/api/heat', [], [], [], $server, is_string($body) ? $body : json_encode($body))->assertNoContent();
    }

    public function test_off_by_default_and_rum_js_is_then_unchanged(): void
    {
        $site = $this->site([]);
        $this->assertFalse($site->fresh()->heatmaps_enabled);
        $this->assertFalse($site->fresh()->heatmaps_in_report);
        $this->assertSame(
            '(window.__perfwatchSites=window.__perfwatchSites||{})["'.$site->public_key.'"]={"sample":1,"conv":0,"console":0,"spa":0};'."\n/* rum */",
            $this->get('/rum.js?key='.$site->public_key)->assertOk()->getContent(),
        );

        Redis::shouldReceive('llen')->never();
        Redis::shouldReceive('rpush')->never();
        $this->send($this->body($site));
    }

    public function test_turning_it_on_and_off_works_straight_away(): void
    {
        $site = $this->site([]);
        $this->actingAs($this->admin());

        $this->put(route('site.update', $site), self::FORM + ['heatmaps_enabled' => true, 'heatmap_sample' => 25, 'heatmaps_in_report' => true])->assertSessionHasNoErrors();
        $this->assertTrue($site->fresh()->heatmaps_enabled);
        $this->assertTrue($site->fresh()->heatmaps_in_report);
        $this->assertSame(0.25, $site->fresh()->heatmap_sample);
        $js = $this->get('/rum.js?key='.$site->public_key)->getContent();
        $this->assertStringContainsString('load("'.$site->public_key.'",0.25);', $js);
        $this->assertStringEndsWith("\n/* rum */", $js);

        $this->put(route('site.update', $site), self::FORM + ['heatmaps_enabled' => false, 'heatmap_sample' => 25])->assertSessionHasNoErrors();
        $this->assertStringNotContainsString('load(', $this->get('/rum.js?key='.$site->public_key)->getContent());
        // A page still open from before keeps sending; none of it is kept.
        Redis::shouldReceive('rpush')->never();
        $this->send($this->body($site));
    }

    public function test_the_sample_rate_is_checked(): void
    {
        $site = $this->site([]);
        $this->actingAs($this->admin());
        foreach ([0, 101, 'lots'] as $bad) {
            $this->put(route('site.update', $site), self::FORM + ['heatmaps_enabled' => true, 'heatmap_sample' => $bad])->assertSessionHasErrors('heatmap_sample');
        }
    }

    public function test_heat_js_is_served_like_rum_js(): void
    {
        $res = $this->get('/heat.js')->assertOk();
        $this->assertSame('/* heat */', $res->getContent());
        $this->assertStringStartsWith('text/javascript', $res->headers->get('Content-Type'));
        $this->assertStringContainsString('max-age=300', $res->headers->get('Cache-Control'));
        $this->assertNull($res->headers->get('Set-Cookie'));
        $this->get('/heat.js', ['If-None-Match' => $res->headers->get('ETag')])->assertStatus(304);
    }

    public function test_a_send_is_queued_apart_from_page_views(): void
    {
        $site = $this->site();
        Redis::shouldReceive('llen')->once()->with('perf:heat')->andReturn(0);
        Redis::shouldReceive('rpush')->once()->withArgs(function ($queue, $json) use ($site) {
            $row = json_decode($json, true);

            return $queue === 'perf:heat' && $queue !== config('perf.beacon_queue')
                && $row['view']['site_id'] === $site->id && $row['view']['path'] === '/p/mug' && $row['view']['template'] === 'product'
                && $row['view']['scroll_px'] === 1200 && $row['view']['sample_rate'] === 0.5
                && $row['clicks'][0]['selector'] === '#buy' && $row['clicks'][0]['dead'] === 1;
        });

        $this->send($this->body($site));
        $this->call('OPTIONS', '/api/heat')->assertNoContent()->assertHeader('Access-Control-Allow-Origin');
    }

    public function test_what_page_views_leave_out_is_left_out_here_too(): void
    {
        $site = $this->site(['heatmaps_enabled' => true, 'exclude' => ['203.0.113.50']]);
        Redis::shouldReceive('rpush')->never();
        Redis::shouldReceive('llen')->never();
        // Left-out staging hosts are counted from page views, not twice.
        Redis::shouldReceive('hincrby')->never();

        $this->send($this->body($site, ['url' => 'https://staging.shop.example/']));
        $this->send($this->body($site, ['url' => 'https://other.example/']));
        $this->send($this->body($site, ['key' => 'nope']));
        $this->send($this->body($site, ['pv' => ['x']]));
        $this->send($this->body($site, ['pv' => "bad id' --"]));
        $this->send($this->body($site), ['HTTP_USER_AGENT' => 'Mozilla/5.0 PerfWatch-Lab']);
        $this->send($this->body($site), ['REMOTE_ADDR' => '203.0.113.50']);
        $this->send($this->body($site, ['release' => str_repeat('x', HeatController::MAX_BYTES)]));
        $this->send('not json');
        $this->send('');
    }

    public function test_the_rate_limit_is_its_own(): void
    {
        $site = $this->site();
        Redis::shouldReceive('llen')->andReturn(0);
        $heat = $views = 0;
        Redis::shouldReceive('rpush')->andReturnUsing(function ($queue) use (&$heat, &$views) {
            $queue === 'perf:heat' ? $heat++ : $views++;
        });

        for ($i = 0; $i < HeatController::PER_IP_PER_MINUTE + 5; $i++) {
            $this->send($this->body($site));
        }
        $this->assertSame(HeatController::PER_IP_PER_MINUTE, $heat);
        $this->call('POST', '/api/beacon', [], [], [], [], json_encode(['key' => $site->public_key, 'pv' => 'pv-1', 'url' => 'https://shop.example/', 'lcp' => 1800]))->assertNoContent();
        $this->assertSame(1, $views);
    }

    public function test_a_full_or_failing_queue_drops_heat_data_and_page_views_still_arrive(): void
    {
        $site = $this->site();
        $views = 0;
        Redis::shouldReceive('rpush')->andReturnUsing(function ($queue) use (&$views) {
            $this->assertSame(config('perf.beacon_queue'), $queue);
            $views++;
        });
        Redis::shouldReceive('llen')->once()->andReturn(config('perf.heat_queue_max'));
        $this->send($this->body($site));
        Redis::shouldReceive('llen')->once()->andThrow(new \RuntimeException('Redis is down'));
        $this->send($this->body($site));

        $this->call('POST', '/api/beacon', [], [], [], [], json_encode(['key' => $site->public_key, 'pv' => 'pv-1', 'url' => 'https://shop.example/', 'lcp' => 1800]))->assertNoContent();
        $this->assertSame(1, $views);
    }

    public function test_rows_hold_nothing_personal_and_odd_values_are_tamed(): void
    {
        $site = Site::lookup($this->site()->public_key);
        $click = fn ($n, $with = []) => $with + ['n' => $n, 's' => '#a', 'x' => 0.5, 'y' => 0.5, 't' => 1];
        $row = HeatRow::build([
            'pv' => 'heat-view-1', 'url' => 'https://shop.example/p/mug?email=jo@example.com#x', 'device' => 'fridge', 'started' => 5, 'sample' => 9,
            'vw' => 1e9, 'vh' => -4, 'ph' => 1000, 'sd' => 5000,
            'clicks' => [
                $click(0, ['s' => "#order-100234567 > a\n.jo@example.com", 'x' => 7, 'y' => -1, 'text' => 'secret']),
                $click(1, ['s' => '']), $click(2, ['s' => ['x']]), $click(100), $click(-1), $click('3'), $click(4, ['x' => 'left']), 'junk',
                $click(5, ['s' => str_repeat('é', 900)]),
            ],
        ], $site, 1_800_000_000_000);

        $this->assertStringNotContainsString('jo@example.com', json_encode($row));
        $this->assertStringNotContainsString('secret', json_encode($row));
        $this->assertSame('/p/mug', $row['view']['path']);
        $this->assertSame('desktop', $row['view']['device']);
        $this->assertSame([65535, 0, 1000, 1000], [$row['view']['viewport_width'], $row['view']['viewport_height'], $row['view']['page_height'], $row['view']['scroll_px']]);
        $this->assertEquals(1, $row['view']['sample_rate']);
        $this->assertSame([0, 5], array_column($row['clicks'], 'n'));
        $this->assertStringStartsWith('#order-* > a ', $row['clicks'][0]['selector']);
        $this->assertEquals([1, 0], [$row['clicks'][0]['x'], $row['clicks'][0]['y']]);
        $this->assertSame(300, mb_strlen($row['clicks'][1]['selector']));

        $many = HeatRow::build(['pv' => 'heat-view-1', 'url' => 'https://shop.example/', 'clicks' => array_map($click, range(0, 250))], $site);
        $this->assertCount(HeatRow::MAX_CLICKS, $many['clicks']);
    }

    public function test_flushing_stores_views_and_clicks_and_repeats_replace_themselves(): void
    {
        $site = $this->site();
        $lookup = Site::lookup($site->public_key);
        $started = (int) (microtime(true) * 1000) - 60_000;
        $click = fn ($n) => ['n' => $n, 's' => "#b$n", 'x' => 0.5, 'y' => 0.5, 't' => 10];
        // The first send, the same one again, then a later one with a deeper scroll and a new click.
        $part = fn ($sd, $clicks, $now) => json_encode(HeatRow::build($this->body($site, ['started' => $started, 'sd' => $sd, 'clicks' => $clicks]), $lookup, $now));
        $items = [$part(500, [$click(0)], $started + 1000), $part(500, [$click(0)], $started + 2000), $part(2500, [$click(1)], $started + 3000), 'junk'];

        Redis::shouldReceive('lrange')->once()->with('perf:heat', 0, 999)->andReturn($items);
        Redis::shouldReceive('ltrim')->once()->with('perf:heat', 4, -1);
        // Page views' last-flush mark stays theirs.
        Redis::shouldReceive('set')->never();
        $this->artisan('perf:flush-heat')->assertSuccessful();

        $this->assertSame("1\t2500\tproduct", trim(self::clickhouse("SELECT count(), max(scroll_px), any(template) FROM heat_views FINAL WHERE site_id = {$site->id}")));
        $this->assertSame("0\t#b0\n1\t#b1", trim(self::clickhouse("SELECT n, selector FROM heat_clicks FINAL WHERE site_id = {$site->id} ORDER BY n")));
    }

    public function test_a_send_for_a_day_already_added_up_is_dropped(): void
    {
        $site = $this->site();
        $item = fn (string $pv, int $daysAgo) => json_encode(HeatRow::build($this->body($site, ['pv' => $pv, 'started' => ($then = now()->subDays($daysAgo)->getTimestampMs())]), Site::lookup($site->public_key), $then));
        Redis::shouldReceive('lrange')->once()->andReturn([$item('heat-old-1', 2), $item('heat-new-1', 1)]);
        Redis::shouldReceive('ltrim')->once()->with('perf:heat', 2, -1);
        $this->artisan('perf:flush-heat')->assertSuccessful();
        foreach (['heat_views', 'heat_clicks'] as $table) {
            $this->assertSame('heat-new-1', trim(self::clickhouse("SELECT pv_id FROM $table")));
        }
    }

    public function test_a_failed_flush_keeps_the_data_for_the_next_run(): void
    {
        $site = $this->site();
        $item = json_encode(HeatRow::build($this->body($site), Site::lookup($site->public_key)));
        config(['perf.clickhouse.url' => 'http://127.0.0.1:1']);
        Redis::shouldReceive('lrange')->once()->andReturn([$item]);
        Redis::shouldReceive('ltrim')->never();
        $this->artisan('perf:flush-heat')->assertFailed();
    }
}
