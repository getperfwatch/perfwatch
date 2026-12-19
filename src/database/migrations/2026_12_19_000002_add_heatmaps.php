<?php

use App\Support\ClickHouse;
use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Heatmaps: off unless a site turns them on. The tables are as in docker/clickhouse/init.sql. */
return new class extends Migration
{
    public function up(): void
    {
        $ch = ClickHouse::make();
        $ch->statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS heat_views
(
    site_id          UInt32,
    pv_id            String,
    at               DateTime64(3),
    received_at      DateTime64(3),
    path             String,
    template         LowCardinality(String),
    release          LowCardinality(String),
    device           LowCardinality(String),
    viewport_width   UInt16,
    viewport_height  UInt16,
    page_height      UInt32,
    scroll_px        UInt32,
    sample_rate      Float32
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(at)
ORDER BY (site_id, toDate(at), pv_id)
TTL toDateTime(at) + INTERVAL 90 DAY
SQL);
        $ch->statement(<<<'SQL'
CREATE TABLE IF NOT EXISTS heat_clicks
(
    site_id      UInt32,
    pv_id        String,
    n            UInt8,
    at           DateTime64(3),
    received_at  DateTime64(3),
    path         String,
    template     LowCardinality(String),
    release      LowCardinality(String),
    device       LowCardinality(String),
    selector     String,
    x            Float32,
    y            Float32,
    offset_ms    UInt32,
    rage         UInt8,
    dead         UInt8
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(at)
ORDER BY (site_id, toDate(at), pv_id, n)
TTL toDateTime(at) + INTERVAL 90 DAY
SQL);

        Schema::table('sites', function (Blueprint $table) {
            $table->boolean('heatmaps_enabled')->default(false);
            $table->float('heatmap_sample')->default(1);
        });
    }

    public function down(): void
    {
        Schema::table('sites', function (Blueprint $table) {
            $table->dropColumn(['heatmaps_enabled', 'heatmap_sample']);
        });
        $ch = ClickHouse::make();
        $ch->statement('DROP TABLE IF EXISTS heat_clicks');
        $ch->statement('DROP TABLE IF EXISTS heat_views');
    }
};
