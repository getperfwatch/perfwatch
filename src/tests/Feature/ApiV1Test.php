<?php

namespace Tests\Feature;

use App\Models\Deploy;
use App\Models\LabTask;
use App\Models\Notice;
use App\Models\ShareLink;
use App\Models\Site;
use App\Support\A11y\Scans;
use App\Support\Filters;
use Illuminate\Support\Facades\Cache;
use Tests\ChecksApi;
use Tests\TestCase;

/** What the API answers: exactly what's described, and the same figures as the dashboard. */
class ApiV1Test extends TestCase
{
    use ChecksApi;

    protected function setUp(): void
    {
        parent::setUp();
        foreach (['a11y_scans', 'a11y_instances', 'a11y_shots', 'a11y_readouts'] as $table) {
            self::clickhouse("TRUNCATE TABLE IF EXISTS $table");
        }
    }

    /** The demo site with every kind of figure the API can return. */
    private function fullSite(): Site
    {
        $site = $this->demoSite();
        $site->update(['uptime_enabled' => true, 'cert_expires_at' => now()->addDays(40), 'cert_issuer' => "Let's Encrypt", 'a11y_laws' => ['eaa', 'ada-title-ii'],
            'targets' => [['type' => '*', 'metric' => 'lcp', 'value' => 2500], ['type' => 'Product page', 'metric' => 'cls', 'value' => 0.1]],
            'lab_budgets' => [['path' => '*', 'device' => '*', 'metric' => 'lcp', 'value' => 1000], ['path' => '*', 'device' => '*', 'metric' => 'js', 'value' => 200]]]);
        self::clickhouse("INSERT INTO crux (site_id, target, is_competitor, form_factor, metric, period_end, p75, good, needs_improvement, poor, pulled_at) VALUES
            ({$site->id}, 'https://demo-shop.example', 0, 'mobile', 'lcp', today(), 2300, 0.81, 0.12, 0.07, now()),
            ({$site->id}, 'https://demo-shop.example', 0, 'mobile', 'cls', today(), 0.05, 0.9, 0.06, 0.04, now()),
            ({$site->id}, 'https://rival.example', 1, 'desktop', 'inp', today(), 320, 0.6, 0.3, 0.1, now())");
        Notice::create(['site_id' => $site->id, 'kind' => 'budget', 'key' => 'k1', 'level' => 'ni', 'title' => 'LCP over budget', 'detail' => 'By 200 ms', 'value' => 2700,
            'href' => "/sites/{$site->id}/lab", 'first_seen_at' => now()->subDay(), 'last_seen_at' => now()]);
        $task = LabTask::create(['site_id' => $site->id, 'kind' => 'a11y', 'name' => 'Accessibility scan', 'status' => 'done',
            'spec' => ['pages' => 1, 'devices' => Scans::DEVICES, 'trigger' => 'manual'], 'expected' => 2]);
        $rules = addslashes(json_encode([['id' => 'image-alt', 'outcome' => 'fail', 'impact' => 'critical', 'criteria' => ['1.1.1']],
            ['id' => 'color-contrast', 'outcome' => 'pass', 'impact' => null, 'criteria' => ['1.4.3']]]));
        foreach (['mobile', 'desktop'] as $device) {
            self::clickhouse("INSERT INTO a11y_scans (site_id, task_id, run_at, url, path, page_type, device, axe_version, rules, violations, incomplete, error, ms, signals)
                VALUES ({$site->id}, '{$task->id}', now(), 'https://demo-shop.example/', '/', 'Home', '$device', '4.14.0', '$rules', 1, 0, '', 1000, '')");
            foreach (['fail' => ['image-alt', '1.1.1', 'critical'], 'review' => ['color-contrast', '1.4.3', 'serious']] as $kind => [$rule, $c, $impact]) {
                self::clickhouse("INSERT INTO a11y_instances (site_id, task_id, run_at, url, path, page_type, device, fingerprint, component, state, rule, kind, impact, criteria, selector, html, summary, help, help_url)
                    VALUES ({$site->id}, '{$task->id}', now(), 'https://demo-shop.example/', '/', 'Home', '$device', 'fp-$kind', '', '', '$rule', '$kind', '$impact', ['$c'], 'img.hero', '<img onerror=alert(1)>', 's', 'Images must have alt text', 'https://dequeuniversity.com/x')");
            }
        }

        return $site->fresh();
    }

    private function ask(string $url, array $h)
    {
        Cache::flush();

        return $this->getJson($url, $h);
    }

    public function test_every_answer_is_exactly_what_the_description_says(): void
    {
        $site = $this->fullSite();
        $empty = Site::create(['name' => 'New', 'origin' => 'https://new.example']);
        $h = $this->token(['conversions' => true, 'expires_at' => now()->addYear()]);
        $extra = [
            '/sites' => ['?range=1h', '?range=90d'],
            '/sites/{site}' => ['?range=90d', '?device=mobile', '?page=/nowhere', '?from=2026-01-01&to=2026-02-01', '?page_type=Product%20page&browser=Chrome&country=GB'],
            '/sites/{site}/metrics/{metric}' => ['?by=page_type', '?by=device', '?by=browser', '?by=country', '?by=connection', '?by=navigation', '?by=page', '?by=custom_dimension&dimension=ab_test', '?range=24h&by=page', '?range=90d', '?page=/nowhere&by=device'],
            '/sites/{site}/lab' => ['?device=mobile', '?page=%2F', '?page=/nowhere'],
            '/sites/{site}/crux' => ['?device=desktop'],
            '/sites/{site}/accessibility' => ['?standard=2.1-AA', '?include_review=1'],
            '/sites/{site}/releases' => ['?kind=note', '?kind=all'],
            '/sites/{site}/conversions' => ['?range=30d', '?page=/nowhere'],
        ];
        $this->assertSame(self::spec(), $this->ask('/api/v1/openapi.json', $h)->assertOk()->json());
        $figures = fn (Site $s) => array_diff_key($this->everyAddress($s), ['/openapi.json' => 1]);
        foreach ($figures($site) as $path => $url) {
            foreach (['', ...($extra[$path] ?? [])] as $query) {
                $this->assertDescribed($this->ask($url.$query, $h), $path);
            }
        }
        foreach (['inp', 'cls', 'fcp', 'ttfb'] as $metric) {
            foreach (['device', ...($metric === 'inp' ? ['interaction_type', 'page_state'] : [])] as $by) {
                $this->assertDescribed($this->ask("/api/v1/sites/{$site->id}/metrics/$metric?by=$by", $h), '/sites/{site}/metrics/{metric}');
            }
        }
        // A site nothing has been measured on yet has the same fields.
        foreach ($figures($empty) as $path => $url) {
            $this->assertDescribed($this->ask($url, $h), $path);
        }
    }

    /** The checks above would pass on empty lists, so make sure the full site really has something in each. */
    public function test_the_full_site_has_every_kind_of_figure(): void
    {
        $site = $this->fullSite();
        $h = $this->token(['conversions' => true]);
        $get = fn ($path) => $this->ask("/api/v1/sites/{$site->id}$path", $h)->assertOk()->json('data');

        $o = $get('');
        $this->assertNotEmpty($o['targets']);
        $this->assertNotEmpty($o['insights']);
        $this->assertSame(['LCP over budget', 'needs_improvement'], [$o['open_notices'][0]['title'], $o['open_notices'][0]['level']]);
        $this->assertSame('up', $o['uptime']['state']);
        $this->assertSame('2.2-AA', $o['accessibility']['standard']);
        $this->assertGreaterThan(0, $o['lab']['mobile_score']);
        $this->assertNotEmpty($get('/metrics/lcp?by=page_type')['breakdown']['rows']);
        $lab = $get('/lab')['pages'];
        $this->assertNotEmpty($lab[0]['budgets']);
        $this->assertNotEmpty($lab[0]['score_history']);
        $this->assertCount(2, $get('/crux')['rows']);
        $this->assertCount(1, $get('/crux?device=desktop')['rows']);
        $this->assertNotEmpty($get('/uptime')['outages_30d']);
        $this->assertSame("Let's Encrypt", $get('/uptime')['certificate']['issuer']);
        $a = $get('/accessibility');
        $this->assertSame(['fp-fail'], array_column($a['issues'], 'issue_id'));
        $this->assertSame(['eaa', 'ada-title-ii'], array_column($a['laws'], 'id'));
        $this->assertNotEmpty($a['path_to_A']);
        $this->assertEqualsCanonicalizing(['fp-fail', 'fp-review'], array_column($get('/accessibility?include_review=1')['issues'], 'issue_id'));
        $this->assertNotEmpty($get('/releases')['markers']);
        $this->assertGreaterThan(0, $get('/conversions')['converted_visits']);
        $this->assertNotNull($get('/reports/'.now()->format('Y-m'))['uptime']);
    }

    /** Every figure is worked out by the dashboard's own code: compare with what the pages show. */
    public function test_each_month_links_to_its_report_for_people_who_can_sign_in(): void
    {
        $site = $this->demoSite();
        $months = $this->ask("/api/v1/sites/{$site->id}/reports", $this->token())->assertOk()->json('data.months');
        $this->assertGreaterThan(1, count($months));
        foreach ($months as $m) {
            $this->assertSame(route('site.report', $site)."?month={$m['month']}", $m['dashboard_url']);
        }
        // Not the newest month, which the page falls back to.
        $m = $months[1];
        $this->assertSame($m['dashboard_url'], $this->ask("/api/v1/sites/{$site->id}/reports/{$m['month']}", $this->token())->json('data.dashboard_url'));

        // A share link for the site isn't enough.
        [, $share] = ShareLink::issue($site, 'Client');
        $this->get("/share/$share")->assertRedirect();
        $this->get(route('site', $site))->assertOk();
        $this->get($m['dashboard_url'])->assertRedirect(route('login'));

        // Signing in leads on to the report asked for.
        $this->viewer();
        $this->post('/login', ['email' => 'viewer@example.test', 'password' => 'secret-password'])->assertRedirect($m['dashboard_url']);
        $this->get($m['dashboard_url'])->assertOk()->assertInertia(fn ($page) => $page->component('Report')->where('month', $m['month']));
    }

    public function test_figures_match_the_dashboard(): void
    {
        $site = $this->fullSite();
        Site::create(['name' => 'Second', 'origin' => 'https://second.example']);
        $h = $this->token(['conversions' => true]);
        $this->actingAs($this->admin());
        $props = fn ($url) => $this->get($url)->assertOk()->viewData('page')['props'];

        $api = collect($this->ask('/api/v1/sites', $h)->json('data.sites'))->firstWhere('id', $site->id);
        $page = json_decode(json_encode(collect($props('/')['sites'])->firstWhere('id', $site->id)), true);
        $this->assertEquals($page['summary']['views'], $api['views']);
        $this->assertSame((int) round($page['summary']['lcp']), $api['metrics']['lcp']['lcp_p75_ms']);
        $this->assertSame($page['notices'], $api['open_notices']);

        foreach (['', '?device=mobile', '?range=30d&type=Product+page'] as $q) {
            $page = $props(route('site', $site).$q);
            $summary = (array) $page['summary'];
            $api = $this->ask("/api/v1/sites/{$site->id}".str_replace('type=', 'page_type=', $q), $h)->assertOk()->json('data');
            $this->assertEquals($summary['views'], $api['views'], $q);
            foreach (['lcp', 'inp', 'fcp', 'ttfb'] as $m) {
                $this->assertSame((int) round($summary[$m]), $api['metrics'][$m]["{$m}_p75_ms"], "$m $q");
            }
            $this->assertEquals(round($summary['cls'], 3), $api['metrics']['cls']['cls_p75']);
            // Its link opens the same view.
            parse_str((string) parse_url($api['dashboard_url'], PHP_URL_QUERY), $linked);
            parse_str(ltrim($q, '?'), $asked);
            $this->assertEquals($asked, $linked);
        }
        // The list and the site's own page agree.
        $list = collect($this->ask('/api/v1/sites', $h)->json('data.sites'))->firstWhere('id', $site->id);
        $one = $this->ask("/api/v1/sites/{$site->id}", $h)->json('data');
        foreach (['views', 'cwv_assessment', 'lab', 'uptime', 'accessibility'] as $k) {
            $this->assertSame($one[$k], $list[$k], $k);
        }
        $this->assertSame(array_intersect_key($one['metrics'], $list['metrics']), $list['metrics']);
    }

    public function test_filters_narrow_the_answer_and_are_repeated_in_it(): void
    {
        $site = $this->demoSite();
        $h = $this->token();
        $all = $this->ask("/api/v1/sites/{$site->id}", $h)->json('data');
        $mobile = $this->ask("/api/v1/sites/{$site->id}?device=mobile", $h)->json('data');
        $this->assertLessThan($all['views'], $mobile['views']);
        $this->assertGreaterThan(0, $mobile['views']);
        $this->assertSame(['device' => 'mobile'], $mobile['filters']);
        $this->assertArrayNotHasKey('filters', $all);
        $rows = $this->ask("/api/v1/sites/{$site->id}/metrics/lcp?by=device", $h)->json('data.breakdown.rows');
        $this->assertSame($mobile['metrics']['lcp']['lcp_p75_ms'], collect($rows)->firstWhere('value', 'mobile')['lcp_p75_ms']);
    }

    /** One visitor can't be picked out with narrow filters, a short window or a breakdown. */
    public function test_a_few_page_views_show_nothing(): void
    {
        $site = Site::create(['name' => 'Quiet', 'origin' => 'https://quiet.example', 'conversions_enabled' => true]);
        $add = fn (string $path, int $n) => self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, template, device, lcp, inp, cls, fcp, ttfb, sample_rate, session_id, conversion, conversion_value, currency)
            SELECT {$site->id}, concat('$path', toString(number)), now() - 3600, now(), '$path', 'Page', 'mobile', 1234, 90, 0.01, 800, 100, 1, concat('$path', toString(number)), 'order', 4321, 'GBP' FROM numbers($n)");
        $add('/nine', Filters::SHARE_MIN_VIEWS - 1);
        $add('/ten', Filters::SHARE_MIN_VIEWS);
        $h = $this->token(['conversions' => true]);
        $base = "/api/v1/sites/{$site->id}";

        foreach (['?page=/nine', '?page=/nine&range=30d', '?page=/nine&from='.now()->subDays(2)->format('Y-m-d').'&to='.now()->addDay()->format('Y-m-d')] as $q) {
            foreach (['', '/metrics/lcp', '/conversions'] as $path) {
                $r = $this->ask($base.$path.$q, $h)->assertOk()->assertJsonPath('data.too_few_views', true);
                $this->assertDoesNotMatchRegularExpression('/1234|4321|"order"/', $r->getContent(), $path.$q);
            }
        }
        // Also without a filter, on a site or in a period with hardly any visitors.
        $quiet = Site::create(['name' => 'Quieter', 'origin' => 'https://quieter.example', 'conversions_enabled' => true]);
        self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, template, device, lcp, sample_rate, session_id)
            SELECT {$quiet->id}, 'only', now() - 60, now(), '/', 'Page', 'mobile', 1234, 1, 'only'");
        foreach (["{$quiet->id}?range=1h", "{$quiet->id}?range=28d", "{$quiet->id}/metrics/lcp?range=1h", "{$quiet->id}/conversions?range=1h"] as $q) {
            $r = $this->ask("/api/v1/sites/$q", $h)->assertOk()->assertJsonPath('data.too_few_views', true);
            $this->assertStringNotContainsString('1234', $r->getContent(), $q);
        }
        $list = $this->ask('/api/v1/sites', $h)->assertOk();
        $rows = collect($list->json('data.sites'))->keyBy('id');
        $this->assertSame([1, 'not_enough_data', null], [$rows[$quiet->id]['views'], $rows[$quiet->id]['cwv_assessment'], $rows[$quiet->id]['metrics']['lcp']['lcp_p75_ms']]);
        $this->assertSame(1234, $rows[$site->id]['metrics']['lcp']['lcp_p75_ms']);

        $this->ask("$base?page=/ten", $h)->assertJsonPath('data.too_few_views', false)->assertJsonPath('data.metrics.lcp.lcp_p75_ms', 1234);
        $b = $this->ask("$base/metrics/lcp?by=page", $h)->json('data.breakdown');
        $this->assertSame(['/ten'], array_column($b['rows'], 'value'));
        $this->assertSame(1, $b['rows_left_out']);
    }

    /** Text from visitors' pages goes out as text: valid JSON, no control characters, cut to length. */
    public function test_text_from_visitors_pages_is_safe_to_read(): void
    {
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example']);
        $types = ['<script>alert(1)</script>', 'a"b\\\\c', '日本 🎉', str_repeat('x', 500), "bad\x1b[31m", "broken \xC3\x28"];
        foreach ($types as $i => $t) {
            self::clickhouse("INSERT INTO pageviews (site_id, pv_id, started_at, received_at, path, template, device, lcp, inp, cls, fcp, ttfb, sample_rate)
                SELECT {$site->id}, concat('$i-', toString(number)), now() - 3600, now(), '/', '".str_replace("'", "\\'", $t)."', 'mobile', 900, 90, 0.01, 800, 100, 1 FROM numbers(20)");
        }
        $r = $this->ask("/api/v1/sites/{$site->id}/metrics/lcp?by=page_type", $this->token());
        $values = array_column($this->assertDescribed($r, '/sites/{site}/metrics/{metric}')['data']['breakdown']['rows'], 'value');
        $this->assertCount(count($types), $values);
        $this->assertContains('<script>alert(1)</script>', $values);
        foreach ($values as $v) {
            $this->assertLessThanOrEqual(200, mb_strlen($v));
            $this->assertDoesNotMatchRegularExpression('/[\x00-\x08\x1b]/', $v);
        }
        $this->assertSame('nosniff', $r->headers->get('X-Content-Type-Options'));
    }

    public function test_answers_are_reused_for_a_minute(): void
    {
        $site = $this->demoSite(200);
        $h = $this->token();
        Cache::flush();
        $get = fn ($q = '') => $this->getJson("/api/v1/sites/{$site->id}$q", $h)->assertOk()->json();
        $first = $get('?device=mobile&range=7d');
        $this->travel(30)->seconds();
        $this->assertSame($first, $get('?range=7d&device=mobile'), 'the order of parameters does not matter');
        $this->assertNotSame($first['data'], $get('?range=30d')['data']);
        $this->travel(31)->seconds();
        $this->assertNotSame($first['meta'], $get('?device=mobile&range=7d')['meta']);
    }

    /** Many sites cost the same few queries as one. */
    public function test_the_site_list_does_not_ask_more_for_more_sites(): void
    {
        $h = $this->token();
        $count = function () use ($h) {
            Cache::flush();
            $n = 0;
            \Illuminate\Support\Facades\Event::listen(\Illuminate\Http\Client\Events\RequestSending::class, function () use (&$n) {
                $n++;
            });
            \DB::flushQueryLog();
            \DB::enableQueryLog();
            $this->getJson('/api/v1/sites', $h)->assertOk();
            \Illuminate\Support\Facades\Event::forget(\Illuminate\Http\Client\Events\RequestSending::class);

            return [$n, count(\DB::getQueryLog())];
        };
        Site::create(['name' => 'A', 'origin' => 'https://a.example']);
        $count(); // the first use of a token is written down
        $one = $count();
        foreach (range(1, 30) as $i) {
            Site::create(['name' => "S$i", 'origin' => "https://s$i.example"]);
        }
        $this->assertSame($one, $count());
    }

    public function test_releases_leave_out_who_did_what(): void
    {
        $site = $this->demoSite();
        $admin = $this->admin();
        Deploy::where('site_id', $site->id)->get()->each(fn ($d) => $d->update(['user_id' => $admin->id, 'reviewed_at' => now(), 'reviewed_by' => $admin->id, 'review_note' => 'Fine by me']));
        $r = $this->ask("/api/v1/sites/{$site->id}/releases?kind=all", $this->token());
        $this->assertDescribed($r, '/sites/{site}/releases');
        $this->assertNotNull($r->json('data.markers.0.signed_off_at'));
        $this->assertStringNotContainsString('Fine by me', $r->getContent());
        $this->assertStringNotContainsString('"Admin"', $r->getContent());
    }
}
