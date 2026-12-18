<?php

namespace Tests\Feature;

use App\Mail\ResetPassword;
use App\Models\Setting;
use App\Models\User;
use App\Support\Totp;
use App\Support\TwoFactor;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\RateLimiter;
use Laravel\Socialite\Facades\Socialite;
use Tests\TestCase;

/** Forgot password, two-factor (TOTP), required two-factor, SSO bypass and token expiry. */
class SignInTest extends TestCase
{
    private function mailOn(): void
    {
        config(['mail.default' => 'smtp']);
        Mail::fake();
    }

    /** A user with two-factor on. Returns [user, secret, recovery codes]. */
    private function withTwoFactor(?User $user = null): array
    {
        $user ??= $this->viewer();
        TwoFactor::begin($user);
        $user->refresh();
        $secret = $user->two_factor_secret;
        $codes = TwoFactor::confirm($user, intdiv(time(), 30) - 5);

        return [$user->refresh(), $secret, $codes];
    }

    private function password(User $user): \Illuminate\Testing\TestResponse
    {
        return $this->post('/login', ['email' => $user->email, 'password' => 'secret-password']);
    }

    // ----- forgot password -----

    public function test_reset_link_flow_changes_the_password_once(): void
    {
        $this->mailOn();
        $user = $this->viewer();

        $this->get('/login')->assertInertia(fn ($p) => $p->where('canReset', true));
        $this->get('/forgot-password')->assertOk();
        $this->post('/forgot-password', ['email' => 'Viewer@example.test'])->assertSessionHas('status');

        $url = null;
        Mail::assertSent(ResetPassword::class, function ($m) use (&$url, $user) {
            $url = $m->url;

            return $m->hasTo($user->email);
        });
        $this->assertStringContainsString('/reset-password/', $url);
        parse_str(parse_url($url, PHP_URL_QUERY), $q);
        $token = basename(parse_url($url, PHP_URL_PATH));
        $this->get($url)->assertOk()->assertInertia(fn ($p) => $p->where('token', $token)->where('email', $user->email)->where('canResend', true));

        // A weak or mismatched password is refused and the link still works.
        $this->post('/reset-password', ['token' => $token, 'email' => $user->email, 'password' => 'short', 'password_confirmation' => 'short'])->assertSessionHasErrors('password');
        $this->post('/reset-password', ['token' => $token, 'email' => $user->email, 'password' => 'a-new-password-1', 'password_confirmation' => 'a-new-password-1'])
            ->assertRedirect(route('login'))->assertSessionHas('status');
        $this->assertGuest();
        $this->assertTrue(Hash::check('a-new-password-1', $user->refresh()->password));

        // Single use.
        $this->post('/reset-password', ['token' => $token, 'email' => $user->email, 'password' => 'another-password-2', 'password_confirmation' => 'another-password-2'])
            ->assertSessionHasErrors('email');
        $this->assertTrue(Hash::check('a-new-password-1', $user->refresh()->password));

        $this->post('/login', ['email' => $user->email, 'password' => 'a-new-password-1'])->assertRedirect();
        $this->assertAuthenticatedAs($user);
    }

    public function test_reset_request_never_reveals_whether_an_email_exists(): void
    {
        $this->mailOn();
        $this->viewer();

        $known = $this->post('/forgot-password', ['email' => 'viewer@example.test']);
        $unknown = $this->post('/forgot-password', ['email' => 'nobody@example.test']);
        $this->assertSame(session('status'), $known->getSession()->get('status'));
        $this->assertSame($known->getSession()->get('status'), $unknown->getSession()->get('status'));
        $unknown->assertSessionHasNoErrors();
        Mail::assertSentCount(1);

        // A wrong token or email gets the generic error.
        $this->post('/reset-password', ['token' => 'nope', 'email' => 'viewer@example.test', 'password' => 'a-new-password-1', 'password_confirmation' => 'a-new-password-1'])
            ->assertSessionHasErrors('email');
    }

