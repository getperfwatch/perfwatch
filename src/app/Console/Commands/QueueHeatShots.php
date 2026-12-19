<?php

namespace App\Console\Commands;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\HeatShots;
use Illuminate\Console\Command;

class QueueHeatShots extends Command
{
    protected $signature = 'perf:heat-shots {site? : Only this site}';

    protected $description = 'Queue page pictures for the heatmaps, for sites that record clicks and are due one';

    public function handle(): int
    {
        $sites = Site::where('heatmaps_enabled', true)
            ->when($this->argument('site'), fn ($q, $id) => $q->whereKey($id))->get();
        $failed = false;
        foreach ($sites as $site) {
            try {
                $n = (new HeatShots(ClickHouse::make(), $site))->queueDue();
                $this->line("{$site->name}: queued $n ".($n === 1 ? 'picture' : 'pictures'));
            } catch (\Throwable $e) {
                // One site going wrong doesn't cost the others theirs.
                report($e);
                $this->error("{$site->name}: {$e->getMessage()}");
                $failed = true;
            }
        }

        return $failed ? self::FAILURE : self::SUCCESS;
    }
}
