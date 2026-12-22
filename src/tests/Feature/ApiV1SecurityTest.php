<?php

namespace Tests\Feature;

use App\Http\Middleware\ApiAccess;
use App\Models\ApiToken;
use App\Models\AuditLog;
use App\Models\Site;
use App\Support\ApiError;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Route;
use Tests\ChecksApi;
use Tests\TestCase;

/** Who can read the API, and what gets out. Every check runs on every route, found from the routes themselves. */
class ApiV1SecurityTest extends TestCase
{
    use ChecksApi;

    private Site $site;

    private Site $other;

    protected function setUp(): void
    {
        parent::setUp();
        $this->site = Site::create(['name' => 'Mine', 'origin' => 'https://mine.example', 'conversions_enabled' => true]);
        $this->other = Site::create(['name' => 'Someone else', 'origin' => 'https://secret-client.example', 'conversions_enabled' => true]);
    }

    /** Each request as if nothing had gone before: no limits used up, nothing cached. */
    private function ask(string $url, array $headers = [], string $ip = '203.0.113.7')
    {
        Cache::flush();

        return $this->withServerVariables(['REMOTE_ADDR' => $ip])->getJson($url, $headers);
    }

    public function test_every_route_is_guarded_read_only_and_described(): void
    {
        $guide = file_get_contents(base_path('tests/api-guide.md'));
        $described = self::spec()['paths'];
        $routes = array_filter(iterator_to_array(Route::getRoutes()), fn ($r) => $r->uri() === 'api/v1' || str_starts_with($r->uri(), 'api/v1/'));
        foreach ($routes as $r) {
            $path = '/'.ltrim(substr($r->uri(), strlen('api/v1')), '/');
            $this->assertSame(['GET', 'HEAD'], $r->methods(), "$path must only read");
            $this->assertContains(ApiAccess::class, $r->gatherMiddleware(), "$path has no token check");
            $this->assertNotContains('web', $r->gatherMiddleware(), "$path must not take a dashboard session");
            $this->assertArrayHasKey($path, $described, "$path is missing from resources/api/v1.json");
            $this->assertStringContainsString("`$path`", $guide, "$path is missing from docs/api.md");
        }
        $this->assertCount(count($routes), $described, 'v1.json describes an address that does not exist');
    }

    public function test_no_token_wrong_tokens_and_expired_tokens_are_refused_everywhere(): void
    {
        $admin = $this->admin();
        $personal = $admin->createToken('Claude', ['mcp:read', 'mcp:run'])->plainTextToken;
        $revoked = $this->token();
        ApiToken::query()->delete();
        $expired = $this->token(['expires_at' => now()->subSecond()]);
        $good = $this->token()['Authorization'];
        $refused = [
            'none' => [[], 'unauthorized'],
            'empty' => [['Authorization' => 'Bearer '], 'unauthorized'],
            'rubbish' => [['Authorization' => 'Bearer x'], 'unauthorized'],
            'right shape, never issued' => [['Authorization' => 'Bearer pwi_'.str_repeat('a', 40)], 'unauthorized'],
            'one character short' => [['Authorization' => substr($good, 0, -1)], 'unauthorized'],
            'with a line break' => [['Authorization' => "$good\n"], null],
            'injection' => [['Authorization' => "Bearer pwi_' OR 1=1 --"], 'unauthorized'],
            'basic auth' => [['Authorization' => 'Basic '.base64_encode('admin@example.test:secret-password')], 'unauthorized'],
            'the stored hash' => [['Authorization' => 'Bearer '.ApiToken::latest('id')->first()->token_hash], 'unauthorized'],
            'revoked' => [$revoked, 'unauthorized'],
            'expired' => [$expired, 'token_expired'],
            'for AI assistants' => [['Authorization' => "Bearer $personal"], 'wrong_token_type'],
            'deploy token' => [['Authorization' => "Bearer {$this->site->deploy_token}"], 'unauthorized'],
            'site key' => [['Authorization' => "Bearer {$this->site->public_key}"], 'unauthorized'],
        ];
        foreach ($this->everyAddress($this->site) as $path => $url) {
            foreach ($refused as $what => [$headers, $code]) {
                $r = $this->ask($url, $headers);
                if ($code === null) {
                    // The line break is trimmed by the HTTP layer or refused: either way, no server error.
                    $this->assertContains($r->status(), [200, 401, 403], "$path, $what");

                    continue;
                }
                $this->assertDescribed($r, $path, 401);
                $this->assertSame($code, $r->json('error.code'), "$path, $what");
                $this->assertStringNotContainsString('Mine', $r->getContent());
            }
            // Not from the address either, where it would be kept in logs.
            $plain = substr($good, 7);
            foreach (["$url?token=$plain", "$url?api_token=$plain", "$url?access_token=$plain"] as $inUrl) {
                $this->ask($inUrl)->assertUnauthorized();
            }
        }
    }

