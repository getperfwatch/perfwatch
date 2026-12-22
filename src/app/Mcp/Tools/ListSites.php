<?php

namespace App\Mcp\Tools;

use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Metrics;
use App\Support\Notices;
use App\Support\SiteSummaries;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('list-sites')]
#[Description('Every monitored site with its id, its Core Web Vitals assessment over the last 7 days from real visitors (LCP, INP and CLS p75), and how many notices are open. Start here: other tools take the site id.')]
#[IsReadOnly]
#[IsIdempotent]
class ListSites extends PerfWatchTool
{
    public function handle(Request $request): ResponseFactory
    {
        $user = $this->user($request);
        $f = new Filters;
        $notices = Notices::counts();
        $sites = [];
        $visible = Site::visibleTo($user)->orderBy('name')->get();
        $summaries = SiteSummaries::current(ClickHouse::make(), $visible, $f);
        foreach ($visible as $site) {
            $s = $summaries[$site->id];
            $row = ['id' => $site->id, 'name' => $site->name, 'origin' => $site->origin, 'views_7d' => (int) ($s['views'] ?? 0),
                'cwv_assessment' => self::assessment($s)];
            foreach (Metrics::CORE as $m) {
                $row[self::key($m)] = (int) ($s[$m.'_n'] ?? 0) ? self::num($m, $s[$m] ?? null) : null;
            }
            $sites[] = $row + ['open_notices' => $notices[$site->id] ?? 0, 'dashboard_url' => route('site', $site)];
        }

        $lines = array_map(fn ($s) => "#{$s['id']} {$s['name']}: CWV ".str_replace('_', ' ', $s['cwv_assessment'])
            .($s['open_notices'] ? ", {$s['open_notices']} open notices" : ''), $sites);

        return $this->answer(count($sites).' sites (last 7 days, real visitors, all devices).'.($lines ? "\n".implode("\n", $lines) : ''),
            ['period' => $f->rangeLabel(), 'sites' => $sites]);
    }
}
