<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\HeatDays;
use App\Support\HeatReport;
use App\Support\HeatRow;
use Illuminate\Http\Request;
use Tests\TestCase;

/** Single visits last two days at most; after that only daily totals are left, and they say the same. */
class HeatDaysTest extends TestCase
{
    private int $views = 0;

    private function site(string $origin = 'https://shop.example'): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => $origin, 'heatmaps_enabled' => true]);
    }

    /** @param list<array{0: string, 1: float, 2: float, 3: int, 4: int}> $clicks selector, x, y, rage, dead */
    private function visits(Site $site, int $daysAgo, int $count, array $with = [], array $clicks = []): void
    {
        $then = now()->subDays($daysAgo)->getTimestampMs();
        for ($i = 0; $i < $count; $i++) {
            $row = HeatRow::build($with + [
                'pv' => sprintf('day-view-%d', ++$this->views), 'url' => $site->origin.'/p/mug', 'pt' => 'product', 'release' => 'v1', 'device' => 'mobile',
                'started' => $then, 'vw' => 390, 'vh' => 800, 'ph' => 4000, 'sd' => 1200 + 100 * $i,
                'clicks' => array_map(fn ($c, $n) => ['n' => $n, 's' => $c[0], 'x' => $c[1], 'y' => $c[2], 't' => 900, 'r' => $c[3], 'd' => $c[4]], $clicks, array_keys($clicks)),
            ], Site::lookup($site->public_key), $then);
            $now = ['received_at' => now()->utc()->format('Y-m-d H:i:s')];
            // Twice, as a repeated send would be.
            for ($n = 0; $n < 2; $n++) {
                ClickHouse::make()->insert('heat_views', [$now + $row['view']]);
                ClickHouse::make()->insert('heat_clicks', array_map(fn ($c) => $now + $c, $row['clicks']));
            }
        }
    }

    private function report(Site $site, array $query = ['range' => '28d']): array
    {
        $f = Filters::fromRequest(new Request($query));
        $heat = new HeatReport(ClickHouse::make(), $site, $f);
        $shot = ['width' => 390, 'height' => 4000, 'page_height' => 4000, 'elements' => [['s' => '#buy', 'name' => 'Buy', 'box' => [10, 1500, 200, 100]]]];

        return [$heat->summary(), $heat->elements(), $heat->trouble('rage'), $heat->trouble('dead'), $heat->scroll(), $heat->filterOptions(), $heat->onPicture($shot)];
    }

    private function rows(string $table): int
    {
        return (int) trim(self::clickhouse("SELECT count() FROM $table FINAL"));
    }

    public function test_totals_say_the_same_as_the_visits_did_and_the_visits_are_gone(): void
    {
        $site = $this->site();
        $other = $this->site('https://other.example');
        $this->visits($site, 9, 12, [], [['#buy', 0.2, 0.31, 1, 0], ['#buy', 0.21, 0.3, 1, 0], ['img.hero', 0.5, 0.5, 0, 1]]);
        $this->visits($site, 9, 6, ['url' => 'https://shop.example/p/cup', 'vh' => 664, 'ph' => 0]);
        $this->visits($site, 3, 11, ['release' => 'v2', 'sd' => 4000], [['#buy', 1, 1, 0, 0]]);
        $this->visits($site, 1, 2, [], [['#buy', 0.5, 0.5, 0, 0]]);
        $this->visits($site, 0, 3, ['device' => 'tablet']);
        $this->visits($other, 5, 4);

        $before = $this->report($site);
        $this->assertSame(['views' => 34, 'clicks' => 49, 'clicked' => 25, 'rage' => 12, 'dead' => 12], $before[0]);
        $this->artisan('perf:heat-days')->assertSuccessful();
        $this->assertEquals($before, $this->report($site));
        $this->assertSame(5, $this->rows('heat_views'), 'yesterday and today');
        $this->assertSame(2, $this->rows('heat_clicks'));
        $this->assertSame('0', trim(self::clickhouse('SELECT count() FROM heat_views WHERE toDate(at) < yesterday()')), 'deleted, not only replaced');
        $days = $this->rows('heat_view_days');

        // Again, and after a late copy of a finished day turned up: nothing is counted twice.
        $this->assertSame(0, HeatDays::rollUp());
        $this->visits($site, 9, 3);
        $this->assertEquals($before, $this->report($site));
        $this->assertSame(0, HeatDays::rollUp());
        $this->assertEquals($before, $this->report($site));
        $this->assertSame([5, $days], [$this->rows('heat_views'), $this->rows('heat_view_days')]);
    }

    public function test_totals_hold_no_ids_and_no_times(): void
    {
        foreach (['heat_view_days', 'heat_click_days'] as $table) {
            $columns = array_column(ClickHouse::make()->select("SELECT name, type FROM system.columns WHERE database = currentDatabase() AND table = '$table'"), 'type', 'name');
            $this->assertNotEmpty($columns);
            $this->assertArrayNotHasKey('pv_id', $columns);
            $this->assertSame([], array_filter($columns, fn ($type) => str_starts_with($type, 'DateTime')));
        }
    }

    public function test_ranges_cover_whole_days(): void
    {
        $this->travelTo(now()->utc()->startOfDay()->addHours(10));
        $day = fn (int $ago) => now()->utc()->subDays($ago)->format('Y-m-d');
        $covers = function (array $query, bool $previous = false): array {
            $heat = new HeatReport(ClickHouse::make(), (new Site)->forceFill(['id' => 1]), Filters::fromRequest(new Request($query)), $previous);

            return [$heat->from, $heat->to];
        };
        $this->assertSame([$day(0), $day(0)], $covers(['range' => '1h']));
        $this->assertSame([$day(1), $day(0)], $covers(['range' => '24h']));
        $this->assertSame([$day(6), $day(0)], $covers(['range' => '7d']));
        $this->assertSame([$day(13), $day(7)], $covers(['range' => '7d'], true));
        $this->assertSame([$day(5), $day(4)], $covers(['from' => $day(5).'T14:00', 'to' => $day(3).'T00:00']));
    }
}
