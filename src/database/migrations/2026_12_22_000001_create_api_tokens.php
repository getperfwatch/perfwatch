<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

/** Tokens for other systems reading the API (/api/v1). They belong to no one, unlike the personal tokens for AI assistants. */
return new class extends Migration
{
    public function up(): void
    {
        Schema::create('api_tokens', function (Blueprint $table) {
            $table->id();
            $table->string('name', 100);
            $table->string('token_hash', 64)->unique();
            $table->string('hint', 4);
            $table->boolean('all_sites')->default(false);
            $table->boolean('conversions')->default(false);
            $table->json('allowed_ips')->nullable();
            $table->unsignedSmallInteger('rate_limit')->default(120);
            $table->timestamp('expires_at')->nullable();
            $table->timestamp('last_used_at')->nullable();
            $table->string('last_used_ip', 45)->nullable();
            $table->foreignId('created_by')->nullable()->constrained('users')->nullOnDelete();
            $table->timestamps();
        });
        Schema::create('api_token_site', function (Blueprint $table) {
            $table->foreignId('api_token_id')->constrained()->cascadeOnDelete();
            $table->foreignId('site_id')->constrained()->cascadeOnDelete();
            $table->primary(['api_token_id', 'site_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('api_token_site');
        Schema::dropIfExists('api_tokens');
    }
};
