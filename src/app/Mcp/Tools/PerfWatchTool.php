<?php

namespace App\Mcp\Tools;

use App\Models\Site;
use App\Models\User;
use App\Support\Filters;
use App\Support\ShapesFigures;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Http\Request as HttpRequest;
use Illuminate\Validation\ValidationException;
use Laravel\Mcp\Request;
use Laravel\Mcp\Response;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Tool;

/**
 * Shared plumbing for PerfWatch's MCP tools: picking the site and filters,
 * rounding, units in field names, dashboard links, and clipping strings that
 * come from visitors' pages (element HTML, error text, script URLs, paths),
 * which are untrusted data, never instructions.
 */
abstract class PerfWatchTool extends Tool
{
    use ShapesFigures;

    /** Rows per list, so answers stay small. */
    protected const ROWS = 10;

    /** The navigation types the beacon reports. */
    public const NAV_TYPES = ['navigate', 'reload', 'back-forward', 'back-forward-cache', 'prerender', 'restore', 'soft-navigation'];

    // ----- Input ---------------------------------------------------------

    protected function siteSchema(JsonSchema $schema): array
    {
        return ['site' => $schema->integer()->description('Site id, from list-sites.')->required()];
    }

    /** The date range and the dashboard's filter bar. */
    protected function filterSchema(JsonSchema $schema): array
    {
        return [
            'range' => $schema->string()->enum(array_keys(Filters::RANGES))->description('Period, default 7d. At most 90 days.'),
            'device' => $schema->string()->enum(['mobile', 'desktop', 'tablet'])->description('Only this device class.'),
            'page_type' => $schema->string()->description('Only this page type (template), as named in metric-breakdown by page_type.'),
            'browser' => $schema->string()->description('Only this browser, e.g. Chrome.'),
            'country' => $schema->string()->description('Only this country, two-letter code, e.g. GB.'),
            'connection' => $schema->string()->description('Only this effective connection type, e.g. 4g.'),
            'navigation' => $schema->string()->enum(self::NAV_TYPES)->description('Only this navigation type: navigate (normal page load), reload, back-forward, back-forward-cache (restored instantly from the browser cache), prerender, restore (a restored tab) or soft-navigation (a single-page-app route change, only on sites that track them).'),
            'release' => $schema->string()->description('Only page views from this release.'),
            'page' => $schema->string()->description('Only this URL path, e.g. /products/blue-shoe.'),
        ];
    }

    protected function user(Request $request): User
    {
        $user = $request->user();
        if (! $user instanceof User) {
            throw new \Illuminate\Auth\AuthenticationException('Not signed in.');
        }

        return $user;
    }

    protected function site(Request $request): Site
    {
        $id = $request->get('site');
        // Someone limited to some sites gets the same answer for the others as for a missing id.
        $site = is_numeric($id) ? Site::visibleTo($this->user($request))->find((int) $id) : null;
        if (! $site) {
            throw ValidationException::withMessages(['site' => 'No site with that id. Call list-sites for the ids.']);
        }

        return $site;
    }

    protected function filters(Request $request): Filters
    {
        $query = [];
        $range = $request->get('range');
        if (is_string($range) && array_key_exists($range, Filters::RANGES)) {
            $query['range'] = $range;
        }
        foreach (self::FILTERS as $arg => $key) {
            $v = $request->get($arg);
            if (is_string($v) && $v !== '') {
                $query[$key] = $v;
            }
        }

        // The same parsing as the dashboard's query string, so the numbers match its links.
        return Filters::fromRequest(HttpRequest::create('/', 'GET', $query));
    }

    // ----- Output --------------------------------------------------------

    /** A short text summary for the model, plus the full data as structured content. */
    protected function answer(string $text, array $data): ResponseFactory
    {
        return Response::make(Response::text($text))->withStructuredContent($data);
    }
}
