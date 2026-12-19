<?php

use App\Support\ClickHouse;
use Illuminate\Database\Migrations\Migration;

/** Pictures of pages for the heatmaps. The table is as in docker/clickhouse/init.sql. */
return new class extends Migration
{
    public function up(): void
    {
        ClickHouse::make()->statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS heat_shots
(
    site_id      UInt32,
    shot_id      String,
    taken_at     DateTime,
    template     LowCardinality(String),
    device       LowCardinality(String),
    path         String,
    chosen       UInt8,
    width        UInt16,
    height       UInt32,
    page_height  UInt32,
    image        String CODEC(ZSTD(3)),
    elements     String CODEC(ZSTD(3)),
    error        String
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(taken_at)
ORDER BY (site_id, template, device, taken_at)
TTL taken_at + INTERVAL 90 DAY
SQL);
    }

    public function down(): void
    {
        ClickHouse::make()->statement('DROP TABLE IF EXISTS heat_shots');
    }
};
