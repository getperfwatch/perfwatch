<?php

namespace Tests\Feature;

use Illuminate\Http\Client\Request;
use Illuminate\Support\Facades\Http;
use Tests\TestCase;

/** ClickHouse's own old log tables go, but only once the compose file limits those logs. */
class CleanClickHouseLogsTest extends TestCase
{
    /** @var list<string> */
    private array $sent = [];

    /** Answers like a ClickHouse holding these system tables. */
    private function fakeClickHouse(bool $limited, array $tables = [], bool $dropFails = false): void
    {
        Http::fake(function (Request $request) use ($limited, $tables, $dropFails) {
            $sql = $request->body();
            $this->sent[] = $sql;
            if (str_contains($sql, 'system.macros')) {
                return Http::response($limited ? '{"1":1}' : '');
            }
            if (str_contains($sql, 'system.tables')) {
                parse_str((string) parse_url($request->url(), PHP_URL_QUERY), $query);
                $found = array_filter($tables, fn ($t) => preg_match('/'.$query['param_pattern'].'/', $t));

                return Http::response(implode("\n", array_map(fn ($t) => json_encode(['name' => $t]), $found)));
            }

            return $dropFails && str_starts_with($sql, 'DROP') ? Http::response('Code: 241', 500) : Http::response('');
        });
    }

    /** @return list<string> */
    private function dropped(): array
    {
        return array_values(array_filter(array_map(
            fn ($sql) => preg_match('/^DROP TABLE IF EXISTS system\.`(\w+)`/', $sql, $m) ? $m[1] : null,
            $this->sent,
        )));
    }

    public function test_it_drops_logs_that_are_off_and_renamed_old_tables_but_not_the_logs_in_use(): void
    {
        $this->fakeClickHouse(true, [
            'trace_log', 'trace_log_0', 'text_log', 'query_log', 'query_log_0', 'query_log_12', 'part_log', 'error_log',
            'crash_log', 'tables', 'my_trace_log', 'trace_log_mine',
        ]);

        $this->artisan('perf:clean-clickhouse-logs')->expectsOutput('Removed 5 old ClickHouse log tables.')->assertSuccessful();

        $this->assertSame(['trace_log', 'trace_log_0', 'text_log', 'query_log_0', 'query_log_12'], $this->dropped());
    }

    public function test_it_leaves_a_clickhouse_without_our_limits_alone(): void
    {
        $this->fakeClickHouse(false, ['trace_log', 'query_log_0']);

        $this->artisan('perf:clean-clickhouse-logs')->assertSuccessful();

        $this->assertCount(1, $this->sent);
    }

    public function test_it_reports_a_failure(): void
    {
        $this->fakeClickHouse(true, ['trace_log'], dropFails: true);

        $this->artisan('perf:clean-clickhouse-logs')->assertFailed();
    }
}
