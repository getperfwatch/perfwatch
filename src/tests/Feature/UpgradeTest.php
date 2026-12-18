<?php

namespace Tests\Feature;

use App\Support\InstallMethod;
use App\Support\Releases;
use Illuminate\Support\Facades\Http;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** The admin Upgrade page: which version this is, newer releases from GitHub, and the changelog. */
class UpgradeTest extends TestCase
{
    private function fakeGitHub(): void
    {
        Http::fake(['api.github.com/repos/*/releases*' => Http::response($this->releases())]);
    }

    private function releases(): array
    {
        return [
            ['tag_name' => 'v1.3.0-rc1', 'name' => 'RC', 'body' => 'rc', 'draft' => false, 'prerelease' => true, 'published_at' => '2026-12-01T00:00:00Z', 'html_url' => 'https://github.com/o/r/releases/tag/v1.3.0-rc1'],
            ['tag_name' => 'v1.4.0', 'name' => 'Draft', 'body' => 'draft', 'draft' => true, 'prerelease' => false, 'published_at' => null, 'html_url' => 'https://github.com/o/r/releases/tag/v1.4.0'],
            ['tag_name' => 'v1.1.0', 'name' => 'v1.1.0', 'body' => "Older notes", 'draft' => false, 'prerelease' => false, 'published_at' => '2026-10-01T00:00:00Z', 'html_url' => 'https://github.com/o/r/releases/tag/v1.1.0'],
            ['tag_name' => 'v1.2.0', 'name' => 'Faster lab', 'body' => "## New\n\n- Faster lab tests\n\n<script>alert(1)</script>\n\nSee [x](javascript:alert(1)) and [docs](https://github.com/o/r).", 'draft' => false, 'prerelease' => false, 'published_at' => '2026-11-01T00:00:00Z', 'html_url' => 'https://evil.example/x'],
            ['tag_name' => 'nightly', 'name' => 'Nightly', 'body' => '', 'draft' => false, 'prerelease' => false, 'published_at' => null, 'html_url' => null],
        ];
    }

    public function test_version_strings_parse(): void
    {
        $this->assertSame(['1.2.3', 0], Releases::parse('1.2.3'));
        $this->assertSame(['1.2.3', 0], Releases::parse('v1.2.3'));
        $this->assertSame(['1.2.3', 4], Releases::parse('1.2.3-4-gabc1234'));
        $this->assertNull(Releases::parse('dev'));
        $this->assertNull(Releases::parse('cbdf091'));
        $this->assertNull(Releases::parse('1.2.3-rc1'));
        $this->assertNull(Releases::parse(null));
    }

    public function test_only_admins_see_the_page(): void
    {
        $this->actingAs($this->admin())->get(route('upgrade'))->assertOk()
            ->assertInertia(fn (Assert $page) => $page->component('Upgrade')->has('release.current')->has('urls.check')->has('urls.changelog'));

        $this->actingAs($this->viewer());
        $this->get(route('upgrade'))->assertForbidden();
        $this->post(route('upgrade.check'))->assertForbidden();
        $this->get(route('upgrade.changelog'))->assertForbidden();
    }

    public function test_check_keeps_published_releases_and_shows_whats_newer(): void
    {
        config(['perf.version' => '1.1.0-3-gabc1234']);
        $this->fakeGitHub();
        $this->actingAs($this->admin());

        $this->post(route('upgrade.check'))->assertSessionHasNoErrors()->assertSessionHas('status', 'PerfWatch 1.2.0 is out.');

        $this->assertSame(['1.2.0', '1.1.0'], array_column(Releases::known(), 'version'), 'drafts, pre-releases and odd tags left out, newest first');

        $state = Releases::state();
        $this->assertTrue($state['available']);
        $this->assertSame('1.1.0', $state['currentBase']);
        $this->assertSame(3, $state['ahead']);
        $this->assertSame(['1.2.0'], array_column($state['newer'], 'version'));

        $html = $state['newer'][0]['html'];
        $this->assertStringContainsString('<li>Faster lab tests</li>', $html);
        $this->assertStringNotContainsString('<script>', $html, 'raw HTML in notes is escaped');
        $this->assertStringNotContainsString('href="javascript:', $html, 'unsafe links dropped');
        $this->assertStringContainsString('href="https://github.com/o/r"', $html);
        $this->assertNull($state['newer'][0]['url'], 'only github.com links kept');

        $this->get(route('upgrade'))->assertInertia(fn (Assert $page) => $page->where('update.available', true)->where('release.latest', '1.2.0'));
    }