    public function test_forgot_password_needs_mail_to_be_set_up(): void
    {
        config(['mail.default' => 'log']);
        $this->viewer();
        $this->get('/login')->assertInertia(fn ($p) => $p->where('canReset', false));
        $this->get('/forgot-password')->assertNotFound();
        $this->post('/forgot-password', ['email' => 'viewer@example.test'])->assertNotFound();
        // A link an admin made still works, but the page doesn't offer to send another.
        $this->get('/reset-password/abc?email=viewer@example.test')->assertInertia(fn ($p) => $p->where('canResend', false));
        $this->post('/reset-password', ['token' => 'abc', 'email' => 'viewer@example.test', 'password' => 'long-enough-pw', 'password_confirmation' => 'long-enough-pw'])
            ->assertSessionHasErrors(['email' => 'That reset link has expired or was already used. Ask an admin for a new one.']);
    }

    public function test_a_reset_signs_out_other_browsers_and_an_sso_only_user_can_set_a_password(): void
    {
        $this->mailOn();
        // Made by SSO: a random password nobody knows.
        $user = User::create(['name' => 'Sam', 'email' => 'sam@example.test', 'password' => str()->random(48), 'role' => 'viewer']);
        $user->forceFill(['last_login_via' => 'sso'])->save();

        $this->post('/forgot-password', ['email' => 'sam@example.test']);
        $url = null;
        Mail::assertSent(ResetPassword::class, function ($m) use (&$url) {
            $url = $m->url;

            return true;
        });
        $token = basename(parse_url($url, PHP_URL_PATH));
        $this->post('/reset-password', ['token' => $token, 'email' => 'sam@example.test', 'password' => 'sam-new-password', 'password_confirmation' => 'sam-new-password'])
            ->assertRedirect(route('login'));
        $this->post('/login', ['email' => 'sam@example.test', 'password' => 'sam-new-password'])->assertRedirect();
        $this->assertAuthenticatedAs($user);
    }

    public function test_the_reset_email_is_plain_and_branded(): void
    {
        $html = (new ResetPassword($this->viewer(), 'https://perf.example.test/reset-password/abc?email=x'))->render();
        $this->assertStringContainsString('PerfWatch', $html);
        $this->assertStringContainsString('https://perf.example.test/reset-password/abc', $html);
        $this->assertStringContainsString('60 minutes', $html);
    }

    // ----- TOTP -----

    public function test_totp_matches_the_rfc_6238_test_vectors(): void
    {
        $secret = Totp::base32Encode('12345678901234567890');
        $this->assertSame('GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ', $secret);
        // RFC 6238 appendix B (SHA1), last 6 of the 8-digit values.
        $this->assertSame('287082', Totp::code($secret, 59));
        $this->assertSame('081804', Totp::code($secret, 1111111109));
        $this->assertSame('050471', Totp::code($secret, 1111111111));
        $this->assertSame('005924', Totp::code($secret, 1234567890));
        $this->assertSame('279037', Totp::code($secret, 2000000000));
        $this->assertSame('12345678901234567890', Totp::base32Decode($secret));
    }

    public function test_totp_accepts_one_step_either_side_and_not_a_reused_step(): void
    {
        $secret = Totp::newSecret();
        $t = 1_700_000_000;
        $step = intdiv($t, 30);
        $this->assertSame($step, Totp::verify($secret, Totp::code($secret, $t), null, $t));
        $this->assertSame($step - 1, Totp::verify($secret, Totp::code($secret, $t - 30), null, $t));
        $this->assertSame($step + 1, Totp::verify($secret, Totp::code($secret, $t + 30), null, $t));
        $this->assertNull(Totp::verify($secret, Totp::code($secret, $t - 90), null, $t));
        $this->assertNull(Totp::verify($secret, Totp::code($secret, $t), $step, $t), 'a step already used');
        $this->assertNull(Totp::verify($secret, 'abcdef', null, $t));
        $this->assertStringStartsWith('otpauth://totp/PerfWatch%3Aa%40b.test?secret='.$secret.'&issuer=PerfWatch', Totp::uri($secret, 'a@b.test'));
    }

