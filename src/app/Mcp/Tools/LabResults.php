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

#[Name('lab-results')]
#[Description('The latest scheduled lab test (Lighthouse in a throttled test browser) of each tested page and device: whether the page was listed by an admin or picked automatically as the busiest page of a page type, which throttling it ran with (simulated or applied; scores made the two ways are not comparable), performance score, LCP, TBT, CLS, FCP, TTFB, page weight by file type, budgets passed or failed, the top Lighthouse opportunities, real-visitor p75 for the same page, and the recent score history. Lab numbers are one fixed device, so steady but not what visitors felt.')]
#[IsReadOnly]
#[IsIdempotent]
class LabResults extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'page' => $schema->string()->description('Only this tested path, e.g. / or /basket.'),
            'device' => $schema->string()->enum(['mobile', 'desktop'])->description('Only this device.'),
        ];
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $page = is_string($request->get('page')) && $request->get('page') !== '' ? $request->get('page') : null;
        $device = in_array($request->get('device'), ['mobile', 'desktop'], true) ? $request->get('device') : null;
        $data = SiteFigures::lab($site, $page, $device, self::ROWS);
        $out = $data['pages'];

        $lines = array_map(fn ($r) => "{$r['page']} ({$r['device']}): ".($r['error'] ? 'test failed' : "score {$r['score']}, LCP {$r['lcp_ms']} ms, TBT {$r['tbt_ms']} ms")
            .(($failed = count(array_filter($r['budgets'], fn ($b) => $b['passed'] === false))) ? ", $failed budgets failed" : ''), $out);

        return $this->answer(($out ? count($out).' lab-tested pages.' : 'No lab results yet.').($lines ? "\n".implode("\n", $lines) : ''), $data);
    }
}
