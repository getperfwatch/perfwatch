<?php

namespace App\Support\A11y;

use App\Models\LabTask;
use App\Models\Site;
use App\Support\ClickHouse;

/**
 * A draft accessibility statement and a conformance report from a scan and
 * the results checked by hand. The report follows the WCAG table of an
 * Accessibility Conformance Report (Supports, Partially Supports, Does Not
 * Support, Not Applicable, Not Evaluated); the statement follows the
 * sections UK public sector bodies publish. Both are drafts for a person to
 * check and complete, not legal advice.
 */
class Conformance
{
    public const LEVELS = [
        'supports' => 'Supports',
        'partial' => 'Partially Supports',
        'not' => 'Does Not Support',
        'na' => 'Not Applicable',
        'none' => 'Not Evaluated',
    ];

    /** Criteria only about video and audio: with none found by the scan, say so rather than "not on the pages". */
    private const MEDIA = ['1.2.1', '1.2.2', '1.2.3', '1.2.4', '1.2.5', '1.2.6', '1.2.7', '1.2.8', '1.2.9', '1.4.2', '1.4.7'];

    /** Criteria whose text checks only read English pages. */
    private const ENGLISH = ['1.3.3', '3.1.5'];

    /** Criteria made from comparing the pages of a scan. */
    private const CROSS = ['2.4.5', '2.4.8', '3.2.3', '3.2.4', '3.2.6'];

    /** Criteria the flashes recording covers, when a site turns it on. */
    private const FLASHES = ['2.3.1', '2.3.2'];

    /** Everything both documents need, at the site's target (or the one asked for). */
    public static function build(Site $site, LabTask $task, ClickHouse $ch, ?string $target = null): array
    {
        $target = isset(Registry::targets()[$target]) ? $target : Registry::siteTarget($site);
        $t = Registry::targets()[$target];
        $in = Scans::gradeInputs($task, $ch);
        $g = Scans::grades($site, $in)['wcag'][$target];
        $manual = ManualChecks::forSite($site->id, $task);
        $absent = ManualChecks::absent($site);
        $features = ManualChecks::features();
        $issues = Scans::issues($task, $ch, 2000);
        $byCriterion = [];
        foreach ($issues as $i) {
            if (in_array($i['status']['status'] ?? null, Statuses::NOT_GRADED, true)) {
                continue;
            }
            foreach ($i['criteria'] as $c) {
                $byCriterion[$c][$i['kind']][] = $i;
            }
        }

        $rows = [];
        foreach ($g['criteria'] as $c) {
            $m = ($manual[$c['id']] ?? null) && $manual[$c['id']]['applies'] ? $manual[$c['id']] : null;
            $fails = $byCriterion[$c['id']]['fail'] ?? [];
            $reviews = $byCriterion[$c['id']]['review'] ?? [];
            $hand = $m ? 'Checked by hand'.($m['by'] ? " by {$m['by']}" : '')." on {$m['at']}".($m['tools'] ? " ({$m['tools']})" : '').($m['note'] ? ": {$m['note']}" : '.') : null;
            [$level, $remarks] = match ($c['status']) {
                'pass' => ['supports', $hand ?? (in_array($c['id'], self::CROSS, true)
                    ? "Automated checks compared the {$in['pages']} ".($in['pages'] === 1 ? 'page' : 'pages').' scanned and found no failures.'
                    : "Automated checks found no failures on {$in['pages']} ".($in['pages'] === 1 ? 'page.' : 'pages.'))],
                'fail' => [$c['byHand'] || $c['types'] >= max(1, $in['types']) ? 'not' : 'partial', self::failRemarks($fails, $hand, $c, $in['types'])],
                'na' => ['na', $hand ?? match (true) {
                    isset($absent[$c['id']]) => 'The site has no '.lcfirst($features[$absent[$c['id']]]['label']).'.',
                    isset($in['absent'][$c['id']]) => $in['absent'][$c['id']],
                    in_array($c['id'], self::MEDIA, true) => "No video or audio found on the {$in['pages']} ".($in['pages'] === 1 ? 'page' : 'pages').' scanned.',
                    default => 'Not on the pages scanned.',
                }],
                default => ['none', match (true) {
                    (bool) $reviews => 'The scan flagged '.count($reviews).' '.(count($reviews) === 1 ? 'issue' : 'issues').' for a person to check; not yet checked by hand.',
                    $c['looked'] ?? false => 'The scan looked for this and found nothing to flag; not yet checked by hand.',
                    in_array($c['id'], self::ENGLISH, true) && ($in['notEnglish'] ?? 0) > 0 => 'The scan only checks this on English pages, and the pages scanned aren’t in English; not yet checked by hand.',
                    in_array($c['id'], self::FLASHES, true) && ! $site->a11y_flashes => 'The scan looks for flashing only when “Look for flashing content” is on in the settings; not yet checked by hand.',
                    default => 'Automated checks can’t decide this; not yet checked by hand.',
                }],
            };
            $rows[] = ['id' => $c['id'], 'name' => $c['name'], 'level' => $c['level'], 'conformance' => $level, 'label' => self::LEVELS[$level], 'remarks' => $remarks,
                'problems' => array_values(array_unique(array_map(fn ($i) => $i['help'], $fails))), 'understanding' => ManualChecks::understanding($c['id'])];
        }
        $counts = array_count_values(array_column($rows, 'conformance')) + array_fill_keys(array_keys(self::LEVELS), 0);
        $compliance = match (true) {
            $counts['not'] + $counts['partial'] === 0 && $counts['none'] === 0 => 'fully',
            $counts['not'] + $counts['partial'] > count($rows) / 2 => 'not',
            default => 'partially',
        };
        $laws = array_values(array_filter(array_map(fn ($id) => Registry::law($id), Registry::siteLaws($site))));

        return [
            'site' => $site->name, 'origin' => $site->origin, 'target' => $target, 'standard' => $t['label'],
            'scanned' => $task->created_at->format('j F Y'), 'prepared' => now()->format('j F Y'),
            'pages' => $in['pages'], 'types' => $in['types'], 'axe' => $in['axe'],
            'byHand' => $g['coverage']['byHand'], 'grade' => $g['grade'], 'score' => $g['score'],
            'rows' => $rows, 'counts' => $counts, 'compliance' => $compliance,
            'laws' => array_map(fn ($l) => ['id' => $l['id'], 'name' => $l['name'], 'short' => $l['short'] ?? $l['name']], $laws),
            'uk' => (bool) array_intersect(array_column($laws, 'id'), ['psbar', 'equality-act']),
            'psbar' => in_array('psbar', array_column($laws, 'id'), true),
        ];
    }

