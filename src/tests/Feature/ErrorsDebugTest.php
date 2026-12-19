<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\Ingest;
use Illuminate\Support\Facades\Redis;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Error telemetry from real visitors, font timings and the lab run debug page. */
class ErrorsDebugTest extends TestCase
{
    private const SITE = ['id' => 1, 'host' => 'shop.example', 'templates' => []];

    public function test_messages_are_scrubbed_of_personal_data(): void
    {
        $this->assertSame('Payment failed for <email> order <number>', BeaconRow::scrub('Payment failed for jane.doe@example.com order 100004417'));
        $this->assertSame('Session <token> expired id <id>', BeaconRow::scrub('Session eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abc_DEF-123 expired id 3f2b8a10-1c2d-4e5f-8a9b-0c1d2e3f4a5b'));
        $this->assertSame('GET https://shop.example/api/cart failed', BeaconRow::scrub("GET https://shop.example/api/cart?email=a@b.c&t=1 \n failed"));
        // Short numbers, file names and versions survive.
        $this->assertSame('gallery.3f9a2b1c.js line 212 v2.3.1', BeaconRow::scrub('gallery.3f9a2b1c.js line 212 v2.3.1'));
        $this->assertSame(10, mb_strlen(BeaconRow::scrub(str_repeat('a ', 50), 10)));
    }

    public function test_the_same_problem_groups_across_builds_and_values(): void
    {
        $a = BeaconRow::fingerprint('error', "TypeError: Cannot read properties of undefined (reading 'width')", 'https://shop.example/js/gallery.3f9a2b1c.js');
        $b = BeaconRow::fingerprint('error', "TypeError: Cannot read properties of undefined (reading 'height')", 'https://shop.example/js/gallery.8c41de07.js');
        $c = BeaconRow::fingerprint('error', 'ReferenceError: lazySizes is not defined', 'https://shop.example/js/gallery.8c41de07.js');
        $this->assertSame($a, $b);
        $this->assertNotSame($a, $c);
        $this->assertSame(16, strlen($a));
        $this->assertSame(BeaconRow::fingerprint('http', 'HTTP 404 x', 'https://a/1.jpg'), BeaconRow::fingerprint('http', 'HTTP 404 x', 'https://a/1.jpg'));
    }

    public function test_beacons_carry_fonts_and_errors(): void
    {
        $b = ['pv' => 'pv-1', 'url' => 'https://shop.example/p', 'release' => 'v1', 'fonts' => [
            ['u' => 'https://shop.example/f/a.woff2?v=2', 's' => 120.5, 'e' => 340, 'z' => 24000],
            ['u' => 'javascript:alert(1)', 's' => 1, 'e' => 2],
            ['u' => 'https://fonts.cdn.example/b.woff2', 's' => 'x', 'e' => 2],
        ], 'errs' => [
            ['k' => 'error', 'm' => 'TypeError: boom for a@b.co', 'f' => 'https://shop.example/js/app.js?v=1', 'l' => 12, 'c' => 4, 's' => "TypeError: boom\n at f (https://shop.example/js/app.js:12:4)", 'n' => 3],
            ['k' => 'console', 'm' => 'Third party says hi', 'f' => 'https://widget.vendor.example/w.js', 'n' => 99999],
            ['k' => 'nonsense', 'm' => 'dropped'],
            ['k' => 'error', 'm' => ''],
            'junk',
        ]];
        $row = BeaconRow::build($b, self::SITE, 'GB', 'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36');
        $this->assertSame(['https://shop.example/f/a.woff2'], $row['font_urls']);
        $this->assertSame([120.5], $row['font_start']);
        $this->assertSame([24000], $row['font_bytes']);

        $errors = BeaconRow::errors($b, $row, self::SITE);
        $this->assertCount(2, $errors);
        [$js, $console] = $errors;
        $this->assertSame('TypeError: boom for <email>', $js['message']);
        $this->assertSame('https://shop.example/js/app.js', $js['source']);
        $this->assertSame([12, 4, 3, 0], [$js['line'], $js['col'], $js['count'], $js['third_party']]);
        $this->assertSame(['pv-1', '/p', 'v1', 'Chrome'], [$js['pv_id'], $js['path'], $js['release'], $js['browser']]);
        $this->assertStringContainsString('app.js:12:4', $js['stack']);
        $this->assertSame(1, $console['third_party']);
        $this->assertSame(65535, $console['count']);

        // The same error from two lines is one row with both counted.
        $twice = BeaconRow::errors(['errs' => [['k' => 'error', 'm' => 'x is not defined', 'f' => 'https://shop.example/a.js', 'l' => 8],
            ['k' => 'error', 'm' => 'x is not defined', 'f' => 'https://shop.example/a.js', 'l' => 9, 'n' => 2]]], $row, self::SITE);
        $this->assertCount(1, $twice);
        $this->assertSame(3, $twice[0]['count']);

        // Without errs, nothing.
        $this->assertSame([], BeaconRow::errors(['pv' => 'x'], $row, self::SITE));
    }

