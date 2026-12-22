<?php

namespace Tests\Feature;

use App\Models\ApiToken;
use App\Models\AuditLog;
use App\Models\Site;
use App\Models\User;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** Settings for the API: the page where an admin creates, changes and revokes integration tokens. */
class ApiTokensPageTest extends TestCase
{
    private function fields(array $changes = []): array
    {
        return $changes + ['name' => 'Agency dashboard', 'all_sites' => true, 'sites' => [], 'conversions' => false, 'allowed_ips' => '', 'rate_limit' => 120, 'expires' => '365'];
    }

    public function test_only_admins_can_see_or_change_tokens(): void
    {
        [$token] = ApiToken::issue(['name' => 'x', 'all_sites' => true]);
        $tester = User::create(['name' => 'T', 'email' => 't@example.test', 'password' => 'secret-password', 'role' => 'tester']);
        $try = fn () => [$this->get('/api-tokens'), $this->post('/api-tokens', $this->fields()), $this->put("/api-tokens/{$token->id}", $this->fields()), $this->delete("/api-tokens/{$token->id}")];
        foreach ($try() as $r) {
            $r->assertRedirect(route('login'));
        }
        foreach ([$this->viewer(), $tester] as $user) {
            $this->actingAs($user);
            foreach ($try() as $r) {
                $r->assertForbidden();
            }
        }
        $this->assertDatabaseCount('api_tokens', 1);
        $this->assertSame('x', $token->fresh()->name);
    }

    public function test_a_new_token_is_shown_once_and_works(): void
    {
        $a = Site::create(['name' => 'A', 'origin' => 'https://a.example']);
        Site::create(['name' => 'B', 'origin' => 'https://b.example']);
        $this->actingAs($admin = $this->admin());
        $this->post('/api-tokens', $this->fields(['all_sites' => false, 'sites' => [$a->id], 'allowed_ips' => "127.0.0.1\n10.0.0.0/8, 10.0.0.0/8"]))->assertRedirect('/api-tokens')->assertSessionHasNoErrors();

        $plain = null;
        $this->get('/api-tokens')->assertOk()->assertInertia(function (Assert $page) use (&$plain, $a) {
            $page->component('ApiTokens')->where('tokens.0.siteIds', [$a->id])->where('tokens.0.allowedIps', ['127.0.0.1', '10.0.0.0/8'])->etc();
            $plain = $page->toArray()['props']['newToken']['token'];
        });
        // The page kept for the Back button is encrypted, and signing out throws away the key.
        $this->get('/api-tokens')->assertInertia(fn (Assert $page) => $this->assertTrue($page->toArray()['encryptHistory']));
        $again = $this->get('/api-tokens');
        $again->assertInertia(fn (Assert $page) => $page->where('newToken', null)->etc());
        $this->assertStringNotContainsString($plain, $again->getContent());
        $this->assertStringNotContainsString(hash('sha256', $plain), $again->getContent());

        $this->getJson('/api/v1/sites', ['Authorization' => "Bearer $plain"])->assertOk()->assertJsonCount(1, 'data.sites');
        $token = ApiToken::sole();
        $this->assertSame($admin->id, $token->created_by);
        $this->assertEqualsWithDelta(365, now()->diffInDays($token->expires_at), 1);
        $this->assertSame('127.0.0.1', $token->last_used_ip);

        $log = AuditLog::where('action', 'api_token.created')->sole();
        $this->assertSame([$a->id], $log->changes['sites']);
        $this->assertStringNotContainsString($plain, $log->toJson());
    }

    public function test_signing_out_clears_the_browsers_history_of_pages(): void
    {
        $this->actingAs($this->admin())->post('/logout')->assertRedirect('/login');
        $this->assertTrue(session('inertia.clear_history'));
    }

    public function test_bad_settings_are_refused(): void
    {
        $this->actingAs($this->admin());
        $bad = [
            'name' => [['name' => ''], ['name' => str_repeat('x', 101)]],
            // No sites picked must never turn into every site, or a token for nothing.
            'sites' => [['all_sites' => false, 'sites' => []]],
            'sites.0' => [['all_sites' => false, 'sites' => [999]], ['all_sites' => false, 'sites' => ['x']]],
            'rate_limit' => [['rate_limit' => 0], ['rate_limit' => 9], ['rate_limit' => 601], ['rate_limit' => 'lots']],
            'expires' => [['expires' => '-1'], ['expires' => '100000'], ['expires' => '']],
            'allowed_ips' => array_map(fn ($ip) => ['allowed_ips' => $ip], ['nonsense', '10.0.0', '10.0.0.1/33', '10.0.0.0/0', '0.0.0.0/0', '::/0', '10.0.0.1/', '10.0.0.1/8x', '10.0.0.1/-1', '2001:db8::/129', "203.0.113.7\nexample.com", '*', '203.0.113.7/24/8']),
        ];
        foreach ($bad as $field => $cases) {
            foreach ($cases as $case) {
                $this->post('/api-tokens', $this->fields($case))->assertSessionHasErrors($field, null, 'default');
                $this->travel(5)->seconds();
            }
        }
        $this->assertDatabaseCount('api_tokens', 0);
        $this->post('/api-tokens', $this->fields(['allowed_ips' => "203.0.113.7\n2001:db8::/32 198.51.100.0/24"]))->assertSessionHasNoErrors();
        $this->assertSame(['203.0.113.7', '2001:db8::/32', '198.51.100.0/24'], ApiToken::sole()->allowed_ips);
    }

    public function test_changing_and_revoking(): void
    {
        $a = Site::create(['name' => 'A', 'origin' => 'https://a.example']);
        [$token, $plain] = ApiToken::issue(['name' => 'x', 'all_sites' => true, 'expires_at' => now()->addDays(5)]);
        $hash = $token->token_hash;
        $this->actingAs($this->admin());
        // Fields that aren't on the form can't be slipped in.
        $this->put("/api-tokens/{$token->id}", $this->fields(['all_sites' => false, 'sites' => [$a->id], 'expires' => '0', 'expires_at' => null, 'token_hash' => 'mine', 'created_by' => 99]))->assertSessionHasNoErrors();
        $token->refresh();
        $this->assertSame([$hash, null, false], [$token->token_hash, $token->created_by, $token->all_sites]);
        $this->assertTrue($token->expires_at->lt(now()->addDays(6)));
        $this->assertSame([$a->id], $token->visibleSites()->pluck('id')->all());
        $changes = AuditLog::where('action', 'api_token.updated')->sole()->changes;
        $this->assertSame(['from' => true, 'to' => false], $changes['all_sites']);

        // All sites again leaves no old picks behind.
        $this->put("/api-tokens/{$token->id}", $this->fields(['sites' => [$a->id]]))->assertSessionHasNoErrors();
        $this->assertDatabaseCount('api_token_site', 0);

        $this->getJson('/api/v1', ['Authorization' => "Bearer $plain"])->assertOk();
        $this->delete("/api-tokens/{$token->id}")->assertRedirect();
        $this->getJson('/api/v1', ['Authorization' => "Bearer $plain"])->assertUnauthorized();
        $this->assertSame(1, AuditLog::where('action', 'api_token.revoked')->count());
    }

    public function test_a_token_outlives_the_person_who_made_it(): void
    {
        $maker = $this->admin();
        [, $plain] = ApiToken::issue(['name' => 'x', 'all_sites' => true, 'created_by' => $maker->id]);
        $maker->delete();
        $this->getJson('/api/v1', ['Authorization' => "Bearer $plain"])->assertOk();
        $this->assertNull(ApiToken::sole()->created_by);
    }
}
