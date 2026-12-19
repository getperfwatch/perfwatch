<?php

namespace Tests\Feature;

use App\Models\Site;
use App\Support\SiteDataDeletion;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** Deleting a site deletes its ClickHouse data; the sweep clears up what's left of deleted sites. */
class SiteDataDeletionTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        foreach (SiteDataDeletion::TABLES as $table) {
            self::clickhouse("TRUNCATE TABLE IF EXISTS $table");
        }
    }

    public function test_every_clickhouse_table_with_a_site_id_is_on_the_list(): void
    {
        // In the test container the schema is copied next to the tests; on a checkout it's in docker/.
        $file = file_exists(__DIR__.'/../clickhouse-schema.sql') ? __DIR__.'/../clickhouse-schema.sql' : __DIR__.'/../../../docker/clickhouse/init.sql';
        preg_match_all('/CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:\w+\.)?(\w+)\s*\((.*?)\)\s*ENGINE/is', (string) file_get_contents($file), $m, PREG_SET_ORDER);
        $this->assertNotEmpty($m);
        $withSite = [];
        foreach ($m as [, $table, $columns]) {
            if (preg_match('/^\s*site_id\s/m', $columns)) {
                $withSite[] = $table;
            }
        }

        $missing = array_diff($withSite, SiteDataDeletion::TABLES);
        $this->assertSame([], array_values($missing), 'Add these tables to SiteDataDeletion::TABLES, or deleting a site leaves their rows behind: '.implode(', ', $missing));
        $gone = array_diff(SiteDataDeletion::TABLES, $withSite);
        $this->assertSame([], array_values($gone), 'SiteDataDeletion::TABLES lists tables without a site_id in init.sql: '.implode(', ', $gone));
    }

    public function test_deleting_a_site_empties_every_table_for_it_and_leaves_other_sites_alone(): void
    {
        $this->actingAs($this->admin());
        $gone = $this->site('Old shop');
        $kept = $this->site('Shop');
        $this->seedRows($gone->id);
        $this->seedRows($kept->id);

        $this->delete(route('site.destroy', $gone), ['confirm_name' => 'Old shop'])
            ->assertRedirect(route('sites'))->assertSessionHas('status');
        $this->assertNull(Site::find($gone->id));
        // The page doesn't wait: the data goes on the next run of the job.
        $this->assertSame(1, SiteDataDeletion::pending());
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts($gone->id));

        $this->artisan('perf:delete-site-data')->assertSuccessful();

        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 0), $this->counts($gone->id));
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts($kept->id));
        $this->assertSame(0, SiteDataDeletion::pending());
        // Running it again is harmless.
        SiteDataDeletion::deleteSite($gone->id);
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts($kept->id));
    }

    public function test_the_site_is_removed_while_clickhouse_is_down_and_its_data_goes_on_a_later_try(): void
    {
        $this->actingAs($this->admin());
        $site = $this->site('Shop');
        $this->seedRows($site->id);
        $url = config('perf.clickhouse.url');

        config(['perf.clickhouse.url' => 'http://127.0.0.1:1']);
        $this->delete(route('site.destroy', $site), ['confirm_name' => 'Shop'])->assertRedirect(route('sites'));
        $this->assertNull(Site::find($site->id));
        $this->artisan('perf:delete-site-data')->assertFailed();
        $row = DB::table('site_data_deletions')->first();
        $this->assertSame(1, (int) $row->attempts);
        $this->assertNotEmpty($row->last_error);

        config(['perf.clickhouse.url' => $url]);
        $this->artisan('perf:delete-site-data')->assertSuccessful();
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 0), $this->counts($site->id));
        $this->assertSame(0, SiteDataDeletion::pending());
    }

    public function test_the_delete_needs_the_sites_name(): void
    {
        $this->actingAs($this->admin());
        $site = $this->site('Shop');

        $this->delete(route('site.destroy', $site))->assertSessionHasErrors('confirm_name');
        $this->delete(route('site.destroy', $site), ['confirm_name' => 'shop'])->assertSessionHasErrors('confirm_name');
        $this->delete(route('site.destroy', $site), ['confirm_name' => 'Other'])->assertSessionHasErrors('confirm_name');

        $this->assertNotNull(Site::find($site->id));
        $this->assertSame(0, SiteDataDeletion::pending());
        $this->assertSame(0, DB::table('audit_logs')->where('action', 'site.deleted')->count());
    }

    public function test_viewers_cannot_delete_a_site(): void
    {
        $this->actingAs($this->viewer());
        $site = $this->site('Shop');

        $this->delete(route('site.destroy', $site), ['confirm_name' => 'Shop']);

        $this->assertNotNull(Site::find($site->id));
        $this->assertSame(0, SiteDataDeletion::pending());
    }

    public function test_the_sweep_removes_rows_for_deleted_sites_only(): void
    {
        $live = $this->site('Shop');
        $this->seedRows($live->id);
        // A site deleted before this feature, and a late page view for one deleted since.
        $this->seedRows(9001);
        self::clickhouse('INSERT INTO pageviews (site_id, started_at, received_at) SELECT 9002, now(), now()');

        $this->artisan('perf:delete-site-data --sweep')->assertSuccessful()->expectsOutputToContain('9001, 9002');

        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 0), $this->counts(9001));
        $this->assertSame(0, $this->counts(9002)['pageviews']);
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts($live->id));
    }

    public function test_the_sweep_does_nothing_when_postgres_has_no_sites(): void
    {
        $this->seedRows(9001);

        $result = SiteDataDeletion::sweep();

        $this->assertSame([], $result['sites']);
        $this->assertNotNull($result['skipped']);
        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts(9001));
    }

    public function test_the_sweep_does_nothing_when_postgres_cannot_be_read(): void
    {
        $this->site('Shop');
        $this->seedRows(9001);
        config([
            'database.connections.broken' => ['driver' => 'sqlite', 'database' => '/nonexistent/perfwatch.sqlite', 'foreign_key_constraints' => false],
            'database.default' => 'broken',
        ]);

        try {
            SiteDataDeletion::sweep();
            $this->fail('The sweep should stop when the site list cannot be read.');
        } catch (\Throwable) {
            // Expected.
        } finally {
            config(['database.default' => 'sqlite']);
        }

        $this->assertSame(array_fill_keys(SiteDataDeletion::TABLES, 1), $this->counts(9001));
    }

    private function site(string $name): Site
    {
        return Site::create(['name' => $name, 'origin' => 'https://'.strtolower(str_replace(' ', '-', $name)).'.example', 'sample_rate' => 1, 'lab_interval_minutes' => 360]);
    }

    /** One row in every table for the site, dated now so no TTL removes it. */
    private function seedRows(int $siteId): void
    {
        foreach (SiteDataDeletion::TABLES as $table) {
            $dates = array_filter(explode("\n", trim(self::clickhouse(
                "SELECT name FROM system.columns WHERE database = currentDatabase() AND table = '$table' AND name != 'site_id' AND type LIKE '%Date%' AND default_kind = '' FORMAT TSV"
            ))));
            $columns = implode('', array_map(fn ($c) => ", $c", $dates));
            $values = implode('', array_map(fn () => ', now()', $dates));
            self::clickhouse("INSERT INTO $table (site_id$columns) SELECT $siteId$values");
        }
    }

    /** @return array<string, int> table => rows for the site */
    private function counts(int $siteId): array
    {
        $counts = [];
        foreach (SiteDataDeletion::TABLES as $table) {
            $counts[$table] = (int) trim(self::clickhouse("SELECT count() FROM $table WHERE site_id = $siteId FORMAT TSV"));
        }

        return $counts;
    }
}
