<?php

namespace Tests\Feature;

use App\Models\Deploy;
use App\Models\ReportMonth;
use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use App\Support\PageViewTrim;
use App\Support\Report;
use App\Support\ReportMonths;
use App\Support\ReleaseReviews;
use App\Support\ReleaseReview;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Single page views are kept 90 days; monthly figures are kept for the client report (see PageViewTrim). */
class PageViewTrimTest extends TestCase
{
    private const HOST = 'trim-shop.example';

    protected function setUp(): void
    {
        parent::setUp();
        self::clickhouse('TRUNCATE TABLE IF EXISTS pageviews');
        // The migration that turns the clean-up on for new installs ran when the test database was built.
        DB::table('settings')->where('key', PageViewTrim::SETTING)->delete();
        Cache::forget('perf:pageviews_trim_requested');
    }

    private function site(): Site
    {
        return Site::create(['name' => 'Trim shop', 'origin' => 'https://'.self::HOST, 'sample_rate' => 1, 'lab_interval_minutes' => 360]);
    }

    /** The first UTC midnight that's still kept: page views started before it are due for deletion. */
    private function cut(): Carbon
    {
        return Carbon::createFromTimestamp(PageViewTrim::cutoff(), 'UTC');
    }

    /**
     * Page views spread across one month: $count views on three pages (each with enough views to be listed),
     * plus $small views on a page that's below the 10-view minimum.
     */
    private function seedMonth(Site $site, Carbon $start, int $count = 40, int $small = 0): void
    {
        $span = $start->copy()->addMonth()->getTimestamp() - $start->getTimestamp();
        $rows = [];
        $total = $count + $small;
        for ($i = 0; $i < $total; $i++) {
            $ts = $start->getTimestamp() + intdiv($i * $span, $total);
            $ms = $ts * 1000;
            $url = $i < $count ? 'https://'.self::HOST.'/page-'.($i % 3) : 'https://'.self::HOST.'/small-page';
            $row = BeaconRow::build([
                'pv' => 'pv-'.$site->id.'-'.$start->format('Ym').'-'.$i.'-'.uniqid(),
                'url' => $url,
                'lcp' => 1500 + $i,
                'started' => $ms,
            ], ['id' => $site->id, 'host' => self::HOST, 'templates' => []], 'GB', '', $ms);
            if ($row) {
                $rows[] = $row;
            }
        }
        ClickHouse::make()->insert('pageviews', $rows);
    }

    private function stored(Site $site): int
    {
        return (int) trim(self::clickhouse('SELECT count() FROM pageviews WHERE site_id = '.(int) $site->id.' FORMAT TSV'));
    }

    /** The parts of Report::build that come from page views. */
    private function pageViewReport(Site $site, string $month): array
    {
        $r = Report::build($site->fresh(), $month);

        return array_intersect_key($r, array_flip(['summary', 'previous', 'devices', 'pages', 'types', 'trend', 'releases', 'metrics']));
    }

    /** Three settled months around the cut-off: fully deleted, the one it cuts through, and the one after it. */
    private function threeMonths(): array
    {
        $straddle = $this->cut()->startOfMonth();

        return [$straddle->copy()->subMonth(), $straddle, $straddle->copy()->addMonth()];
    }

    public function test_reports_built_through_report_build_are_the_same_before_and_after_the_trim(): void
    {
        $site = $this->site();
        $months = $this->threeMonths();
        foreach ($months as $m) {
            $this->seedMonth($site, $m);
        }
        $names = array_map(fn ($m) => $m->format('Y-m'), $months);
        $before = [];
        foreach ($names as $n) {
            $before[$n] = $this->pageViewReport($site, $n);
        }
        $this->assertSame(120, $this->stored($site));

        PageViewTrim::enable();
        $result = PageViewTrim::run(ClickHouse::make());

        $this->assertSame(0, $result['failed'], implode('; ', $result['errors']));
        $after = [];
        foreach ($names as $n) {
            $after[$n] = $this->pageViewReport($site, $n);
        }
        foreach ($names as $n) {
            $this->assertEquals($before[$n], $after[$n], "The report for $n changed when its page views were deleted.");
        }
        // Only the page views on or after the cut-off are left, which the straddling month and the one after still use.
        $remaining = $this->stored($site);
        $this->assertGreaterThan(0, $remaining);
        $this->assertLessThan(120, $remaining);
        $this->assertNotNull($site->fresh()->pageviews_trimmed_before);
        $this->assertSame(3, ReportMonth::where('site_id', $site->id)->count());
    }

