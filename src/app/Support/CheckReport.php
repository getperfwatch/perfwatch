<?php

namespace App\Support;

use App\Models\LabTask;
use App\Models\Site;

/**
 * A staging check's result for CI: plain text for the job log, Markdown for a
 * pull request comment, JUnit XML for the test report panels GitLab and
 * Bitbucket show without any token.
 */
class CheckReport
{
    /**
     * CI scripts find their earlier comment by this, to update it rather than add another.
     * A Markdown link reference: hidden on GitHub and Bitbucket alike (Bitbucket shows HTML comments).
     */
    public const MARKER = '[//]: # (perfwatch-check site=%s)';

    /** Rows in the comment's table before "…and N more". */
    public const ROWS = 30;

    /** GitHub's comment limit is 65,536 characters; stay well under it. */
    public const MAX_BYTES = 60000;

    private const COLUMNS = ['score' => 'Score', 'lcp' => 'LCP', 'tbt' => 'TBT', 'cls' => 'CLS'];

    public static function status(LabTask $task): string
    {
        return $task->status === 'running' ? 'running' : (string) $task->verdict;
    }

    public static function url(Site $site, LabTask $task): string
    {
        return route('site.check', [$site, $task]);
    }

    public static function text(Site $site, LabTask $task): string
    {
        $lines = [self::status($task), LabTasks::summaryLine($task)];
        foreach ($task->result['pages'] ?? [] as $p) {
            $lines[] = ($p['passed'] ? 'PASS ' : 'FAIL ')."{$p['path']} ({$p['device']})".($p['problems'] ? ': '.implode('; ', $p['problems']) : '');
        }
        if ($g = $task->result['a11y'] ?? null) {
            foreach ($g['new'] as $i) {
                $lines[] = 'NEW '.strtoupper($i['impact'])." {$i['path']}: {$i['help']} (".implode(', ', $i['criteria']).", {$i['elements']} ".($i['elements'] === 1 ? 'element' : 'elements').") {$i['selector']}";
            }
            foreach (self::stagingErrors($g) as $e) {
                $lines[] = "FAIL {$e['path']} ({$e['device']}): the accessibility scan failed: {$e['error']}";
            }
        }
        $lines[] = 'Report: '.self::url($site, $task);

        return implode("\n", $lines)."\n";
    }

