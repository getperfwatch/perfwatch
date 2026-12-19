<?php

namespace App\Console\Commands;

use App\Support\ClickHouse;
use App\Support\HeatDays;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Redis;
use Throwable;

/** Apart from perf:flush, so a problem with heatmap data never holds up page views. */
class FlushHeat extends Command
{
    protected $signature = 'perf:flush-heat';

    protected $description = 'Move buffered clicks and scroll depth from Redis into ClickHouse';

    public function handle(): int
    {
        $queue = config('perf.heat_queue');
        $batch = config('perf.heat_flush_batch');
        $ch = ClickHouse::make();
        $total = 0;

        // Enough batches to empty a full queue in one run.
        for ($i = 0; $i < 20; $i++) {
            $items = Redis::lrange($queue, 0, $batch - 1);
            if (! $items) {
                break;
            }

            $views = $clicks = [];
            foreach ($items as $json) {
                $item = json_decode($json, true);
                if (! is_array($item) || empty($item['view'])) {
                    continue;
                }
                // Its day has been added up already, or is about to be.
                if (substr((string) ($item['view']['at'] ?? ''), 0, 10) < HeatDays::openFrom()) {
                    continue;
                }
                $views[] = $item['view'];
                array_push($clicks, ...($item['clicks'] ?? []));
            }

            try {
                // Clicks first: if the views then fail, both are retried and the clicks replace themselves.
                $ch->insert('heat_clicks', $clicks);
                $ch->insert('heat_views', $views);
            } catch (Throwable $e) {
                // Leave the items in Redis and try again on the next run.
                $this->error($e->getMessage());

                return self::FAILURE;
            }

            Redis::ltrim($queue, count($items), -1);
            $total += count($items);

            if (count($items) < $batch) {
                break;
            }
        }

        if ($total > 0) {
            $this->info("Flushed $total heatmap sends");
        }

        return self::SUCCESS;
    }
}
