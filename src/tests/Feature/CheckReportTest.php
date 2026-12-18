<?php

namespace Tests\Feature;

use App\Models\LabTask;
use App\Models\Site;
use App\Support\CheckReport;
use Tests\TestCase;

/** A staging check's result as CI sees it: text, a pull request comment, and JUnit. */
class CheckReportTest extends TestCase
{
    private function page(string $path, string $device, array $values, array $production, array $problems = [], array $budgets = [], array $alerts = []): array
    {
        $compare = [];
        foreach (['score', 'lcp', 'tbt'] as $m) {
            $compare[$m] = ['staging' => $values[$m] ?? null, 'production' => $production[$m] ?? null, 'status' => in_array($m, $alerts, true) ? 'alert' : 'ok'];
        }

        return ['path' => $path, 'url' => 'https://staging.shop.example'.$path, 'device' => $device, 'run_id' => 'r', 'error' => '',
            'values' => $values, 'compare' => $compare, 'budgets' => $budgets, 'problems' => $problems, 'passed' => ! $problems];
    }

    private function check(Site $site, array $pages, ?array $a11y = null, string $status = 'done', ?int $expected = null): LabTask
    {
        $failed = count(array_filter($pages, fn ($p) => ! $p['passed'])) > 0 || ($a11y && ! $a11y['passed']);

        return LabTask::create(['site_id' => $site->id, 'kind' => 'check', 'name' => 'Staging check', 'status' => $status, 'release' => 'abc123',
            'verdict' => $status === 'running' ? null : ($failed ? 'failed' : 'passed'), 'expected' => $expected ?? count($pages),
            'spec' => [], 'result' => $status === 'running' ? null : ['failed' => 0, 'pages' => $pages] + ($a11y ? ['a11y' => $a11y] : [])]);
    }

    private function site(): Site
    {
        return Site::create(['name' => 'Shop', 'origin' => 'https://www.shop.example']);
    }

    private function gate(array $new, bool $warn = false): array
    {
        return ['status' => 'done', 'compared' => true, 'target' => '2.2-AA', 'passed' => $warn || ! $new, 'would_fail' => (bool) $new, 'warn' => $warn,
            'new' => $new, 'new_count' => count($new), 'fixed' => [], 'fixed_count' => 1, 'existing_count' => 2, 'elsewhere_count' => 0,
            'accepted_count' => 0, 'errors' => [], 'scanned' => 2, 'expected' => 2];
    }

    public function test_a_failed_check_makes_a_comment_with_a_table_problems_and_new_accessibility_issues(): void
    {
        $site = $this->site();
        $task = $this->check($site, [
            $this->page('/', 'mobile', ['score' => 91, 'lcp' => 2050, 'tbt' => 120, 'cls' => 0.01], ['score' => 90, 'lcp' => 2000, 'tbt' => 120]),
            $this->page('/basket', 'mobile', ['score' => 62, 'lcp' => 4200, 'tbt' => 300, 'cls' => 0.2], ['score' => 80, 'lcp' => 2000, 'tbt' => 290],
                ['LCP 4.20 s, production 2.00 s (110% worse)', 'Over budget: CLS 0.20, limit 0.10'],
                [['metric' => 'cls', 'pass' => false, 'text' => 'CLS 0.20, limit 0.10']], ['lcp']),
        ], $this->gate([['rule' => 'link-name', 'impact' => 'serious', 'path' => '/basket', 'help' => 'Links must have discernible text',
            'criteria' => ['2.4.4'], 'elements' => 1, 'selector' => 'a.basket']]));

        $md = CheckReport::markdown($site, $task);
        $this->assertStringStartsWith('[//]: # (perfwatch-check site='.$site->getRouteKey().")\n\n### ❌ PerfWatch staging check failed for `abc123`", $md);
        $this->assertStringContainsString('| Page | Device | Score | LCP | TBT | CLS | |', $md);
        $this->assertStringContainsString('| `/` | mobile | 91 ▲1 | 2.05 s ▲2% | 120 ms | 0.01 | ✅ |', $md);
        $this->assertStringContainsString('| `/basket` | mobile | 62 ▼18 | **4.20 s ▲110%** | 300 ms ▲3% | **0.20** | ❌ |', $md, 'worse than production or over budget is bold');
        $this->assertStringContainsString('- `/basket` (mobile): LCP 4.20 s, production 2.00 s (110% worse)', $md);
        $this->assertStringContainsString('Accessibility at WCAG 2.2 AA: 1 new serious or critical issue, 1 fixed, 2 already on production', $md);
        $this->assertStringContainsString("**New accessibility issues**\n\n- **serious** `/basket`: Links must have discernible text (2.4.4, 1 element) `a.basket`", $md);
        $this->assertStringEndsWith("[Full report in PerfWatch](".CheckReport::url($site, $task).")\n", $md);

        $xml = simplexml_load_string(CheckReport::junit($site, $task));
        $this->assertSame('3', (string) $xml['tests']);
        $this->assertSame('2', (string) $xml['failures']);
        $this->assertSame(['PerfWatch mobile', 'PerfWatch accessibility'], array_map('strval', $xml->xpath('testsuite/@name')));
        $basket = $xml->xpath('//testcase[@name="/basket"]')[0];
        $this->assertSame('perfwatch.mobile', (string) $basket['classname']);
        $this->assertSame('LCP 4.20 s, production 2.00 s (110% worse)', (string) $basket->failure['message']);
        $this->assertStringContainsString('Over budget: CLS', (string) $basket->failure);
        $this->assertStringContainsString('Lighthouse score 91, LCP 2.05 s', (string) $xml->xpath('//testcase[@name="/"]')[0]->{'system-out'});
        $this->assertSame('New serious issue: Links must have discernible text (2.4.4)', (string) $xml->xpath('//testcase[@classname="perfwatch.accessibility"]')[0]->failure['message']);

        // The API serves all three.
        $this->withToken($site->deploy_token)->get("/api/checks/{$task->id}?format=markdown")->assertOk()
            ->assertHeader('Content-Type', 'text/markdown; charset=utf-8')->assertSee('perfwatch-check', false);
        $this->withToken($site->deploy_token)->get("/api/checks/{$task->id}?format=junit")->assertOk()
            ->assertHeader('Content-Type', 'application/xml; charset=utf-8')->assertSee('<testsuites', false);
        $this->assertStringStartsWith("failed\nFailed: 1 of 2 pages passed", $this->withToken($site->deploy_token)->get("/api/checks/{$task->id}?format=text")->getContent());
    }