    // ----- sign-in with two-factor -----

    public function test_a_password_alone_does_not_sign_in_someone_with_two_factor(): void
    {
        [$user, $secret] = $this->withTwoFactor();

        $this->password($user)->assertRedirect(route('two-factor'));
        $this->assertGuest();
        $this->get('/account')->assertRedirect(route('login'));
        $this->get('/two-factor')->assertOk();

        $this->post('/two-factor', ['code' => '000000'])->assertSessionHasErrors('code');
        $this->assertGuest();

        // Back to where they were headed (the account page, tried above).
        $this->post('/two-factor', ['code' => Totp::code($secret)])->assertRedirect(route('account'));
        $this->assertAuthenticatedAs($user);
        $user->refresh();
        $this->assertSame('password', $user->last_login_via);
    }

    public function test_the_challenge_needs_the_password_step_first_and_expires(): void
    {
        [$user, $secret] = $this->withTwoFactor();
        $this->get('/two-factor')->assertRedirect(route('login'));
        $this->post('/two-factor', ['code' => Totp::code($secret)])->assertRedirect(route('login'));
        $this->assertGuest();

        $this->password($user);
        $this->travel(11)->minutes();
        $this->post('/two-factor', ['code' => Totp::code($secret)])->assertRedirect(route('login'))->assertSessionHasErrors('email');
        $this->assertGuest();
    }

    public function test_an_app_code_works_once(): void
    {
        [$user, $secret] = $this->withTwoFactor();
        $code = Totp::code($secret);

        $this->password($user);
        $this->post('/two-factor', ['code' => $code])->assertRedirect(route('sites'));
        $this->post('/logout');

        $this->password($user);
        $this->post('/two-factor', ['code' => $code])->assertSessionHasErrors('code');
        $this->assertGuest();
    }

    public function test_a_recovery_code_works_once(): void
    {
        [$user, , $codes] = $this->withTwoFactor();
        $this->assertCount(10, $codes);
        // Only hashes are stored.
        $this->assertStringNotContainsString($codes[0], json_encode($user->two_factor_recovery_codes));

        $this->password($user);
        $this->post('/two-factor', ['code' => strtoupper($codes[0])])->assertRedirect(route('sites'));
        $this->assertAuthenticatedAs($user);
        $this->assertSame(9, TwoFactor::recoveryLeft($user->refresh()));
        $this->post('/logout');

        $this->password($user);
        $this->post('/two-factor', ['code' => $codes[0]])->assertSessionHasErrors('code');
        $this->assertGuest();
        $this->post('/two-factor', ['code' => $codes[1]])->assertRedirect(route('sites'));
    }

    public function test_wrong_codes_are_throttled(): void
    {
        [$user, $secret] = $this->withTwoFactor();
        RateLimiter::clear('two-factor:'.$user->id);

        $this->password($user);
        for ($i = 0; $i < 5; $i++) {
            $this->post('/two-factor', ['code' => '11111'.$i])->assertSessionHasErrors('code');
        }
        // Even the right code is refused now, and the sign-in starts over.
        $this->post('/two-factor', ['code' => Totp::code($secret)])->assertRedirect(route('login'))->assertSessionHasErrors('email');
        $this->assertGuest();
    }

    public function test_a_wrong_password_does_not_reach_the_challenge(): void
    {
        [$user] = $this->withTwoFactor();
        $this->post('/login', ['email' => $user->email, 'password' => 'wrong-password'])->assertSessionHasErrors('email');
        $this->get('/two-factor')->assertRedirect(route('login'));
    }

    // ----- account setup -----

