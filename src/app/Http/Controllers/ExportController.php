<?php

namespace App\Http\Controllers;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Spreadsheet downloads of the numbers on the Pages and Lab tests pages, with
 * the dashboard's filters. Anyone who can see those pages can download them.
 */
class ExportController extends Controller
{
    private const METRICS = ['lcp', 'inp', 'cls', 'ttfb'];

    /** One row per page: views and, for each metric, the 75th percentile and the share of good page views. */
    public function pages(Request $request, Site $site): StreamedResponse
    {
        $f = Filters::fromRequest($request);
        $m = new Metrics(ClickHouse::make(), $site, $f);
        if ($request->attributes->has('share')) {
            $f->hideFew($m->views());
        }
        $rows = $m->pages(5000);

        $header = ['Path', 'Page type', 'Page views', 'Estimated page views'];
        foreach (self::METRICS as $m) {
            $unit = $m === 'cls' ? '' : ' (ms)';
            array_push($header, strtoupper($m).' p75'.$unit, strtoupper($m).' % good', strtoupper($m).' % poor');
        }
        $lines = [];
        foreach ($rows as $r) {
            $line = [$r['path'], $r['template'], (int) $r['views'], (int) $r['est_views']];
            foreach (self::METRICS as $m) {
                $n = (int) ($r[$m.'_n'] ?? 0);
                $p75 = $n && is_numeric($r[$m] ?? null) ? ($m === 'cls' ? round((float) $r[$m], 3) : (int) round((float) $r[$m])) : '';
                array_push($line, $p75, $n ? round(100 * $r[$m.'_good'] / $n, 1) : '', $n ? round(100 * $r[$m.'_poor'] / $n, 1) : '');
            }
            $lines[] = $line;
        }

        return self::csv($this->filename($site, 'pages', $f), $header, $lines);
    }

    /** The latest lab result for each page and device (Lighthouse here, and PageSpeed Insights when it's on). */
    public function lab(Request $request, Site $site): StreamedResponse
    {
        $rows = ClickHouse::make()->select("
            SELECT source, url, device, max(run_at) AS last_run, argMax(score, run_at) AS score, argMax(a11y_score, run_at) AS a11y,
                   argMax(lcp, run_at) AS lcp, argMax(cls, run_at) AS cls, argMax(tbt, run_at) AS tbt, argMax(fcp, run_at) AS fcp,
                   argMax(ttfb, run_at) AS ttfb, argMax(page_bytes, run_at) AS bytes, argMax(requests, run_at) AS requests, argMax(error, run_at) AS error
            FROM lab_runs WHERE site_id = {site:UInt32} AND source != 'competitor'
            GROUP BY source, url, device ORDER BY url, device, source", ['site' => $site->id]);

        $num = fn ($v, int $d = 0) => is_numeric($v) ? round((float) $v, $d) : '';
        $lines = array_map(fn ($r) => [
            $r['url'], $r['device'], $r['source'] === 'psi' ? 'PageSpeed Insights' : 'PerfWatch lab', $r['last_run'].' UTC',
            $num($r['score']), $num($r['a11y']), $num($r['lcp']), $num($r['cls'], 3), $num($r['tbt']), $num($r['fcp']), $num($r['ttfb']),
            $num($r['bytes']), $num($r['requests']), $r['error'],
        ], $rows);

        return self::csv(Str::slug($site->name).'-lab-'.now()->format('Y-m-d').'.csv',
            ['URL', 'Device', 'Tested by', 'Last run', 'Score', 'Accessibility', 'LCP (ms)', 'CLS', 'TBT (ms)', 'FCP (ms)', 'TTFB (ms)', 'Page weight (bytes)', 'Requests', 'Error'],
            $lines);
    }

    private function filename(Site $site, string $what, Filters $f): string
    {
        return Str::slug($site->name)."-$what-".date('Y-m-d', $f->start()).'-to-'.date('Y-m-d', $f->end()).'.csv';
    }

    public static function csv(string $filename, array $header, array $lines): StreamedResponse
    {
        return response()->streamDownload(function () use ($header, $lines) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\u{FEFF}"); // so Excel reads it as UTF-8
            foreach ([$header, ...$lines] as $line) {
                // A cell starting with = + - @ would run as a formula in a spreadsheet.
                fputcsv($out, array_map(fn ($v) => is_string($v) && preg_match('/^[=+\-@\t\r]/', $v) ? "'".$v : $v, $line), escape: '');
            }
            fclose($out);
        }, $filename, ['Content-Type' => 'text/csv; charset=UTF-8', 'Cache-Control' => 'no-store']);
    }
}
