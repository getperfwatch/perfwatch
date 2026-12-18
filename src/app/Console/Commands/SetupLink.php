<?php

namespace App\Console\Commands;

use App\Models\User;
use Illuminate\Console\Command;

class SetupLink extends Command
{
    protected $signature = 'perf:setup-link {--quiet-if-done : Print nothing once an account exists (for install scripts)}';

    protected $description = 'Print the first-visit link that creates the admin account, while no account exists';

    public function handle(): int
    {
        if (User::query()->exists()) {
            if (! $this->option('quiet-if-done')) {
                $this->info('An account already exists, so there is no setup link. Add or reset users with perf:user.');
            }

            return self::SUCCESS;
        }

        $url = rtrim((string) config('app.url'), '/').'/setup';
        $token = (string) config('perf.setup_token');
        if (! app()->environment('production')) {
            $this->line($url);

            return self::SUCCESS;
        }
        if ($token === '') {
            $this->error('SETUP_TOKEN isn\'t set, so nobody can create the first account from the browser.');
            $this->line('Set SETUP_TOKEN in .env (e.g. openssl rand -hex 16) and restart, or create the admin here: php artisan perf:user you@example.com --admin');

            return self::FAILURE;
        }
        $this->line($url.'?token='.$token);

        return self::SUCCESS;
    }
}
