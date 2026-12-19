<?php

namespace Tests\Feature;

use App\Console\Commands\A11ySelfUrls;
use App\Models\ShareLink;
use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\HeatRow;
use Illuminate\Support\Facades\Artisan;
use Inertia\Testing\AssertableInertia as Page;
use Tests\TestCase;

/** The Clicks & scrolling page: its numbers, and who can open it. */
class ClicksPageTest extends TestCase
{
    private int $views = 0;

    private function site(bool $on = true): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => 'https://shop.example', 'heatmaps_enabled' => $on]);
    }

    /** One page view; clicks are [selector, rage, dead]. */
    private function pageView(Site $site, array $with = [], array $clicks = []): void
    {
        $now = (int) (microtime(true) * 1000) - 60_000;
        $row = HeatRow::build($with + [
            'pv' => sprintf('heat-view-%d', ++$this->views), 'url' => 'https://shop.example/p/mug', 'pt' => 'product', 'release' => 'v1',
            'device' => 'mobile', 'started' => $now, 'sample' => 1, 'vw' => 390, 'vh' => 800, 'ph' => 4000, 'sd' => 1200,
            'clicks' => array_map(fn ($c, $n) => ['n' => $n, 's' => $c[0], 'x' => 0.5, 'y' => 0.5, 't' => 900, 'r' => $c[1], 'd' => $c[2]], $clicks, array_keys($clicks)),
        ], Site::lookup($site->public_key), $now);
        ClickHouse::make()->insert('heat_views', [$row['view']]);
        if ($row['clicks']) {
            ClickHouse::make()->insert('heat_clicks', $row['clicks']);
        }
    }

    public function test_it_counts_clicks_trouble_and_scrolling(): void
    {
        $site = $this->site();
        // #buy: clicked in 2 of 4 product views, 4 clicks, a rage burst in one view. The picture: dead in two views, on two pages.
        $this->pageView($site, ['sd' => 4000], [['#buy', 1, 0], ['#buy', 1, 0], ['#buy', 1, 0], ['img.hero', 0, 1]]);
        $this->pageView($site, ['url' => 'https://shop.example/p/cup', 'sd' => 2000], [['#buy', 0, 0], ['img.hero', 0, 1]]);
        $this->pageView($site, ['sd' => 1999]); // half the page, less a rounding error
        $this->pageView($site, ['ph' => 0, 'sd' => 900]); // height unknown: not in the scroll figures
        $this->pageView($site, ['pt' => 'home', 'url' => 'https://shop.example/', 'sd' => 800], [['#buy', 0, 0]]);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->component('Clicks')->where('enabled', true)->where('ignoredFilters', [])
            ->where('summary', ['views' => 5, 'clicks' => 7, 'clicked' => 3, 'rage' => 1, 'dead' => 2])
            ->where('elements.0.selector', '#buy')->where('elements.0.template', 'product')
            ->where('elements.0.clicks', 4)->where('elements.0.clicked', 2)->where('elements.0.views', 4)
            // The same element on another page type is its own row, with its own page views.
            ->where('elements.2.template', 'home')->where('elements.2.clicked', 1)->where('elements.2.views', 1)
            ->has('rage', 1)->where('rage.0.clicks', 3)->where('rage.0.affected', 1)->where('rage.0.pages', ['/p/mug'])
            ->has('dead', 1)->where('dead.0.affected', 2)->where('dead.0.page_count', 2)
            ->where('scroll.views', 4)->where('scroll.fold', 20)
            ->where('scroll.reached.1', ['depth' => 20, 'views' => 4])
            ->where('scroll.reached.4', ['depth' => 50, 'views' => 3])
            ->where('scroll.reached.5', ['depth' => 60, 'views' => 1])
            ->where('scroll.reached.9', ['depth' => 100, 'views' => 1])
            ->where('filters.options.type', fn ($types) => collect($types)->sort()->values()->all() === ['home', 'product']));
    }

    public function test_filters_narrow_it_and_the_ones_it_cannot_use_are_named(): void
    {
        $site = $this->site();
        $this->pageView($site, [], [['#buy', 0, 0]]);
        $this->pageView($site, ['device' => 'desktop', 'pt' => 'home', 'url' => 'https://shop.example/', 'release' => 'v2'], [['#menu', 0, 0]]);
        $this->actingAs($this->admin());

        foreach (['device' => 'desktop', 'type' => 'home', 'path' => '/', 'release' => 'v2'] as $key => $value) {
            $this->get(route('site.clicks', [$site, $key => $value]))->assertOk()->assertInertia(fn (Page $p) => $p
                ->where('summary.views', 1)->has('elements', 1)->where('elements.0.selector', '#menu'));
        }
        $this->get(route('site.clicks', $site).'?country=GB&dim.plan=pro&device=mobile')->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('ignoredFilters', ['Country', 'plan'])->where('filters.active', ['device' => 'mobile'])
            ->where('summary.views', 1)->where('elements.0.selector', '#buy'));
    }

    public function test_no_data_and_another_sites_data(): void
    {
        $site = $this->site();
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example', 'heatmaps_enabled' => true]);
        $this->pageView($site, [], [['#buy', 1, 1]]);

        $this->actingAs($this->admin())->get(route('site.clicks', $other))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('summary', ['views' => 0, 'clicks' => 0, 'clicked' => 0, 'rage' => 0, 'dead' => 0])
            ->where('elements', [])->where('rage', [])->where('dead', [])->where('scroll.views', 0));
    }

    public function test_while_it_is_off_nothing_is_shown_and_it_is_not_in_the_menu(): void
    {
        $site = $this->site();
        $this->pageView($site, [], [['#buy', 0, 0]]);
        $site->update(['heatmaps_enabled' => false]);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('enabled', false)->where('summary', null)->where('elements', [])->where('routes.clicks', null)
            ->where('settingsUrl', route('site.settings', $site, false)));
        $site->update(['heatmaps_enabled' => true]);
        $this->get(route('site', $site))->assertInertia(fn (Page $p) => $p->where('routes.clicks', route('site.clicks', $site, false)));
    }

    public function test_share_links_and_strangers_cannot_open_it(): void
    {
        $site = $this->site();
        $this->get(route('site.clicks', $site))->assertRedirect(route('login'));

        [, $token] = ShareLink::issue($site, 'Client', now()->addHour());
        $this->get("/share/$token")->assertRedirect();
        $this->get(route('site', $site))->assertOk()->assertInertia(fn (Page $p) => $p->where('routes.clicks', null));
        $this->get(route('site.clicks', $site))->assertRedirect(route('login'));
        $this->get("/self-scan/sites/{$site->id}/clicks")->assertForbidden();
    }

    public function test_the_accessibility_self_scan_gets_a_signed_address_that_expires(): void
    {
        $site = $this->site();
        Artisan::call('a11y:self-urls', ['site' => $site->id, '--base' => 'http://app:8080']);
        $urls = explode(' ', trim(Artisan::output()));
        $this->assertCount(count(A11ySelfUrls::PAGES) + 1, $urls);
        $signed = substr((string) end($urls), strlen('http://app:8080'));

        $this->get($signed)->assertOk()->assertInertia(fn (Page $p) => $p->component('Clicks')->where('enabled', true)->where('settingsUrl', null));
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example', 'heatmaps_enabled' => true]);
        $this->get(str_replace("/sites/{$site->getRouteKey()}/", "/sites/{$other->getRouteKey()}/", $signed))->assertForbidden();
        $this->travel(2)->hours();
        $this->get($signed)->assertForbidden();

        $site->update(['heatmaps_enabled' => false]);
        Artisan::call('a11y:self-urls', ['site' => $site->id]);
        $this->assertStringNotContainsString('self-scan', Artisan::output());
    }

    public function test_the_demo_shop_has_clicks_to_show(): void
    {
        $this->artisan('perf:demo', ['--views' => 400, '--seed' => 1])->assertSuccessful();
        $site = Site::where('origin', 'https://demo-shop.example')->firstOrFail();

        $this->actingAs($this->admin())->get(route('site.clicks', [$site, 'range' => '28d']))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('summary.views', fn ($n) => $n >= 90)->has('elements.3')->has('rage.0')->has('dead.0')->where('scroll.views', fn ($n) => $n >= 90)
            ->where('heatmap.type', 'Product page')->where('heatmap.unplaced', [])->has('heatmap.points.0')
            ->where('heatmap.placed', fn ($n) => $n > 0 && $n === $p->toArray()['props']['heatmap']['clicks']));
    }
}
