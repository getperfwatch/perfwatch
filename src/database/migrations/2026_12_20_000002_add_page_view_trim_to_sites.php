<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sites', function (Blueprint $t) {
            // Page views started before this (UTC) have been deleted from ClickHouse. Null: none deleted yet.
            $t->timestamp('pageviews_trimmed_before')->nullable();
            // Why this site's clean-up couldn't run last time (its page views are kept until it can). Null when it ran.
            $t->text('pageviews_trim_error')->nullable();
        });
    }

    public function down(): void
    {
        Schema::table('sites', function (Blueprint $t) {
            $t->dropColumn(['pageviews_trimmed_before', 'pageviews_trim_error']);
        });
    }
};