    public static function markdown(Site $site, LabTask $task): string
    {
        $status = self::status($task);
        $url = self::url($site, $task);
        $head = sprintf(self::MARKER, $site->getRouteKey())."\n\n"
            .'### '.match ($status) { 'passed' => '✅', 'failed' => '❌', default => '⏳' }
            .' PerfWatch staging check '.$status.($task->release ? ' for `'.self::code(self::release($task->release)).'`' : '')."\n\n"
            .self::cell(LabTasks::summaryLine($task))."\n\n";
        $foot = "\n[Full report in PerfWatch]($url)\n";
        if ($status === 'running') {
            return $head.$foot;
        }

        $pages = $task->result['pages'] ?? [];
        $body = '';
        if ($pages) {
            $body .= '| Page | Device | '.implode(' | ', self::COLUMNS)." | |\n|---|---|".str_repeat('--:|', count(self::COLUMNS))."---|\n";
            foreach (array_slice($pages, 0, self::ROWS) as $p) {
                $body .= '| `'.self::code($p['path']).'` | '.$p['device'].' | ';
                foreach (array_keys(self::COLUMNS) as $m) {
                    $body .= self::metric($p, $m).' | ';
                }
                $body .= ($p['passed'] ? '✅' : '❌')." |\n";
            }
            if (count($pages) > self::ROWS) {
                $body .= "\n…and ".(count($pages) - self::ROWS)." more pages, see the [report]($url).\n";
            }
            $body .= "\nChanges are against production's recent lab tests of the same page. **Bold**: worse than production or over budget.\n";
        }

        $failing = array_filter($pages, fn ($p) => ! $p['passed']);
        if ($failing) {
            $body .= "\n**Problems**\n\n";
            foreach ($failing as $p) {
                foreach ($p['problems'] as $problem) {
                    $body .= '- `'.self::code($p['path']).'` ('.$p['device'].'): '.self::cell($problem)."\n";
                }
            }
        }

        if ($g = $task->result['a11y'] ?? null) {
            $body .= "\n".self::cell(\App\Support\A11y\Gate::line($g)).($g['warn'] && $g['would_fail'] ? ' (reported only: this check doesn’t fail on it)' : '')."\n";
            $errors = self::stagingErrors($g);
            if ($g['new'] || $errors) {
                $body .= "\n**New accessibility issues**\n\n";
                foreach ($g['new'] as $i) {
                    $body .= '- **'.$i['impact'].'** `'.self::code($i['path']).'`: '.self::cell($i['help'])
                        .' ('.implode(', ', $i['criteria']).', '.$i['elements'].' '.($i['elements'] === 1 ? 'element' : 'elements').')'
                        .($i['selector'] ? ' `'.self::code($i['selector']).'`' : '')."\n";
                }
                foreach ($errors as $e) {
                    $body .= '- `'.self::code($e['path']).'` ('.$e['device'].'): the scan failed: '.self::cell($e['error'])."\n";
                }
                if ($g['new_count'] > count($g['new'])) {
                    $body .= '- …and '.($g['new_count'] - count($g['new']))." more in the report\n";
                }
            }
        }

        $out = $head.$body.$foot;
        if (strlen($out) > self::MAX_BYTES) {
            $out = mb_strcut($head.$body, 0, self::MAX_BYTES - strlen($foot) - 100)."\n\n…cut short, see the report.\n".$foot;
        }

        return $out;
    }

    public static function junit(Site $site, LabTask $task): string
    {
        $url = self::url($site, $task);
        $suites = [];
        foreach ($task->result['pages'] ?? [] as $p) {
            $case = ['name' => $p['path'], 'class' => 'perfwatch.'.$p['device'], 'out' => self::values($p)];
            if (! $p['passed']) {
                $case['failure'] = [$p['problems'][0] ?? 'Failed', implode("\n", $p['problems'])."\n\nReport: $url"];
            }
            $suites[$p['device']][] = $case;
        }
        $missing = $task->status === 'running' ? 0 : $task->expected - count($task->result['pages'] ?? []);
        if ($missing > 0) {
            $suites['lab'][] = ['name' => 'Pages that didn’t finish', 'class' => 'perfwatch.lab',
                'failure' => ["$missing of {$task->expected} pages didn’t finish", "Report: $url"]];
        }
        if ($task->status === 'running') {
            $suites['lab'][] = ['name' => 'Staging check', 'class' => 'perfwatch.lab', 'failure' => ['Still running', "Report: $url"]];
        }
        if ($g = $task->result['a11y'] ?? null) {
            $fail = ! $g['passed'];
            $cases = [];
            foreach ($g['new'] as $i) {
                $msg = "New {$i['impact']} issue: {$i['help']} (".implode(', ', $i['criteria']).')';
                $detail = "$msg\n{$i['elements']} ".($i['elements'] === 1 ? 'element' : 'elements').($i['selector'] ? ", e.g. {$i['selector']}" : '')."\n\nReport: $url";
                $cases[] = ['name' => "{$i['path']}: {$i['help']}", 'class' => 'perfwatch.accessibility']
                    + ($fail ? ['failure' => [$msg, $detail]] : ['out' => $detail]);
            }
            foreach (self::stagingErrors($g) as $e) {
                $cases[] = ['name' => "{$e['path']} ({$e['device']}): scan", 'class' => 'perfwatch.accessibility',
                    'failure' => ['The accessibility scan failed', $e['error']]];
            }
            $cases = $cases ?: [['name' => 'No new serious or critical issues', 'class' => 'perfwatch.accessibility', 'out' => \App\Support\A11y\Gate::line($g)]];
            $suites['accessibility'] = $cases;
        }

        $x = fn (string $s) => htmlspecialchars($s, ENT_XML1 | ENT_QUOTES | ENT_SUBSTITUTE, 'UTF-8');
        $all = array_merge(...array_values($suites ?: [[]]));
        $failures = count(array_filter($all, fn ($c) => isset($c['failure'])));
        $xml = '<?xml version="1.0" encoding="UTF-8"?>'."\n"
            .'<testsuites name="PerfWatch staging check" tests="'.count($all).'" failures="'.$failures.'">'."\n";
        foreach ($suites as $name => $cases) {
            $f = count(array_filter($cases, fn ($c) => isset($c['failure'])));
            $xml .= '  <testsuite name="'.$x("PerfWatch $name").'" tests="'.count($cases).'" failures="'.$f.'">'."\n";
            foreach ($cases as $c) {
                $xml .= '    <testcase name="'.$x($c['name']).'" classname="'.$x($c['class']).'">';
                if (isset($c['failure'])) {
                    $xml .= "\n      <failure message=\"".$x($c['failure'][0]).'">'.$x($c['failure'][1])."</failure>\n    ";
                } elseif (($c['out'] ?? '') !== '') {
                    $xml .= "\n      <system-out>".$x($c['out'])."</system-out>\n    ";
                }
                $xml .= "</testcase>\n";
            }
            $xml .= "  </testsuite>\n";
        }

        return $xml."</testsuites>\n";
    }