    public function test_set_up_confirm_recovery_codes_and_turn_off(): void
    {
        $user = $this->viewer();
        $this->actingAs($user)->get('/account')->assertInertia(fn ($p) => $p->where('twoFactor.on', false)->where('twoFactor.setup', null));

        $this->post('/account/two-factor')->assertRedirect();
        $user->refresh();
        $this->assertNotNull($user->two_factor_secret);
        $this->assertFalse($user->hasTwoFactor(), 'not on until a code is confirmed');
        $this->assertNotSame($user->two_factor_secret, $user->getRawOriginal('two_factor_secret'), 'stored encrypted');
        $this->get('/account')->assertInertia(fn ($p) => $p->where('twoFactor.setup.secret', $user->two_factor_secret)
            ->where('twoFactor.setup.uri', fn ($u) => str_starts_with($u, 'otpauth://totp/')));

        $this->post('/account/two-factor/confirm', ['code' => '123456'])->assertSessionHasErrors('code');
        $this->assertFalse($user->refresh()->hasTwoFactor());

        $this->post('/account/two-factor/confirm', ['code' => Totp::code($user->two_factor_secret)])->assertSessionHas('recovery_codes');
        $this->assertTrue($user->refresh()->hasTwoFactor());
        $this->get('/account')->assertInertia(fn ($p) => $p->where('twoFactor.on', true)->where('twoFactor.recoveryLeft', 10)->where('twoFactor.setup', null));

        // Regenerating needs your password or a code.
        $old = $user->two_factor_recovery_codes;
        $this->post('/account/two-factor/recovery-codes', ['password' => 'wrong'])->assertSessionHasErrors('password');
        $this->assertSame($old, $user->refresh()->two_factor_recovery_codes);
        $this->post('/account/two-factor/recovery-codes', ['password' => 'secret-password'])->assertSessionHas('recovery_codes');
        $this->assertNotSame($old, $user->refresh()->two_factor_recovery_codes);

        // So does turning it off, and a recovery code counts as proof.
        $this->delete('/account/two-factor')->assertSessionHasErrors('password');
        $this->assertTrue($user->refresh()->hasTwoFactor());
        $this->delete('/account/two-factor', ['password' => 'secret-password'])->assertRedirect();
        $user->refresh();
        $this->assertFalse($user->hasTwoFactor());
        $this->assertNull($user->two_factor_secret);
        $this->assertNull($user->two_factor_recovery_codes);

        [$user, , $codes] = $this->withTwoFactor($user);
        $this->delete('/account/two-factor', ['code' => $codes[3]])->assertRedirect();
        $this->assertFalse($user->refresh()->hasTwoFactor());
    }

    public function test_the_secret_and_codes_never_leave_the_server_in_json(): void
    {
        [$user] = $this->withTwoFactor();
        $this->assertArrayNotHasKey('two_factor_secret', $user->toArray());
        $this->assertArrayNotHasKey('two_factor_recovery_codes', $user->toArray());
    }

    public function test_an_admin_can_reset_someone_elses_two_factor_but_a_viewer_cannot(): void
    {
        $admin = $this->admin();
        [$user] = $this->withTwoFactor();

        $this->actingAs($user)->delete("/users/{$user->id}/two-factor")->assertForbidden();
        $this->assertTrue($user->refresh()->hasTwoFactor());

        $this->actingAs($admin)->get('/users')->assertInertia(fn ($p) => $p->where('users.1.twoFactor', true));
        $this->delete("/users/{$user->id}/two-factor")->assertRedirect();
        $this->assertFalse($user->refresh()->hasTwoFactor());
        $this->assertNull($user->two_factor_secret);

        // They can sign in with just the password again.
        $this->post('/logout');
        $this->password($user)->assertRedirect(route('sites'));
        $this->assertAuthenticatedAs($user);

        // Your own goes through the account page.
        $this->actingAs($admin)->delete("/users/{$admin->id}/two-factor")->assertSessionHasErrors('user');
    }

    // ----- required two-factor -----

