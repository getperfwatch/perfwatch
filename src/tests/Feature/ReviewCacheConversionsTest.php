<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ReleaseReview;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Query-string stripping, cache results, conversions and the release review queue. */
class ReviewCacheConversionsTest extends TestCase
{
    private const SITE = ['id' => 1, 'host' => 'shop.example', 'templates' => []];

    public function test_urls_keep_only_the_listed_query_parameters(): void
    {
        $keep = Site::DEFAULT_QUERY_PARAMS;
        $this->assertSame('https://shop.example/c?utm_source=x&page=2', BeaconRow::cleanUrl('https://shop.example/c?utm_source=x&email=a%40b.c&page=2&token=abc#top', $keep));
        $this->assertSame('https://shop.example/c', BeaconRow::cleanUrl('https://shop.example/c?email=a%40b.c', $keep));
        $this->assertSame('https://shop.example/c', BeaconRow::cleanUrl('https://shop.example/c?UTM', []));
        $this->assertSame('https://shop.example/c?UTM_Medium=e', BeaconRow::cleanUrl('https://shop.example/c?UTM_Medium=e', $keep));
        $this->assertSame('https://shop.example/c?a=1&b=2', BeaconRow::cleanUrl('https://shop.example/c?a=1&b=2', ['*']));
        $this->assertSame('https://cdn.example/a.jpg', BeaconRow::withoutQuery('https://cdn.example/a.jpg?sig=secret'));

        $row = BeaconRow::build(['pv' => 'a', 'url' => 'https://shop.example/p?q=shoes&utm_campaign=x', 'lcp_url' => 'https://shop.example/i.jpg?v=3'],
            self::SITE + ['keep_params' => $keep], 'GB', '');
        $this->assertSame('https://shop.example/p?utm_campaign=x', $row['url']);
        $this->assertSame('https://shop.example/i.jpg', $row['lcp_resource']);
    }

    public function test_cache_results_are_read_from_server_timing(): void
    {
        $status = fn (array $t) => BeaconRow::cacheStatus(BeaconRow::serverTiming($t));
        $this->assertSame(['cdn' => 'hit', 'server' => 'miss'], $status([['n' => 'cfCacheStatus', 's' => 'HIT'], ['n' => 'varnish', 'd' => 2, 's' => 'MISS']]));
        $this->assertSame(['cdn' => 'bypass', 'server' => 'stale'], $status([['n' => 'cdn-cache', 's' => 'DYNAMIC'], ['n' => 'fpc', 's' => 'STALE']]));
        $this->assertSame(['cdn' => '', 'server' => 'hit'], $status([['n' => 'cache-hit'], ['n' => 'db', 'd' => 40]]));
        $this->assertSame(['cdn' => '', 'server' => ''], $status([['n' => 'app', 'd' => 12, 's' => 'HIT']]));
        $this->assertSame('', BeaconRow::normaliseCache('weird'));
        $this->assertSame('stale', BeaconRow::normaliseCache('"EXPIRED"'));
    }

    public function test_sessions_and_conversions_are_only_kept_when_the_site_tracks_them(): void
    {
        $b = ['pv' => 'a', 'url' => 'https://shop.example/', 'sid' => 'abc12345-xyz', 'land' => 1, 'cv' => 'order <script>', 'cvv' => '49.5'];

        $off = BeaconRow::build($b, self::SITE, 'GB', '');
        $this->assertSame('', $off['session_id']);
        $this->assertSame(0, $off['landing']);
        $this->assertSame('', $off['conversion']);
        $this->assertNull($off['conversion_value']);
        $this->assertSame('', $off['conversion_currency']);

        $on = BeaconRow::build($b, self::SITE + ['conversions' => true], 'GB', '');
        $this->assertSame('abc12345-xyz', $on['session_id']);
        $this->assertSame(1, $on['landing']);
        $this->assertSame('order script', $on['conversion']);
        $this->assertSame(49.5, $on['conversion_value']);

        $bad = BeaconRow::build(['sid' => 'x;drop'] + $b, self::SITE + ['conversions' => true], 'GB', '');
        $this->assertSame('', $bad['session_id']);
    }

