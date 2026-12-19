<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Whether the client report has a page on clicks and scrolling. Off until somebody chooses it. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::table('sites', fn (Blueprint $t) => $t->boolean('heatmaps_in_report')->default(false));
    }

    public function down(): void
    {
        Schema::table('sites', fn (Blueprint $t) => $t->dropColumn('heatmaps_in_report'));
    }
};
