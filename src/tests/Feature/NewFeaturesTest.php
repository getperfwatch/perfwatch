<?php

namespace Tests\Feature;

use App\Console\Commands\QueueLabTests;
use App\Models\Site;
use App\Models\User;
use App\Support\AlertWebhook;
use App\Support\BeaconRow;
use App\Support\LabPages;
use App\Support\Uptime;
use Illuminate\Http\Client\Request as HttpRequest;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Redis;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Single-page-app navigations, uptime checks and lab pages picked from traffic. */
class NewFeaturesTest extends TestCase
{
    private function shop(array $extra = []): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => 'https://shop.example'] + $extra);
    }

    // ----- Single-page apps -------------------------------------------------

    public function test_rum_js_asks_for_route_changes_when_spa_tracking_is_on(): void
    {
        $site = $this->shop();
        $this->assertSame(0, $site->rumSettings()['spa']);
        $site->update(['spa_enabled' => true]);
        $this->assertSame(1, $site->rumSettings()['spa']);
        $this->assertStringNotContainsString('spa=1', $site->snippet('https://perf.example'));
    }

    public function test_a_route_change_is_stored_as_a_soft_navigation_without_ttfb(): void
    {
        $row = BeaconRow::build(['pv' => 'soft-1', 'url' => 'https://shop.example/checkout#shipping', 'nav' => 'soft-navigation', 'lcp' => 640, 'inp' => 90],
            ['id' => 1, 'host' => 'shop.example', 'templates' => []], 'GB', '');
        $this->assertSame('soft-navigation', $row['nav_type']);
        $this->assertNull($row['ttfb']);
        $this->assertEquals(640, $row['lcp']);
    }

    // ----- Uptime -----------------------------------------------------------

    private function mailToArray(): void
    {
        config(['mail.default' => 'smtp', 'mail.mailers.smtp' => ['transport' => 'array']]);
    }

    private function sent(): array
    {
        return app('mailer')->getSymfonyTransport()->messages()->all();
    }

    public function test_uptime_checks_are_recorded_and_alert_after_two_failures_then_on_recovery(): void
    {
        $this->mailToArray();
        $site = $this->shop(['uptime_enabled' => true, 'uptime_path' => '/health']);
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        User::create(['name' => 'Al', 'email' => 'al@example.test', 'password' => 'secret-password', 'role' => 'viewer', 'alerts' => true]);
        $limited = User::create(['name' => 'Bo', 'email' => 'bo@example.test', 'password' => 'secret-password', 'role' => 'viewer', 'alerts' => true, 'all_sites' => false]);
        $limited->sites()->sync([$other->id]);
        AlertWebhook::save('https://hooks.slack.com/services/T0/B0/xyz');
        Http::fake([
            'shop.example/*' => Http::sequence()->push('oops', 503)->push('oops', 503)->push('oops', 503)->push('ok', 200)->push('ok', 200),
            'hooks.slack.com/*' => Http::response('ok'),
        ]);

        // Five minutes apart, as real checks are: checks in the same second have no order to count runs by.
        foreach (range(1, 5) as $i) {
            $this->travelTo(now()->subMinutes(30 - 5 * $i));
            $this->artisan('perf:uptime', ['site' => $site->id])->assertSuccessful();
            $this->travelBack();
        }

        $this->assertSame("5\t2\n", self::clickhouse("SELECT count(), countIf(ok) FROM uptime_checks WHERE site_id = {$site->id} FORMAT TSV"));
        Http::assertSent(fn (HttpRequest $r) => $r->url() === 'https://shop.example/health');
        $this->assertSame('up', $site->fresh()->uptime_state);

        // One "down" after the second failure, one "back up": not one per failed check.
        $subjects = array_map(fn ($m) => $m->getOriginalMessage()->getSubject(), $this->sent());
        $this->assertSame(['Shop is down', 'Shop is back up'], $subjects);
        $to = array_map(fn ($a) => $a->getAddress(), $this->sent()[0]->getOriginalMessage()->getTo());
        $this->assertSame(['al@example.test'], $to); // Bo can't see Shop
        $this->assertStringContainsString('HTTP 503', $this->sent()[0]->getOriginalMessage()->getTextBody());
        $this->assertCount(2, Http::recorded(fn (HttpRequest $r) => str_contains($r->url(), 'hooks.slack.com')));

        // The page shows the outage.
        $this->actingAs($this->viewer())->get(route('site.uptime', $site))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Uptime')
            ->where('state', 'up')->where('report.availability.24h', 40)->has('report.outages', 1)
            ->where('report.outages.0.checks', 3)->where('report.outages.0.error', 'HTTP 503 Service Unavailable')
            ->where('report.bucket', 3600)->where('report.days', 7)->etc()); // the strip lays out the whole window
    }

    public function test_only_sites_that_are_due_get_checked(): void
    {
        $due = $this->shop(['uptime_enabled' => true, 'uptime_interval' => 5, 'uptime_checked_at' => now()->subMinutes(6)]);
        $this->shop(['name' => 'Recent', 'origin' => 'https://recent.example', 'uptime_enabled' => true, 'uptime_interval' => 5, 'uptime_checked_at' => now()->subMinutes(2)]);
        $this->shop(['name' => 'Off', 'origin' => 'https://off.example']);
        Http::fake(['*.example/*' => Http::response('ok')]);

        $this->artisan('perf:uptime')->assertSuccessful();

        $hosts = Http::recorded(fn ($r) => str_ends_with((string) parse_url($r->url(), PHP_URL_HOST), '.example'))
            ->map(fn ($pair) => parse_url($pair[0]->url(), PHP_URL_HOST))->unique()->values()->all();
        $this->assertSame(['shop.example'], $hosts);
        $this->assertTrue($due->fresh()->uptime_checked_at->gt(now()->subMinute()));
    }

    public function test_the_demo_site_has_uptime_history_without_being_checked(): void
    {
        $site = $this->demoSite(50);
        $this->assertFalse((bool) $site->uptime_enabled);
        $this->assertSame('up', $site->uptime_state);
        $r = Uptime::report($site, '7d');
        $this->assertGreaterThanOrEqual(167, count($r['series']));
        $this->assertGreaterThan(0, array_sum(array_column($r['series'], 'failed')));
        $this->assertSame([4, 9], array_column($r['outages'], 'checks'), 'the single failed check is a blip, not an outage');
        $this->assertSame($r['outages'][0]['end'], $site->uptime_changed_at->format('Y-m-d H:i:s'));

        // Running it again adds page views but doesn't repeat the checks.
        $count = fn () => self::clickhouse("SELECT count(), uniqExact(checked_at) FROM uptime_checks WHERE site_id = {$site->id} FORMAT TSV");
        $this->assertSame("8640\t8640\n", $count());
        $this->demoSite(50);
        $this->assertSame("8640\t8640\n", $count());
    }

    public function test_uptime_checks_record_the_response_time(): void
    {
        Http::fake(['*' => Http::response('ok', 200)]);
        $a = $this->shop();
        $b = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);

        $r = Uptime::check(collect([$a, $b]));

        $this->assertIsInt($r[$a->id]['ms']);
        $this->assertIsInt($r[$b->id]['ms']);
    }

    public function test_the_uptime_path_stays_on_the_site(): void
    {
        $this->actingAs($this->admin());
        $site = $this->shop();
        $form = ['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360, 'uptime_enabled' => true, 'uptime_interval' => 1];
        $this->put(route('site.update', $site), $form + ['uptime_path' => 'https://evil.example/'])->assertSessionHasErrors('uptime_path');
        $this->put(route('site.update', $site), ['uptime_interval' => 2, 'uptime_path' => '/'] + $form)->assertSessionHasErrors('uptime_interval');
        $this->put(route('site.update', $site), $form + ['uptime_path' => '/health?full=1'])->assertSessionHasNoErrors();
        $this->assertSame('https://shop.example/health?full=1', Uptime::url($site->fresh()));
    }

    public function test_error_messages_are_readable(): void
    {
        $this->assertSame('Timed out after 15 seconds', Uptime::result(new \Exception('cURL error 28: Operation timed out after 15001 milliseconds (see https://curl.haxx.se/libcurl/c/libcurl-errors.html)'), null)['error']);
        $this->assertSame('The address could not be found (DNS)', Uptime::result(new \Exception('cURL error 6: Could not resolve host: x'), null)['error']);
    }

    // ----- Lab pages from traffic -------------------------------------------

    private function views(Site $site, string $template, string $path, int $n): void
    {
        self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, url, path, template, sample_rate, lcp)
            SELECT {$site->id}, concat('$template$path', toString(number)), now() - INTERVAL 1 HOUR, now(), 'https://shop.example$path', '$path', '$template', 1, 2000
            FROM numbers($n)");
    }

    public function test_lab_pages_are_picked_from_the_busiest_page_types(): void
    {
        $site = $this->shop(['lab_urls' => ['https://shop.example/'], 'lab_auto' => 3]);
        $this->views($site, 'Product', '/p/red-shoe', 40);
        $this->views($site, 'Product', '/p/blue-shoe', 25);
        $this->views($site, 'Category', '/c/shoes', 50);
        $this->views($site, 'Home', '/', 60);       // already on the manual list
        $this->views($site, 'Search', '/search', 5); // fourth busiest type: left out

        $picks = LabPages::refresh($site);
        $this->assertSame([['type' => 'Product', 'url' => 'https://shop.example/p/red-shoe', 'views' => 40], ['type' => 'Category', 'url' => 'https://shop.example/c/shoes', 'views' => 50]], $picks);
        $this->assertSame(['https://shop.example/', 'https://shop.example/p/red-shoe', 'https://shop.example/c/shoes'], LabPages::urls($site->fresh()));

        $queued = [];
        Redis::shouldReceive('rpush')->andReturnUsing(function ($key, $json) use (&$queued) {
            $queued[] = json_decode($json, true)['url'];

            return count($queued);
        });
        QueueLabTests::queue($site->fresh());
        $this->assertSame(['https://shop.example/', 'https://shop.example/', 'https://shop.example/p/red-shoe', 'https://shop.example/p/red-shoe',
            'https://shop.example/c/shoes', 'https://shop.example/c/shoes'], $queued);

        // Turning it off stops testing the picks.
        $site->update(['lab_auto' => 0]);
        $this->assertSame(['https://shop.example/'], LabPages::urls($site->fresh()));
    }

    public function test_saving_the_setting_picks_straight_away_and_shows_the_picks(): void
    {
        $this->actingAs($this->admin());
        $site = $this->shop(['lab_urls' => ['https://shop.example/']]);
        $this->views($site, 'Product', '/p/red-shoe', 10);
        $this->put(route('site.update', $site), ['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360,
            'lab_urls' => 'https://shop.example/', 'lab_auto' => 5])->assertSessionHasNoErrors();
        $this->get(route('site.settings', $site))->assertInertia(fn (Assert $p) => $p->where('labPicks.0.url', 'https://shop.example/p/red-shoe')->etc());
    }

    public function test_the_lab_page_says_which_pages_were_picked_from_traffic(): void
    {
        $site = $this->shop(['lab_auto' => 3, 'lab_urls' => ['https://shop.example/'], 'lab_auto_urls' => [
            ['type' => 'Product page', 'url' => 'https://shop.example/p/kettle', 'views' => 4210],
            ['type' => 'Home', 'url' => 'https://shop.example/', 'views' => 9000],
        ]]);
        $this->actingAs($this->admin())->get(route('site.lab', $site))->assertOk()
            ->assertInertia(fn (Assert $p) => $p->where('labPicks', ['https://shop.example/p/kettle' => ['type' => 'Product page', 'views' => 4210]])->etc());

        $site->update(['lab_auto' => 0]);
        $this->get(route('site.lab', $site))->assertInertia(fn (Assert $p) => $p->where('labPicks', [])->etc());
    }
}
