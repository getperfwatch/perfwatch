<?php

namespace Tests\Feature;

use App\Mail\WeeklyDigest;
use App\Models\ShareLink;
use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use App\Support\Psi;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Mail;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Releases and notes, targets, share links, the weekly email, accessibility and estimated views. */
class FeaturesTest extends TestCase
{
    public function test_releases_pages_compare_before_and_after(): void
    {
        $site = $this->demoSite();
        $this->actingAs($this->admin());
        $deploy = $site->deploys()->where('release', 'v2.3.0')->firstOrFail();

        $this->get(route('site.releases', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Releases')
            ->where('markers', fn ($m) => collect($m)->contains('release', 'v2.3.0'))->etc());
        $this->get(route('site.release', [$site, $deploy]))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Release')
            ->where('deploy.release', 'v2.3.0')->where('types', fn ($t) => collect($t)->contains('type', 'Product page'))->etc());

        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $this->get(route('site.release', [$other, $deploy]))->assertNotFound();
    }

    public function test_marker_compare_splits_at_the_marker(): void
    {
        $site = Site::create(['name' => 'Split', 'origin' => 'https://split.example']);
        $at = time() - 6 * 3600;
        $rows = [];
        foreach ([[-3, 2000], [-2, 2000], [2, 4000], [3, 4000]] as [$h, $lcp]) {
            $rows[] = sprintf("(%d, 'pv%d', '%s', '/', 'Home', 'mobile', 1, %d)", $site->id, $h, gmdate('Y-m-d H:i:s', $at + $h * 3600), $lcp);
        }
        self::clickhouse('INSERT INTO pageviews (site_id, pv_id, started_at, path, template, device, sample_rate, lcp) VALUES '.implode(',', $rows));

        $m = new Metrics(ClickHouse::make(), $site, Filters::fromRequest(Request::create('/')));
        $c = $m->markerCompare($at, null, null);
        $this->assertSame(2, (int) $c['before']['views']);
        $this->assertSame(2, (int) $c['after']['views']);
        $this->assertEqualsWithDelta(2000, $c['before']['lcp'], 1);
        $this->assertEqualsWithDelta(4000, $c['after']['lcp'], 1);

        // A later marker ends the "after" window.
        $c = $m->markerCompare($at, null, $at + 150 * 60);
        $this->assertSame(1, (int) $c['after']['views']);
    }

    public function test_notes_can_be_added_and_only_removed_by_their_author_or_an_admin(): void
    {
        $site = $this->demoSite(50);
        $viewer = $this->viewer();

        $this->actingAs($viewer)->post(route('note.store', $site), ['release' => 'Black Friday', 'note' => 'Sale banner on', 'at' => gmdate('Y-m-d\TH:i')])
            ->assertRedirect()->assertSessionHasNoErrors();
        $note = $site->deploys()->where('release', 'Black Friday')->firstOrFail();
        $this->assertSame('note', $note->kind);
        $this->assertSame($viewer->id, $note->user_id);

        $this->get(route('site.metric', [$site, 'metric' => 'lcp']))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Metric')
            ->where('deploys', fn ($d) => collect($d)->contains('release', 'Black Friday'))->etc());

        $release = $site->deploys()->where('release', 'v2.3.0')->firstOrFail();
        $this->delete(route('release.destroy', [$site, $release]))->assertForbidden();
        $this->delete(route('release.destroy', [$site, $note]))->assertRedirect();
        $this->assertModelMissing($note);

