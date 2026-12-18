<?php

namespace App\Mcp\Tools;

use App\Models\LabTask;
use App\Support\A11y\Registry;
use App\Support\A11y\Scans;
use App\Support\ClickHouse;
use App\Support\LabTasks;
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
        $target = Registry::siteTarget($site);
        $view = $request->get('target');
        $view = is_string($view) && isset(Registry::targets()[$view]) ? $view : $target;
        $ch = ClickHouse::make();
        // A scan whose pages are all in is only marked done when something looks at it, so look first.
        $latest = Scans::latest($site);
        $latest = $latest ? LabTasks::refresh($latest, $ch) : null;
        $running = $latest?->status === 'running'
            ? ['task_id' => $latest->id, 'started' => $latest->created_at->toIso8601ZuluString(), 'done' => Scans::done($latest, $ch), 'expected' => $latest->expected]
            : null;
        $task = LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereIn('status', ['done', 'timed_out'])->latest()->first();
        $base = ['site' => ['id' => $site->id, 'name' => $site->name], 'target' => $target, 'dashboard_url' => route('site.a11y', $site),
            'note' => 'Automated checks only, guidance not legal advice.'] + ($running ? ['running_scan' => $running] : []);
        $progress = $running ? "{$running['done']} of {$running['expected']} pages and viewports done" : '';
        if (! $task) {
            return $this->answer("No finished accessibility scan for {$site->name} yet.".($running
                ? " One is running now ($progress); poll get-task-result with task_id {$running['task_id']}, then ask again."
                : ' Start one from the Accessibility page or with start-accessibility-scan.'), $base);
        }

        $in = Scans::gradeInputs($task, $ch);
        $grades = Scans::grades($site, $in);
        $g = $grades['wcag'][$view];
        $inView = array_flip(array_column($g['criteria'], 'id'));
        $review = (bool) $request->get('include_review');
        $issues = array_values(array_filter(Scans::issues($task, $ch, 500),
            fn ($i) => ($review || $i['kind'] === 'fail') && array_intersect($i['criteria'], array_keys($inView))));

        $data = $base + [
            'scan' => ['task_id' => $task->id, 'status' => $task->status, 'at' => $task->created_at->toIso8601ZuluString(),
                'pages' => $in['pages'], 'page_types' => $in['types'], 'failed_page_loads' => $in['errors'], 'page_scans_with_unfinished_checks' => $in['unfinished'], 'axe_version' => $in['axe']],
            'showing' => $view,
            'grade' => $g['grade'], 'score' => $g['score'], 'counts' => $g['counts'], 'coverage' => $g['coverage'], 'path_to_A' => $g['path'] ?? [],
            'all_grades' => array_map(fn ($x) => ['grade' => $x['grade'], 'score' => $x['score'], 'failing_criteria' => $x['counts']['fail']], $grades['wcag']),
            'laws' => array_map(fn ($l) => [
                'id' => $l['id'], 'name' => $l['name'], 'jurisdiction' => $l['jurisdiction'], 'checked_against' => $l['target'],
                'grade' => $l['target'] ? $grades['wcag'][$l['target']]['grade'] : null,
                'upcoming' => array_map(fn ($u) => ['standard' => $u['standard'], 'wcag' => $u['target'], 'from' => $u['from'], 'status' => $u['status'],
                    'extra_criteria' => $u['extra'], 'extra_failing_now' => $u['extraFailing'], 'grade' => $u['grade']], $l['upcoming']),
                'deadlines' => $l['deadlines'], 'verified' => $l['verified_at'] !== null,
            ], $grades['laws']),
            'questions_left_for_a_person' => $g['counts']['review'] + $g['counts']['untested'],
            'not_on_pages_scanned' => array_values(array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'why' => $in['absent'][$c['id']] ?? null],
                array_filter($g['criteria'], fn ($c) => $c['absent'] ?? false))),
            'failing_criteria' => array_values(array_map(fn ($c) => ['id' => $c['id'], 'name' => $c['name'], 'level' => $c['level'], 'worst_impact' => $c['impact'], 'elements' => $c['elements']],
                array_filter($g['criteria'], fn ($c) => $c['status'] === 'fail'))),
            'issues' => array_map(fn ($i) => [
                'issue_id' => $i['fingerprint'], 'result' => $i['kind'] === 'fail' ? 'fails' : 'needs_a_check', 'impact' => $i['impact'], 'rule' => $i['rule'],
                'what' => self::clip($i['help']), 'wcag' => $i['criteria'], 'pages' => $i['pages'], 'elements' => $i['elements'], 'page_types' => array_map(fn ($t) => self::clip($t, 60), $i['types']),
                // From the scanned page: untrusted data.
                'found_by_hand' => (bool) ($i['byHand'] ?? null), 'example_selector' => self::clip($i['selector']), 'example_html' => self::clip($i['html']), 'example_page' => self::clip($i['example_url']),
                'since_last_scan' => $i['change'], 'how_to_fix' => $i['help_url'],
            ], array_slice($issues, 0, self::ROWS * 2)),
            'issues_total' => count($issues),
            'csv_url' => route('site.a11y.csv', [$site, 'scan' => $task->id]),
        ];

        $label = Registry::targets()[$view]['label'];
        $text = "{$site->name}, scan of {$in['pages']} pages ".$task->created_at->diffForHumans().": grade {$g['grade']} ({$g['score']}/100) at $label"
            .($view === $target ? ' (the site\'s target)' : '').". {$g['counts']['fail']} criteria fail, {$g['counts']['review']} need a check, "
            ."{$g['coverage']['auto']} of {$g['coverage']['total']} were tested automatically and {$g['coverage']['byHand']} checked by hand; ".($g['counts']['review'] + $g['counts']['untested'])." questions left for a person. ".count($issues).' issues to fix'
            .($issues ? ', most serious: '.self::clip($issues[0]['help'], 100).'.' : '.')
            .($running ? " A newer scan is running ($progress)." : '')
            .' Guidance only, not legal advice.';

        return $this->answer($text, $data);
    }
}
