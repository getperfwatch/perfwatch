<?php

namespace App\Support\A11y;

/**
 * The accessibility grade: a pure function of the scan results, the criteria
 * being checked and the weights, so old scans can be regraded. Scored per
 * WCAG success criterion, not per element: a thousand copies of one bug
 * don't outweigh ten different real failures.
 *
 * A grade only says what automated checks found. It is never a statement of
 * conformance, and is always shown with its coverage.
 */
class Grade
{
    /** Bump when the weights or the formula change; every result records it. */
    public const VERSION = '2026-11-25.1';

    public const IMPACT = ['critical' => 10, 'serious' => 6, 'moderate' => 3, 'minor' => 1];

    public const JOURNEY = 1.5;

    /** The page type recorded for a failure found by hand. */
    public const BY_HAND = 'Checked by hand';

    private const STATUS_ORDER = ['fail' => 4, 'review' => 3, 'pass' => 2, 'na' => 1];

    /**
     * @param  list<string>  $criteria  the criteria to grade against, e.g. Registry::criteriaFor('2.2', 'AA')
     * @param  array<string, list<string>>  $outcomes  criterion → the rule outcomes seen for it (fail, review, pass, na,
     *                                                looked: a hint the scan ran that found nothing, which decides nothing, and
     *                                                absent: the scan counted none of what it's about on any page, so not on these pages)
     * @param  array<string, array{impact: string, types: list<string>, elements: int}>  $failures  criterion → its failing elements
     * @param  int  $typesScanned  page types scanned without an error
     * @param  list<string>  $journeyTypes  page types on a key journey (failures there weigh more)
     * @param  array<string, array{result: string, impact: ?string}>  $manual  criterion → a person's result (ManualChecks::forTask)
     */
    public static function compute(array $criteria, array $outcomes, array $failures, int $typesScanned, array $journeyTypes = [], array $manual = []): array
    {
        $names = Registry::criteria();
        $rows = [];
        $penalty = 0.0;
        $critical = $serious = $criticalOnJourney = false;
        $counts = ['fail' => 0, 'review' => 0, 'pass' => 0, 'na' => 0, 'untested' => 0];
        $auto = $byHand = 0;

        // A person's result counts only where automation found no failure: a fail found by hand
        // counts as site-wide (we don't know which pages), and a pass or "not here" settles a
        // criterion the scan couldn't decide.
        $applied = [];
        foreach ($manual as $c => $m) {
            if (isset($failures[$c])) {
                continue;
            }
            $applied[$c] = $m['result'];
            if ($m['result'] === 'fail') {
                $failures[$c] = ['impact' => $m['impact'] ?: 'serious', 'types' => [self::BY_HAND], 'elements' => 0];
            }
        }

        $scanned = $outcomes;
        // A failure of AA contrast is a failure of AAA contrast too, and so on (failedBy in wcag.json).
        foreach ($criteria as $c) {
            foreach ($names[$c]['failedBy'] ?? [] as $lower) {
                if (isset($failures[$lower])) {
                    $failures[$c] = self::merge($failures[$c] ?? null, $failures[$lower]);
                    $outcomes[$c][] = 'fail';
                }
            }
        }

        foreach ($criteria as $c) {
            $seen = $outcomes[$c] ?? [];
            $status = 'untested';
            foreach ($seen as $o) {
                if (isset(self::STATUS_ORDER[$o]) && ($status === 'untested' || self::STATUS_ORDER[$o] > self::STATUS_ORDER[$status])) {
                    $status = $o;
                }
            }
            $f = $failures[$c] ?? null;
            // "looked" alone isn't automated coverage: the scan searched and found nothing, a person still decides.
            $decided = array_diff($scanned[$c] ?? [], ['looked']);
            ($decided || ($f && array_diff($f['types'], [self::BY_HAND]))) && $auto++;
            $hand = $applied[$c] ?? null;
            // The scan counted none of what the criterion is about on any page: not on these pages, never a pass.
            $absent = $status === 'untested' && in_array('absent', $seen, true);
            if ($f) {
                $status = 'fail';
            } elseif ($hand) {
                $status = $hand;
            } elseif ($absent) {
                $status = 'na';
            }
            if ($hand && ($f === null || $hand === 'fail')) {
                $byHand++;
            } else {
                $hand = null;
            }
            $p = 0.0;
            if ($status === 'fail' && $f) {
                $impact = self::IMPACT[$f['impact']] ?? 1;
                $types = array_values(array_unique($f['types']));
                $breadth = in_array(self::BY_HAND, $types, true) ? 1.0 : 0.5 + 0.5 * min(1, count($types) / max(1, $typesScanned));
                $journey = array_intersect($types, $journeyTypes) ? self::JOURNEY : 1.0;
                $p = $impact * $breadth * $journey;
                $critical = $critical || $f['impact'] === 'critical';
                $serious = $serious || $f['impact'] === 'serious';
                $criticalOnJourney = $criticalOnJourney || ($f['impact'] === 'critical' && $journey > 1);
            }
            $penalty += $p;
            $counts[$status]++;
            $rows[] = [
                'id' => $c, 'name' => $names[$c]['name'] ?? $c, 'level' => $names[$c]['level'] ?? '',
                'status' => $status, 'impact' => $f['impact'] ?? null, 'elements' => (int) ($f['elements'] ?? 0),
                'types' => count($f['types'] ?? []), 'penalty' => round($p, 2), 'byHand' => $hand !== null,
                'looked' => $status === 'untested' && in_array('looked', $seen, true),
                'absent' => $absent && ! $f && ! $hand,
            ];
        }

        $score = round(max(0, 100 - $penalty), 1);

        return [
            'score' => $score,
            'grade' => self::letter($score, $critical, $serious, $criticalOnJourney),
            'criteria' => $rows,
            'counts' => $counts,
            // tested: has a result at all; auto: the scan had rules for it; byHand: a person's result counts.
            'coverage' => ['tested' => count($criteria) - $counts['untested'], 'auto' => $auto, 'byHand' => $byHand, 'total' => count($criteria)],
            'version' => self::VERSION,
        ];
    }

