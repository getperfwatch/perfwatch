<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Support\Facades\Crypt;
use Illuminate\Support\Facades\DB;

return new class extends Migration
{
    public function up(): void
    {
        // A new install has no sites yet, so its nightly clean-up of page views older than 90 days starts on.
        // An existing install keeps 13 months until someone presses the button in Settings: nothing is deleted by upgrading.
        if (! DB::table('sites')->exists()) {
            DB::table('settings')->insertOrIgnore([
                'key' => 'pageviews.clean', 'value' => Crypt::encryptString('1'), 'created_at' => now(), 'updated_at' => now(),
            ]);
        }
    }

    public function down(): void
    {
        DB::table('settings')->where('key', 'pageviews.clean')->delete();
    }
};