        $this->actingAs($this->admin())->delete(route('release.destroy', [$site, $release]))->assertRedirect();
        $this->assertModelMissing($release);
    }

    public function test_targets_are_saved_shown_and_raise_an_insight_when_missed(): void
    {
        $site = $this->demoSite();
        $this->actingAs($this->admin());

        $this->post(route('target.store', $site), ['type' => 'Product page', 'metric' => 'lcp', 'value' => 1])->assertRedirect();
        $this->post(route('target.store', $site), ['type' => 'Product page', 'metric' => 'lcp', 'value' => 2])->assertRedirect();
        $this->post(route('target.store', $site), ['type' => '', 'metric' => 'cls', 'value' => 0.12345])->assertSessionHasErrors('type');
        $this->post(route('target.store', $site), ['type' => '*', 'metric' => 'cls', 'value' => 0.12345])->assertRedirect();

        $targets = $site->fresh()->targetList();
        $this->assertCount(2, $targets, 'a second target for the same type and metric replaces the first');
        $this->assertSame(2, $targets[0]['value']);
        $this->assertSame(0.123, $targets[1]['value']);

        // 2 ms is impossible to meet, so the overview flags it.
        $this->get(route('site', $site).'?range=28d')->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('targets.0.met', false)
            ->where('insights', fn ($i) => collect($i)->contains(fn ($x) => str_starts_with($x['title'], 'Product page: LCP is over its')))
            ->etc());

        $this->delete(route('target.destroy', [$site, 0]))->assertRedirect();
        $this->assertCount(1, $site->fresh()->targetList());

        $this->actingAs($this->viewer())->post(route('target.store', $site), ['type' => '*', 'metric' => 'lcp', 'value' => 2500])->assertForbidden();
    }

    public function test_a_share_link_opens_one_site_read_only(): void
    {
        $site = $this->demoSite();
        $other = Site::create(['name' => 'Other', 'origin' => 'https://other.example']);
        $admin = $this->admin();

        $this->actingAs($admin)->post(route('share.store', $site), ['label' => 'Client', 'days' => 30])->assertRedirect();
        $url = session('share_url');
        $this->assertNotEmpty($url);
        $link = ShareLink::firstOrFail();
        $this->assertNotSame(basename($url), $link->token_hash, 'only a hash of the token is stored');

        auth()->logout();
        $this->flushSession();

        $this->get($url)->assertRedirect(route('site', $site));
        $this->get(route('site', $site))->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('auth', null)
            ->where('shareLink.site', $site->id)
            ->has('sites', 1) // other sites' names aren't sent to a share link
            ->etc());
        $this->get(route('site.metric', [$site, 'metric' => 'lcp']))->assertOk();
        $this->get(route('site.releases', $site))->assertOk();
        $this->get(route('site.help', $site))->assertOk()->assertInertia(fn (Assert $page) => $page->component('Help'));
        $this->get(route('site', $other))->assertForbidden();
        $this->get(route('site.settings', $site))->assertRedirect(route('login'));
        $this->get(route('site.install', $site))->assertRedirect(route('login'));
        $this->get(route('sites'))->assertRedirect(route('login'));
        $this->post(route('note.store', $site), ['release' => 'x'])->assertRedirect(route('login'));
        $this->post(route('site.lab.run', $site))->assertRedirect(route('login'));

        // Turning it off cuts access straight away.
        $link->delete();
        $this->get(route('site', $site))->assertRedirect(route('login'));
        $this->get($url)->assertNotFound();
    }

    public function test_a_share_link_shows_nothing_for_only_a_few_page_views(): void
    {
        $site = $this->demoSite();
        $row = fn (string $pv) => BeaconRow::build(['pv' => $pv, 'url' => $site->origin.'/one-visitor', 'pt' => 'Rare', 'lcp' => 4321],
            ['id' => $site->id, 'host' => 'demo-shop.example', 'templates' => []], 'GB', '');
        ClickHouse::make()->insert('pageviews', [$row('few-1'), $row('few-2'), $row('few-3')]);
        $few = route('site', $site).'?range=28d&type=Rare';
        $csv = route('site.pages.csv', $site).'?range=28d&type=Rare';

        // Signed in: shown as usual.
        $this->actingAs($this->admin())->get($few)->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('filters.tooFew', null)->where('summary.views', fn ($n) => (int) $n === 3)->etc());
        $this->assertStringContainsString('/one-visitor', $this->get($csv)->streamedContent());

        $this->post(route('share.store', $site), ['label' => 'Client', 'days' => 30])->assertRedirect();
        $url = session('share_url');
        auth()->logout();
        $this->flushSession();
        $this->get($url)->assertRedirect();

        $this->get(route('site', $site).'?range=28d')->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('filters.tooFew', null)->where('summary.views', fn ($n) => (int) $n > 100)->etc());
        $this->get($few)->assertOk()->assertInertia(fn (Assert $page) => $page
            ->where('filters.tooFew', 10)->where('summary.views', fn ($n) => (int) $n === 0)->etc());
        $this->assertStringNotContainsString('/one-visitor', $this->get($csv)->streamedContent());

        // Every page still opens with nothing to show.
        foreach (['site.pages', 'site.releases', 'site.errors', 'site.conversions'] as $name) {
            $this->get(route($name, $site).'?range=28d&type=Rare')->assertOk()->assertDontSee('one-visitor');
        }
        $this->get(route('site.metric', [$site, 'metric' => 'lcp']).'?range=28d&type=Rare')->assertOk()->assertDontSee('one-visitor');
    }

    public function test_the_help_page_shows_googles_limits(): void
    {
        $site = $this->demoSite();
        $this->actingAs($this->admin())->get(route('site.help', $site))->assertOk()->assertInertia(fn (Assert $page) => $page
            ->component('Help')
            ->where('section', 'help')
            ->where('thresholds.lcp', [2500, 4000])
            ->where('routes.help', route('site.help', $site, false))
            ->etc());
    }

    public function test_expired_and_bad_share_links_do_not_work(): void
    {
        $site = $this->demoSite(50);
        [, $token] = ShareLink::issue($site, 'Old', now()->subMinute());
        $this->get(route('share.open', $token))->assertNotFound();
        $this->get(route('share.open', 'not-a-real-token'))->assertNotFound();
        $this->get(route('site', $site))->assertRedirect(route('login'));
    }

    public function test_weekly_email_goes_to_people_who_turned_it_on(): void
    {
        $this->demoSite();
        $admin = $this->admin();
        $viewer = $this->viewer();
        Mail::fake();

        $this->actingAs($viewer)->put(route('account.digest'), ['digest' => '1'])->assertRedirect();
        $this->assertTrue($viewer->fresh()->digest);
        $this->get(route('account.digest.preview'))->assertOk()->assertSee('Demo shop');

        $this->artisan('perf:digest')->assertSuccessful();
        Mail::assertSent(WeeklyDigest::class, 1);
        Mail::assertSent(WeeklyDigest::class, fn ($m) => $m->hasTo($viewer->email));
        Mail::assertNotSent(WeeklyDigest::class, fn ($m) => $m->hasTo($admin->email));

        $this->put(route('account.digest'), [])->assertRedirect();
        $this->assertFalse($viewer->fresh()->digest);
    }

    public function test_lighthouse_accessibility_score_and_issues_are_kept(): void
    {
        $lhr = [
            'categories' => [
                'performance' => ['score' => 0.81, 'auditRefs' => []],
                'accessibility' => ['score' => 0.87, 'auditRefs' => [
                    ['id' => 'color-contrast', 'weight' => 7],
                    ['id' => 'image-alt', 'weight' => 10],
                    ['id' => 'html-has-lang', 'weight' => 7],
                    ['id' => 'aria-hidden-body', 'weight' => 0],
                ]],
            ],
            'audits' => [
                'color-contrast' => ['id' => 'color-contrast', 'title' => 'Low contrast', 'score' => 0, 'details' => ['items' => [1, 2, 3]]],
                'image-alt' => ['id' => 'image-alt', 'title' => 'Images without alt', 'score' => 0, 'details' => ['items' => [1]]],
                'html-has-lang' => ['id' => 'html-has-lang', 'title' => 'Has lang', 'score' => 1],
                'aria-hidden-body' => ['id' => 'aria-hidden-body', 'title' => 'Unweighted', 'score' => 0],
            ],
        ];
        $row = Psi::toRow(1, 'https://example.test/p', 'mobile', $lhr);
        $this->assertEquals(87, $row['a11y_score']);
        $issues = json_decode($row['a11y_issues'], true);
        $this->assertSame(['image-alt', 'color-contrast'], array_column($issues, 'id'));
        $this->assertSame(3, $issues[1]['count']);
    }

    public function test_view_counts_are_scaled_up_by_the_sample_rate(): void
    {
        $site = Site::create(['name' => 'Sampled', 'origin' => 'https://sampled.example']);
        $rows = [];
        for ($i = 0; $i < 10; $i++) {
            $rows[] = sprintf("(%d, 'pv%d', '%s', '/', 'Home', 'desktop', 0.25, 1500)", $site->id, $i, gmdate('Y-m-d H:i:s', time() - 3600 - $i));
        }
        self::clickhouse('INSERT INTO pageviews (site_id, pv_id, started_at, path, template, device, sample_rate, lcp) VALUES '.implode(',', $rows));

        $m = new Metrics(ClickHouse::make(), $site, Filters::fromRequest(Request::create('/')));
        $s = $m->summary();
        $this->assertSame(10, (int) $s['views']);
        $this->assertSame(40, (int) $s['est_views']);

        $this->actingAs($this->admin())->get(route('site', $site))->assertOk()
            ->assertInertia(fn (Assert $page) => $page->where('summary.views', 10)->where('summary.est_views', 40)->etc());
    }

    public function test_crux_key_setting_still_reads_from_config(): void
    {
        config(['perf.crux_key' => 'test-key']);
        $this->actingAs($this->admin());
        $site = $this->demoSite(50);
        $this->get(route('site.crux', $site))->assertOk();
    }
}