    public function test_page_addresses_lose_what_could_identify_a_visitor(): void
    {
        foreach ([
            '/account/jane@example.com/edit' => '/account/*/edit',
            '/unsubscribe/jane%40example.co.uk' => '/unsubscribe/*',
            '/sales/order/view/order_id/100234/' => '/sales/order/view/order_id/*/',
            '/orders/12' => '/orders/*',
            '/order/view/A-10-0234' => '/order/view/*',
            '/customer/9f8b1c2d-1111-4222-8333-444455556666/edit' => '/customer/*/edit',
            '/reset/0123456789abcdef0123456789abcdef' => '/reset/*',
            '/login/eyJhbGciOi.eyJzdWIi.c2ln' => '/login/*',
            // Left alone: pages that are the same for everyone.
            '/p/1234567' => '/p/1234567',
            '/account/settings' => '/account/settings',
            '/customer/account/login/' => '/customer/account/login/',
            '/blog/2026/12/order-by-friday' => '/blog/2026/12/order-by-friday',
            '/media/logo@2x.png' => '/media/logo@2x.png',
            '/the-very-long-name-of-a-product-in-size-10-and-blue' => '/the-very-long-name-of-a-product-in-size-10-and-blue',
        ] as $path => $clean) {
            $this->assertSame($clean, BeaconRow::cleanPath($path), $path);
        }

        $row = BeaconRow::build([
            'pv' => 'a', 'url' => 'https://shop.example/order/view/100234?utm_source=jane@example.com&page=2',
            'lcp_el' => '#order-100234 > img', 'cls_el' => 'div.banner', 'inp_el' => '#jane@example.com',
            'inp_script_invoker' => 'BUTTON#pay-100234.onclick',
        ], self::SITE + ['keep_params' => ['utm_*', 'page']], 'GB', '');
        $this->assertSame('/order/view/*', $row['path']);
        $this->assertStringStartsWith('https://shop.example/order/view/*', $row['url']);
        $this->assertStringNotContainsString('jane', $row['url']);
        $this->assertStringContainsString('page=2', $row['url']);
        $this->assertSame('#order-* > img', $row['lcp_element']);
        $this->assertSame('div.banner', $row['cls_element']);
        $this->assertSame('#*', $row['inp_element']);
        $this->assertSame('BUTTON#pay-*.onclick', $row['inp_script_invoker']);
    }

    public function test_currencies_are_kept_per_page_view_and_per_value(): void
    {
        $site = self::SITE + ['conversions' => true];
        $page = BeaconRow::build(['pv' => 'a', 'url' => 'https://shop.example/', 'cur' => 'eur'], $site, 'DE', '');
        $this->assertSame('EUR', $page['currency']);
        $this->assertSame('', $page['conversion_currency']);

        // A value without its own currency is in the page's currency.
        $order = BeaconRow::build(['pv' => 'b', 'url' => 'https://shop.example/', 'cur' => 'EUR', 'cv' => 'order', 'cvv' => 20], $site, 'DE', '');
        $this->assertSame('EUR', $order['conversion_currency']);
        $order = BeaconRow::build(['pv' => 'c', 'url' => 'https://shop.example/', 'cur' => 'EUR', 'cv' => 'order', 'cvv' => 20, 'cvc' => 'GBP'], $site, 'DE', '');
        $this->assertSame('GBP', $order['conversion_currency']);
        // No value, no value currency; junk codes are dropped.
        $order = BeaconRow::build(['pv' => 'd', 'url' => 'https://shop.example/', 'cur' => 'EURO', 'cv' => 'order', 'cvc' => '£'], $site, 'DE', '');
        $this->assertSame('', $order['currency']);
        $this->assertSame('', $order['conversion_currency']);
    }

    public function test_release_verdicts_need_a_big_and_clear_change(): void
    {
        $side = fn ($p75, $n, $good) => ['lcp' => $p75, 'lcp_n' => $n, 'lcp_good' => $good];

        $this->assertSame('worse', ReleaseReview::metric('lcp', $side(2000, 1000, 800), $side(2600, 1000, 600))['verdict']);
        $this->assertSame('better', ReleaseReview::metric('lcp', $side(2600, 1000, 600), $side(2000, 1000, 800))['verdict']);
        // Too few measurements on one side.
        $this->assertSame('collecting', ReleaseReview::metric('lcp', $side(2000, 1000, 800), $side(2600, 50, 30))['verdict']);
        // Big p75 move, but the share of good visits barely changed: could be chance.
        $this->assertSame('same', ReleaseReview::metric('lcp', $side(2000, 200, 150), $side(2200, 200, 146))['verdict']);
        // Small move.
        $this->assertSame('same', ReleaseReview::metric('lcp', $side(2000, 5000, 4000), $side(2040, 5000, 3800))['verdict']);
        // CLS needs an absolute move too.
        $cls = fn ($p, $g) => ['cls' => $p, 'cls_n' => 5000, 'cls_good' => $g];
        $this->assertSame('same', ReleaseReview::metric('cls', $cls(0.02, 4500), $cls(0.025, 4000))['verdict']);

        // Page types face a stricter bar: an 8% move that's clear site-wide isn't flagged on one page type.
        $this->assertSame('worse', ReleaseReview::metric('lcp', $side(2000, 2000, 1600), $side(2160, 2000, 1500))['verdict']);
        $this->assertSame('same', ReleaseReview::metric('lcp', $side(2000, 2000, 1600), $side(2160, 2000, 1500), true)['verdict']);
        $this->assertSame([], ReleaseReview::typeFlags(['Home' => ['before' => $side(2000, 2000, 1600), 'after' => $side(2160, 2000, 1500)]]));

        $m = ['lcp' => ['verdict' => 'same'], 'inp' => ['verdict' => 'collecting'], 'cls' => ['verdict' => 'same']];
        $this->assertSame('same', ReleaseReview::overall($m));
        $this->assertSame('worse', ReleaseReview::overall($m, [['verdict' => 'worse']]));
        $this->assertSame('collecting', ReleaseReview::overall(array_map(fn () => ['verdict' => 'collecting'], $m)));
    }

