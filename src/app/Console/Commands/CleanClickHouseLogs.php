<?php

namespace App\Console\Commands;

use App\Support\ClickHouse;
use Illuminate\Console\Command;
use Throwable;

/**
 * Removes the tables left behind by ClickHouse's own logs. The compose files turn most of those
 * logs off and keep the rest for 7 days, but ClickHouse leaves the old tables on disk: a log that's
 * off keeps its table, and one whose settings changed has its old table renamed to query_log_0.
 * They can be many GB, and merging them takes the memory that dashboard queries need.
 *
 * It only acts when ClickHouse has our settings, which the compose files mark with a macro. Without
 * them the logs are still in use, or the ClickHouse server may be shared with something else.
 */
class CleanClickHouseLogs extends Command
{
    protected $signature = 'perf:clean-clickhouse-logs';

    protected $description = "Remove old tables of ClickHouse's own logs, once the compose file limits them";

    /** The macro in the compose files that says the limits are on. */
    private const MARKER = 'perfwatch_log_limits';

    /** Logs the compose files turn off. */
    private const OFF = [
        'trace_log', 'text_log', 'metric_log', 'asynchronous_metric_log', 'query_metric_log', 'processors_profile_log',
        'query_thread_log', 'query_views_log', 'opentelemetry_span_log', 'asynchronous_insert_log', 'backup_log',
        's3queue_log', 'blob_storage_log', 'iceberg_metadata_log',
    ];

    /** Logs kept for 7 days: only their renamed old tables go. */
    private const KEPT = ['query_log', 'part_log', 'error_log'];

    public function handle(): int
    {
        try {
            $clickhouse = ClickHouse::make();
            if ($clickhouse->select('SELECT 1 FROM system.macros WHERE macro = {marker:String}', ['marker' => self::MARKER]) === []) {
                $this->line("ClickHouse's logs aren't limited by PerfWatch's compose file, so they were left alone.");

                return self::SUCCESS;
            }

            // The logs that are off first: they're the big ones, and dropping them frees memory for the rest.
            $removed = $this->drop($clickhouse, '^('.implode('|', self::OFF).')(_[0-9]+)?$');
            // ClickHouse renames a log's old table when it next writes to that log, so have it write now.
            $clickhouse->statement('SYSTEM FLUSH LOGS');
            $removed += $this->drop($clickhouse, '^('.implode('|', self::KEPT).')_[0-9]+$');
        } catch (Throwable $e) {
            $this->error("Couldn't remove ClickHouse's old logs: ".$e->getMessage());

            return self::FAILURE;
        }

        if ($removed > 0) {
            $this->info("Removed $removed old ClickHouse log ".($removed === 1 ? 'table.' : 'tables.'));
        }

        return self::SUCCESS;
    }

    /** Drops the system tables whose name matches, and returns how many. */
    private function drop(ClickHouse $clickhouse, string $pattern): int
    {
        $tables = $clickhouse->select(
            "SELECT name FROM system.tables WHERE database = 'system' AND engine LIKE '%MergeTree' AND match(name, {pattern:String}) ORDER BY name",
            ['pattern' => $pattern],
        );
        foreach ($tables as $table) {
            // ClickHouse refuses to drop a table over 50 GB unless told otherwise.
            $clickhouse->statement("DROP TABLE IF EXISTS system.`{$table['name']}` SETTINGS max_table_size_to_drop = 0, max_partition_size_to_drop = 0");
        }

        return count($tables);
    }
}