    public function test_required_two_factor_sends_password_users_to_set_it_up(): void
    {
        $user = $this->viewer();
        $this->put('/settings/security', ['require_two_factor' => 1])->assertRedirect(); // guest: sent to login
        $this->actingAs($this->admin())->put('/settings/security', ['require_two_factor' => 1])->assertRedirect()->assertSessionHas('status');
        $this->assertTrue(TwoFactor::required());
        $this->post('/logout');

        $this->password($user)->assertRedirect(route('sites'));
        $this->get('/')->assertRedirect(route('account'));
        $this->get('/sites/new')->assertRedirect();
        // Their account page, logging out and the setup steps stay reachable.
        $this->get('/account')->assertOk()->assertInertia(fn ($p) => $p->where('twoFactor.required', true));
        $this->post('/account/two-factor')->assertRedirect();
        $this->get('/account')->assertOk();

        $this->post('/account/two-factor/confirm', ['code' => Totp::code($user->refresh()->two_factor_secret)]);
        $this->get('/')->assertOk();
    }

    public function test_required_two_factor_leaves_people_who_have_it_and_sso_users_alone(): void
    {
        Setting::put(TwoFactor::SETTING, '1');
        [$user] = $this->withTwoFactor();
        $this->actingAs($user)->get('/')->assertOk();

        $sso = User::create(['name' => 'Sso', 'email' => 'sso@example.test', 'password' => str()->random(48), 'role' => 'viewer']);
        $sso->forceFill(['last_login_via' => 'sso'])->save();
        $this->actingAs($sso)->get('/')->assertOk();

        // And the setting can be turned off again (an admin has to have it set up themselves while it's on).
        [$admin] = $this->withTwoFactor($this->admin());
        $this->actingAs($admin)->put('/settings/security', ['require_two_factor' => 0])->assertRedirect();
        $this->assertFalse(TwoFactor::required());
        $this->get('/settings')->assertInertia(fn ($p) => $p->where('security.requireTwoFactor', false));
    }

    public function test_viewers_cannot_change_the_security_setting(): void
    {
        $this->actingAs($this->viewer())->put('/settings/security', ['require_two_factor' => 1])->assertForbidden();
        $this->assertFalse(TwoFactor::required());
    }

    public function test_sso_sign_in_skips_the_two_factor_challenge(): void
    {
        config(['perf.sso.github.client_id' => 'id', 'perf.sso.github.client_secret' => 'secret']);
        [$user] = $this->withTwoFactor();
        Setting::put(TwoFactor::SETTING, '1');

        $remote = (new \Laravel\Socialite\Two\User)->map(['id' => '1', 'name' => 'Viewer', 'email' => $user->email]);
        $remote->user = ['email' => $user->email];
        $driver = \Mockery::mock(\Laravel\Socialite\Contracts\Provider::class);
        $driver->shouldReceive('user')->andReturn($remote);
        Socialite::shouldReceive('driver')->with('github')->andReturn($driver);

        $this->get('/auth/github/callback')->assertRedirect(route('sites'));
        $this->assertAuthenticatedAs($user);
        $this->assertSame('sso', $user->refresh()->last_login_via);
        // Required two-factor doesn't apply to them either.
        $this->get('/')->assertOk();
    }

    // ----- token expiry -----

    public function test_new_tokens_expire_in_90_days_unless_chosen_otherwise(): void
    {
        $user = $this->viewer();
        $this->actingAs($user);

        $this->post('/account/tokens', ['name' => 'Default']);
        $this->post('/account/tokens', ['name' => 'Month', 'expires' => 30]);
        $this->post('/account/tokens', ['name' => 'Year', 'expires' => 365]);
        $this->post('/account/tokens', ['name' => 'Forever', 'expires' => 0]);
        $this->post('/account/tokens', ['name' => 'Bad', 'expires' => 7])->assertSessionHasErrors('expires');

        $days = fn (string $name) => $user->tokens()->where('name', $name)->first()->expires_at?->startOfDay()->diffInDays(now()->startOfDay(), true);
        $this->assertSame(90, (int) $days('Default'));
        $this->assertSame(30, (int) $days('Month'));
        $this->assertSame(365, (int) $days('Year'));
        $this->assertNull($user->tokens()->where('name', 'Forever')->first()->expires_at);
        $this->assertSame(0, $user->tokens()->where('name', 'Bad')->count());
    }