    public function test_a_saved_report_leaves_out_pages_with_fewer_than_ten_views_but_the_live_one_lists_them(): void
    {
        $site = $this->site();
        $month = $this->threeMonths()[0];
        $this->seedMonth($site, $month, 40, small: 3);
        $n = $month->format('Y-m');
        $live = $this->pageViewReport($site, $n);
        $this->assertContains('/small-page', array_column($live['pages'], 'path'));

        PageViewTrim::enable();
        PageViewTrim::run(ClickHouse::make());

        $saved = $this->pageViewReport($site, $n);
        $this->assertNotContains('/small-page', array_column($saved['pages'], 'path'));
        $this->assertEquals($live['summary'], $saved['summary']);
        $this->assertEquals(array_values(array_filter($live['pages'], fn ($p) => $p['views'] >= 10)), array_values($saved['pages']));
    }

    public function test_deleted_page_views_leave_the_disk_and_not_only_the_results(): void
    {
        $site = $this->site();
        $this->seedMonth($site, $this->cut()->startOfMonth()); // only part of this month goes
        PageViewTrim::enable();

        $result = PageViewTrim::run(ClickHouse::make());

        $this->assertSame(0, $result['failed'], implode('; ', $result['errors']));
        $kept = $this->stored($site);
        $this->assertGreaterThan(0, $kept);
        $onDisk = null;
        for ($i = 0; $i < 100 && $onDisk !== $kept; $i++) { // the rewrite runs in the background
            usleep($i ? 100000 : 0);
            $onDisk = (int) trim(self::clickhouse("SELECT sum(rows) FROM system.parts WHERE database = currentDatabase() AND table = 'pageviews' AND active FORMAT TSV"));
        }
        $this->assertSame($kept, $onDisk);
    }

    public function test_a_failed_delete_keeps_the_marker_names_the_step_and_the_next_run_finishes_the_job(): void
    {
        $site = $this->site();
        $month = $this->threeMonths()[0];
        $this->seedMonth($site, $month);
        PageViewTrim::enable();
        $c = config('perf.clickhouse');
        $flaky = new class($c['url'], $c['database'], $c['user'], (string) $c['password']) extends ClickHouse
        {
            public function statement(string $sql, array $params = []): void
            {
                if (str_starts_with($sql, 'DELETE FROM pageviews')) {
                    throw new \RuntimeException('Read timed out after 30 seconds');
                }
                parent::statement($sql, $params);
            }
        };

        $result = PageViewTrim::run($flaky);

        $this->assertSame(1, $result['failed']);
        $site = $site->fresh();
        $this->assertNotNull($site->pageviews_trimmed_before, 'The cut-off is set before the delete, so reads never count on rows that might vanish.');
        $this->assertStringStartsWith(PageViewTrim::DELETE_FAILED, (string) $site->pageviews_trim_error);
        $this->assertSame(['Trim shop'], array_column(PageViewTrim::status()['failing'], 'name'));
        $this->assertSame(40, $this->stored($site));

        $result = PageViewTrim::run(ClickHouse::make());

        $this->assertSame(0, $result['failed']);
        $this->assertNull($site->fresh()->pageviews_trim_error);
        $this->assertSame(0, $this->stored($site->fresh()));
        $this->assertSame([], PageViewTrim::status()['failing']);
    }

    public function test_a_failed_save_names_the_saving_step_and_keeps_the_page_views(): void
    {
        $site = $this->site();
        $this->seedMonth($site, $this->threeMonths()[0]);
        PageViewTrim::enable();
        $url = config('perf.clickhouse.url');

        config(['perf.clickhouse.url' => 'http://127.0.0.1:1']);
        try {
            $result = PageViewTrim::run(ClickHouse::make());
        } finally {
            config(['perf.clickhouse.url' => $url]);
        }

        $this->assertSame(1, $result['failed']);
        $site = $site->fresh();
        $this->assertNull($site->pageviews_trimmed_before);
        $this->assertStringStartsWith(PageViewTrim::SAVE_FAILED, (string) $site->pageviews_trim_error);
        $this->assertSame(40, $this->stored($site));
    }

    public function test_nothing_is_deleted_until_the_clean_up_is_turned_on(): void
    {
        $site = $this->site();
        $this->seedMonth($site, $this->threeMonths()[0]);
        $this->assertFalse(PageViewTrim::enabled());

        $result = PageViewTrim::run(ClickHouse::make());

        $this->assertSame(0, $result['failed']);
        $this->assertSame(0, $result['rows']);
        $this->assertSame(40, $this->stored($site));
        $this->assertNull($site->fresh()->pageviews_trimmed_before);
        // The month's report is still saved, so turning the clean-up on later loses nothing.
        $this->assertSame(1, ReportMonth::where('site_id', $site->id)->count());
    }