    public function test_a_passing_check_with_warn_only_accessibility_doesnt_fail_its_junit(): void
    {
        $site = $this->site();
        $task = $this->check($site, [$this->page('/', 'desktop', ['score' => 99, 'lcp' => 900, 'tbt' => 0, 'cls' => 0], [])],
            $this->gate([['rule' => 'label', 'impact' => 'critical', 'path' => '/', 'help' => 'Form elements must have labels', 'criteria' => ['4.1.2'], 'elements' => 2, 'selector' => '']], warn: true));

        $md = CheckReport::markdown($site, $task);
        $this->assertStringContainsString('### ✅ PerfWatch staging check passed', $md);
        $task->update(['release' => str_repeat('a1b2', 10)]);
        $this->assertStringContainsString('passed for `a1b2a1b2a1b2`', CheckReport::markdown($site, $task), 'a commit SHA is shortened');
        $this->assertStringContainsString('| `/` | desktop | 99 | 900 ms | 0 ms | 0.00 | ✅ |', $md, 'no production runs: no change shown');
        $this->assertStringContainsString('(reported only: this check doesn’t fail on it)', $md);
        $this->assertStringNotContainsString('**Problems**', $md);

        $xml = simplexml_load_string(CheckReport::junit($site, $task));
        $this->assertSame('0', (string) $xml['failures']);
        $this->assertStringContainsString('2 elements', (string) $xml->xpath('//testcase[@classname="perfwatch.accessibility"]')[0]->{'system-out'});
    }

    public function test_running_unfinished_and_long_checks(): void
    {
        $site = $this->site();
        $running = $this->check($site, [], status: 'running', expected: 4);
        $this->assertStringContainsString('### ⏳ PerfWatch staging check running', CheckReport::markdown($site, $running));
        $this->assertSame('1', (string) simplexml_load_string(CheckReport::junit($site, $running))['failures']);

        $partial = $this->check($site, [$this->page('/', 'mobile', ['score' => 90], [])], status: 'timed_out', expected: 3);
        $xml = simplexml_load_string(CheckReport::junit($site, $partial));
        $this->assertSame('2 of 3 pages didn’t finish', (string) $xml->xpath('//testcase[@classname="perfwatch.lab"]')[0]->failure['message']);

        $pages = [];
        for ($i = 0; $i < 45; $i++) {
            $pages[] = $this->page("/p/$i|x`y", 'mobile', ['score' => 90, 'lcp' => 2000, 'tbt' => 100, 'cls' => 0], [], ["Problem <b>$i</b>\nsecond line"]);
        }
        $md = CheckReport::markdown($site, $this->check($site, $pages));
        $this->assertStringContainsString('…and 15 more pages, see the [report]', $md);
        $this->assertStringContainsString("`/p/0\\|x'y`", $md, 'pipes and backticks can\'t break the table');
        $this->assertStringContainsString('Problem &lt;b&gt;0&lt;/b&gt; second line', $md);
        $this->assertLessThan(CheckReport::MAX_BYTES, strlen($md));
    }

    public function test_the_ci_script_is_served_without_signing_in(): void
    {
        $res = $this->get('/ci/perfwatch.sh')->assertOk();
        $this->assertStringStartsWith('text/x-shellscript', $res->headers->get('Content-Type'));
        $this->assertStringStartsWith('#!/bin/sh', file_get_contents($res->baseResponse->getFile()->getPathname()));
    }
}
