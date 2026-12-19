<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // Deleted sites whose ClickHouse data hasn't been removed yet (SiteDataDeletion).
        // No foreign key: the site itself is already gone.
        Schema::create('site_data_deletions', function (Blueprint $t) {
            $t->unsignedBigInteger('site_id')->primary();
            $t->string('name', 200)->nullable();
            $t->unsignedInteger('attempts')->default(0);
            $t->text('last_error')->nullable();
            $t->timestamps();
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('site_data_deletions');
    }
};