    public function test_a_signed_in_admin_still_needs_a_token(): void
    {
        $this->actingAs($this->admin());
        foreach ($this->everyAddress($this->site) as $url) {
            $this->ask($url)->assertUnauthorized();
        }
    }

    public function test_an_integration_token_opens_nothing_else(): void
    {
        $h = $this->token(['conversions' => true]);
        $this->ask('/mcp', $h)->assertStatus(405);
        $this->postJson('/mcp', ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'tools/list'], $h)->assertUnauthorized();
        $this->postJson('/api/deploys', ['release' => 'v9'], $h)->assertUnauthorized();
        $this->postJson('/api/checks', ['url' => 'https://staging.mine.example'], $h)->assertUnauthorized();
        foreach (['/', "/sites/{$this->site->id}", '/settings', '/users', '/audit', '/api-tokens'] as $page) {
            $this->assertContains($this->get($page, $h)->status(), [302, 401], $page);
        }
        $this->assertDatabaseCount('deploys', 0);
    }

    public function test_nothing_can_be_changed_through_the_api(): void
    {
        $h = $this->token(['conversions' => true]);
        foreach ($this->everyAddress($this->site) as $path => $url) {
            foreach (['postJson', 'putJson', 'patchJson', 'deleteJson'] as $verb) {
                Cache::flush();
                $r = $this->$verb($url, ['name' => 'Changed'], $h);
                $this->assertSame([405, 'method_not_allowed'], [$r->status(), $r->json('error.code')], "$verb $path");
            }
        }
        // Pretending to be another method changes nothing either: a POST that says it's a GET is only a read.
        foreach (['DELETE', 'PUT'] as $method) {
            $this->postJson("/api/v1/sites/{$this->site->id}", ['_method' => $method], $h)->assertStatus(405);
            $this->ask("/api/v1/sites/{$this->site->id}?_method=$method", $h)->assertUnprocessable();
        }
        $this->assertSame('Mine', $this->site->fresh()->name);
    }

    public function test_another_clients_site_looks_exactly_like_one_that_does_not_exist(): void
    {
        $h = $this->token(['conversions' => true], [$this->site]);
        $theirs = $this->everyAddress($this->other);
        $missing = $this->everyAddress((new Site)->forceFill(['id' => 987654]));
        $checked = 0;
        foreach ($theirs as $path => $url) {
            if (! str_contains($path, '{site}')) {
                continue;
            }
            $a = $this->ask($url, $h);
            $this->assertDescribed($a, $path, 404);
            $this->assertSame($this->ask($missing[$path], $h)->getContent(), $a->getContent(), $path);
            // Nor may a wrong parameter tell them apart.
            $this->ask("$url?nope=1", $h)->assertNotFound();
            $checked++;
        }
        $this->assertGreaterThan(9, $checked);

        $list = $this->ask('/api/v1/sites', $h)->assertOk();
        $this->assertSame([$this->site->id], $list->json('data.sites.*.id'));
        $this->assertStringNotContainsString('secret-client', $list->getContent());
        $this->assertSame(1, $this->ask('/api/v1', $h)->json('data.token.sites'));
    }

    /** Answers are kept for a minute: never for a token that couldn't have asked for them itself. */
    public function test_cached_answers_are_not_shared_between_tokens_with_different_access(): void
    {
        $all = $this->token(['conversions' => true]);
        $one = $this->token([], [$this->site]);
        $get = fn ($url, $h) => $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.7'])->getJson($url, $h);
        $this->assertCount(2, $get('/api/v1/sites', $all)->json('data.sites'));
        $this->assertCount(1, $get('/api/v1/sites', $one)->json('data.sites'));
        $this->assertCount(2, $get('/api/v1/sites', $all)->json('data.sites'));
        $get("/api/v1/sites/{$this->other->id}", $all)->assertOk();
        $get("/api/v1/sites/{$this->other->id}", $one)->assertNotFound();
        $get("/api/v1/sites/{$this->site->id}/conversions", $all)->assertOk();
        $get("/api/v1/sites/{$this->site->id}/conversions", $one)->assertForbidden();
    }

    /** Links in an answer start with the address it was asked at. A made-up one must not be kept for the next caller. */
    public function test_a_forged_host_never_reaches_another_caller(): void
    {
        $h = $this->token(['conversions' => true]);
        foreach ($this->everyAddress($this->site) as $path => $url) {
            Cache::flush();
            $this->getJson("http://evil.example$url", $h)->assertOk();
            $this->assertStringNotContainsString('evil.example', $this->getJson("http://perfwatch.example$url", $h)->assertOk()->getContent(), $path);
        }
    }

    public function test_access_changes_count_from_the_next_request(): void
    {
        [$token, $plain] = ApiToken::issue(['name' => 'x', 'conversions' => true], [$this->site->id]);
        $h = ['Authorization' => "Bearer $plain"];
        $get = fn () => $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.7'])->getJson("/api/v1/sites/{$this->site->id}/conversions", $h);
        $get()->assertOk();
        $token->update(['conversions' => false]);
        $get()->assertForbidden();
        $token->update(['conversions' => true]);
        $token->sites()->sync([$this->other->id]);
        $get()->assertNotFound();
        $token->sites()->sync([$this->site->id]);
        $token->update(['expires_at' => now()->subMinute()]);
        $get()->assertUnauthorized();
        $token->update(['expires_at' => null]);
        $get()->assertOk();
        $token->delete();
        $get()->assertUnauthorized();
    }

    public function test_a_token_whose_sites_were_all_deleted_reads_none(): void
    {
        $h = $this->token([], [$this->site]);
        $this->site->delete();
        $this->assertSame([], $this->ask('/api/v1/sites', $h)->assertOk()->json('data.sites'));
        $this->ask("/api/v1/sites/{$this->other->id}", $h)->assertNotFound();
    }

    public function test_conversions_need_their_own_permission(): void
    {
        $url = "/api/v1/sites/{$this->site->id}/conversions";
        $r = $this->ask($url, $this->token());
        $this->assertDescribed($r, '/sites/{site}/conversions', 403);
        $this->assertSame('conversions_not_allowed', $r->json('error.code'));
        $this->ask($url, $this->token(['conversions' => true]))->assertOk();
    }

    /** No other answer may mention conversions, or what they were worth, to a token without the permission. */
    public function test_conversions_do_not_leak_through_other_answers(): void
    {
        $site = $this->demoSite();
        $h = $this->token();
        foreach ($this->everyAddress($site) as $path => $url) {
            if (in_array($path, ['/', '/openapi.json', '/sites/{site}/conversions'], true)) {
                continue;
            }
            $this->assertDoesNotMatchRegularExpression('/conver(t|sion)|GBP|currency/i', $this->ask($url, $h)->assertOk()->getContent(), $path);
        }
    }

    public function test_allowed_addresses(): void
    {
        $h = $this->token(['allowed_ips' => ['203.0.113.7', '198.51.100.0/24', '2001:db8::/32']]);
        foreach (['203.0.113.7', '198.51.100.200', '2001:db8::1'] as $ip) {
            $this->ask('/api/v1', $h, $ip)->assertOk();
        }
        foreach ($this->everyAddress($this->site) as $path => $url) {
            foreach (['203.0.113.8', '198.51.101.1', '2001:db9::1'] as $ip) {
                $r = $this->ask($url, $h, $ip);
                $this->assertDescribed($r, $path, 403);
                $this->assertSame('ip_not_allowed', $r->json('error.code'));
            }
        }
        // Headers anyone can send don't change the address.
        foreach (['X-Forwarded-For', 'CF-Connecting-IP', 'X-Real-IP', 'Forwarded', 'Client-IP', 'True-Client-IP'] as $name) {
            $this->ask('/api/v1', $h + [$name => $name === 'Forwarded' ? 'for=203.0.113.7' : '203.0.113.7'], '192.0.2.99')->assertForbidden();
        }
    }

    public function test_a_blocked_address_is_logged_once_an_hour(): void
    {
        $h = $this->token(['allowed_ips' => ['203.0.113.7']]);
        Cache::flush();
        $from = fn ($ip) => $this->withServerVariables(['REMOTE_ADDR' => $ip])->getJson('/api/v1', $h)->assertForbidden();
        $from('192.0.2.1');
        $from('192.0.2.1');
        $from('192.0.2.2');
        $this->assertSame(2, AuditLog::where('action', 'api_token.blocked')->count());
        $this->travel(61)->minutes();
        $from('192.0.2.1');
        $this->assertSame(3, AuditLog::where('action', 'api_token.blocked')->count());
        $this->assertStringNotContainsString(substr($h['Authorization'], 7), AuditLog::all()->toJson());
    }

    public function test_the_rate_limit_is_per_token_and_says_when_to_come_back(): void
    {
        $slow = $this->token(['rate_limit' => 3]);
        $busy = $this->token();
        Cache::flush();
        $get = fn ($h) => $this->withServerVariables(['REMOTE_ADDR' => '203.0.113.7'])->getJson('/api/v1', $h);
        foreach ([2, 1, 0] as $left) {
            $get($slow)->assertOk()->assertHeader('X-RateLimit-Limit', '3')->assertHeader('X-RateLimit-Remaining', (string) $left);
        }
        $r = $get($slow);
        $this->assertDescribed($r, '/', 429);
        $this->assertGreaterThan(0, (int) $r->headers->get('Retry-After'));
        $this->assertLessThanOrEqual(60, (int) $r->headers->get('Retry-After'));
        $get($busy)->assertOk();
        $this->travel(61)->seconds();
        $get($slow)->assertOk();
    }

    /** Guessing is slowed down, but someone guessing from an office can't lock its own dashboard out. */
    public function test_repeated_refusals_are_limited_without_blocking_good_tokens(): void
    {
        $good = $this->token();
        Cache::flush();
        $get = fn ($h, $ip = '203.0.113.7') => $this->withServerVariables(['REMOTE_ADDR' => $ip])->getJson('/api/v1', $h);
        for ($i = 0; $i < 30; $i++) {
            $get(['Authorization' => 'Bearer pwi_'.str_pad((string) $i, 40, 'x')])->assertUnauthorized();
        }
        $get(['Authorization' => 'Bearer pwi_'.str_repeat('z', 40)])->assertStatus(429)->assertHeader('Retry-After');
        $get($good)->assertOk();
        $get([], '203.0.113.8')->assertUnauthorized();
    }

    public function test_web_pages_cannot_read_the_api(): void
    {
        $h = $this->token() + ['Origin' => 'https://evil.example'];
        foreach ($this->everyAddress($this->site) as $path => $url) {
            $this->ask($url, $h)->assertHeaderMissing('Access-Control-Allow-Origin');
            $this->ask($url, ['Origin' => 'https://evil.example'])->assertHeaderMissing('Access-Control-Allow-Origin');
            $pre = $this->call('OPTIONS', $url, server: ['HTTP_ORIGIN' => 'https://evil.example', 'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'GET', 'HTTP_ACCESS_CONTROL_REQUEST_HEADERS' => 'authorization']);
            $this->assertFalse($pre->headers->has('Access-Control-Allow-Origin'), "OPTIONS $path");
            $this->assertFalse($pre->headers->has('Access-Control-Allow-Headers'), "OPTIONS $path");
        }
        // The tracking script still can.
        $this->call('OPTIONS', '/api/beacon', server: ['HTTP_ORIGIN' => 'https://mine.example', 'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST'])->assertHeader('Access-Control-Allow-Origin');
        $this->call('OPTIONS', '/api/heat', server: ['HTTP_ORIGIN' => 'https://mine.example', 'HTTP_ACCESS_CONTROL_REQUEST_METHOD' => 'POST'])->assertHeader('Access-Control-Allow-Origin');
        $this->get('/api/rum-status?key=x', ['Origin' => 'https://mine.example'])->assertHeader('Access-Control-Allow-Origin');
    }

    public function test_answers_are_never_kept_by_anything_in_between_and_set_no_cookies(): void
    {
        $h = $this->token(['conversions' => true]);
        foreach ($this->everyAddress($this->site) as $path => $url) {
            foreach ([$this->ask($url, $h)->assertOk(), $this->ask($url)->assertUnauthorized(), $this->ask("$url?nope=1", $h)] as $r) {
                $this->assertStringContainsString('no-store', $r->headers->get('Cache-Control'), $path);
                $this->assertStringContainsString('Authorization', $r->headers->get('Vary'), $path);
                $this->assertStringContainsString('application/json', $r->headers->get('Content-Type'), $path);
                $this->assertSame([], $r->headers->getCookies(), $path);
            }
        }
    }

    /** Hostile values for every documented parameter, and in the path: a plain 200, 404 or 422, never an error or another site. */
    public function test_hostile_input(): void
    {
        $h = $this->token(['conversions' => true], [$this->site]);
        $bad = ["' OR 1=1 --", "') UNION ALL SELECT name, origin FROM sites --", '{site:UInt32}', '%00', '%0a', '%ff%fe', '../../../etc/passwd', '<script>alert(1)</script>', '${jndi:ldap://x}', str_repeat('A', 5000), '-1', '1e309', '[]', '٣', 'null'];
        foreach ($this->everyAddress($this->site) as $path => $url) {
            $params = array_filter(array_map(fn ($p) => self::resolve($p), self::spec()['paths'][$path]['get']['parameters'] ?? []), fn ($p) => $p['in'] === 'query');
            foreach ($params as $p) {
                foreach ($bad as $value) {
                    $r = $this->ask("$url?{$p['name']}=".(str_starts_with($value, '%') ? $value : rawurlencode($value)), $h);
                    $this->assertContains($r->status(), [200, 422], "$path {$p['name']}=".substr($value, 0, 40).' '.substr($r->getContent(), 0, 300));
                    $this->assertDescribed($r, $path, $r->status());
                    $this->assertStringNotContainsString('secret-client', $r->getContent());
                }
                foreach (["{$p['name']}[]=x", "{$p['name']}[a][b]=x"] as $list) {
                    $this->ask("$url?$list", $h)->assertUnprocessable();
                }
            }
            $this->ask("$url?nope=1", $h)->assertUnprocessable()->assertJsonPath('error.code', 'invalid_parameters');
        }
        foreach (['0', '-1', '01', '1.0', '1e1', '%31%27', "{$this->site->id}'", "{$this->site->id}-mine", '99999999999999999999', '%2e%2e', "{$this->site->id};DROP", 'null'] as $id) {
            $r = $this->ask("/api/v1/sites/$id", $h);
            $this->assertSame([404, 'not_found'], [$r->status(), $r->json('error.code')], $id);
        }
        foreach (['LCP', 'views', 'lcp)%20FROM%20x--', 'site_id'] as $m) {
            $this->ask("/api/v1/sites/{$this->site->id}/metrics/$m", $h)->assertNotFound();
        }
        foreach (['2026-13', '0000-00', '9999-12', '2026-1', '2026-12-01', '2026-12%0a'] as $m) {
            $this->ask("/api/v1/sites/{$this->site->id}/reports/$m", $h)->assertNotFound();
        }
    }

    public function test_every_documented_filter_does_something_or_is_refused(): void
    {
        $h = $this->token();
        foreach (['from=2026-12-01', 'to=2026-12-01', 'from=2026-12-10&to=2026-12-01', 'from=2025-01-01&to=2026-12-01', 'range=7d&from=2026-12-01&to=2026-12-02', 'range=8d', 'country=gb', 'country=GBR', 'device=phone', 'DEVICE=mobile',
            'device=', 'page=', 'page=%20', 'page_type=', 'range=', 'from=&to=', 'page', 'dim.plan=pro', 'type=Page', 'days=1'] as $q) {
            $r = $this->ask("/api/v1/sites/{$this->site->id}?$q", $h);
            $this->assertSame([422, 'invalid_parameters'], [$r->status(), $r->json('error.code')], $q);
        }
        foreach (['by=lcp', 'by=custom_dimension', 'dimension=x', 'by=page_state', 'by=custom_dimension&dimension=%7B%7D', 'by=', 'by=custom_dimension&dimension=AB%20test'] as $q) {
            $r = $this->ask("/api/v1/sites/{$this->site->id}/metrics/lcp?$q", $h);
            $this->assertSame([422, 'invalid_parameters'], [$r->status(), $r->json('error.code')], $q);
        }
    }

    /** Nothing from an exception gets out, even with APP_DEBUG on. */
    public function test_errors_say_nothing_about_the_inside(): void
    {
        config(['app.debug' => true]);
        $h = $this->token(['conversions' => true]);
        $clickhouse = parse_url((string) config('perf.clickhouse.url'), PHP_URL_HOST);
        $urls = array_filter($this->everyAddress($this->site), fn ($path) => ! in_array($path, ['/', '/openapi.json', '/sites/{site}/notices', '/sites/{site}/reports'], true), ARRAY_FILTER_USE_KEY);
        $failures = 0;
        foreach (['refused' => fn () => throw new ConnectionException("cURL error 7: Failed to connect to $clickhouse port 8123"),
            'broken' => fn () => Http::response("Code: 60. DB::Exception: Table perf.pageviews does not exist. SELECT secret_column FROM perf.pageviews", 500)] as $how => $answer) {
            Http::fake([config('perf.clickhouse.url').'*' => $answer]);
            foreach ($urls as $path => $url) {
                $r = $this->ask($url, $h);
                $this->assertDoesNotMatchRegularExpression('/cURL|DB::|SELECT|secret_column|pageviews|Exception|\.php|8123|vendor|trace/i', $r->getContent(), "$path, $how");
                if ($r->status() !== 200) {
                    $this->assertDescribed($r, $path, $r->status());
                    $failures++;
                }
            }
            Http::clearResolvedInstances();
            $this->app->forgetInstance(\Illuminate\Http\Client\Factory::class);
        }
        $this->assertGreaterThan(5, $failures);
        $r = ApiError::from(new \RuntimeException('password=hunter2 in /app/config.php'));
        $this->assertSame([500, 'server_error'], [$r->status(), $r->getData()->error->code]);
        $this->assertStringNotContainsString('hunter2', $r->getContent());
    }

    /** Secrets and people's details that PerfWatch holds, planted in a site with everything switched on. */
    public function test_no_secret_or_personal_detail_is_in_any_answer(): void
    {
        $site = $this->demoSite();
        $admin = $this->admin();
        $admin->update(['name' => 'Persephone Quillfeather']);
        $site->update(['alert_webhook' => 'https://hooks.example/SECRET-HOOK', 'staging_hosts' => ['staging-SECRET.example']]);
        foreach (\App\Models\Deploy::where('site_id', $site->id)->get() as $d) {
            $d->update(['user_id' => $admin->id, 'reviewed_at' => now(), 'reviewed_by' => $admin->id, 'review_note' => 'SECRET-NOTE']);
        }
        $h = $this->token(['conversions' => true, 'created_by' => $admin->id]);
        $t = ApiToken::latest('id')->first();
        $secrets = ['Quillfeather', 'admin@example.test', 'SECRET', $site->public_key, $site->deploy_token, $t->token_hash, substr($h['Authorization'], 7), 'password', (string) config('app.key')];
        foreach ($this->everyAddress($site) as $path => $url) {
            $urls = $path === '/sites/{site}/releases' ? [$url, "$url?kind=all"] : [$url];
            foreach ($urls as $u) {
                $body = $this->ask($u, $h)->assertOk()->getContent();
                foreach (array_filter($secrets) as $secret) {
                    $this->assertStringNotContainsString($secret, $path === '/openapi.json' && $secret === 'password' ? '' : $body, $path);
                }
            }
        }
    }

    /** A failed test's error can quote the address it called, with Google's key or a login in it. */
    public function test_a_key_or_login_in_a_stored_error_is_removed(): void
    {
        $this->site->update(['uptime_enabled' => true, 'uptime_state' => 'down', 'uptime_checked_at' => now(),
            'uptime_error' => 'timed out for https://www.googleapis.com/x?url=a&key=AIzaSyA-1234567890abcdefghijklmnopq&b=1 and https://bob:hunter2@mine.example/']);
        $r = $this->ask("/api/v1/sites/{$this->site->id}/uptime", $this->token());
        $this->assertSame('timed out for https://www.googleapis.com/x?url=a&key=…&b=1 and https://mine.example/', $r->json('data.last_error'));
    }

    public function test_a_leaked_token_used_from_many_addresses_cannot_fill_the_audit_log(): void
    {
        $h = $this->token(['allowed_ips' => ['203.0.113.7']]);
        foreach (range(1, 40) as $i) {
            $this->withServerVariables(['REMOTE_ADDR' => "198.51.100.$i"])->getJson('/api/v1', $h)->assertForbidden();
        }
        $this->assertSame(20, AuditLog::where('action', 'api_token.blocked')->count());
    }

    public function test_an_update_in_progress_says_to_come_back(): void
    {
        $this->artisan('down');
        try {
            $r = $this->getJson('/api/v1/sites', $this->token())->assertStatus(503);
            $this->assertSame('unavailable', $r->json('error.code'));
        } finally {
            $this->artisan('up');
        }
    }

    public function test_the_token_is_stored_only_as_a_hash(): void
    {
        [$token, $plain] = ApiToken::issue(['name' => 'x', 'all_sites' => true]);
        $this->assertMatchesRegularExpression('/^pwi_[A-Za-z0-9]{40}$/', $plain);
        $row = (array) \DB::table('api_tokens')->find($token->id);
        $this->assertStringNotContainsString(substr($plain, 4, 20), json_encode($row));
        $this->assertSame(hash('sha256', $plain), $row['token_hash']);
        $this->assertArrayNotHasKey('token_hash', $token->toArray());
    }
}