    /** A commit SHA is shortened, as Git shows it; other release names stay as they are. */
    private static function release(string $r): string
    {
        return preg_match('/^[0-9a-f]{40}$/', $r) ? substr($r, 0, 12) : $r;
    }

    /** A page's staging value, its change against production, and bold when it fails. */
    private static function metric(array $p, string $m): string
    {
        $v = $p['values'][$m] ?? null;
        if ($v === null) {
            return '–';
        }
        $out = LabBudgets::fmt($m, (float) $v);
        $before = $p['compare'][$m]['production'] ?? null;
        if ($before !== null && $before != 0) {
            if ($m === 'score') {
                $d = (int) round($v - $before);
                $out .= $d === 0 ? '' : ' '.($d > 0 ? '▲' : '▼').abs($d);
            } else {
                $d = (int) round(($v / $before - 1) * 100);
                $out .= $d === 0 ? '' : ' '.($d > 0 ? '▲' : '▼').abs($d).'%';
            }
        }
        $bad = ($p['compare'][$m]['status'] ?? null) === 'alert'
            || in_array(false, array_column(array_filter($p['budgets'] ?? [], fn ($b) => $b['metric'] === $m), 'pass'), true);

        return $bad ? "**$out**" : $out;
    }

    private static function values(array $p): string
    {
        $out = [];
        foreach (self::COLUMNS as $m => $label) {
            if (($p['values'][$m] ?? null) !== null) {
                $out[] = ($m === 'score' ? 'Lighthouse score' : $label).' '.LabBudgets::fmt($m, (float) $p['values'][$m]);
            }
        }

        return implode(', ', $out);
    }

    private static function stagingErrors(array $g): array
    {
        return array_values(array_filter($g['errors'], fn ($e) => $e['side'] === 'staging'));
    }

    /** Inside backticks: no backticks or line breaks. */
    private static function code(string $s): string
    {
        return str_replace(['`', "\n", "\r", '|'], ["'", ' ', ' ', '\\|'], $s);
    }

    /** In a table cell or list item: no line breaks, pipes or raw HTML. */
    private static function cell(string $s): string
    {
        return str_replace(["\n", "\r", '|', '<', '>'], [' ', ' ', '\\|', '&lt;', '&gt;'], $s);
    }
}
