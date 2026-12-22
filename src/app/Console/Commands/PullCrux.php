<?php

namespace App\Console\Commands;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Crux;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\Http;

class PullCrux extends Command
{
    protected $signature = 'perf:crux {site? : Site id; all sites when omitted} {--periods=40 : Weekly collection periods to fetch (1-40)} {--if-requested : Only pull sites someone asked for from the dashboard (run every minute by the scheduler)}';

    protected $description = 'Pull CrUX History data for each site origin, its lab URLs and its competitors';

    private const METRICS = [
        'largest_contentful_paint' => 'lcp',
        'interaction_to_next_paint' => 'inp',
        'cumulative_layout_shift' => 'cls',
        'first_contentful_paint' => 'fcp',
        'experimental_time_to_first_byte' => 'ttfb',
    ];

    private const FORM_FACTORS = ['PHONE' => 'mobile', 'DESKTOP' => 'desktop'];

    /** Targets Google has no data for, and error messages, during the current site's pull. */
    private array $notFound = [];

    private array $errors = [];

    public function handle(): int
    {
        if ($this->option('if-requested')) {
            $requested = Crux::takeRequested();
            if ($requested === false) {
                return self::SUCCESS;
            }
            $sites = $requested === null ? Site::all() : Site::whereKey($requested)->get();
        } else {
            $sites = $this->argument('site') ? Site::whereKey($this->argument('site'))->get() : Site::all();
        }

        $ch = ClickHouse::make();

        foreach ($sites as $site) {
            // The site's own key, else the global key from Settings, else CRUX_API_KEY.
            $key = Crux::keyFor($site);
            if (! $key) {
                $this->warn("{$site->name}: no CrUX API key (add one in Settings or the site's settings); skipping.");

                continue;
            }

            // Your origin, URL-level data for each lab URL, then competitor origins.
            $targets = [['origin', $site->origin, 0]];
            foreach ($site->lab_urls ?? [] as $url) {
                $targets[] = ['url', $url, 0];
            }
            foreach ($site->competitors ?? [] as $origin) {
                $targets[] = ['origin', rtrim($origin, '/'), 1];
            }

            $rows = [];
            $this->notFound = [];
            $this->errors = [];
            foreach ($targets as [$type, $target, $isCompetitor]) {
                foreach (self::FORM_FACTORS as $formFactor => $device) {
                    $rows = array_merge($rows, $this->fetch($key, $site->id, $type, $target, $isCompetitor, $formFactor, $device));
                }
            }

            $ch->insert('crux', $rows);
            Crux::recordPull($site->id, [
                'rows' => count($rows),
                'targets' => count($targets),
                'not_found' => array_values(array_unique($this->notFound)),
                'errors' => array_values(array_unique($this->errors)),
            ]);
            $this->info(sprintf('%s: %d CrUX rows', $site->name, count($rows)));
        }

        return self::SUCCESS;
    }

    private function fetch(string $key, int $siteId, string $type, string $target, int $isCompetitor, string $formFactor, string $device): array
    {
        $response = Http::withHeaders(Crux::keyHeader($key))->timeout(30)->post(
            'https://chromeuxreport.googleapis.com/v1/records:queryHistoryRecord',
            [
                $type => $target,
                'formFactor' => $formFactor,
                'metrics' => array_keys(self::METRICS),
                'collectionPeriodCount' => max(1, min(40, (int) $this->option('periods'))),
            ],
        );

        // 404 = not enough Chrome traffic for this target; normal for small pages.
        if ($response->status() === 404) {
            $this->notFound[] = $target;

            return [];
        }
        if ($response->failed()) {
            $error = Crux::explain($response->json('error') ?? [], $response->status());
            $this->errors[] = $error;
            $this->warn("CrUX $target ($formFactor): $error");

            return [];
        }

        $record = $response->json('record', []);
        $periods = array_map(
            fn ($p) => sprintf('%04d-%02d-%02d', $p['lastDate']['year'], $p['lastDate']['month'], $p['lastDate']['day']),
            $record['collectionPeriods'] ?? [],
        );

        $rows = [];
        $now = gmdate('Y-m-d H:i:s');
        foreach (self::METRICS as $cruxName => $metric) {
            $m = $record['metrics'][$cruxName] ?? null;
            if (! $m) {
                continue;
            }
            $p75s = $m['percentilesTimeseries']['p75s'] ?? [];
            $bins = $m['histogramTimeseries'] ?? [];

            foreach ($periods as $i => $periodEnd) {
                $p75 = $p75s[$i] ?? null;
                if ($p75 === null) {
                    continue;
                }
                $density = fn ($bin) => is_numeric($bins[$bin]['densities'][$i] ?? null) ? (float) $bins[$bin]['densities'][$i] : null;

                $rows[] = [
                    'site_id' => $siteId,
                    'target' => $target,
                    'is_competitor' => $isCompetitor,
                    'form_factor' => $device,
                    'metric' => $metric,
                    'period_end' => $periodEnd,
                    'p75' => (float) $p75, // CLS arrives as a string
                    'good' => $density(0),
                    'needs_improvement' => $density(1),
                    'poor' => $density(2),
                    'pulled_at' => $now,
                ];
            }
        }

        return $rows;
    }
}
