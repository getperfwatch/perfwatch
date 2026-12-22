<?php

namespace App\Support;

use App\Models\Site;

/**
 * How figures leave PerfWatch, for AI assistants (MCP) and the API alike: rounding, units in
 * field names, ratings, dashboard links, and clipping text that comes from visitors' pages.
 */
trait ShapesFigures
{
    /** Longest untrusted string returned. */
    protected const CLIP = 200;

    /** Tool argument => dashboard query key. */
    protected const FILTERS = [
        'device' => 'device', 'page_type' => 'type', 'browser' => 'browser', 'country' => 'country',
        'connection' => 'conn', 'navigation' => 'nav', 'release' => 'release', 'page' => 'path',
    ];

    protected static function metrics(Site $site, Filters $f): Metrics
    {
        return new Metrics(ClickHouse::make(), $site, $f);
    }

    /** The filters in effect, for the answer. */
    protected static function scope(Filters $f): array
    {
        $flip = array_flip(self::FILTERS);
        $active = [];
        foreach ($f->active as $key => $v) {
            $active[$flip[$key] ?? $key] = self::clip($v);
        }

        return ['period' => $f->rangeLabel(), 'range' => $f->range] + ($active ? ['filters' => $active] : []);
    }

    /** Untrusted text from a visitor's page or an error, shortened, without control characters, keys or logins. */
    protected static function clip(mixed $s, int $max = self::CLIP): ?string
    {
        if ($s === null) {
            return null;
        }
        $s = preg_replace('/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/u', '', (string) $s) ?? '';
        // A stored error can quote the address that failed, with a Google key or a login in it.
        $s = preg_replace(['~([?&]key=)[^&\s"\']+~i', '~AIza[\w-]{20,}~', '~(https?://)[^/\s@"\']+@~i'], ['$1…', '…', '$1'], $s) ?? '';

        return mb_strlen($s) > $max ? mb_substr($s, 0, $max - 1).'…' : $s;
    }

    /** Field name with its unit: lcp_p75_ms, cls_p75. */
    protected static function key(string $metric, string $suffix = 'p75'): string
    {
        return $metric === 'cls' ? "{$metric}_{$suffix}" : "{$metric}_{$suffix}_ms";
    }

    /** A metric value rounded for its unit: whole ms, CLS to 3 places. */
    protected static function num(string $metric, mixed $v): int|float|null
    {
        if ($v === null || $v === '' || (is_float($v) && is_nan($v))) {
            return null;
        }

        return $metric === 'cls' ? round((float) $v, 3) : (int) round((float) $v);
    }

    protected static function int(mixed $v): ?int
    {
        return $v === null || $v === '' ? null : (int) round((float) $v);
    }

    protected static function pct(mixed $part, mixed $whole): ?float
    {
        return (float) $whole > 0 ? round(100 * (float) $part / (float) $whole, 1) : null;
    }

    /**
     * One metric from a row with p75 and rating counts ({m}, {m}_n, {m}_good,
     * {m}_poor): p75 with its unit, rating, good/poor share and sample count.
     */
    protected static function metric(string $m, array $row, ?array $before = null): array
    {
        $n = (int) ($row[$m.'_n'] ?? 0);
        $p75 = $n ? self::num($m, $row[$m] ?? null) : null;
        $out = [self::key($m) => $p75, 'rating' => $p75 === null ? 'no_data' : self::rating($m, $p75), 'samples' => $n];
        if (array_key_exists($m.'_good', $row)) {
            $out['good_pct'] = self::pct($row[$m.'_good'] ?? 0, $n);
            $out['poor_pct'] = self::pct($row[$m.'_poor'] ?? 0, $n);
        }
        if ($before !== null) {
            $d = Fmt::delta($row, $before, $m);
            $out['change_pct'] = $d === null ? null : round($d, 1);
            $out[self::key($m, 'previous_p75')] = (int) ($before[$m.'_n'] ?? 0) ? self::num($m, $before[$m] ?? null) : null;
        }

        return $out;
    }

    /** good | needs_improvement | poor | no_data */
    protected static function rating(string $m, mixed $v): string
    {
        return self::word(Fmt::rating($m, $v));
    }

    /** The dashboard's short rating, spelled out. */
    protected static function word(?string $rating): string
    {
        return match ($rating) {
            'good' => 'good', 'ni' => 'needs_improvement', 'poor' => 'poor', default => 'no_data',
        };
    }

    /** Passed, failed or not enough data, the way the overview decides it: LCP, INP and CLS all good at p75. */
    protected static function assessment(array $summary): string
    {
        $ratings = [];
        foreach (Metrics::CORE as $m) {
            $ratings[] = (int) ($summary[$m.'_n'] ?? 0) ? Fmt::rating($m, $summary[$m] ?? null) : 'none';
        }
        if (in_array('none', $ratings, true)) {
            return 'not_enough_data';
        }

        return count(array_filter($ratings, fn ($r) => $r === 'good')) === count($ratings) ? 'passed' : 'failed';
    }

    /** An absolute dashboard link keeping the filters. */
    protected static function link(Filters $f, string $route, array $params, array $changes = []): string
    {
        return $f->url($route, $params, $changes);
    }

    /** A ClickHouse time ("2026-12-20 19:07" with or without seconds, in UTC) as ISO 8601. */
    protected static function iso(mixed $t): string
    {
        $t = str_replace(' ', 'T', (string) $t);

        return $t.(strlen($t) === 16 ? ':00Z' : 'Z');
    }

    protected static function bytesKb(mixed $b): ?int
    {
        return $b === null || $b === '' ? null : (int) round((float) $b / 1024);
    }
}