    private static function failRemarks(array $fails, ?string $hand, array $c, int $types): string
    {
        $parts = array_map(fn ($i) => $i['byHand'] ?? null ? $i['summary'] : "{$i['help']} ({$i['pages']} ".($i['pages'] === 1 ? 'page' : 'pages').')',
            array_slice($fails, 0, 3));
        $more = count($fails) > 3 ? ' And '.(count($fails) - 3).' more.' : '';
        $where = ! $c['byHand'] && $c['types'] < max(1, $types) ? " On {$c['types']} of $types page types." : '';

        return trim(($parts ? implode('; ', $parts).'.' : 'Fails.').$more.$where.($hand && ! ($fails[0]['byHand'] ?? null) ? ' '.$hand : ''));
    }

    /** The accessibility statement, as Markdown: easy to edit, and turned into HTML for viewing. */
    public static function statement(array $d): string
    {
        $failing = array_filter($d['rows'], fn ($r) => in_array($r['conformance'], ['not', 'partial'], true));
        $unchecked = array_filter($d['rows'], fn ($r) => $r['conformance'] === 'none');
        $laws = $d['laws'] ? implode(', ', array_column($d['laws'], 'name')) : $d['standard'];
        $word = ['fully' => 'fully compliant', 'partially' => 'partially compliant', 'not' => 'not compliant'][$d['compliance']];
        // Text from the scan or people is escaped, so it can't add links or formatting; HTML is escaped when rendered.
        $e = fn ($s) => str_replace(['\\', '*', '_', '`', '[', ']'], ['\\\\', '\\*', '\\_', '\\`', '\\[', '\\]'], (string) $s);

        $md = "# Accessibility statement for {$e($d['site'])}\n\n";
        $md .= "This accessibility statement applies to {$e($d['origin'])}.\n\n";
        $md .= "This website is run by [organisation name]. We want as many people as possible to be able to use it. For example, you should be able to:\n\n"
            ."- change colours, contrast levels and fonts using browser or device settings\n"
            ."- zoom in up to 400% without the text spilling off the screen\n"
            ."- navigate most of the website using a keyboard or speech recognition software\n"
            ."- listen to most of the website using a screen reader\n\n"
            ."We’ve also made the text as simple as possible to understand. [Remove anything above that isn’t true for this site.]\n\n";
        $md .= "## How accessible this website is\n\n";
        if ($failing) {
            $md .= "We know some parts of this website are not fully accessible:\n\n";
            foreach (array_slice($failing, 0, 12) as $r) {
                $md .= '- '.$e($r['problems'][0] ?? "{$r['name']} ({$r['id']}) is not met")."\n";
            }
            $md .= (count($failing) > 12 ? '- and '.(count($failing) - 12)." more, listed below\n" : '')."\n";
        } else {
            $md .= "We have not found any parts of this website that fail the standard".($unchecked ? ', but some requirements have not been checked yet (see below)' : '').".\n\n";
        }
        $md .= "## Feedback and contact information\n\n"
            ."If you need information on this website in a different format, such as accessible PDF, large print, easy read, audio recording or braille, contact us:\n\n"
            ."- email [email address]\n- call [phone number]\n\n"
            ."We’ll consider your request and get back to you in [number] days.\n\n";
        $md .= "## Reporting accessibility problems with this website\n\n"
            ."We’re always looking to improve the accessibility of this website. If you find any problems not listed on this page or think we’re not meeting accessibility requirements, contact [contact details].\n\n";
        if ($d['psbar']) {
            $md .= "## Enforcement procedure\n\n"
                ."The Equality and Human Rights Commission (EHRC) is responsible for enforcing the Public Sector Bodies (Websites and Mobile Applications) (No. 2) Accessibility Regulations 2018 (the ‘accessibility regulations’). If you’re not happy with how we respond to your complaint, contact the Equality Advisory and Support Service (EASS). [In Northern Ireland, the Equality Commission for Northern Ireland (ECNI).]\n\n";
        }
        $md .= "## Technical information about this website’s accessibility\n\n"
            ."[Organisation name] is committed to making its website accessible, in accordance with $laws.\n\n";
        $md .= "### Compliance status\n\n"
            ."This website is $word with the {$d['standard']} standard".($d['compliance'] === 'fully' ? '.' : ', due to the '.($failing ? 'non-compliances' : 'requirements not yet checked').' listed below.')."\n\n";
        if ($failing) {
            $md .= "## Non-accessible content\n\nThe content listed below is non-accessible for the following reasons.\n\n";
            $md .= "### Non-compliance with the accessibility regulations\n\n";
            foreach ($failing as $r) {
                $md .= $e($r['remarks'])." This fails WCAG {$r['id']} {$e($r['name'])} (level {$r['level']}).\n\n";
            }
            $md .= "[Say when you plan to fix each problem.]\n\n";
        }
        if ($unchecked) {
            $md .= "### Requirements not yet checked\n\nThese need a person to check and haven’t been checked yet:\n\n";
            foreach ($unchecked as $r) {
                $md .= "- {$r['id']} {$e($r['name'])}\n";
            }
            $md .= "\n";
        }
        $md .= "### Disproportionate burden\n\n[If you’re claiming disproportionate burden for anything, say what and why. Otherwise remove this section.]\n\n";
        $md .= "### Content that’s not within the scope of the accessibility regulations\n\n[For example PDFs published before 23 September 2018, live video, maps and third-party content you don’t control. Remove this section if it doesn’t apply.]\n\n";
        $md .= "## What we’re doing to improve accessibility\n\n[Describe your plan and when you’ll fix the problems above.]\n\n";
        $md .= "## Preparation of this accessibility statement\n\n"
            ."This statement was prepared on {$d['prepared']}.\n\n"
            ."This website was last tested on {$d['scanned']}. The test was carried out by [organisation name] using PerfWatch: automated checks (axe-core {$d['axe']} and further browser checks) of {$d['pages']} ".($d['pages'] === 1 ? 'page' : 'pages')." across {$d['types']} ".($d['types'] === 1 ? 'page type' : 'page types').", each at desktop and mobile widths"
            .($d['byHand'] ? ", and checks by hand of {$d['byHand']} ".($d['byHand'] === 1 ? 'requirement' : 'requirements') : '').".\n\n"
            ."[Say how you chose the pages to test.]\n";

        return $md;
    }
}
