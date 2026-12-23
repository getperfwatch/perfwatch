<?php

namespace App\Mcp\Tools;

use App\Support\Fmt;
use App\Support\Report;
use App\Support\ReportMail;
use App\Support\SiteFigures;
use App\Support\Uptime;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Illuminate\Validation\ValidationException;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('monthly-report')]
#[Description('The numbers behind the monthly client report for one calendar month (UTC): the headline highlights, real-visitor p75 for each metric against the month before, the Core Web Vitals verdict on mobile, mobile and desktop page views, the busiest pages, releases with their verdicts, staging checks, lab budgets missed, the biggest lab fixes, and uptime. Use it to summarise a month for a client or manager; the PDF itself is on the dashboard.')]
#[IsReadOnly]
#[IsIdempotent]
class MonthlyReport extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'month' => $schema->string()->description('The month as YYYY-MM, e.g. 2026-10. Default: last month. The current month is "so far". Up to 24 months back.'),
        ];
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $months = Report::months($site, 24);
        $month = $request->get('month');
        if ($month === null || $month === '') {
            $month = ReportMail::lastMonth(now());
            if (! isset($months[$month])) {
                $month = array_key_first($months); // a site added this month
            }
        } elseif (! is_string($month) || ! isset($months[$month])) {
            throw ValidationException::withMessages(['month' => 'Pick a month as YYYY-MM from: '.implode(', ', array_keys($months)).'.']);
        }

        $data = SiteFigures::report($site, $month, self::ROWS);
        $u = $data['uptime'];

        $text = "{$site->name}, {$data['month_label']}: ".Fmt::pageViews($data['page_views']).'.'
            .($data['highlights'] ? "\n- ".implode("\n- ", $data['highlights']) : "\nNo real-visitor data for this month.")
            .($u ? "\nUptime: ".Uptime::pct($u['availability_pct']).' of checks answered.' : '');

        return $this->answer($text, $data);
    }
}