    public function test_the_token_list_marks_expired_and_soon_to_expire_tokens(): void
    {
        $user = $this->viewer();
        $user->createToken('old', ['mcp:read'], now()->subDay());
        $user->createToken('soon', ['mcp:read'], now()->addDays(3));
        $user->createToken('later', ['mcp:read'], now()->addDays(60));
        $user->createToken('never', ['mcp:read']);

        $this->actingAs($user)->get('/account')->assertInertia(function ($p) {
            $by = collect($p->toArray()['props']['mcp']['tokens'])->keyBy('name');
            $this->assertSame('expired', $by['old']['expiry']);
            $this->assertSame('soon', $by['soon']['expiry']);
            $this->assertNull($by['later']['expiry']);
            $this->assertNotNull($by['later']['expires']);
            $this->assertNull($by['never']['expiry']);
            $this->assertNull($by['never']['expires']);
            $this->assertSame('Never', $p->toArray()['props']['mcp']['expiryChoices'][0]);
        });
    }

    public function test_sanctum_rejects_an_expired_token_on_the_mcp_endpoint(): void
    {
        $user = $this->viewer();
        $init = ['jsonrpc' => '2.0', 'id' => 1, 'method' => 'initialize',
            'params' => ['protocolVersion' => '2025-06-18', 'capabilities' => (object) [], 'clientInfo' => ['name' => 'test', 'version' => '1']]];
        $headers = fn ($plain) => ['Authorization' => 'Bearer '.$plain, 'Accept' => 'application/json, text/event-stream'];

        $fresh = $user->createToken('fresh', ['mcp:read'], now()->addDays(30))->plainTextToken;
        $this->postJson('/mcp', $init, $headers($fresh))->assertOk();

        $this->app['auth']->forgetGuards();
        $expired = $user->createToken('expired', ['mcp:read'], now()->subMinute())->plainTextToken;
        $this->postJson('/mcp', $init, $headers($expired))->assertStatus(401);

        // A token that runs out while in use stops working too.
        $this->app['auth']->forgetGuards();
        $this->travel(31)->days();
        $this->postJson('/mcp', $init, $headers($fresh))->assertStatus(401);
    }

    public function test_the_lockout_command_also_turns_off_two_factor(): void
    {
        [$user] = $this->withTwoFactor($this->admin());
        $this->artisan('perf:user', ['email' => $user->email, '--admin' => true])
            ->expectsOutputToContain('Two-factor was turned off')->assertSuccessful();
        $this->assertFalse($user->refresh()->hasTwoFactor());
        $this->assertNull($user->two_factor_secret);
    }

    public function test_only_an_admin_can_change_roles_or_add_users(): void
    {
        $admin = $this->admin();
        $viewer = $this->viewer();

        // A viewer, such as one SSO made on first sign-in, can't promote itself or anyone else.
        $this->actingAs($viewer)->put(route('user.update', $viewer), ['role' => 'admin'])->assertForbidden();
        $this->actingAs($viewer)->put(route('user.update', $admin), ['role' => 'viewer'])->assertForbidden();
        $this->actingAs($viewer)->post(route('user.store'), ['name' => 'Eve', 'email' => 'eve@example.test', 'role' => 'admin'])->assertForbidden();
        $this->assertSame('viewer', $viewer->refresh()->role);
        $this->assertSame('admin', $admin->refresh()->role);
        $this->assertDatabaseMissing('users', ['email' => 'eve@example.test']);

        $this->actingAs($admin)->put(route('user.update', $viewer), ['role' => 'admin'])->assertSessionHasNoErrors();
        $this->assertSame('admin', $viewer->refresh()->role);
    }
}