    public function test_flush_puts_errors_in_their_own_table(): void
    {
        $row = BeaconRow::build(['pv' => 'pv-flush', 'url' => 'https://shop.example/', 'lcp' => 1500], self::SITE, 'GB', '');
        $row['_errors'] = BeaconRow::errors(['errs' => [['k' => 'error', 'm' => 'Boom', 'f' => 'https://shop.example/a.js']]], $row, self::SITE);
        $queue = config('perf.beacon_queue');
        Redis::shouldReceive('lrange')->once()->andReturn([json_encode($row)]);
        Redis::shouldReceive('ltrim')->once()->with($queue, 1, -1);
        Redis::shouldReceive('set')->once()->withArgs(fn ($key) => $key === Ingest::LAST_FLUSH_KEY);

        $this->artisan('perf:flush')->assertSuccessful();
        $this->assertSame("1\n", self::clickhouse("SELECT count() FROM pageviews WHERE pv_id = 'pv-flush' FORMAT TSV"));
        $this->assertSame("Boom\n", self::clickhouse("SELECT message FROM errors WHERE pv_id = 'pv-flush' FORMAT TSV"));
    }

    public function test_errors_page_groups_the_demo_errors(): void
    {
        $site = $this->demoSite(3000);
        $this->actingAs($this->viewer());

        $this->get(route('site.errors', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Errors')
            ->where('routes.errors', route('site.errors', $site, false))
            ->where('summary.views', fn ($n) => $n > 0)->where('summary.js_views', fn ($n) => $n > 0)->where('summary.request_views', fn ($n) => $n > 0)
            ->where('groups', function ($groups) {
                $groups = collect($groups);
                $gallery = $groups->firstWhere('message', "TypeError: Cannot read properties of undefined (reading 'width')");
                // One group for the same error across two builds of gallery.js.
                return $gallery && $gallery['views'] > 0 && count($gallery['releases']) >= 1
                    && $groups->where('message', $gallery['message'])->count() === 1
                    // The console message lost the email and order number.
                    && $groups->contains(fn ($g) => $g['message'] === 'Payment form error for <email> order <number>: card declined')
                    && ! $groups->contains(fn ($g) => str_contains($g['message'], '@'))
                    // New since the latest release (v2.3.1).
                    && $groups->firstWhere('message', 'ReferenceError: lazySizes is not defined')['new'] === true
                    && $gallery['new'] === false;
            })
            ->where('fonts', fn ($f) => collect($f)->pluck('url')->contains('https://demo-shop.example/static/fonts/brand-bold.woff2'))
            ->where('consoleEnabled', true)
            ->where('trend', fn ($t) => collect($t)->whereNotNull('js')->isNotEmpty())->etc());

        // Dimension filters reach the errors through their page views.
        $this->get(route('site.errors', [$site, 'type' => 'Checkout']))->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('groups', fn ($g) => collect($g)->isNotEmpty() && collect($g)->every(fn ($x) => collect($x['types'])->every(fn ($t) => $t === 'Checkout')))->etc());
    }

