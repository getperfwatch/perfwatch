import { useEffect } from "react";
import { router } from "@inertiajs/react";
import { Check, Loader2, X } from "lucide-react";
import { SHAPE, TEXT } from "@/components/rating";
import { int, maybe, num, value } from "@/lib/fmt";
import type { Rating } from "@/lib/types";
import { cn } from "@/lib/utils";

/** Labels and formatting for lab metrics, including the ones field data doesn't have. */
export const LAB_LABELS: Record<string, string> = {
  score: "Score",
  lcp: "LCP",
  fcp: "FCP",
  tbt: "TBT",
  cls: "CLS",
  inp: "INP",
  ttfb: "TTFB",
  speed_index: "Speed Index",
  page_bytes: "Page weight",
  requests: "Requests",
};

/** Lower is better for all but the score. */
export const higherIsBetter = (m: string) => m === "score";

export function labValue(m: string, v: unknown): string {
  const n = maybe(v);
  if (n === null) return "–";
  if (m === "score") return String(Math.round(n));
  if (m === "requests") return int(n);
  if (m === "page_bytes") return n >= 1048576 ? `${(n / 1048576).toFixed(2)} MB` : `${int(n / 1024)} KB`;
  if (m === "speed_index") return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${int(n)} ms`;
  return value(m, n);
}

/** A signed difference, "−320 ms" or "+4". */
export function labDiff(m: string, d: number | null): string {
  if (d === null) return "–";
  const sign = d > 0 ? "+" : d < 0 ? "−" : "±";
  if (m === "cls") return `${sign}${Math.abs(d).toFixed(3)}`;
  return `${sign}${labValue(m, Math.abs(d))}`;
}

export const scoreRating = (s: unknown): Rating => {
  const n = maybe(s);
  return n === null ? "none" : n >= 90 ? "good" : n >= 50 ? "ni" : "poor";
};

export function ScoreBadge({ v, className }: { v: unknown; className?: string }) {
  const r = scoreRating(v);
  return (
    <span className={cn("inline-flex items-baseline gap-0.5 font-semibold tabular-nums", TEXT[r], className)}>
      {maybe(v) === null ? "–" : Math.round(num(v))}
      <span className="text-[0.7em]" aria-hidden>
        {SHAPE[r]}
      </span>
    </span>
  );
}

export type Status = "running" | "done" | "timed_out";

/** Running, passed or failed, as a small pill. */
export function StatusPill({
  status,
  verdict,
  className,
}: {
  status: Status | string;
  verdict?: string | null;
  className?: string;
}) {
  const running = status === "running";
  const failed = verdict === "failed" || status === "timed_out";
  const passed = verdict === "passed" || (status === "done" && !verdict);
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        running
          ? "text-muted-foreground"
          : failed
            ? "border-poor/40 bg-poor/10 text-poor"
            : passed
              ? "border-good/40 bg-good/10 text-good"
              : "text-muted-foreground",
        className,
      )}
    >
      {running ? (
        <Loader2 className="size-3 animate-spin" aria-hidden />
      ) : failed ? (
        <X className="size-3" aria-hidden />
      ) : (
        <Check className="size-3" aria-hidden />
      )}
      {running
        ? "Running"
        : verdict === "failed"
          ? "Failed"
          : verdict === "passed"
            ? "Passed"
            : status === "timed_out"
              ? "Didn’t finish"
              : "Done"}
    </span>
  );
}

/** Reload the page's data every few seconds while something is running. */
export function usePollWhile(running: boolean, ms = 8000) {
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => router.reload(), ms);
    return () => clearInterval(t);
  }, [running, ms]);
}

export type BudgetCheck = {
  metric: string;
  label: string;
  limit: number;
  value: number | null;
  pass: boolean | null;
  text: string;
};

/** Pass/fail chips for a run's lab budgets. */
export function BudgetChips({ checks }: { checks: BudgetCheck[] }) {
  if (!checks.length) return null;
  const failed = checks.filter((c) => c.pass === false).length;
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className="font-medium">
        {failed ? `${failed} of ${checks.length} budgets missed` : `All ${checks.length} budgets met`}
      </span>
      {checks.map((c) => (
        <span
          key={c.metric}
          className={cn(
            "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs tabular-nums",
            c.pass === false
              ? "border-poor/40 bg-poor/10 text-poor"
              : c.pass
                ? "border-good/40 bg-good/10 text-good"
                : "text-muted-foreground",
          )}
        >
          {c.pass === false ? (
            <X className="size-3" aria-label="Missed" />
          ) : c.pass ? (
            <Check className="size-3" aria-label="Met" />
          ) : null}
          {c.text}
        </span>
      ))}
    </div>
  );
}
