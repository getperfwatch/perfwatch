<?php

namespace App\Console\Commands;

use App\Support\SiteDataDeletion;
use Illuminate\Console\Command;

class DeleteSiteData extends Command
{
    protected $signature = 'perf:delete-site-data {--sweep : Also remove rows for any site that no longer exists}';

    protected $description = 'Delete the collected data of deleted sites from ClickHouse';

    public function handle(): int
    {
        $r = SiteDataDeletion::runPending();
        if ($r['deleted'] || $r['failed']) {
            $this->info("Deleted the data of {$r['deleted']} site(s).");
        }
        if ($r['failed']) {
            $this->error("{$r['failed']} site(s) failed and will be tried again: {$r['error']}");
        }

        if ($this->option('sweep')) {
            $s = SiteDataDeletion::sweep();
            if ($s['skipped']) {
                $this->warn($s['skipped']);
            } else {
                $this->info($s['sites'] ? 'Removed leftover data for deleted site(s): '.implode(', ', $s['sites']).'.' : 'No leftover data for deleted sites.');
            }
        }

        return $r['failed'] ? self::FAILURE : self::SUCCESS;
    }
}
