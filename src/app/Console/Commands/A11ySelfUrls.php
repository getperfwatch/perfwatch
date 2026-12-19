<?php

namespace App\Console\Commands;

use App\Models\ShareLink;
use App\Models\Site;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\URL;

/**
 * Share-link URLs for PerfWatch's own pages, so the accessibility self-scan
 * can open them without signing in (make a11y-self-ci, and CI). The link
 * lasts an hour; --clean removes it and puts the site's sharing back.
 */
class A11ySelfUrls extends Command
{
    public const LABEL = 'Self-scan (temporary)';

    /** The pages scanned: the ones people use most, and the accessibility pages themselves. */
    public const PAGES = ['', '/pages', '/lab', '/releases', '/errors', '/uptime', '/accessibility'];

    protected $signature = 'a11y:self-urls {site? : Site id (default: the demo shop, else the first site)}
        {--base=http://app:8080 : Where the scanner reaches the app}
        {--clean : Remove the temporary links and stop sharing the accessibility pages again}';

    protected $description = 'Print temporary share-link URLs of PerfWatch\'s own pages for the accessibility self-scan';

    public function handle(): int
    {
        $site = $this->argument('site') ? Site::find($this->argument('site'))
            : (Site::where('origin', 'https://demo-shop.example')->first() ?? Site::orderBy('id')->first());
        if (! $site) {
            $this->error('No site to scan: run php artisan perf:demo first.');

            return self::FAILURE;
        }
        if ($this->option('clean')) {
            ShareLink::where('site_id', $site->id)->where('label', self::LABEL)->delete();
            if (cache()->pull("a11y-self-shared:{$site->id}") === false) {
                $site->forceFill(['a11y_shared' => false])->save();
            }

            return self::SUCCESS;
        }
        // Remember whether the site already shared its accessibility pages, so --clean only undoes what this did.
        cache()->put("a11y-self-shared:{$site->id}", (bool) $site->a11y_shared, now()->addDay());
        $site->forceFill(['a11y_shared' => true])->save();
        [, $token] = ShareLink::issue($site, self::LABEL, now()->addHour());
        $base = rtrim($this->option('base'), '/');
        $urls = array_map(fn ($p) => "$base/share/$token?to=/sites/{$site->id}$p", self::PAGES);
        // Share links can't open Clicks & scrolling, so the scan gets a signed address for that one page.
        if ($site->heatmaps_enabled) {
            $urls[] = $base.URL::temporarySignedRoute('selfscan.clicks', now()->addHour(), ['site' => $site], absolute: false);
        }
        $this->line(implode(' ', $urls));

        return self::SUCCESS;
    }
}
