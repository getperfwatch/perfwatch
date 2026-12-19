<?php

namespace Tests\Feature;

use App\Models\ShareLink;
use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\HeatRow;
use App\Support\HeatShots;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Redis;
use Illuminate\Support\Str;
use Inertia\Testing\AssertableInertia as Page;
use Tests\TestCase;

/** The page pictures behind the heatmaps: lining clicks up with them, taking them, and who can see them. */
class HeatShotsTest extends TestCase
{
    private int $views = 0;

    private array $queued = [];

    private function site(string $origin = 'https://shop.example.com'): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => $origin, 'heatmaps_enabled' => true]);
    }

    /** Page views of one page; clicks are [selector, x, y]. */
    private function pageViews(Site $site, int $count, array $with = [], array $clicks = []): void
    {
        $now = (int) (microtime(true) * 1000) - 60_000;
        for ($i = 0; $i < $count; $i++) {
            $row = HeatRow::build($with + [
                'pv' => sprintf('shot-view-%d', ++$this->views), 'url' => $site->origin.'/p/mug', 'pt' => 'product', 'release' => 'v1',
                'device' => 'mobile', 'started' => $now, 'sample' => 1, 'vw' => 390, 'vh' => 800, 'ph' => 4000, 'sd' => 1200,
                'clicks' => array_map(fn ($c, $n) => ['n' => $n, 's' => $c[0], 'x' => $c[1], 'y' => $c[2], 't' => 900, 'r' => 0, 'd' => 0], $clicks, array_keys($clicks)),
            ], Site::lookup($site->public_key), $now);
            ClickHouse::make()->insert('heat_views', [$row['view']]);
            if ($row['clicks']) {
                ClickHouse::make()->insert('heat_clicks', $row['clicks']);
            }
        }
    }

    private function shot(Site $site, array $elements = [], array $with = [], int $hoursAgo = 1): string
    {
        $row = $with + [
            'site_id' => $site->id, 'shot_id' => (string) Str::uuid(), 'taken_at' => now()->subHours($hoursAgo)->utc()->format('Y-m-d H:i:s'),
            'template' => 'product', 'device' => 'mobile', 'path' => '/p/mug', 'chosen' => 0, 'width' => 390, 'height' => 2000, 'page_height' => 4000,
            'image' => base64_encode('picture'), 'elements' => json_encode($elements), 'error' => '',
        ];
        ClickHouse::make()->insert('heat_shots', [$row]);

        return $row['shot_id'];
    }

    private function catchQueue(): void
    {
        Redis::shouldReceive('rpush')->andReturnUsing(function ($queue, $job) {
            $this->queued[] = json_decode($job, true) + ['on' => $queue];

            return 1;
        });
    }

    public function test_clicks_land_on_the_picture_and_the_rest_are_listed(): void
    {
        $site = $this->site();
        $this->pageViews($site, 20, [], [['#buy', 0.5, 0.5], ['#buy', 0.5, 0.5], ['.gone', 0.5, 0.5], ['.brand-new', 0.5, 0.5]]);
        $this->pageViews($site, 10, ['vh' => 700], [['#buy', 0, 0], ['.menu', 0.5, 0.5], ['.low', 0.5, 0.9]]);
        $this->pageViews($site, 10, ['device' => 'desktop', 'vh' => 1200], [['#buy', 0.5, 0.5]]); // not on this picture
        $id = $this->shot($site, [
            ['s' => '#buy', 'name' => 'Add to basket', 'box' => [100, 200, 80, 40]],
            ['s' => '.low', 'name' => 'Newsletter', 'box' => [0, 1900, 390, 200]], // runs off the bottom
            ['s' => '.gone', 'name' => '', 'why' => 'missing'],
            ['s' => '.menu', 'name' => 'Menu', 'why' => 'hidden'],
        ]);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('heatmap.type', 'product')->where('heatmap.device', 'mobile')
            ->where('heatmap.shot.url', route('heat.shot', [$site, $id], false))->where('heatmap.shot.path', '/p/mug')
            ->where('heatmap.error', null)->where('heatmap.pending', false)->where('heatmap.chosen', null)
            ->where('heatmap.views', 30)->where('heatmap.clicks', 110)->where('heatmap.placed', 60)->where('heatmap.sampled', false)
            // The middle window height of the mobile views only.
            ->where('heatmap.fold.typical', 800)->where('heatmap.fold.low', 700)
            ->has('heatmap.elements', 2)->where('heatmap.elements.0', ['selector' => '#buy', 'name' => 'Add to basket', 'clicks' => 50, 'clicked' => 30, 'box' => [100, 200, 80, 40], 'reached' => 30, 'reach_clicked' => 30])
            ->where('heatmap.unplaced', fn ($rows) => collect($rows)->pluck('why', 'selector')->sortKeys()->all() === ['.brand-new' => 'new', '.gone' => 'missing', '.menu' => 'hidden'])
            // Middle of the button (140, 220) forty times, its corner (100, 200) ten; the last click is below the picture.
            ->where('heatmap.points', fn ($points) => collect($points)->sort()->values()->all() === [[25, 50, 10], [35, 55, 40]])
            // The tables use the names too.
            ->where('elements', fn ($rows) => collect($rows)->firstWhere('selector', '#buy')['name'] === 'Add to basket'));
    }

    public function test_a_failed_try_keeps_the_last_good_picture(): void
    {
        $site = $this->site();
        $this->pageViews($site, 10, [], [['#buy', 0.5, 0.5]]);
        $old = $this->shot($site, [], [], 30);
        $this->shot($site, [], ['error' => 'The page answered 500', 'image' => '', 'path' => '/p/cup', 'chosen' => 1], 1);

        $this->actingAs($this->admin())->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('heatmap.shot.url', route('heat.shot', [$site, $old], false))
            ->where('heatmap.error.message', 'The page answered 500')->where('heatmap.error.path', '/p/cup')->where('heatmap.chosen', '/p/cup'));
    }

    public function test_what_is_drawn_first(): void
    {
        $site = $this->site();
        $this->actingAs($this->admin());
        $this->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p->where('heatmap', null));
        $this->pageViews($site, 10, ['device' => 'tablet']);
        $this->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('heatmap.type', 'product')->where('heatmap.device', 'tablet')->where('heatmap.shot', null));
        $this->pageViews($site, 11);
        $this->get(route('site.clicks', $site))->assertOk()->assertInertia(fn (Page $p) => $p
            ->where('heatmap.device', 'mobile')->where('heatmap.shot', null)->missing('heatmap.points'));
        // A busier page type without a picture doesn't come before one that has it, unless it's asked for.
        $this->pageViews($site, 30, ['pt' => 'home', 'url' => 'https://shop.example.com/']);
        $this->get(route('site.clicks', $site))->assertInertia(fn (Page $p) => $p->where('heatmap.type', 'home'));
        $this->shot($site);
        $this->get(route('site.clicks', $site))->assertInertia(fn (Page $p) => $p->where('heatmap.type', 'product'));
        $this->get(route('site.clicks', [$site, 'type' => 'home']))->assertInertia(fn (Page $p) => $p->where('heatmap.type', 'home'));
        // One page type on one device can still have too few, though the page as a whole has enough.
        $this->shot($site, [['s' => '#buy', 'name' => 'Buy', 'box' => [0, 0, 80, 40]]], ['device' => 'desktop']);
        $this->pageViews($site, 9, ['device' => 'desktop'], [['#buy', 0.5, 0.5]]);
        $this->pageViews($site, 10, ['device' => 'desktop', 'pt' => 'basket']);
        $this->get(route('site.clicks', [$site, 'device' => 'desktop']))->assertInertia(fn (Page $p) => $p
            ->where('heatmap.type', 'product')->where('heatmap.views', 9)->where('heatmap.few', true)->missing('heatmap.points')->missing('heatmap.elements'));
    }

    public function test_a_picture_can_be_asked_for_but_only_of_a_page_visitors_opened(): void
    {
        $site = $this->site();
        $this->pageViews($site, 20, [], [['#buy', 0.5, 0.5]]);
        $this->pageViews($site, 1, ['url' => 'https://shop.example.com/p/cup']);
        $this->catchQueue();
        $ask = ['type' => 'product', 'device' => 'mobile'];

        $this->post(route('heat.shot.store', $site), $ask)->assertRedirect(route('login'));
        $this->actingAs($this->admin())->from(route('site.clicks', $site));
        $this->post(route('heat.shot.store', $site), $ask + ['path' => '/admin'])->assertSessionHasErrors('path');
        $this->post(route('heat.shot.store', $site), $ask + ['path' => 'https://elsewhere.example/'])->assertSessionHasErrors('path');
        $this->post(route('heat.shot.store', $site), ['type' => 'unknown', 'device' => 'mobile'])->assertSessionHasErrors('path');
        $this->post(route('heat.shot.store', $site), ['type' => 'product', 'device' => 'fridge'])->assertSessionHasErrors('device');
        $this->assertSame([], $this->queued);

        $this->post(route('heat.shot.store', $site), $ask + ['path' => '/p/cup'])->assertSessionHasNoErrors()->assertSessionHas('status');
        $this->assertCount(1, $this->queued);
        $job = $this->queued[0];
        $this->assertSame(['heat_shot', $site->id, 'https://shop.example.com/p/cup', '/p/cup', HeatShots::EXAMPLE, ['#buy'], config('perf.a11y_queue')],
            [$job['kind'], $job['site_id'], $job['url'], $job['path'], $job['chosen'], $job['selectors'], $job['on']]);

        // On its way until a row with its id comes back.
        $this->get(route('site.clicks', $site))->assertInertia(fn (Page $p) => $p->where('heatmap.pending', true));
        $this->shot($site, [], ['shot_id' => $job['shot_id']]);
        $this->get(route('site.clicks', $site))->assertInertia(fn (Page $p) => $p->where('heatmap.pending', false));

        $site->update(['heatmaps_enabled' => false]);
        $this->post(route('heat.shot.store', $site), $ask)->assertNotFound();
    }

    public function test_one_page_can_have_its_own_picture_without_changing_the_example(): void
    {
        $site = $this->site();
        $this->pageViews($site, HeatShots::MIN_VIEWS + 5, [], [['#buy', 0.5, 0.5]]);
        $this->pageViews($site, 10, ['url' => 'https://shop.example.com/p/cup'], [['#buy', 0.5, 0.5], ['#size', 0.5, 0.5]]);
        $example = $this->shot($site, [['s' => '#buy', 'name' => 'Buy mug', 'box' => [0, 0, 80, 40]]], [], 3);
        $this->catchQueue();
        $this->actingAs($this->admin())->from(route('site.clicks', $site));
        $see = fn (array $query, \Closure $check) => $this->get(route('site.clicks', [$site] + $query))->assertOk()->assertInertia($check);
        $cup = ['type' => 'product', 'device' => 'mobile', 'path' => '/p/cup'];

        // Only that page's clicks, on the example until it has a picture.
        $see($cup, fn (Page $p) => $p->where('heatmap.page', '/p/cup')->where('heatmap.shot.path', '/p/mug')
            ->where('heatmap.views', 10)->where('heatmap.clicks', 20)->where('heatmap.pending', false));

        $this->post(route('heat.shot.store', $site), ['type' => 'product', 'device' => 'mobile', 'only' => true])->assertSessionHasErrors('path');
        $this->post(route('heat.shot.store', $site), ['path' => '/admin', 'only' => true] + $cup)->assertSessionHasErrors('path');
        $this->assertSame([], $this->queued);
        $this->post(route('heat.shot.store', $site), $cup + ['only' => true])->assertSessionHasNoErrors();
        $this->assertSame(['/p/cup', HeatShots::SINGLE], [$this->queued[0]['path'], $this->queued[0]['chosen']]);
        $this->assertEqualsCanonicalizing(['#buy', '#size'], $this->queued[0]['selectors']);
        $see($cup, fn (Page $p) => $p->where('heatmap.pending', true));
        $see([], fn (Page $p) => $p->where('heatmap.pending', false));

        $own = $this->shot($site, [['s' => '#buy', 'name' => 'Buy cup', 'box' => [0, 0, 80, 40]], ['s' => '#size', 'name' => 'Size', 'box' => [0, 90, 80, 40]]],
            ['shot_id' => $this->queued[0]['shot_id'], 'path' => '/p/cup', 'chosen' => HeatShots::SINGLE], 1);
        $see($cup, fn (Page $p) => $p->where('heatmap.shot.url', route('heat.shot', [$site, $own], false))->where('heatmap.placed', 20)->where('heatmap.pending', false));
        // All pages together still use the example, and its names.
        $see([], fn (Page $p) => $p->where('heatmap.page', null)->where('heatmap.shot.url', route('heat.shot', [$site, $example], false))
            ->where('elements', fn ($rows) => collect($rows)->pluck('name', 'selector')->sortKeys()->all() === ['#buy' => 'Buy mug', '#size' => 'Size']));

        // A single page's failure stays with that page, and the schedule goes by the example alone.
        $this->shot($site, [], ['path' => '/p/cup', 'chosen' => HeatShots::SINGLE, 'error' => 'net::ERR_NAME_NOT_RESOLVED at https://shop.example.com/p/cup', 'image' => ''], 0);
        $see($cup, fn (Page $p) => $p->where('heatmap.error.message', "That address couldn't be found"));
        $see([], fn (Page $p) => $p->where('heatmap.error', null));
        $this->assertSame(0, (new HeatShots(ClickHouse::make(), $site))->queueDue());
    }

    public function test_a_made_up_site_says_its_picture_is_a_sample(): void
    {
        $site = $this->site('https://demo-shop.example');
        $this->pageViews($site, 10);
        $this->shot($site, [], ['error' => 'net::ERR_NAME_NOT_RESOLVED', 'image' => '']);
        $this->catchQueue();
        $this->actingAs($this->admin())->from(route('site.clicks', $site));
        $this->get(route('site.clicks', $site))->assertInertia(fn (Page $p) => $p
            ->where('heatmap.sample', true)->where('heatmap.retakeUrl', null)->where('heatmap.error', null));
        $this->post(route('heat.shot.store', $site), ['type' => 'product', 'device' => 'mobile'])->assertSessionHasErrors('path');
        $this->assertSame([], $this->queued);
    }

    public function test_only_signed_in_people_see_a_picture_and_only_under_its_own_site(): void
    {
        $site = $this->site();
        $other = $this->site('https://other.example.com');
        $id = $this->shot($site);

        $this->get(route('heat.shot', [$site, $id]))->assertRedirect(route('login'));
        [, $token] = ShareLink::issue($site, 'Client', now()->addHour());
        $this->get("/share/$token")->assertRedirect();
        $this->get(route('heat.shot', [$site, $id]))->assertRedirect(route('login'));

        $this->actingAs($this->admin());
        $response = $this->get(route('heat.shot', [$site, $id]))->assertOk()->assertHeader('Content-Type', 'image/webp');
        $this->assertSame('picture', $response->getContent());
        $this->assertStringContainsString('private', $response->headers->get('Cache-Control'));
        $this->get(route('heat.shot', [$other, $id]))->assertNotFound();
        $this->get(route('heat.shot', [$site, (string) Str::uuid()]))->assertNotFound();
        $site->update(['heatmaps_enabled' => false]);
        $this->get(route('heat.shot', [$site, $id]))->assertNotFound();
    }

    public function test_pictures_are_taken_weekly_and_retried_after_a_day(): void
    {
        $site = $this->site();
        $this->pageViews($site, HeatShots::MIN_VIEWS);
        $this->pageViews($site, HeatShots::MIN_VIEWS - 1, ['pt' => 'home', 'url' => 'https://shop.example.com/']); // too few
        $this->pageViews($site, HeatShots::MIN_VIEWS - 1, ['device' => 'tablet']);
        $this->catchQueue();
        $due = function () use ($site): array {
            $this->queued = [];
            $this->artisan('perf:heat-shots', ['site' => $site->id])->assertSuccessful();

            return array_map(fn ($j) => [$j['template'], $j['device'], $j['path'], $j['chosen']], $this->queued);
        };

        $this->assertSame([['product', 'mobile', '/p/mug', HeatShots::AUTO]], $due());
        $this->assertSame([], $due(), 'already on its way');
        Cache::flush();
        $this->shot($site, [], [], 8 * 24);
        $this->assertCount(1, $due(), 'over a week old');
        Cache::flush();
        $this->shot($site, [], ['error' => 'Timed out', 'path' => '/p/cup', 'chosen' => 1], 30);
        $this->assertSame([['product', 'mobile', '/p/cup', HeatShots::EXAMPLE]], $due(), 'failed over a day ago, and somebody chose the page');
        Cache::flush();
        $this->shot($site, [], ['error' => 'Timed out'], 2);
        $this->assertSame([], $due(), 'failed two hours ago');
        $this->shot($site, [], [], 1);
        $this->assertSame([], $due(), 'fresh');

        $site->update(['heatmaps_enabled' => false]);
        Cache::flush();
        ClickHouse::make()->statement('TRUNCATE TABLE heat_shots');
        $this->assertSame([], $due(), 'heatmaps off');
    }

    public function test_example_addresses_are_never_visited_on_schedule(): void
    {
        $site = $this->site('https://demo-shop.example');
        $this->pageViews($site, HeatShots::MIN_VIEWS);
        $this->catchQueue();
        $this->artisan('perf:heat-shots')->assertSuccessful();
        $this->assertSame([], $this->queued);
    }

    public function test_a_release_asks_for_new_pictures_and_never_fails_because_of_them(): void
    {
        $site = $this->site();
        $this->pageViews($site, HeatShots::MIN_VIEWS);
        $this->shot($site, [], [], 48);
        $this->catchQueue();
        $deploy = fn (string $release) => $this->withToken($site->deploy_token)->postJson('/api/deploys', ['release' => $release]);

        $deploy('v2')->assertCreated();
        $this->assertCount(1, $this->queued);
        $deploy('v3')->assertCreated();
        $this->assertCount(1, $this->queued, 'one is on its way');

        Cache::flush();
        Redis::shouldReceive('rpush')->andThrow(new \RuntimeException('Redis is down'));
        $deploy('v4')->assertCreated();
    }
}
