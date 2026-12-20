<?php

namespace App\Console\Commands;

use App\Support\Heartbeat;
use App\Support\PageViewTrim;
use Illuminate\Console\Command;

class TrimPageViews extends Command
{
    protected $signature = 'perf:trim-pageviews
        {--if-requested : Only when someone pressed the button in Settings}';

    protected $description = 'Save each month’s page-view figures for the client report, and once the 90-day clean-up is on, delete page views older than 90 days';

    public function handle(): int
    {
        if ($this->option('if-requested') && ! PageViewTrim::takeRequested()) {
            return self::SUCCESS;
        }

        $r = PageViewTrim::run();
        if ($r['months'] > 0) {
            $this->info("Saved {$r['months']} monthly report".($r['months'] === 1 ? '' : 's'));
        }
        if (PageViewTrim::enabled()) {
            $this->info("Deleted {$r['rows']} page view rows older than ".PageViewTrim::DAYS.' days');
        }
        foreach ($r['errors'] as $error) {
            $this->error($error);
        }
        if ($r['errors']) {
            return self::FAILURE;
        }
        Heartbeat::beat('trim');

        return self::SUCCESS;
    }
}
