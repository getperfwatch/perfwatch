<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use App\Support\SiteSummaries;
use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** The ClickHouse client's values and limits, and the one query behind the site list. */
class ClickHouseQueryTest extends TestCase
{
    /** Text from visitors' pages comes back from a query exactly as it went in, alone and in a list. */
    public function test_any_text_survives_as_a_parameter(): void
    {
        $ch = ClickHouse::make();
        foreach (['mobile', '', '404', '2.10', '1e3', '-1', '0x1F', ' 5', 'NULL', "a'b", 'a"b', 'a\\b', '\\N', 'a\\nb', '\\', "a\tb", "a\nb", "a\r\nb", "a\0b", 'é 日本 🎉',
            "'] OR 1=1 --", '{site:UInt32}', '%_%'] as $v) {
            $this->assertSame($v, $ch->select('SELECT {v:String} AS v', ['v' => $v])[0]['v'], 'alone: '.json_encode($v));
            $row = $ch->select('SELECT {v:Array(String)}[2] AS v, length({v:Array(String)}) AS n', ['v' => ['x', $v]])[0];
            $this->assertSame($v, $row['v'], 'in a list: '.json_encode($v));
            $this->assertEquals(2, $row['n']);
        }
        $this->assertEquals(6, $ch->select('SELECT arraySum({v:Array(UInt32)}) AS n', ['v' => [1, 2, 3]])[0]['n']);
    }

    /** Page types and releases come from the visitor's browser, so a number there must not break the page. */
    public function test_a_page_type_and_release_that_look_like_numbers(): void
    {
        $site = $this->demoSite(200);
        self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, template, release, device, lcp, inp, cls, fcp, ttfb, sample_rate)
            SELECT {$site->id}, concat('n', toString(number)), now() - 60, now(), '/404', '404', '2.10', 'mobile', 900, 90, 0.01, 800, 100, 1 FROM numbers(500)");
        $this->actingAs($this->admin());
        foreach (['lcp', 'inp', 'cls'] as $metric) {
            $this->get(route('site.metric', [$site, $metric]))->assertOk();
        }
        $trend = (new Metrics(ClickHouse::make(), $site, new Filters))->byColumnTrend('lcp', 'template', ['404']);
        $this->assertContains(900, array_map(fn ($v) => $v === null ? null : (int) $v, $trend['404']));
    }

    public function test_filters_with_a_backslash_match_what_was_typed(): void
    {
        $site = $this->demoSite(10);
        self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, template, sample_rate) VALUES ({$site->id}, 'b1', now() - 60, now(), '/b', 'a\\\\nb', 1)");
        $f = new Filters;
        $f->active = ['type' => 'a\\nb'];
        $this->assertSame(1, (new Metrics(ClickHouse::make(), $site, $f))->views());
    }

    public function test_the_site_list_query_gives_each_sites_own_figures(): void
    {
        $demo = $this->demoSite(400);
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $empty = Site::create(['name' => 'Empty', 'origin' => 'https://empty.example']);
        self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, device, lcp, inp, cls, fcp, ttfb, sample_rate)
            SELECT {$other->id}, concat('o', toString(number)), now() - INTERVAL number HOUR, now(), concat('/p', toString(number % 7)), if(number % 2, 'mobile', 'desktop'), 1000 + number * 10, 50 + number, number / 1000, 700, 300, 0.5 FROM numbers(330)");
        $ch = ClickHouse::make();
        $sites = collect([$demo, $other, $empty]);

        $filtered = new Filters;
        $filtered->active = ['device' => 'mobile'];
        foreach ([new Filters, $filtered] as $f) {
            $current = SiteSummaries::current($ch, $sites, $f);
            $previous = SiteSummaries::previous($ch, $sites, $f);
            $this->assertSame([$demo->id, $other->id, $empty->id], array_keys($current));
            foreach ($sites as $site) {
                $m = new Metrics($ch, $site, $f);
                $this->assertSameFigures($m->summary(), $current[$site->id]);
                $this->assertSameFigures($m->previousSummary(), $previous[$site->id]);
            }
        }
        $this->assertGreaterThan(0, $previous[$other->id]['views']);

        // A site whose earlier page views have been deleted has nothing to compare with.
        $other->forceFill(['pageviews_trimmed_before' => now()->subDays(10)])->save();
        $this->assertArrayNotHasKey($other->id, SiteSummaries::previous($ch, $sites, new Filters));
        $this->assertSame([], SiteSummaries::current($ch, [], new Filters));
    }

    private function assertSameFigures(array $one, array $many): void
    {
        $this->assertEqualsCanonicalizing(array_keys($one), array_keys($many));
        foreach ($one as $k => $v) {
            // p75s are estimates that can move a hair with how the rows are read; counts are exact.
            in_array($k, Metrics::METRICS, true) && $v !== null
                ? $this->assertEqualsWithDelta((float) $v, (float) $many[$k], max(0.001, abs((float) $v) * 0.01), $k)
                : $this->assertEquals($v, $many[$k], $k);
        }
    }

    public function test_the_site_list_page_asks_clickhouse_once(): void
    {
        $this->demoSite(10);
        foreach (range(1, 4) as $i) {
            Site::create(['name' => "S$i", 'origin' => "https://s$i.example"]);
        }
        Http::fake(); // recording only: empty answers
        $this->actingAs($this->admin())->get(route('sites'))->assertOk();
        $this->assertCount(1, Http::recorded(fn (Request $r) => str_contains($r->body(), 'quantileTDigest')));
    }

    public function test_reading_queries_have_limits_and_are_stopped(): void
    {
        $ch = ClickHouse::make();
        $s = array_column($ch->select("SELECT name, value FROM system.settings WHERE name IN ('max_execution_time', 'max_memory_usage')"), 'value', 'name');
        $this->assertEquals(25, $s['max_execution_time']);
        $this->assertEquals(2048 * 1024 * 1024, $s['max_memory_usage']);

        config(['perf.clickhouse.query_memory_mb' => 1]);
        try {
            $ch->select('SELECT length(groupArray(toString(number))) AS n FROM numbers(3000000)');
            $this->fail('A query over the memory limit should be stopped.');
        } catch (\RuntimeException $e) {
            $this->assertStringContainsString('MEMORY_LIMIT_EXCEEDED', $e->getMessage());
        }
        config(['perf.clickhouse.query_memory_mb' => 0]);
        $this->assertEquals(3000000, $ch->select('SELECT length(groupArray(toString(number))) AS n FROM numbers(3000000)')[0]['n']);
    }

    /** One page view with broken text must not take down every view that lists it. */
    public function test_broken_text_is_repaired_rather_than_failing(): void
    {
        $rows = ClickHouse::make()->select("SELECT unhex('6FC328') AS v");
        $this->assertSame([['v' => "o\u{FFFD}("]], $rows);
    }
}