    public function test_a_release_whose_comparison_window_starts_before_the_cut_off_has_no_verdict(): void
    {
        $site = $this->site();
        $site->update(['pageviews_trimmed_before' => $this->cut()]);
        $site = $site->fresh();
        $f = new Filters;
        $f->from = time() - 30 * 86400;
        $f->to = time();
        $m = new Metrics(ClickHouse::make(), $site, $f);
        $old = Deploy::create(['site_id' => $site->id, 'kind' => 'release', 'release' => 'v1', 'deployed_at' => $this->cut()->addHour()]);
        $recent = Deploy::create(['site_id' => $site->id, 'kind' => 'release', 'release' => 'v2', 'deployed_at' => now()->subDays(30)]);

        $partial = ReleaseReviews::verdict($m, $f, $old, null, null);
        $whole = ReleaseReviews::verdict($m, $f, $recent, null, null);

        $this->assertTrue($partial['partial']);
        $this->assertSame('collecting', $partial['verdict']);
        $this->assertSame(['views' => 0], $partial['before']);
        $this->assertNull($partial['errors']);
        $this->assertFalse($whole['partial']);
        $this->actingAs($this->admin())->get(route('site.release', [$site, $old], false))->assertOk();
    }

    public function test_only_an_admin_can_turn_the_clean_up_on_and_pressing_it_twice_is_safe(): void
    {
        $site = $this->site();
        $this->seedMonth($site, $this->threeMonths()[0]);
        $url = route('settings.pageviews.trim', [], false);
        $viewer = $this->viewer();
        $admin = $this->admin();

        $this->actingAs($viewer)->post($url, ['confirm' => 1])->assertForbidden();
        $this->assertFalse(PageViewTrim::enabled());

        $this->actingAs($admin)->post($url)->assertSessionHasErrors('confirm');
        $this->assertFalse(PageViewTrim::enabled());
        $this->assertSame(40, $this->stored($site));

        $this->actingAs($admin)->post($url, ['confirm' => 1])->assertRedirect()->assertSessionHasNoErrors();
        $this->assertTrue(PageViewTrim::enabled());
        $this->assertTrue(PageViewTrim::isRequested());

        $this->actingAs($admin)->post($url, ['confirm' => 1])->assertRedirect()->assertSessionHasNoErrors();
        $this->assertTrue(PageViewTrim::enabled());

        PageViewTrim::run(ClickHouse::make());
        $this->assertSame(0, $this->stored($site));
    }

    public function test_page_views_restored_from_an_old_backup_are_deleted_again_on_the_next_run(): void
    {
        $site = $this->site();
        $month = $this->threeMonths()[0];
        $this->seedMonth($site, $month);
        PageViewTrim::enable();
        PageViewTrim::run(ClickHouse::make());
        $this->assertSame(0, $this->stored($site));

        $this->seedMonth($site, $month, 12); // as if a backup from before the clean-up was restored
        $this->assertSame(12, $this->stored($site));

        $result = PageViewTrim::run(ClickHouse::make());
        $this->assertSame(12, $result['rows']);
        $this->assertSame(0, $this->stored($site));
    }

    public function test_a_comparison_is_hidden_when_its_earlier_period_is_partly_deleted(): void
    {
        $site = $this->site();
        $site->update(['pageviews_trimmed_before' => Carbon::now('UTC')->subDays(30)]);
        $site = $site->fresh();

        $thirtyDays = new Filters;
        $thirtyDays->from = time() - 30 * 86400;
        $thirtyDays->to = time();
        $metrics = new Metrics(ClickHouse::make(), $site, $thirtyDays);
        $this->assertFalse($thirtyDays->previousKept());
        $this->assertSame(['views' => 0], $metrics->previousSummary());
        $this->assertSame([], $metrics->previousTrend());

        $sevenDays = new Filters;
        $sevenDays->from = time() - 7 * 86400;
        $sevenDays->to = time();
        new Metrics(ClickHouse::make(), $site, $sevenDays);
        $this->assertTrue($sevenDays->previousKept());
    }

    public function test_deleting_a_site_removes_its_saved_reports(): void
    {
        $site = $this->site();
        $month = $this->threeMonths()[0];
        $this->seedMonth($site, $month);
        ReportMonths::save($site, $month->format('Y-m'), ClickHouse::make());
        $this->assertSame(1, ReportMonth::where('site_id', $site->id)->count());

        $site->delete();

        $this->assertSame(0, ReportMonth::where('site_id', $site->id)->count());
    }
}
