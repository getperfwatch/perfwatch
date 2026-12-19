<?php

namespace App\Console\Commands;

use App\Support\HeatDays;
use Illuminate\Console\Command;

class AddUpHeatDays extends Command
{
    protected $signature = 'perf:heat-days';

    protected $description = 'Add up finished days of clicks and scrolling, and delete the single visits behind them';

    public function handle(): int
    {
        $days = HeatDays::rollUp();
        if ($days > 0) {
            $this->info("Added up $days days of clicks and scrolling");
        }

        return self::SUCCESS;
    }
}