    public function test_up_to_date_and_dev_builds(): void
    {
        $this->fakeGitHub();
        $this->actingAs($this->admin());

        config(['perf.version' => '1.2.0']);
        $this->post(route('upgrade.check'))->assertSessionHas('status', 'Checked: you’re on the latest release.');
        $this->assertFalse(Releases::updateAvailable());
        $this->assertSame([], Releases::state()['newer']);

        config(['perf.version' => 'dev']);
        $this->assertNull(Releases::updateAvailable(), 'a dev build can’t tell');
        $this->get(route('upgrade'))->assertInertia(fn (Assert $page) => $page->where('update.available', false));
    }

    public function test_github_failure_is_reported_and_keeps_what_we_had(): void
    {
        config(['perf.version' => '1.1.0']);
        Http::fake(['api.github.com/*' => Http::sequence()->push($this->releases())->push('rate limited', 403)]);
        $this->actingAs($this->admin());
        $this->post(route('upgrade.check'))->assertSessionHasNoErrors();

        $this->post(route('upgrade.check'))->assertSessionHasErrors('upgrade');
        $this->assertSame('1.2.0', Releases::state()['latest']);
    }

    public function test_the_update_badge_is_for_admins_only(): void
    {
        config(['perf.version' => '1.1.0']);
        $this->fakeGitHub();
        Releases::check();

        $this->actingAs($this->admin())->get(route('upgrade'))
            ->assertInertia(fn (Assert $page) => $page->where('update.available', true)->has('update.url'));

        $this->actingAs($this->viewer())->get(route('sites'))
            ->assertInertia(fn (Assert $page) => $page->where('update', null)->etc());
    }

    public function test_every_signed_in_user_sees_the_version_and_visitors_dont(): void
    {
        config(['perf.version' => '1.4.4-3-gabc1234']);

        $this->actingAs($this->viewer())->get(route('sites'))
            ->assertInertia(fn (Assert $page) => $page->where('appVersion', '1.4.4-3-gabc1234')->etc());
        $this->actingAs($this->admin())->get(route('sites'))
            ->assertInertia(fn (Assert $page) => $page->where('appVersion', '1.4.4-3-gabc1234')->etc());

        auth()->logout();
        $this->get(route('login'))->assertInertia(fn (Assert $page) => $page->where('appVersion', null)->etc());
    }

    public function test_the_install_method_is_recorded_or_worked_out(): void
    {
        $detect = function (?string $method, ?string $files, bool $coolify = false): array {
            config(['perf.install' => ['method' => $method, 'compose_file' => $files, 'coolify' => $coolify]]);

            return array_values(InstallMethod::detect());
        };

        // Recorded by a script, whatever the compose files look like.
        $this->assertSame(['deploy', true, true], $detect('deploy', 'docker-compose.yml:docker-compose.prod.yml'));
        $this->assertSame(['portainer', true, false], $detect(' Portainer ', null));

        // Installs from before the scripts recorded it.
        $this->assertSame(['setup-server', false, false], $detect(null, 'docker-compose.images.yml:docker-compose.prod.yml'));
        $this->assertSame(['setup-server', false, true], $detect('', 'docker-compose.yml:docker-compose.prod.yml'));
        $this->assertSame(['install', false, false], $detect(null, 'docker-compose.images.yml:docker-compose.override.yml'));
        $this->assertSame(['install', false, true], $detect(null, 'docker-compose.yml'));
        $this->assertSame(['coolify', false, false], $detect(null, null, true));

        // Nothing to go on, or a value we don't know.
        $this->assertSame([null, false, false], $detect(null, null));
        $this->assertSame([null, false, false], $detect('something-else', null));

        config(['perf.install' => ['method' => 'install', 'compose_file' => 'docker-compose.yml', 'coolify' => false]]);
        $this->actingAs($this->admin())->get(route('upgrade'))
            ->assertInertia(fn (Assert $page) => $page->where('install', ['method' => 'install', 'recorded' => true, 'build' => true])->etc());
    }

    public function test_changelog_is_served_as_html(): void
    {
        $this->actingAs($this->admin())->getJson(route('upgrade.changelog'))->assertOk()
            ->assertJsonStructure(['html']);
    }
}
