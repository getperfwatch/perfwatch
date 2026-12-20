<?php

namespace App\Support;

use App\Models\Deploy;
use App\Models\Site;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Cache;

/**
 * Release markers with their before/after verdicts, for the releases pages
 * and the MCP server. The statistics themselves live in ReleaseReview.
 */
class ReleaseReviews
{
    /** How many of the newest markers get a verdict on the list; older ones are worked out when opened. */
    public const REVIEWED_ON_LIST = 25;

    /**
     * Markers in the last 90 days, oldest first, each as ['deploy' => Deploy,
     * 'review' => verdict without the page types, or null for older ones].
     */
    public static function list(Site $site, Metrics $m, Filters $f, int $reviewed = self::REVIEWED_ON_LIST): array
    {
        $markers = $site->deploys()->with(['user:id,name', 'reviewer:id,name'])->where('deployed_at', '>=', now()->subDays(90))->orderBy('deployed_at')->get();
        $out = [];
        foreach ($markers as $i => $d) {
            $review = null;
            if (count($markers) - $i <= $reviewed) {
                $review = self::verdict($m, $f, $d, $markers->get($i - 1)?->deployed_at?->getTimestamp(), $markers->get($i + 1)?->deployed_at?->getTimestamp());
                unset($review['types']);
            }
            $out[] = ['deploy' => $d, 'review' => $review];
        }

        return $out;
    }

    /**
     * One marker in full: the verdict, each page type's verdicts, and the
     * time span either side (UTC, for dashboard links).
     *
     * @return array{review: array, types: array, span: array{from: string, to: string}}
     */
    public static function detail(Site $site, Metrics $m, Filters $f, Deploy $deploy): array
    {
        $ts = fn ($v) => $v ? Carbon::parse($v)->getTimestamp() : null;
        $prev = $ts($site->deploys()->where('deployed_at', '<', $deploy->deployed_at)->max('deployed_at'));
        $next = $ts($site->deploys()->where('deployed_at', '>', $deploy->deployed_at)->min('deployed_at'));
        $review = self::verdict($m, $f, $deploy, $prev, $next);

        $w = $review['window'];
        $span = ['from' => gmdate('Y-m-d\TH:i', $w['start'] - $w['start'] % 3600), 'to' => gmdate('Y-m-d\TH:i', (int) ceil(max($w['end'], $w['at'] + 3600) / 3600) * 3600)];
        $types = [];
        foreach ($review['types'] as $type => $sides) {
            $types[] = ['type' => $type, 'before' => $sides['before'] ?? ['views' => 0], 'after' => $sides['after'] ?? ['views' => 0],
                'verdicts' => ReleaseReview::metrics($sides['before'] ?? [], $sides['after'] ?? [], ['lcp', 'inp', 'cls'], type: true)];
        }
        unset($review['types']);

        return ['review' => $review, 'types' => $types, 'span' => $span];
    }

    /**
     * The week before against the week after (bounded by the markers either
     * side), with verdicts. Cached briefly while data is still arriving and
     * for a day once the window has closed.
     */
    public static function verdict(Metrics $m, Filters $f, Deploy $d, ?int $prev, ?int $next): array
    {
        $at = $d->deployed_at->getTimestamp();
        $closed = $next !== null || time() - $at >= ReleaseReview::HOURS * 3600;
        // keptFrom is in the key: once the clean-up moves it, a cached verdict for a window now part-deleted must go.
        $key = 'perf:review:'.$d->id.':'.md5(json_encode([$at, $prev, $next, $f->active, $f->keptFrom, ReleaseReview::HOURS, ReleaseReview::Z, ReleaseReview::TYPE_Z, 'errors-v3']));

        return Cache::remember($key, $closed ? 86400 : 600, function () use ($m, $at, $prev, $next, $closed) {
            $total = $m->markerCompare($at, $prev, $next, ReleaseReview::HOURS);
            $types = $m->markerCompare($at, $prev, $next, ReleaseReview::HOURS, byType: true)['types'];
            // A window that starts before the clean-up's cut-off has lost page views (the before side, and the
            // after side too when the release is older than the cut-off): no verdict, rather than a wrong one.
            $partial = ! $m->kept($total['window']['start']);
            if ($partial) {
                $total['before'] = ['views' => 0];
                $total['after'] = ['views' => 0];
                $types = [];
            }
            $metrics = ReleaseReview::metrics($total['before'], $total['after']);
            $flags = ReleaseReview::typeFlags($types);

            return [
                'verdict' => ReleaseReview::overall($metrics, $flags),
                'metrics' => $metrics,
                'flags' => $flags,
                'before' => $total['before'],
                'after' => $total['after'],
                'window' => $total['window'],
                'closed' => $closed,
                'partial' => $partial,
                'types' => $types,
                // Shown alongside the verdict, not part of it.
                'errors' => $partial ? null : $m->markerErrors($total['window']['start'], $at, $total['window']['end']),
            ];
        });
    }
}
