<?php

namespace App\Console\Commands;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Crux;
use App\Support\Psi;
use Illuminate\Console\Command;
use Illuminate\Http\Client\ConnectionException;
use Illuminate\Http\Client\Pool;
use Illuminate\Http\Client\Response;
use Illuminate\Support\Facades\Http;
use Illuminate\Support\Sleep;

class RunPsi extends Command
{
    /** A PSI test usually takes 10-30 seconds and Google gives up at about a minute, so a longer wait gets nothing. */
    private const TIMEOUT = 75;

    /** Seconds before a failed test's second try. */
    private const RETRY_PAUSE = 5;

    /** Tests sent side by side, so a day when Google is slow doesn't take hours. */
    private const AT_ONCE = 3;

    protected $signature = 'perf:psi {site? : Site id; all sites with PSI turned on when omitted} {--if-requested : Only sites someone clicked "Run tests now" for (run every minute by the scheduler)}';

    protected $description = 'Run Google PageSpeed Insights on each lab URL, for sites that have it turned on';

    public function handle(): int
    {
        if ($this->option('if-requested')) {
            $ids = Psi::takeRequested();
            if (! $ids) {
                return self::SUCCESS;
            }
            $sites = Site::whereKey($ids)->where('psi_enabled', true)->get();
        } elseif ($this->argument('site')) {
            $sites = Site::whereKey($this->argument('site'))->get();
        } else {
            $sites = Site::where('psi_enabled', true)->get();
        }

        $ch = ClickHouse::make();

        foreach ($sites as $site) {
            $key = Crux::keyFor($site);
            if (! $key) {
                $this->warn("{$site->name}: no Google API key (add one in Settings or the site's settings); skipping PSI.");

                continue;
            }

            $tests = [];
            foreach ($site->lab_urls ?? [] as $url) {
                foreach ($site->lab_devices ?: ['mobile'] as $device) {
                    $tests[] = [$url, $device];
                }
            }

            // Insert after each few tests, so a run cut short (by a deploy, say) keeps the results it has.
            $failed = 0;
            foreach (array_chunk($tests, self::AT_ONCE) as $batch) {
                $rows = $this->batch($key, $site->id, $batch);
                $ch->insert('lab_runs', $rows);
                $failed += count(array_filter($rows, fn ($r) => $r['error'] !== ''));
            }
            $this->info(sprintf('%s: %d PSI results%s', $site->name, count($tests), $failed ? ", $failed failed" : ''));
        }

        return self::SUCCESS;
    }

    /**
     * Run a few tests side by side. Those that time out or hit a server error at Google get one more try.
     *
     * @param  list<array{string, string}>  $tests  [url, device]
     * @return list<array> lab_runs rows
     */
    private function batch(string $key, int $siteId, array $tests): array
    {
        $answers = $this->send($key, $tests);
        $retry = array_filter($tests, fn ($i) => self::worthRetrying($answers[$i]), ARRAY_FILTER_USE_KEY);
        if ($retry) {
            Sleep::for(self::RETRY_PAUSE)->seconds();
            $answers = array_replace($answers, $this->send($key, $retry));
        }

        $rows = [];
        foreach ($tests as $i => [$url, $device]) {
            $error = self::problem($answers[$i]);
            if ($error !== '') {
                $error .= isset($retry[$i]) ? ' (tried twice)' : '';
                $this->warn("PSI $url ($device): $error");
            }
            // Only the Lighthouse part; PSI's own CrUX field data duplicates the CrUX page.
            $rows[] = Psi::toRow($siteId, $url, $device, $error === '' ? $answers[$i]->json('lighthouseResult') : null, $error);
        }

        return $rows;
    }

    /** @return array<int, Response|\Throwable> by the tests' own keys */
    private function send(string $key, array $tests): array
    {
        return Http::pool(function (Pool $pool) use ($key, $tests) {
            foreach ($tests as $i => [$url, $device]) {
                // PSI wants category repeated (category=performance&category=accessibility), not category[0]=...
                $query = http_build_query(['url' => $url, 'strategy' => $device === 'desktop' ? 'desktop' : 'mobile'])
                    .'&category=performance&category=accessibility';
                $pool->as((string) $i)->withHeaders(Crux::keyHeader($key))->timeout(self::TIMEOUT)->get(Psi::ENDPOINT.'?'.$query);
            }
        });
    }

    private static function worthRetrying(Response|\Throwable $answer): bool
    {
        return $answer instanceof Response ? $answer->serverError() : $answer instanceof ConnectionException;
    }

    /** What went wrong in a sentence, or '' when there's a result. */
    private static function problem(Response|\Throwable $answer): string
    {
        if ($answer instanceof Response) {
            return match (true) {
                $answer->failed() => Crux::explain($answer->json('error') ?? [], $answer->status(), Psi::API),
                ! is_array($answer->json('lighthouseResult')) => 'PageSpeed Insights answered without a result.',
                default => '',
            };
        }
        if (str_contains($answer->getMessage(), 'cURL error 28')) {
            return "PageSpeed Insights didn't answer within ".self::TIMEOUT.' seconds';
        }

        // Without cURL's "(see …) for https://…" ending: the address is long and says nothing new.
        return "Couldn't reach PageSpeed Insights: ".preg_replace('/ \(see https?:.*$/s', '', $answer->getMessage());
    }
}
