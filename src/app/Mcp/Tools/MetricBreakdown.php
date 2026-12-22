<?php

namespace App\Mcp\Tools;

use App\Support\BeaconRow;
use App\Support\Fmt;
use App\Support\Metrics;
use App\Support\SiteFigures;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Validation\ValidationException;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('metric-breakdown')]
#[Description('One real-visitor metric split by page type, device, browser, country, connection, navigation type, page (URL path) or a custom dimension the site sends (by=custom_dimension, with its name in dimension): page views, p75, rating and good/poor share per value, busiest first (top 10). Use it to find which slice is slow; then filter other tools by it.')]
#[IsReadOnly]
#[IsIdempotent]
class MetricBreakdown extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'metric' => $schema->string()->enum(Metrics::METRICS)->description('lcp, inp, cls, fcp or ttfb.')->required(),
            'by' => $schema->string()->enum([...array_keys(SiteFigures::BY), 'custom_dimension'])->description('What to split by. interaction_type and page_state are for INP only; custom_dimension needs the dimension argument.')->required(),
            'dimension' => $schema->string()->description('For by=custom_dimension: the name of a custom dimension the site sends with PerfWatch.dimension().'),
        ] + $this->filterSchema($schema);
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $metric = (string) $request->get('metric');
        $by = (string) $request->get('by');
        if (! in_array($metric, Metrics::METRICS, true)) {
            throw ValidationException::withMessages(['metric' => 'One of '.implode(', ', Metrics::METRICS).'.']);
        }
        $custom = $by === 'custom_dimension' ? BeaconRow::customName((string) $request->get('dimension'), 32, false) : null;
        if ($by === 'custom_dimension' && $custom === '') {
            throw ValidationException::withMessages(['dimension' => 'Name the custom dimension to split by.']);
        }
        $column = $custom !== null ? '' : (SiteFigures::BY[$by] ?? throw ValidationException::withMessages(['by' => 'One of '.implode(', ', [...array_keys(SiteFigures::BY), 'custom_dimension']).'.']));
        if (str_starts_with($column, 'inp_') && $metric !== 'inp') {
            throw ValidationException::withMessages(['by' => "$by only applies to INP."]);
        }
        $f = $this->filters($request);
        $out = SiteFigures::breakdown($site, $f, $metric, $by, $column, $custom, self::ROWS);

        $lines = array_map(fn ($r) => "{$r['value']}: ".Fmt::value($metric, $r[self::key($metric)]).' ('.str_replace('_', ' ', $r['rating']).", {$r['views']} views)", $out['rows']);

        return $this->answer(Fmt::LABELS[$metric]." p75 by $by, {$out['period']}:".($lines ? "\n".implode("\n", $lines) : ' no data.'), $out);
    }
}