    /**
     * The quickest way up: fix the failing criterion that costs the most
     * points, regrade, and repeat, until the grade is an A or nothing fails.
     * Each step says what to fix and the score and grade after it. Fixing a
     * criterion others are failed by (1.4.3 for 1.4.6) fixes those too.
     *
     * @return list<array{ids: list<string>, name: string, impact: ?string, score: float, grade: string, gain: float}>
     */
    public static function path(array $criteria, array $outcomes, array $failures, int $typesScanned, array $manual = [], int $max = 8): array
    {
        $names = Registry::criteria();
        $g = self::compute($criteria, $outcomes, $failures, $typesScanned, manual: $manual);
        $steps = [];
        while (count($steps) < $max && $g['grade'] !== 'A' && $g['counts']['fail'] > 0) {
            $worst = collect($g['criteria'])->where('status', 'fail')->sortByDesc('penalty')->first();
            // The criterion and whatever it's failed by, as far down as that goes.
            $ids = [$worst['id']];
            for ($n = 0; $n < count($ids); $n++) {
                foreach ($names[$ids[$n]]['failedBy'] ?? [] as $lower) {
                    if ((isset($failures[$lower]) || ($manual[$lower]['result'] ?? null) === 'fail') && ! in_array($lower, $ids, true)) {
                        $ids[] = $lower;
                    }
                }
            }
            foreach ($ids as $id) {
                unset($failures[$id]);
                if (($manual[$id]['result'] ?? null) === 'fail') {
                    unset($manual[$id]);
                }
                $outcomes[$id] = array_values(array_diff($outcomes[$id] ?? [], ['fail'])) ?: ['pass'];
            }
            $before = $g['score'];
            $g = self::compute($criteria, $outcomes, $failures, $typesScanned, manual: $manual);
            $steps[] = ['ids' => $ids, 'name' => $worst['name'], 'impact' => $worst['impact'], 'score' => $g['score'], 'grade' => $g['grade'], 'gain' => round($g['score'] - $before, 1)];
        }

        return $steps;
    }

    private static function merge(?array $a, array $b): array
    {
        if (! $a) {
            return $b;
        }
        $rank = fn ($i) => self::IMPACT[$i] ?? 0;

        return [
            'impact' => $rank($b['impact']) > $rank($a['impact']) ? $b['impact'] : $a['impact'],
            'types' => array_values(array_unique(array_merge($a['types'], $b['types']))),
            'elements' => $a['elements'] + $b['elements'],
        ];
    }

    public static function letter(float $score, bool $critical, bool $serious, bool $criticalOnJourney = false): string
    {
        return match (true) {
            $criticalOnJourney || $score < 50 => 'F',
            $score >= 90 && ! $critical && ! $serious => 'A',
            $score >= 80 && ! $critical => 'B',
            $score >= 65 => 'C',
            default => 'D',
        };
    }
}
