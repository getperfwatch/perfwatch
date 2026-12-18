import { RatingPill } from "@/components/rating";
import { delta, num, rating, value, type Thresholds } from "@/lib/fmt";
import type { Row } from "@/lib/types";
import { cn } from "@/lib/utils";

/** p75 before → after for one metric, with the change when both sides have enough views. */
export function Change({
  m,
  before,
  after,
  thresholds,
}: {
  m: string;
  before: Row;
  after: Row;
  thresholds: Thresholds;
}) {
  if (!num(before[`${m}_n`]) || !num(after[`${m}_n`])) return <span className="text-muted-foreground">–</span>;
  const d = delta(after, before, m);
  return (
    <span className="inline-flex flex-wrap items-center gap-1.5 whitespace-nowrap">
      <RatingPill rating={rating(thresholds, m, before[m])}>{value(m, before[m])}</RatingPill>
      <span className="text-muted-foreground" aria-label="to">
        →
      </span>
      <RatingPill rating={rating(thresholds, m, after[m])}>{value(m, after[m])}</RatingPill>
      {d === null ? (
        <span
          className="text-xs text-muted-foreground"
          title="Under 30 views on one side, so the change isn't reliable"
        >
          few views
        </span>
      ) : Math.abs(d) < 5 ? (
        <span className="text-xs text-muted-foreground">≈ same</span>
      ) : (
        <span className={cn("text-xs font-medium", d > 0 ? "text-poor" : "text-good")}>
          {d > 0 ? "▲" : "▼"} {Math.round(Math.abs(d))}% {d > 0 ? "worse" : "better"}
        </span>
      )}
    </span>
  );
}

export const CHANGE_HINT =
  '▲ worse and ▼ better are changes in p75 of 5% or more. "Few views" means one side has under 30, too few to trust.';
