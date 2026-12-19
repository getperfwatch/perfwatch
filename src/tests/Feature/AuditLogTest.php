<?php

namespace Tests\Feature;

use App\Models\AuditLog;
use App\Models\Deploy;
use App\Models\Site;
use App\Models\User;
use App\Support\Audit;
use Illuminate\Process\PendingProcess;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Facades\Process;
use Inertia\Testing\AssertableInertia as Assert;
use Tests\TestCase;

/** The audit log: what is recorded, that secrets never are, who can read it, and pruning. */
class AuditLogTest extends TestCase
{
    private function last(string $action): AuditLog
    {
        return AuditLog::where('action', $action)->latest('id')->firstOrFail();
    }

    public function test_site_changes_are_recorded_with_only_the_changed_fields(): void
    {
        $admin = $this->admin();
        $this->actingAs($admin);
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360]);

        $this->put(route('site.update', $site), [
            'name' => 'Shop renamed', 'origin' => 'https://shop.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360,
        ], ['User-Agent' => 'AuditTest/1.0'])->assertSessionHasNoErrors();

        $log = $this->last('site.updated');
        $this->assertSame($admin->id, $log->user_id);
        $this->assertSame($site->id, $log->site_id);
        $this->assertSame('Site', $log->subject_type);
        $this->assertSame(['from' => 'Shop', 'to' => 'Shop renamed'], $log->changes['name']);
        $this->assertArrayNotHasKey('origin', $log->changes);
        $this->assertSame('AuditTest/1.0', $log->user_agent);
        $this->assertNotNull($log->ip);

        $this->delete(route('site.destroy', $site), ['confirm_name' => 'Shop renamed']);
        $this->assertSame('Shop renamed', $this->last('site.deleted')->changes['name']);
    }

    public function test_users_tokens_shares_targets_and_releases_are_recorded(): void
    {
        $admin = $this->admin();
        $this->actingAs($admin);
        $site = Site::create(['name' => 'Shop', 'origin' => 'https://shop.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360]);

        $this->post(route('user.store'), ['name' => 'Pat', 'email' => 'pat@example.test', 'role' => 'viewer'])->assertSessionHasNoErrors();
        $pat = User::where('email', 'pat@example.test')->firstOrFail();
        $created = $this->last('user.created');
        $this->assertSame($pat->id, $created->subject_id);
        // The temporary password is only in the flash message, never in the log.
        $this->assertSame(['email', 'role', 'all_sites', 'sites'], array_keys($created->changes));

        $this->put(route('user.update', $pat), ['role' => 'admin']);
        $this->assertSame(['from' => 'viewer', 'to' => 'admin'], $this->last('user.updated')->changes['role']);
        $this->put(route('user.update', $pat), ['all_sites' => false, 'sites' => [$site->id]]);
        $this->assertSame([$site->id], $this->last('user.updated')->changes['sites']['to']);
        $this->delete(route('user.destroy', $pat));
        $this->assertSame('pat@example.test', $this->last('user.deleted')->changes['email']);

        $this->post(route('account.tokens.store'), ['name' => 'Claude'])->assertSessionHasNoErrors();
        $token = $admin->tokens()->firstOrFail();
        $this->assertSame('Claude', $this->last('token.created')->subject_label);
        $this->delete(route('account.tokens.destroy', $token->id));
        $this->assertSame('Claude', $this->last('token.revoked')->changes['name']);

        $this->post(route('share.store', $site), ['label' => 'Client', 'days' => 30]);
        $link = $site->shareLinks()->firstOrFail();
        $this->assertSame($site->id, $this->last('share.created')->site_id);
        $this->delete(route('share.destroy', [$site, $link]));
        $this->assertSame('Client', $this->last('share.revoked')->changes['label']);

        $this->post(route('target.store', $site), ['type' => 'product', 'metric' => 'lcp', 'value' => 2500]);
        $this->assertSame(2500, $this->last('target.saved')->changes['target']['value']);

        $deploy = $site->deploys()->create(['kind' => 'release', 'release' => 'v1', 'deployed_at' => now()]);
        $this->put(route('release.review', [$site, $deploy]), ['note' => 'fine']);
        $this->assertSame('v1', $this->last('release.reviewed')->changes['release']);
        $this->delete(route('release.reopen', [$site, $deploy]));
        $this->assertNotNull($this->last('release.reopened'));
        $this->delete(route('release.destroy', [$site, $deploy]));
        $this->assertSame($site->id, $this->last('deploy.deleted')->site_id);
    }

    public function test_settings_sections_and_status_actions_are_recorded_without_secrets(): void
    {
        Process::fake();
        Http::fake();
        $this->actingAs($this->admin());

        $this->put(route('settings.backup'), ['dest' => 's3', 'provider' => 'Cloudflare', 'endpoint' => 'https://abc.r2.cloudflarestorage.com',
            'bucket' => 'perf-backups', 'key' => 'AKIA-ACCESS-KEY-ID', 'secret' => 'backup-secret-value', 'keep' => 7])->assertSessionHasNoErrors();
        $this->put(route('settings.mail'), ['host' => 'smtp.example.test', 'port' => 587, 'encryption' => 'tls', 'username' => 'mailer',
            'password' => 'smtp-password-value', 'from_address' => 'perf@example.test'])->assertSessionHasNoErrors();
        $this->put(route('settings.webhook'), ['url' => 'https://hooks.slack.com/services/T000/B000/hook-secret-xyz']);
        $this->put(route('settings.lab'), ['throttling' => 'simulated']);
        $this->put(route('site.update', $site = Site::create(['name' => 'S', 'origin' => 'https://s.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360])), [
            'name' => 'S', 'origin' => 'https://s.example', 'sample_rate' => 100, 'lab_interval_minutes' => 360,
        ]);
        $this->put(route('staging.update', $site), ['hosts' => 'staging.s.example', 'username' => 'bob', 'password' => 'staging-password-value']);
        $this->post(route('settings.backup.run'));
        $this->post(route('status.locks'));

        foreach (['settings.backup_updated', 'settings.mail_updated', 'staging.updated', 'backup.run', 'status.clear_locks'] as $action) {
            $this->assertNotNull(AuditLog::where('action', $action)->first(), "$action was not recorded");
        }
        $this->assertSame('changed', $this->last('settings.backup_updated')->changes['secret']);
        $this->assertSame('changed', $this->last('settings.backup_updated')->changes['key']);
        $this->assertSame('changed', $this->last('settings.mail_updated')->changes['password']);
        $this->assertSame('mailer', $this->last('settings.mail_updated')->changes['username']['to']);

        $everything = AuditLog::all()->map(fn ($l) => json_encode($l->changes).$l->subject_label)->join("\n");
        foreach (['backup-secret-value', 'AKIA-ACCESS-KEY-ID', 'smtp-password-value', 'hook-secret-xyz', 'staging-password-value'] as $secret) {
            $this->assertStringNotContainsString($secret, $everything, "$secret leaked into the audit log");
        }
    }

    public function test_redact_replaces_secrets_at_any_depth(): void
    {
        $out = Audit::redact([
            'password' => 'p', 'smtp_password' => 'p', 'api_key' => 'k', 'crux_key' => ['from' => 'a', 'to' => 'b'], 'token' => 't',
            'webhook' => 'https://x', 'url' => 'https://hook', 'staging_auth' => ['username' => 'u', 'password' => 'p'],
            'name' => 'fine', 'nested' => ['secret' => 's', 'ok' => 1],
        ]);

        foreach (['password', 'smtp_password', 'api_key', 'crux_key', 'token', 'webhook', 'url', 'staging_auth'] as $k) {
            $this->assertSame('changed', $out[$k], $k);
        }
        $this->assertSame('fine', $out['name']);
        $this->assertSame(['secret' => 'changed', 'ok' => 1], $out['nested']);
    }

    public function test_only_admins_see_the_page_and_it_filters(): void
    {
        $admin = $this->admin();
        $viewer = $this->viewer();
        $a = Site::create(['name' => 'A', 'origin' => 'https://a.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360]);
        $b = Site::create(['name' => 'B', 'origin' => 'https://b.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360]);
        $this->actingAs($admin);
        Audit::record('site.updated', $a, ['name' => Audit::change('x', 'y')]);
        Audit::record('flow.created', $b, ['name' => 'f']);
        $this->actingAs($viewer);
        Audit::record('release.reviewed', null, ['release' => 'v1']);

        $this->actingAs($viewer)->get(route('audit'))->assertForbidden();
        auth()->logout();
        $this->get(route('audit'))->assertRedirect(route('login'));

        $this->actingAs($admin);
        $this->get(route('audit'))->assertOk()->assertInertia(fn (Assert $p) => $p->component('Audit')->has('rows', 3)->where('page.total', 3));
        $this->get(route('audit', ['site' => $a->id]))->assertInertia(fn (Assert $p) => $p->has('rows', 1)->where('rows.0.action', 'site.updated'));
        $this->get(route('audit', ['user' => $viewer->id]))->assertInertia(fn (Assert $p) => $p->has('rows', 1)->where('rows.0.action', 'release.reviewed'));
        $this->get(route('audit', ['action' => 'flow']))->assertInertia(fn (Assert $p) => $p->has('rows', 1)->where('rows.0.action', 'flow.created'));
        $this->get(route('audit', ['action' => 'site.updated']))->assertInertia(fn (Assert $p) => $p->has('rows', 1));
    }

    public function test_sign_ins_and_failures_are_recorded_without_the_password(): void
    {
        $u = User::create(['name' => 'S', 'email' => 's@example.test', 'password' => 'right-password-1', 'role' => 'viewer']);
        $this->post('/login', ['email' => 's@example.test', 'password' => 'wrong-password-1']);
        $failed = $this->last('auth.login_failed');
        $this->assertSame('s@example.test', $failed->changes['email']);
        $this->post('/login', ['email' => 's@example.test', 'password' => 'right-password-1'])->assertRedirect();
        $this->assertSame($u->id, $this->last('auth.login')->user_id);
        $this->post(route('logout'));
        $this->assertNotNull(AuditLog::where('action', 'auth.logout')->first());
        $this->assertStringNotContainsString('password-1', AuditLog::all()->toJson());
    }

    public function test_pruning_removes_only_entries_past_the_retention_period(): void
    {
        $this->actingAs($this->admin());
        Audit::record('site.created');
        Audit::record('site.deleted');
        AuditLog::where('action', 'site.deleted')->update(['created_at' => now()->subDays(366)]);

        Artisan::call('perf:prune-audit');
        $this->assertSame(['site.created'], AuditLog::pluck('action')->all());

        config(['perf.audit_retention_days' => 7]);
        AuditLog::query()->update(['created_at' => now()->subDays(8)]);
        Artisan::call('perf:prune-audit');
        $this->assertSame(0, AuditLog::count());
    }
}
