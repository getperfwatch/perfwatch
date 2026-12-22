<?php

namespace App\Mcp\Tools;

use App\Support\SiteFigures;
use App\Support\Uptime;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('uptime')]
#[Description('Whether a site is answering PerfWatch\'s uptime checks: up or down now and since when, availability over 24 hours, 7 and 30 days, the median response time (PerfWatch\'s own request, not what visitors wait for), the HTTPS certificate\'s expiry, and the last 10 outages (two or more failed checks in a row) with their length and error.')]
#[IsReadOnly]
#[IsIdempotent]
class UptimeStatus extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema);
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $data = SiteFigures::uptime($site, self::ROWS);
        if (! isset($data['state'])) {
            return $this->answer("Uptime checks are off for {$site->name}. An admin can turn them on in Site settings.", $data);
        }
        $cert = $data['certificate'];
        $a = $data['availability_pct'];
        $fmt = fn ($p) => $p === null ? 'no checks' : Uptime::pct($p);
        $text = "{$site->name} is ".($site->uptime_state ?? 'not checked yet')
            .($data['since'] ? ' since '.substr($data['since'], 0, 16).' UTC' : '').'. Available: '
            .$fmt($a['24h']).' (24h), '.$fmt($a['7d']).' (7d), '.$fmt($a['30d']).' (30d). '
            .$data['outages_30d_total'].' outages in 30 days.'
            .($cert ? " Certificate expires in {$cert['days_left']} days." : '');

        return $this->answer($text, $data);
    }
}
