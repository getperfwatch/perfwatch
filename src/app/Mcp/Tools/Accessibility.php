<?php

namespace App\Mcp\Tools;

use App\Support\A11y\Registry;
use App\Support\SiteFigures;
use Illuminate\Support\Carbon;
use Illuminate\Contracts\JsonSchema\JsonSchema;
use Laravel\Mcp\Request;
use Laravel\Mcp\ResponseFactory;
use Laravel\Mcp\Server\Attributes\Description;
use Laravel\Mcp\Server\Attributes\Name;
use Laravel\Mcp\Server\Tools\Annotations\IsIdempotent;
use Laravel\Mcp\Server\Tools\Annotations\IsReadOnly;

#[Name('accessibility')]
#[Description('The latest accessibility scan of a site (automated axe-core checks of its pages at desktop and mobile): the grade A to F and score out of 100 at the site\'s target WCAG version and level, the grades at every WCAG version (2.0, 2.1, 2.2) and level (A, AA, AAA), the grade for each law the site is checked against with any upcoming change, and the issues to fix, most serious first, each with its WCAG criteria, how many pages and elements, an example selector, and whether it is new since the previous scan. Automated checks find only part of accessibility problems, and this is guidance, not legal advice.')]
#[IsReadOnly]
#[IsIdempotent]
class Accessibility extends PerfWatchTool
{
    public function schema(JsonSchema $schema): array
    {
        return $this->siteSchema($schema) + [
            'target' => $schema->string()->enum(array_keys(Registry::targets()))->description('WCAG version and level to list criteria and issues for, e.g. 2.1-AA. Default: the site\'s target.'),
            'include_review' => $schema->boolean()->description('Also list "needs a check" results, where the scanner could not decide (default false).'),
        ];
    }

    public function handle(Request $request): ResponseFactory
    {
        $this->user($request);
        $site = $this->site($request);
        $view = $request->get('target');
        $data = SiteFigures::accessibility($site, is_string($view) ? $view : null, (bool) $request->get('include_review'), self::ROWS * 2);
        $running = $data['running_scan'] ?? null;
        $progress = $running ? "{$running['done']} of {$running['expected']} pages and viewports done" : '';
        if (! isset($data['scan'])) {
            return $this->answer("No finished accessibility scan for {$site->name} yet.".($running
                ? " One is running now ($progress); poll get-task-result with task_id {$running['task_id']}, then ask again."
                : ' Start one from the Accessibility page or with start-accessibility-scan.'), $data);
        }

        $label = Registry::targets()[$data['showing']]['label'];
        $counts = $data['counts'];
        $text = "{$site->name}, scan of {$data['scan']['pages']} pages ".Carbon::parse($data['scan']['at'])->diffForHumans().": grade {$data['grade']} ({$data['score']}/100) at $label"
            .($data['showing'] === $data['target'] ? ' (the site\'s target)' : '').". {$counts['fail']} criteria fail, {$counts['review']} need a check, "
            ."{$data['coverage']['auto']} of {$data['coverage']['total']} were tested automatically and {$data['coverage']['byHand']} checked by hand; {$data['questions_left_for_a_person']} questions left for a person. {$data['issues_total']} issues to fix"
            .($data['issues'] ? ', most serious: '.self::clip($data['issues'][0]['what'], 100).'.' : '.')
            .($running ? " A newer scan is running ($progress)." : '')
            .' Guidance only, not legal advice.';

        return $this->answer($text, $data);
    }
}
