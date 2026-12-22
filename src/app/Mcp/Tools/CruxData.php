<?php

namespace App\Mcp\Tools;

use App\Support\SiteFigures;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('crux')]
#[Description('Google\'s Chrome UX Report (CrUX) for the site: what Chrome users saw over the last 28 days, the data Google uses in search. p75 and good share for LCP, INP, CLS, FCP and TTFB for the origin, the lab-tested pages and any competitors, on mobile and desktop.')]
#[IsReadOnly]
#[IsIdempotent]
class CruxData extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'device' => $schema->string()->enum(['mobile', 'desktop'])->description('Only this device.'),
        ];
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $device = in_array($request->get('device'), ['mobile', 'desktop'], true) ? $request->get('device') : null;
        $data = SiteFigures::crux($site, $device, self::ROWS);
        $out = $data['rows'];
        $origin = collect($out)->first(fn ($r) => $r['target'] === $site->origin && ! $r['competitor']);

        $text = $out
            ? 'CrUX, 28 days to '.$out[0]['period_end'].': '.($origin ? "origin ({$origin['device']}) LCP ".($origin['lcp_p75_ms'] ?? '–').' ms, INP '.($origin['inp_p75_ms'] ?? '–').' ms, CLS '.($origin['cls_p75'] ?? '–').'. ' : '').count($out).' rows.'
            : ($data['api_key_configured'] ? 'No CrUX data yet: Google may not have enough Chrome traffic for this origin, or the first pull has not run.' : 'CrUX is not set up: an admin adds a CrUX API key in Settings.');

        return $this->answer($text, $data);
    }
}
