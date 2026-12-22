<?php

use App\Support\ClickHouse;
use Illuminate\Database\Migrations\Migration;

/**
 * Errors from PageSpeed Insights requests that timed out quoted the whole address,
 * Google API key included, and the Lab page shows them. The key is now sent in a
 * header; this takes it out of the errors already stored.
 */
return new class extends Migration
{
    public function up(): void
    {
        ClickHouse::make()->statement("ALTER TABLE lab_runs UPDATE error = replaceRegexpAll(error, '([?&]key=)[^&\\\\s]+', '\\\\1removed')
            WHERE source = 'psi' AND match(error, '[?&]key=')");
    }

    public function down(): void
    {
        // The keys are gone for good.
    }
};
