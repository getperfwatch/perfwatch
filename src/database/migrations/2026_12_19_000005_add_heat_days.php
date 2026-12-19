<?php

use App\Support\ClickHouse;
use App\Support\HeatDays;
use Illuminate\Database\Migrations\Migration;

/**
 * Clicks and scrolling kept as daily totals, not single visits. Days already
 * recorded are added up before their visits are deleted, so nothing is lost
 * from the pages. The tables are as in docker/clickhouse/init.sql.
 */
return new class extends Migration
{
    public function up(): void
    {
        $ch = ClickHouse::make();
        $ch->statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS heat_view_days
(
    site_id   UInt32,
    day       Date,
    path      String,
    template  LowCardinality(String),
    release   LowCardinality(String),
    device    LowCardinality(String),
    views     UInt64,
    clicked   UInt64,
    rage      UInt64,
    dead      UInt64,
    sized     UInt64,
    depths    Map(UInt8, UInt64),
    folds     Map(UInt8, UInt64),
    screens   Map(UInt16, UInt64)
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (site_id, day, template, path, device, release)
TTL day + INTERVAL 90 DAY
SQL);
        $ch->statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS heat_click_days
(
    site_id     UInt32,
    day         Date,
    path        String,
    template    LowCardinality(String),
    release     LowCardinality(String),
    device      LowCardinality(String),
    selector    String,
    clicks      UInt64,
    clicked     UInt64,
    rage        UInt64,
    rage_views  UInt64,
    dead        UInt64,
    dead_views  UInt64,
    points      Map(UInt16, UInt64)
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (site_id, day, template, path, device, release, selector)
TTL day + INTERVAL 90 DAY
SQL);
        HeatDays::rollUp($ch);
        foreach (['heat_views', 'heat_clicks'] as $table) {
            $ch->statement("ALTER TABLE $table MODIFY TTL toDateTime(received_at) + INTERVAL 3 DAY");
        }
    }

    public function down(): void
    {
        $ch = ClickHouse::make();
        foreach (['heat_views', 'heat_clicks'] as $table) {
            $ch->statement("ALTER TABLE $table MODIFY TTL toDateTime(at) + INTERVAL 90 DAY");
        }
        $ch->statement('DROP TABLE IF EXISTS heat_click_days');
        $ch->statement('DROP TABLE IF EXISTS heat_view_days');
    }
};
