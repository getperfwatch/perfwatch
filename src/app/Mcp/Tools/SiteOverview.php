<?php

namespace App\Mcp\Tools;

use App\Support\Fmt;
use App\Support\Metrics;
use App\Support\SiteFigures;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('site-overview')]
#[Description('A site\'s real-visitor summary for a period: p75, rating and change against the period before for LCP, INP, CLS, FCP and TTFB; the Core Web Vitals assessment; performance targets; "what needs attention" insights; and open notices (pages that got slower or heavier). Accepts the dashboard filters.')]
#[IsReadOnly]
#[IsIdempotent]
class SiteOverview extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + $this->filterSchema($schema);
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $f = $this->filters($request);
        $out = SiteFigures::overview($site, $f, self::ROWS);
        $metrics = $out['metrics'];

        $parts = [];
        foreach (Metrics::CORE as $m) {
            $x = $metrics[$m];
            $parts[] = Fmt::LABELS[$m].' '.Fmt::value($m, $x[self::key($m)]).' ('.str_replace('_', ' ', $x['rating']).')'
                .($x['change_pct'] !== null ? sprintf(', %+.0f%%', $x['change_pct']) : '');
        }
        $text = "{$site->name}, {$out['period']}: Core Web Vitals ".str_replace('_', ' ', $out['cwv_assessment']).'. '
            .implode('; ', $parts).'. '.number_format($out['views']).' page views. '
            .count($out['insights']).' insights, '.count($out['open_notices']).' open notices.';

        return $this->answer($text, $out);
    }
}
