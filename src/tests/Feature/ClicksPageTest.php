<?php

namespace Tests\Feature;

use App\Console\Commands\A11ySelfUrls;
use App\Models\ShareLink;
use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\HeatRow;
use App\Support\Report;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\URL;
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

    /** Page views, ten alike unless said otherwise, as fewer are never shown; clicks are [selector, rage, dead]. */
    private function pageView(Site $site, array $with = [], array $clicks = [], int $times = 10): void
    {
        if ($times > 1) {
            $this->pageView($site, $with, $clicks, $times - 1);
        }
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
        // Each line is ten page views. #buy: clicked in 20 of 40 product views, 40 clicks, a rage burst in one view. The picture: dead in two views, on two pages.
        $this->pageView($site, ['sd' => 4000], [['#buy', 1, 0], ['#buy', 1, 0], ['#buy', 1, 0], ['img.hero', 0, 1]]);
        $this->pageView($site, ['url' => 'https://shop.example/p/cup', 'sd' => 2000], [['#buy', 0, 0], ['img.hero', 0, 1]]);
        $this->pageView($site, ['sd' => 1999]); // half the page, less a rounding error
        $this->pageView($site, ['ph' => 0, 'sd' => 900]); // height unknown: not in the scroll figures
        $this->pageView($site, ['pt' => 'home', 'url' => 'https://shop.example/', 'sd' => 800], [['#buy', 0, 0]]);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->component('Clicks')->where('enabled', true)->where('ignoredFilters', [])
            ->where('summary', ['views' => 50, 'clicks' => 70, 'clicked' => 30, 'rage' => 10, 'dead' => 20])
            ->where('elements.0.selector', '#buy')->where('elements.0.template', 'product')
            ->where('elements.0.clicks', 40)->where('elements.0.clicked', 20)->where('elements.0.views', 40)->where('elements.0.reached', null)
            // The same element on another page type is its own row, with its own page views.
            ->where('elements.2.template', 'home')->where('elements.2.clicked', 10)->where('elements.2.views', 10)
            ->has('rage', 1)->where('rage.0.clicks', 30)->where('rage.0.affected', 10)->where('rage.0.pages', ['/p/mug'])
            ->has('dead', 1)->where('dead.0.affected', 20)->where('dead.0.page_count', 2)
            ->where('scroll.views', 40)->where('scroll.fold', 20)
            ->where('scroll.reached.1', ['depth' => 20, 'views' => 40])
            ->where('scroll.reached.4', ['depth' => 50, 'views' => 30])
            ->where('scroll.reached.5', ['depth' => 60, 'views' => 10])
            ->where('scroll.reached.9', ['depth' => 100, 'views' => 10])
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
                ->where('summary.views', 10)->has('elements', 1)->where('elements.0.selector', '#menu'));
        }
        $this->get(route('site.clicks', $site).'?country=GB&dim.plan=pro&device=mobile')->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('ignoredFilters', ['Country', 'plan'])->where('filters.active', ['device' => 'mobile'])
            ->where('summary.views', 10)->where('elements.0.selector', '#buy'));
    }

    public function test_too_few_page_views_are_never_shown(): void
    {
        $site = $this->site();
        $this->pageView($site, [], [['#buy', 1, 1]], 9);
        $this->actingAs($this->admin());
        $this->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('summary.views', 9)->where('minViews', 10)->where('elements', [])->where('rage', [])->where('dead', [])
            ->where('heatmap', null)->where('scroll', null)->where('compareOptions', []));
        // Enough in all, but not of each page type.
        $this->pageView($site, ['pt' => 'home', 'url' => 'https://shop.example/'], [['#menu', 1, 1]]);
        $this->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('summary.views', 19)->has('elements', 1)->where('elements.0.selector', '#menu')
            ->has('rage', 1)->where('rage.0.selector', '#menu')->has('dead', 1)->where('dead.0.selector', '#menu'));
    }

    public function test_click_rates_among_those_who_got_that_far(): void
    {
        $site = $this->site();
        // Half of the forty got to the bottom, where #more is; all of them saw the top, and the chat button fixed to the window.
        $this->pageView($site, ['sd' => 4000], [['#more', 0, 0], ['#chat', 0, 0], ['#unknown', 0, 0]]);
        $this->pageView($site, ['sd' => 4000]);
        $this->pageView($site, ['sd' => 800], [['#top', 0, 0]], 20);
        $this->picture($site, 'product', [], [
            ['s' => '#more', 'name' => 'More', 'box' => [0, 3000, 100, 40]], ['s' => '#top', 'name' => 'Top', 'box' => [0, 10, 100, 40]],
            ['s' => '#chat', 'name' => 'Chat', 'box' => [0, 3900, 50, 50], 'fixed' => 1],
        ]);
        // Desktop has no picture, so those can't be placed and don't count towards the rate.
        $this->pageView($site, ['device' => 'desktop', 'sd' => 4000], [['#more', 0, 0]]);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('elements', function ($rows) {
                $by = collect($rows)->keyBy('selector')->map(fn ($r) => [$r['clicked'], $r['views'], $r['reach_clicked'], $r['reached']]);

                return $by['#more'] === [20, 50, 10, 20] && $by['#top'] === [20, 50, 20, 40] && $by['#chat'] === [10, 50, 10, 40] && $by['#unknown'] === [10, 50, null, null];
            }));
    }

    public function test_two_releases_or_periods_side_by_side(): void
    {
        $site = $this->site();
        $this->pageView($site, ['release' => 'v1', 'sd' => 800], [['#buy', 0, 1]], 40);
        $this->pageView($site, ['release' => 'v2', 'sd' => 4000], [['#buy', 0, 0], ['#new', 0, 0]], 10);
        $this->pageView($site, ['release' => 'v2', 'sd' => 4000], [], 30);
        $this->pageView($site, ['release' => 'v3'], [], 5);
        $this->actingAs($this->admin());
        $see = fn (array $query, \Closure $check) => $this->get(route('site.clicks', [$site] + $query))->assertOk()->assertInertia($check);

        $see([], fn (Page $p) => $p->where('compare', null)->where('compareOptions', [['value' => 'previous', 'label' => 'The days before']]));
        $see(['release' => 'v2', 'vs' => 'release:v1'], fn (Page $p) => $p
            ->where('compareOptions', fn ($o) => collect($o)->pluck('value')->sort()->values()->all() === ['previous', 'release:v1', 'release:v3'])
            ->where('compare.release', 'v1')->where('compare.few', false)->where('compare.views', 40)
            ->where('compare.summary.0', ['key' => 'clicked', 'now' => [10, 40], 'other' => [40, 40], 'clear' => true])
            ->where('compare.summary.1', ['key' => 'rage', 'now' => [0, 40], 'other' => [0, 40], 'clear' => false])
            ->where('compare.summary.2.other', [40, 40])
            ->where('compare.scroll.reached.9', ['depth' => 100, 'now' => [40, 40], 'other' => [0, 40], 'clear' => true])
            ->has('compare.elements', 2)->where('compare.elements.0.selector', '#buy')
            // Never clicked in v1.
            ->where('compare.elements.1.selector', '#new')->where('compare.elements.1.now', [10, 40])->where('compare.elements.1.other', [0, 40]));
        $see(['release' => 'v2', 'vs' => 'release:v3'], fn (Page $p) => $p->where('compare.few', true)->missing('compare.summary'));
        $see(['vs' => 'previous'], fn (Page $p) => $p->where('compare.few', true)->where('compare.views', 0)
            ->where('compare.to', now()->utc()->subDays(7)->format('Y-m-d'))->where('compare.from', now()->utc()->subDays(13)->format('Y-m-d')));
        $see(['vs' => 'release:v1'], fn (Page $p) => $p->where('compare', null));
    }

    public function test_no_data_and_another_sites_data(): void
    {
        $site = $this->site();
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example', 'heatmaps_enabled' => true]);
        $this->pageView($site, [], [['#buy', 1, 1]]);

        $this->actingAs($this->admin())->get(route('site.clicks', $other))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('summary', ['views' => 0, 'clicks' => 0, 'clicked' => 0, 'rage' => 0, 'dead' => 0])
            ->where('elements', [])->where('rage', [])->where('dead', [])->where('scroll', null));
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

    /** A picture that gives elements their names. */
    private function picture(Site $site, string $template, array $names, ?array $elements = null): void
    {
        ClickHouse::make()->insert('heat_shots', [[
            'site_id' => $site->id, 'shot_id' => 'shot-'.$template, 'taken_at' => gmdate('Y-m-d H:i:s'), 'template' => $template, 'device' => 'mobile', 'path' => '/p/mug',
            'chosen' => 0, 'width' => 390, 'height' => 4000, 'page_height' => 4000, 'image' => '', 'error' => '',
            'elements' => json_encode($elements ?? array_map(fn ($s, $n) => ['s' => $s, 'name' => $n, 'box' => [0, 0, 10, 10]], array_keys($names), $names)),
        ]]);
    }

    private function reportHtml(Site $site, string $month): \Illuminate\Testing\TestResponse
    {
        return $this->get(URL::temporarySignedRoute('report.render', now()->addMinutes(5), ['site' => $site, 'month' => $month], absolute: false))->assertOk();
    }

    public function test_the_client_report_has_totals_only_when_the_site_chooses_it(): void
    {
        $this->travelTo(now()->utc()->startOfMonth()->addDays(10));
        $site = $this->site();
        $month = now()->utc()->format('Y-m');
        $this->picture($site, 'product', ['#buy' => 'Add <to> basket', 'img.hero' => 'Photo', '#rare' => 'Seldom clicked']);
        for ($i = 0; $i < Report::HEAT_MIN_VIEWS - 1; $i++) {
            $this->pageView($site, ['sd' => 2000], match (true) {
                $i < 4 => [['#buy', 1, 0], ['#rare', 1, 0], ['#unnamed', 1, 1]],
                $i < 25 => [['#buy', 0, 0], ['img.hero', 0, 1], ['#unnamed', 1, 1]],
                default => [],
            }, 1);
        }
        $this->assertNull(Report::build($site, $month)['clicks'], 'off until chosen');
        $site->update(['heatmaps_in_report' => true]);
        $this->assertNull(Report::build($site, $month)['clicks'], 'too few page views');

        $this->pageView($site, ['sd' => 4000], [], 1);
        $c = Report::build($site, $month)['clicks'];
        $this->assertSame(50, $c['summary']['views']);
        $this->assertSame([['type' => 'product', 'views' => 50, 'elements' => [['name' => 'Add <to> basket', 'share' => 50], ['name' => 'Photo', 'share' => 42]]]], $c['types']);
        // Met in 4 page views, or without a name: left out.
        $this->assertSame([], $c['rage']);
        $this->assertSame([['name' => 'Photo', 'type' => 'product', 'affected' => 21]], $c['dead']);
        $this->reportHtml($site, $month)->assertSee('How visitors use the site')->assertSee('Add &lt;to&gt; basket', false)
            ->assertDontSee('#unnamed')->assertDontSee('Seldom clicked');

        $site->update(['heatmaps_enabled' => false]);
        $this->assertNull(Report::build($site, $month)['clicks'], 'nothing while heatmaps are off');
        $this->reportHtml($site, $month)->assertDontSee('How visitors use the site');
    }

    public function test_the_client_report_leaves_out_a_month_whose_clicks_have_started_to_expire(): void
    {
        $site = $this->site();
        $site->update(['heatmaps_in_report' => true]);
        $from = time() - 91 * 86400;
        $this->assertNull(Report::clicks($site, ClickHouse::make(), $from, $from + 30 * 86400));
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
