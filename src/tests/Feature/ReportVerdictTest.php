<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\Report;
use App\Support\SiteFigures;
use Tests\TestCase;

/** The client report's Core Web Vitals verdict: whose figures it rests on, and how it sits beside Google's. */
class ReportVerdictTest extends TestCase
{
    private const HOST = 'verdict-shop.example';

    private const GOOD = ['lcp' => 1500, 'inp' => 90, 'cls' => 0.02];

    private function site(): Site
    {
        return Site::create(['name' => 'Verdict shop', 'origin' => 'https://'.self::HOST, 'sample_rate' => 1, 'lab_interval_minutes' => 360]);
    }

    /** A finished month: $back = 1 is last month. */
    private function month(int $back = 1): string
    {
        return now()->utc()->startOfMonth()->subMonths($back)->format('Y-m');
    }

    private function views(Site $site, array $metrics, string $device = 'mobile', int $count = 50): void
    {
        $start = strtotime($this->month().'-10 12:00:00 UTC');
        $rows = [];
        for ($i = 0; $i < $count; $i++) {
            $ms = ($start + $i * 60) * 1000;
            $rows[] = BeaconRow::build(['pv' => "pv-$device-$i-".uniqid(), 'url' => 'https://'.self::HOST.'/', 'device' => $device, 'started' => $ms] + $metrics,
                ['id' => $site->id, 'host' => self::HOST, 'templates' => []], 'GB', '', $ms);
        }
        ClickHouse::make()->insert('pageviews', $rows);
    }

    private function crux(Site $site, string $end, array $metrics, string $device = 'mobile', ?string $target = null): void
    {
        ClickHouse::make()->insert('crux', array_map(fn ($k) => ['site_id' => $site->id, 'target' => $target ?? $site->origin, 'is_competitor' => 0, 'form_factor' => $device,
            'metric' => $k, 'period_end' => $end, 'p75' => $metrics[$k], 'good' => 0.8, 'needs_improvement' => 0.1, 'poor' => 0.1, 'pulled_at' => now()->utc()->format('Y-m-d H:i:s')], array_keys($metrics)));
    }

    /** The report's text, with spaces tidied. */
    private function text(array $r): string
    {
        $html = preg_replace('#<style>.*?</style>#s', '', view('perf.report', ['r' => $r])->render());

        return trim(preg_replace('/\s+/u', ' ', html_entity_decode(strip_tags($html), ENT_QUOTES)));
    }

    public function test_all_three_good_on_mobile_passes(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD);
        $this->views($site, ['lcp' => 9000, 'inp' => 900, 'cls' => 0.9], 'desktop', 60);
        $r = Report::build($site, $this->month());