    public function test_release_review_shows_new_errors(): void
    {
        $site = $this->demoSite(3000);
        $deploy = $site->deploys()->where('release', 'v2.3.1')->firstOrFail();
        $this->actingAs($this->viewer());

        $this->get(route('site.release', [$site, $deploy]))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Release')
            ->where('review.errors.after.views', fn ($n) => $n > 0)
            ->where('review.errors.new', fn ($n) => collect($n)->pluck('message')->contains('ReferenceError: lazySizes is not defined')
                && ! collect($n)->pluck('message')->contains('Script error.'))->etc());
    }

    public function test_lab_run_debug_page_and_report(): void
    {
        $site = $this->demoSite(200);
        $this->actingAs($this->viewer());

        $runs = null;
        $this->get(route('site.lab', $site))->assertOk()->assertInertia(function (Assert $page) use (&$runs) {
            $page->component('Lab')->where('lab', function ($rows) use (&$runs) {
                $runs = collect($rows);

                return $runs->isNotEmpty();
            })->etc();
        });
        $url = $runs->pluck('debugUrl')->filter()->first();
        $this->assertNotNull($url);

        $this->get($url)->assertOk()->assertInertia(fn (Assert $page) => $page->component('LabRun')
            ->where('run.debug.viewport.width', fn ($w) => $w > 0)
            ->where('run.debug.requests', fn ($r) => collect($r)->contains('status', 404))
            ->where('run.debug.fonts', fn ($f) => count($f) === 2)
            ->where('run.debug.images', fn ($i) => str_starts_with($i[0], 'data:image/svg+xml'))
            ->where('others', fn ($o) => count($o) === 5)
            // The demo has no Lighthouse report to download.
            ->where('reportUrl', null)->etc());

        $this->get(route('site.lab.debug', [$site, 'not-a-real-run']))->assertNotFound();
        $this->get(route('site.lab.report', [$site, 'not-a-real-run']))->assertNotFound();
    }

    public function test_lab_report_download_puts_the_images_back(): void
    {
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example']);
        $id = 'aaaaaaaa-1111-2222-3333-444444444444';
        // Dated today: lab_debug keeps 30 days, so a fixed date gets dropped by ClickHouse once it's that old.
        $at = now()->subHour()->format('Y-m-d H:i:s');
        $report = ['lighthouseVersion' => '13.6.0', 'audits' => ['screenshot-thumbnails' => ['details' => ['items' => [['timing' => 100, 'data' => ''], ['timing' => 200, 'data' => '']]]],
            'final-screenshot' => ['details' => ['data' => '']]]];
        $data = ['frames' => [['t' => 100, 'img' => 0], ['t' => 200, 'img' => 1]], 'final' => 1, 'images' => ['data:image/jpeg;base64,AAA', 'data:image/jpeg;base64,BBB']];
        $ins = fn ($table, $row) => self::clickhouse("INSERT INTO $table FORMAT JSONEachRow\n".json_encode($row));
        $ins('lab_runs', ['site_id' => $site->id, 'run_at' => $at, 'url' => 'https://shop.example/', 'path' => '/', 'device' => 'mobile', 'runs' => 1,
            'lcp_element' => '', 'opportunities' => '[]', 'error' => '', 'run_id' => $id]);
        $ins('lab_debug', ['site_id' => $site->id, 'run_id' => $id, 'run_at' => $at, 'data' => json_encode($data), 'report' => json_encode($report)]);

        $this->actingAs($this->viewer());
        $res = $this->get(route('site.lab.report', [$site, $id]))->assertOk();
        $this->assertStringContainsString('attachment', $res->headers->get('content-disposition'));
        $json = json_decode($res->getContent(), true);
        $this->assertSame('data:image/jpeg;base64,BBB', $json['audits']['screenshot-thumbnails']['details']['items'][1]['data']);
        $this->assertSame('data:image/jpeg;base64,BBB', $json['audits']['final-screenshot']['details']['data']);

        // Another site can't read it.
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $this->get(route('site.lab.report', [$other, $id]))->assertNotFound();
    }

    public function test_console_capture_setting_reaches_rum_js(): void
    {
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example']);
        $this->assertSame(0, $site->rumSettings()['console']);
        $this->actingAs($this->admin());
        $form = ['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360];

        $this->put(route('site.update', $site), $form + ['capture_console' => true])->assertSessionHasNoErrors();
        $this->assertTrue($site->refresh()->capture_console);
        $this->assertSame(1, $site->rumSettings()['console']);
        // Saving clears the cached lookup, so rum.js carries it straight away.
        $this->assertSame(1, Site::lookup($site->public_key)['rum']['console']);

        $this->put(route('site.update', $site), $form)->assertSessionHasNoErrors();
        $this->assertFalse($site->refresh()->capture_console);
    }
}
