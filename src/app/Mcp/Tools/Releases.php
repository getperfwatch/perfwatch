<?php

namespace App\Mcp\Tools;

use App\Support\ReleaseReviews;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('releases')]
#[Description('The 10 newest release markers and notes of a site (last 90 days), each with its verdict from real visitors: the week before against the week after (worse, better, same, or collecting while data arrives), the per-metric verdicts, and whether someone has signed it off. Use release-review with an id for the details.')]
#[IsReadOnly]
#[IsIdempotent]
class Releases extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'kind' => $schema->string()->enum(['release', 'note', 'all'])->description('Releases only (default), notes only, or both.'),
        ];
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $f = $this->filters($request);
        $kind = in_array($request->get('kind'), ['note', 'all'], true) ? $request->get('kind') : 'release';

        $items = array_reverse(ReleaseReviews::list($site, $this->metrics($site, $f), $f, reviewed: self::ROWS * 2));
        $items = array_values(array_filter($items, fn ($i) => $kind === 'all' || ($kind === 'note') === $i['deploy']->isNote()));
        $rows = [];
        foreach (array_slice($items, 0, self::ROWS) as ['deploy' => $d, 'review' => $r]) {
            $rows[] = [
                'id' => $d->id, 'kind' => $d->kind, 'release' => self::clip($d->release, 100), 'note' => self::clip($d->note),
                'at' => $d->deployed_at->utc()->toIso8601String(), 'by' => $d->user?->name,
                'verdict' => ($r['partial'] ?? false) ? null : ($r['verdict'] ?? null),
                'page_views_deleted' => $r['partial'] ?? false,
                'metrics' => $r ? array_map(fn ($x) => ['verdict' => $x['verdict'], 'change_pct' => $x['change']], $r['metrics']) : null,
                'page_types_flagged' => $r ? count($r['flags']) : null,
                'window_closed' => $r['closed'] ?? null,
                'signed_off' => $d->reviewed_at ? ['at' => $d->reviewed_at->utc()->toIso8601String(), 'by' => $d->reviewer?->name, 'note' => self::clip($d->review_note)] : null,
                'dashboard_url' => route('site.release', [$site, $d]),
            ];
        }

        $lines = array_map(fn ($r) => "#{$r['id']} {$r['release']} (".substr($r['at'], 0, 10).'): '.($r['page_views_deleted'] ? 'no verdict, page views deleted' : ($r['verdict'] ?? 'not reviewed'))
            .($r['signed_off'] ? ', signed off' : ''), $rows);

        return $this->answer(count($rows).' markers, newest first.'.($lines ? "\n".implode("\n", $lines) : ''),
            ['site' => ['id' => $site->id, 'name' => $site->name], 'markers' => $rows, 'dashboard_url' => route('site.releases', $site)]);
    }
}
