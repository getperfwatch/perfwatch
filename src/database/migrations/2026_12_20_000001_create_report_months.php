<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        // A month's page-view figures for the client report, saved once its single page views are deleted
        // (see PageViewTrim). Built from the same queries as the live report, so the two read the same.
        Schema::create('report_months', function (Blueprint $t) {
            $t->id();
            $t->foreignId('site_id')->constrained()->cascadeOnDelete();
            $t->char('month', 7);        // UTC, "2026-11"
            $t->json('figures');
            $t->timestamps();
            $t->unique(['site_id', 'month']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('report_months');
    }
};