        $this->assertSame(['good', 'mobile', true], [$r['assessment']['result'], $r['assessment']['device'], $r['assessment']['passed']]);
        $this->assertSame('Core Web Vitals passed for real visitors on mobile: LCP, INP and CLS are all good for at least 75% of visits.', $r['highlights'][0]['text']);
        $text = $this->text($r);
        // The cover: a pass on mobile must not read as a pass everywhere (desktop fails here).
        $this->assertStringContainsString('Core Web Vitals on mobile: passed', $text);
        $this->assertStringContainsString('Largest Contentful Paint, all devices', $text);
        $this->assertStringContainsString('for real visitors on mobile, across the whole site.', $text);
        $this->assertStringContainsString('In PageSpeed Insights, compare with Origin, not This URL.', $text);
        $this->assertStringContainsString('isn’t part of the Core Web Vitals pass or fail', $text);
        $this->assertStringNotContainsString('search ranking', $text);
        $this->assertStringNotContainsString('Google’s own mobile result', $text); // no CrUX figures
    }

    public function test_only_the_metrics_that_miss_are_said_to_need_work(): void
    {
        $site = $this->site();
        $this->views($site, ['lcp' => 5000, 'inp' => 300] + self::GOOD);
        $r = Report::build($site, $this->month());
        $this->assertSame('poor', $r['assessment']['result']);
        $this->assertSame('Core Web Vitals not passed yet for real visitors on mobile: LCP and INP need work.', $r['highlights'][0]['text']);
        $this->assertStringContainsString('Not passed yet', $this->text($r));
        $this->assertStringContainsString('Core Web Vitals on mobile: not passed yet', $this->text($r));
    }

    public function test_a_metric_with_no_measurements_is_not_a_failure(): void
    {
        $site = $this->site();
        $this->views($site, ['lcp' => 1500, 'cls' => 0.02]);
        $r = Report::build($site, $this->month());

        $this->assertSame(['none', false], [$r['assessment']['result'], $r['assessment']['passed']]);
        $this->assertSame(['tone' => 'neutral', 'text' => 'Not enough data to judge Core Web Vitals on mobile: no visits measured INP.'], $r['highlights'][0]);
        $text = $this->text($r);
        $this->assertStringContainsString('Core Web Vitals on mobile: not enough data', $text);
        $this->assertStringNotContainsString('ot passed yet', $text);

        $api = SiteFigures::report($site, $this->month(), 5)['core_web_vitals_mobile'];
        $this->assertSame(['metrics' => ['lcp' => 'good', 'inp' => 'no_data', 'cls' => 'good'], 'cwv_assessment' => 'not_enough_data',
            'device' => 'mobile', 'passed' => false, 'known' => true], $api);
    }

    public function test_without_mobile_visits_it_says_the_figures_are_for_all_devices(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD, 'desktop');
        $r = Report::build($site, $this->month());

        $this->assertSame(['good', 'all'], [$r['assessment']['result'], $r['assessment']['device']]);
        $this->assertStringContainsString('for real visitors across all devices', $r['highlights'][0]['text']);
        $text = $this->text($r);
        $this->assertStringContainsString('No mobile visits measured.', $text);
        $this->assertStringContainsString('Core Web Vitals on all devices: passed', $text);
        $this->assertStringNotContainsString('for real visitors on mobile', $text);
        $this->assertSame('all', SiteFigures::report($site, $this->month(), 5)['core_web_vitals_mobile']['device']);
    }

    public function test_a_verdict_needs_fifty_visits_for_each_metric(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD, count: 49);
        $r = Report::build($site, $this->month());

        $this->assertSame(['none', false, true, ['lcp', 'inp', 'cls']], [$r['assessment']['result'], $r['assessment']['passed'], $r['assessment']['known'], $r['assessment']['few']]);
        $this->assertSame(['tone' => 'neutral', 'text' => 'Not enough data to judge Core Web Vitals on mobile: fewer than 50 visits measured LCP, INP and CLS.'], $r['highlights'][0]);
        $text = $this->text($r);
        $this->assertStringContainsString('Core Web Vitals on mobile: not enough data', $text);
        $this->assertStringContainsString('Fewer than 50 visits measured LCP, INP and CLS on mobile.', $text);
        $this->assertStringNotContainsString('passed', strtolower(str_replace('Not passed', '', $text)));
        $this->assertSame('not_enough_data', SiteFigures::report($site, $this->month(), 5)['core_web_vitals_mobile']['cwv_assessment']);

        $this->views($site, self::GOOD, count: 1); // the fiftieth
        $this->assertSame('good', Report::build($site, $this->month())['assessment']['result']);
    }

    public function test_few_interactions_neither_pass_nor_fail_a_month(): void
    {
        $row = fn (array $p75, int $inpViews) => $p75 + ['views' => 500, 'lcp_n' => 500, 'inp_n' => $inpViews, 'cls_n' => 500];
        $of = fn (array $p75, int $inpViews = 49) => array_intersect_key(Report::assessment($row($p75, $inpViews)), ['result' => 1, 'missed' => 1, 'few' => 1]);

        $this->assertSame(['result' => 'none', 'missed' => [], 'few' => ['inp']], $of(self::GOOD));
        $this->assertSame(['result' => 'none', 'missed' => [], 'few' => ['inp']], $of(['inp' => 900] + self::GOOD));
        // A slow LCP on plenty of visits is a miss whatever INP says, and INP isn't blamed for it.
        $this->assertSame(['result' => 'poor', 'missed' => ['lcp'], 'few' => []], $of(['lcp' => 5000, 'inp' => 900] + self::GOOD));
        $this->assertSame(['result' => 'poor', 'missed' => ['lcp', 'inp'], 'few' => []], $of(['lcp' => 5000, 'inp' => 900] + self::GOOD, 50));
        $this->assertSame(['result' => 'none', 'missed' => [], 'few' => []], $of(['inp' => null] + self::GOOD, 0));
    }

    public function test_one_page_view_is_singular(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD, 'desktop', 1);
        $r = Report::build($site, $this->month());

        $this->assertSame('1 page view measured.', $r['highlights'][1]['text']);
        $text = $this->text($r);
        $this->assertMatchesRegularExpression('/\b1 ?page view measured/', $text);
        $this->assertStringContainsString('Fewer than 50 visits measured LCP, INP and CLS. No mobile visits measured.', $text);
        $this->assertStringNotContainsString('1 page views', $text);

        $this->views($site, self::GOOD, 'desktop', 1);
        $this->assertSame('2 page views measured, 100% of them with a good LCP.', Report::build($site, $this->month())['highlights'][1]['text']);
    }

    /** The lab worker's fonts have no tick or cross, so a typed one prints as an empty box in the PDF. */
    public function test_ticks_and_crosses_are_drawn_not_typed(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD);
        $r = Report::build($site, $this->month());
        $this->assertSame('good', $r['highlights'][0]['tone']);
        $r['releases'] = [['release' => 'v1', 'when' => '1 Nov', 'verdict' => 'same', 'reviewed' => true, 'note' => 'Fine <b>now</b>'] + ($r['releases'][0] ?? [])];
        $tick = 'M3 8.5l3.4 3.4L13 4.6';
        $cross = 'M4 4l8 8M12 4l-8 8';

        foreach (['good' => $tick, 'poor' => $cross] as $result => $path) {
            $r['assessment']['result'] = $result;
            $html = view('perf.report', ['r' => $r])->render();
            $this->assertMatchesRegularExpression('#<div class="seal"[^>]*><svg class="mark"[^>]*><path d="'.preg_quote($path, '#').'"/></svg></div>#', $html);
            $this->assertMatchesRegularExpression('#<div class="good"><i><svg class="mark"#', $html);
            $this->assertMatchesRegularExpression('#</svg> Fine &lt;b&gt;now&lt;/b&gt;#', $html); // the note stays escaped
            $this->assertDoesNotMatchRegularExpression('/[\x{2600}-\x{27BF}]/u', $html); // no symbols the fonts lack
        }
    }

    /** Two full phone cards just fit under the first lab page's heading; a budget row on one must move the next to a new page. */
    public function test_lab_cards_with_budgets_stay_clear_of_the_footer(): void
    {
        $r = Report::build($this->demoSite(), now()->utc()->format('Y-m'));
        $cards = function (array $r): array {
            $pages = explode('<section class="page', view('perf.report', ['r' => $r])->render());

            return array_values(array_filter(array_map(fn ($p) => substr_count($p, '<div class="labcard">'), $pages)));
        };
        $r['lab'] = array_map(fn ($l) => ['budgets' => []] + $l, $r['lab']);
        $this->assertSame([2, 2], $cards($r));

        $r['lab'][0]['budgets'] = [['pass' => false, 'text' => 'JavaScript 596 KB, limit 500 KB']];
        $this->assertSame([1, 2, 1], $cards($r));
    }

    public function test_googles_figures_come_from_the_reports_own_month(): void
    {
        $site = $this->site();
        $this->views($site, self::GOOD);
        $last = $this->month();
        $this->crux($site, $this->month(2).'-28', ['lcp' => 1111] + self::GOOD);
        $this->crux($site, "$last-07", ['lcp' => 2222] + self::GOOD);
        $this->crux($site, "$last-28", ['lcp' => 4500] + self::GOOD);
        $this->crux($site, "$last-28", self::GOOD, 'mobile', $site->origin.'/page');
        $this->crux($site, now()->utc()->startOfMonth()->format('Y-m-d'), ['lcp' => 3333] + self::GOOD);

        $r = Report::build($site, $last);
        $this->assertCount(1, $r['crux']);
        $this->assertSame([4500.0, "$last-28"], [(float) $r['crux'][0]['lcp'], $r['crux'][0]['period_end']]);
        $this->assertSame(['passed' => false, 'period_end' => "$last-28"], $r['googleResult']);
        $this->assertTrue($r['assessment']['passed']); // PerfWatch's own verdict is separate
        $day = \Illuminate\Support\Carbon::parse("$last-28")->format('j M Y');
        $this->assertStringContainsString("Google’s own mobile result (28 days to $day) Not passed", $this->text($r));

        $this->assertSame(1111.0, (float) Report::build($site, $this->month(2))['crux'][0]['lcp']);
        $none = Report::build($site, $this->month(3));
        $this->assertSame([[], null], [$none['crux'], $none['googleResult']]);
        $this->assertStringContainsString('has no CrUX figures for this site from a 28-day period that ended in '.$none['monthLabel'], $this->text($none));
    }

    public function test_googles_result_follows_googles_rule_for_missing_metrics(): void
    {
        $row = fn (array $metrics, string $device = 'mobile') => $metrics + ['device' => $device, 'period_end' => '2026-11-28'];
        $passed = fn (array ...$rows) => Report::googleResult($rows)['passed'] ?? null;

        $this->assertTrue($passed($row(self::GOOD)));
        $this->assertTrue($passed($row(['lcp' => 1500, 'cls' => 0.02]))); // too few interactions: INP is left out
        $this->assertFalse($passed($row(['inp' => 300] + self::GOOD)));
        $this->assertNull($passed($row(['lcp' => 1500, 'inp' => 90]))); // no CLS: can't be assessed
        $this->assertNull($passed($row(self::GOOD, 'desktop')));
        $this->assertNull($passed());
    }
}
