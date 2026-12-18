<?php

namespace App\Console\Commands;

use App\Support\Releases;
use Illuminate\Console\Command;

/** Daily: ask GitHub whether a newer PerfWatch is out, for the admin Upgrade page. */
class CheckRelease extends Command
{
    protected $signature = 'perf:check-release';

    protected $description = 'Check GitHub for a newer PerfWatch release';

    public function handle(): int
    {
        if ($error = Releases::check()) {
            $this->error($error);

            return self::FAILURE;
        }
        $state = Releases::state();
        $this->line("Running {$state['current']}, latest release ".($state['latest'] ?? 'none').
            ($state['available'] ? ': an update is available.' : '.'));

        return self::SUCCESS;
    }
}