    public function test_cache_and_conversion_pages_show_the_demo_data(): void
    {
        $site = $this->demoSite();
        $this->actingAs($this->viewer());

        $this->get(route('site.cache', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Cache')
            ->where('summary.reported', fn ($n) => $n > 0)->where('summary.server_hit', fn ($n) => $n > 0)
            ->where('misses', fn ($m) => collect($m)->isNotEmpty())->etc());

        $this->get(route('site.conversions', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Conversions')
            ->where('enabled', true)->where('summary.sessions', fn ($n) => $n > 0)->where('summary.conversions', fn ($n) => $n > 0)
            ->where('buckets', fn ($b) => collect($b)->isNotEmpty())
            // Few conversions in a small demo, so EUR orders may not exist; GBP ones always do.
            ->where('summary.values', fn ($v) => collect($v)->pluck('currency')->contains('GBP') && collect($v)->pluck('currency')->diff(['EUR', 'GBP'])->isEmpty())
            ->where('filters.options.currency', fn ($c) => collect($c)->sort()->values()->all() === ['EUR', 'GBP'])->etc());

        // Filtering by currency narrows the visits, and only that currency's values are left.
        $this->get(route('site.conversions', [$site, 'currency' => 'EUR']))->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('summary.sessions', fn ($n) => $n > 0)
            ->where('summary.values', fn ($v) => collect($v)->pluck('currency')->diff(['EUR'])->isEmpty())->etc());

        // The demo keeps utm_* and page, and drops the email address.
        $urls = self::clickhouse("SELECT DISTINCT url FROM pageviews WHERE site_id = {$site->id} AND url LIKE '%?%' FORMAT TSV");
        $this->assertStringContainsString('utm_source=newsletter', $urls);
        $this->assertStringNotContainsString('email=', $urls);
    }

    public function test_releases_can_be_reviewed_and_reopened(): void
    {
        $site = $this->demoSite();
        $deploy = $site->deploys()->where('release', 'v2.3.0')->firstOrFail();

        $this->actingAs($this->viewer());
        $this->get(route('site.releases', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Releases')
            ->where('markers', fn ($m) => collect($m)->firstWhere('release', 'v2.3.0')['review']['verdict'] === 'worse')->etc());

        $this->put(route('release.review', [$site, $deploy]), ['note' => 'Gallery images, fixed in 2.3.1'])->assertRedirect();
        $deploy->refresh();
        $this->assertNotNull($deploy->reviewed_at);
        $this->assertSame('Gallery images, fixed in 2.3.1', $deploy->review_note);

        $this->get(route('site.release', [$site, $deploy]))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Release')
            ->where('deploy.reviewed.by', 'Viewer')->where('review.verdict', 'worse')->etc());

        $this->delete(route('release.reopen', [$site, $deploy]))->assertRedirect();
        $this->assertNull($deploy->refresh()->reviewed_at);

        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $this->put(route('release.review', [$other, $deploy]))->assertNotFound();
    }

    public function test_site_settings_save_query_parameters_and_conversions(): void
    {
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example']);
        $this->assertSame(Site::DEFAULT_QUERY_PARAMS, $site->query_params);
        $this->actingAs($this->admin());
        $form = ['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360];

        $this->put(route('site.update', $site), $form + ['query_params' => "utm_*, Page\nsort sort", 'conversions_enabled' => true])->assertSessionHasNoErrors();
        $site->refresh();
        $this->assertSame(['utm_*', 'page', 'sort'], $site->query_params);
        $this->assertTrue($site->conversions_enabled);
        $this->assertSame(1, $site->rumSettings()['conv']);

        $this->put(route('site.update', $site), $form + ['query_params' => 'email=x'])->assertSessionHasErrors('query_params');
    }
}
