<?php

namespace App\Http\Controllers\Concerns;

use App\Models\Notice;
use App\Models\Site;
use App\Support\ClickHouse;
use App\Support\Filters;
use App\Support\Ingest;
use App\Support\Metrics;
use Illuminate\Http\Request;

/** Filters, query layer and the props every page inside a site's React shell needs. */
trait SiteShell
{
    /** @return array{0: Filters, 1: Metrics, 2: array} */
    protected function setup(Request $request, Site $site, string $section, bool $options = true): array
    {
        $f = Filters::fromRequest($request);
        $m = new Metrics(ClickHouse::make(), $site, $f);
        if ($request->attributes->has('share')) {
            $f->hideFew($m->views());
        }

        $deploys = $site->deploys()
            ->whereBetween('deployed_at', [now()->setTimestamp($f->start()), now()->setTimestamp($f->end())])
            ->orderBy('deployed_at')
            ->get(['id', 'release', 'note', 'kind', 'deployed_at']);

        return [$f, $m, [
            'site' => $site,
            'section' => $section,
            'hasData' => $m->hasEverData(),
            'options' => $options ? $m->filterOptions() : [],
            'deploys' => $deploys,
        ]];
    }

    /** Props for the React app shell: site switcher, navigation targets, filter bar, release markers. */
    protected function shell(Filters $f, array $common): array
    {
        $site = $common['site'];

        return [
            'site' => ['id' => $site->id, 'name' => $site->name],
            // A share-link visitor sees only the site they were given, not the names of the others.
            'sites' => (auth()->check() ? Site::visibleTo(auth()->user())->orderBy('name')->get(['id', 'name']) : collect([$site]))
                ->map(fn ($s) => ['id' => $s->id, 'name' => $s->name, 'href' => route('site', $s, false)])->values(),
            'section' => $common['section'],
            'routes' => [
                'overview' => route('site', $site, false),
                'metric' => route('site.metric', [$site, 'metric' => '__m__'], false),
                'pages' => route('site.pages', $site, false),
                'pagesCsv' => route('site.pages.csv', $site, false),
                'labCsv' => route('site.lab.csv', $site, false),
                'third' => route('site.third', $site, false),
                'releases' => route('site.releases', $site, false),
                'cache' => route('site.cache', $site, false),
                'custom' => route('site.custom', $site, false),
                'conversions' => route('site.conversions', $site, false),
                'errors' => route('site.errors', $site, false),
                // Only where the site records clicks and scrolling, and never on share links.
                'clicks' => auth()->check() && $site->heatmaps_enabled ? route('site.clicks', $site, false) : null,
                'lab' => route('site.lab', $site, false),
                'crux' => route('site.crux', $site, false),
                'uptime' => route('site.uptime', $site, false),
                'checks' => route('site.checks', $site, false),
                'experiments' => route('site.experiments', $site, false),
                'flows' => route('site.flows', $site, false),
                // Share links show accessibility only when the site has turned that on.
                'accessibility' => auth()->check() || $site->a11y_shared ? route('site.a11y', $site, false) : null,
                'report' => route('site.report', $site, false),
                'help' => route('site.help', $site, false),
                'install' => route('site.install', $site, false),
                'settings' => route('site.settings', $site, false),
            ],
            'filters' => $f->props($common['options']),
            'deploys' => $common['deploys']->map(fn ($d) => $d->marker($f))->values(),
            'thresholds' => config('perf.thresholds'),
            // False until the first page view ever arrives: Overview shows setup and the sidebar stays short.
            'hasData' => $common['hasData'] ?? true,
            // A site that usually sends page views and has gone quiet, for signed-in users.
            'silence' => auth()->check() ? Ingest::siteSilence($site) : null,
            // Open "have a look" notices, for the sidebar badge. Not shown on share links.
            'noticeCount' => auth()->check() ? Notice::open()->where('site_id', $site->id)->count() : 0,
        ];
    }
}
