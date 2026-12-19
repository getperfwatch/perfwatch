<?php

namespace Tests;

use App\Models\Site;
use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;

/**
 * Feature tests run against the real ClickHouse from docker compose, in a
 * database of their own (perf_test, set in phpunit.xml), and an in-memory
 * SQLite database for sites and users.
 */
abstract class TestCase extends BaseTestCase
{
    use RefreshDatabase;

    private static bool $schemaReady = false;

    /**
     * Switching user mid-test is a fresh sign-in, not the same session: otherwise
     * AuthenticateSession sees the last user's password hash and signs this one out.
     */
    public function actingAs(\Illuminate\Contracts\Auth\Authenticatable $user, $guard = null)
    {
        if ($this->app->bound('session.store')) {
            $this->app['session.store']->forget('password_hash_'.($guard ?? 'web'));
        }

        return parent::actingAs($user, $guard);
    }

    protected function setUp(): void
    {
        self::prepareClickHouse();
        parent::setUp();
        // The React pages live in frontend/, outside the PHP image, so assertInertia can't look for the files.
        config(['inertia.testing.ensure_pages_exist' => false]);
        foreach (['pageviews', 'lab_runs', 'crux', 'errors', 'lab_debug', 'uptime_checks', 'heat_views', 'heat_clicks', 'heat_view_days', 'heat_click_days', 'heat_shots'] as $table) {
            self::clickhouse("TRUNCATE TABLE IF EXISTS $table");
        }
        // No real TLS connections from tests: certificate reads find nothing unless a test says otherwise.
        \App\Support\Certificate::$reader = fn () => null;
        \App\Support\AlertWebhook::$resolver = fn () => ['203.0.113.10'];
    }

    /** Stop before RefreshDatabase if the settings point at anything real. */
    public function createApplication()
    {
        $app = parent::createApplication();
        $db = $app['config']->get('database.default');
        $ch = $app['config']->get('perf.clickhouse.database');
        if ($db !== 'sqlite' || $app['config']->get('database.connections.sqlite.database') !== ':memory:' || $ch !== getenv('CLICKHOUSE_DB')) {
            throw new \RuntimeException("Tests must use in-memory SQLite and the test ClickHouse database, not $db / $ch.");
        }

        return $app;
    }

    /** Create the test database from docker/clickhouse/init.sql, once per run. */
    private static function prepareClickHouse(): void
    {
        if (self::$schemaReady) {
            return;
        }
        $db = getenv('CLICKHOUSE_DB');
        if (! $db || $db === 'perf' || ! str_contains($db, 'test')) {
            throw new \RuntimeException("Refusing to run tests against ClickHouse database '$db'.");
        }
        self::clickhouse("CREATE DATABASE IF NOT EXISTS $db", 'default');
        $sql = file_get_contents(__DIR__.'/clickhouse-schema.sql');
        $sql = preg_replace('/^--.*$/m', '', $sql);
        foreach (array_filter(array_map('trim', explode(';', $sql))) as $statement) {
            if (str_starts_with($statement, 'CREATE DATABASE')) {
                continue;
            }
            self::clickhouse(str_replace('perf.', '', $statement));
        }
        self::$schemaReady = true;
    }

    protected static function clickhouse(string $sql, ?string $database = null): string
    {
        $url = rtrim(getenv('CLICKHOUSE_URL') ?: 'http://clickhouse:8123', '/').'/?'.http_build_query(['database' => $database ?? getenv('CLICKHOUSE_DB')]);
        $context = stream_context_create(['http' => [
            'method' => 'POST',
            'header' => "Content-Type: text/plain\r\nX-ClickHouse-User: ".(getenv('CLICKHOUSE_USER') ?: 'perf')."\r\nX-ClickHouse-Key: ".getenv('CLICKHOUSE_PASSWORD')."\r\n",
            'content' => $sql,
            'ignore_errors' => true,
        ]]);
        $body = file_get_contents($url, false, $context);
        if (! str_contains($http_response_header[0] ?? '', ' 200')) {
            throw new \RuntimeException("ClickHouse: $body");
        }

        return $body;
    }

    protected function admin(): User
    {
        return User::create(['name' => 'Admin', 'email' => 'admin@example.test', 'password' => 'secret-password', 'role' => 'admin']);
    }

    protected function viewer(): User
    {
        return User::create(['name' => 'Viewer', 'email' => 'viewer@example.test', 'password' => 'secret-password', 'role' => 'viewer']);
    }

    /** The demo site with a small amount of synthetic data. */
    protected function demoSite(int $views = 1500): Site
    {
        // Seeded so every run gets the same data: a small random demo is too noisy
        // for checks like v2.3.0's verdict, which would then fail now and again.
        $this->artisan('perf:demo', ['--views' => $views, '--seed' => 1])->assertSuccessful();

        return Site::where('origin', 'https://demo-shop.example')->firstOrFail();
    }
}
