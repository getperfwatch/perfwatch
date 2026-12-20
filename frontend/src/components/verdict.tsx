import { useState } from "react";
import { router } from "@inertiajs/react";
import { Check } from "lucide-react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { LABELS, int, value } from "@/lib/fmt";
import type { Metric, Row } from "@/lib/types";
import { cn } from "@/lib/utils";

export type VerdictWord = "worse" | "better" | "same" | "collecting";

export type MetricReview = {
  verdict: VerdictWord;
  before: number | null;
  after: number | null;
  n_before: number;
  n_after: number;
  good_before: number | null;
  good_after: number | null;
  change: number | null;
};

export type Flag = {
  type: string;
  metric: Metric;
  verdict: "worse" | "better";
  change: number;
  before: number | null;
  after: number | null;
};

export type Review = {
  verdict: VerdictWord;
  metrics: Record<string, MetricReview>;
  flags: Flag[];
  before: Row;
  after: Row;
  window: { before_h: number; after_h: number };
  closed: boolean;
  /** Page views from the comparison window have been deleted (90-day clean-up), so there's no verdict. */
  partial: boolean;
  /** JavaScript errors either side; shown next to the verdict, never part of it. */
  errors: {
    before: { views: number; js_views: number; share: number | null };
    after: { views: number; js_views: number; share: number | null };
    new: { fingerprint: string; kind: string; message: string; source: string; views: number }[];
  } | null;
};

export type Reviewed = { at: string; by: string | null; note: string | null } | null;

/** Shape and word as well as colour, so the verdict reads without colour. */
const STYLE: Record<VerdictWord, { mark: string; word: string; cls: string }> = {
  worse: { mark: "▲", word: "Worse", cls: "border-poor/50 bg-poor/10 text-poor" },
  better: { mark: "▼", word: "Better", cls: "border-good/50 bg-good/10 text-good" },
  same: { mark: "=", word: "No clear change", cls: "border-border text-muted-foreground" },
  collecting: { mark: "◌", word: "Collecting", cls: "border-dashed border-muted-foreground/50 text-muted-foreground" },
};

export function VerdictBadge({ verdict, className }: { verdict: VerdictWord; className?: string }) {
  const s = STYLE[verdict];
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        s.cls,
        className,
      )}
    >
      <span aria-hidden>{s.mark}</span>
      {s.word}
    </span>
  );
}

/** Shown instead of a verdict when page views it needs have been deleted. */
export function NotComparable() {
  return (
    <span className="inline-flex items-center rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap text-muted-foreground">
      Can’t be compared
    </span>
  );
}

/** "LCP 2.10 s → 2.60 s ▲ +24%" for one metric. */
export function MetricChange({
  m,
  r,
  minSamples,
  compact,
}: {
  m: string;
  r: MetricReview;
  minSamples: number;
  compact?: boolean;
}) {
  const s = STYLE[r.verdict];
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-1.5 text-sm whitespace-nowrap tabular-nums">
      {!compact && <span className="font-medium">{LABELS[m as Metric]}</span>}
      <span className="text-muted-foreground">
        {value(m, r.before)} → {value(m, r.after)}
      </span>
      {r.verdict === "collecting" ? (
        <span className="text-xs text-muted-foreground" title={`Needs ${minSamples} measurements each side`}>
          {int(Math.min(r.n_before, r.n_after))}/{minSamples}
        </span>
      ) : (
        <span
          className={cn(
            "text-xs font-medium",
            r.verdict === "same" ? "text-muted-foreground" : s.cls.split(" ").find((c) => c.startsWith("text-")),
          )}
        >
          {s.mark} {r.change !== null && r.change > 0 ? "+" : ""}
          {r.change}%
        </span>
      )}
    </span>
  );
}

export function windowText(w: Review["window"], closed: boolean) {
  const d = (h: number) => (h >= 48 ? `${+(h / 24).toFixed(1)} days` : `${Math.round(h)} hours`);
  return `${d(w.before_h)} before → ${d(w.after_h)} after${closed ? "" : " so far"}`;
}

/** Mark reviewed (with an optional note), or put it back in the queue. */
export function ReviewButton({
  url,
  reviewed,
  release,
  size = "sm",
}: {
  url: string;
  reviewed: Reviewed;
  release: string;
  size?: "sm" | "default";
}) {
  const [note, setNote] = useState("");
  const [open, setOpen] = useState(false);
  if (reviewed) {
    return (
      <Button type="button" variant="ghost" size={size} onClick={() => router.delete(url, { preserveScroll: true })}>
        Reopen
      </Button>
    );
  }
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="outline" size={size}>
          <Check /> Mark reviewed
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Mark “{release}” as reviewed?</AlertDialogTitle>
          <AlertDialogDescription>
            It leaves the review queue. Add a note so others know what you found.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <div className="grid gap-1.5">
          <Label htmlFor="review-note">Note (optional)</Label>
          <Textarea
            id="review-note"
            rows={3}
            maxLength={255}
            placeholder="LCP dip is the new hero image; fix going out in 2.4"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>
        <AlertDialogFooter>
          <AlertDialogCancel>Cancel</AlertDialogCancel>
          {/* Not AlertDialogAction: that one is styled for deleting. */}
          <Button
            type="button"
            onClick={() => {
              setOpen(false);
              router.put(url, { note }, { preserveScroll: true, onSuccess: () => setNote("") });
            }}
          >
            Mark reviewed
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function ReviewedLine({ reviewed }: { reviewed: Reviewed }) {
  if (!reviewed) return null;
  return (
    <div className="text-xs text-muted-foreground">
      <Check className="mr-0.5 inline size-3" aria-hidden /> Reviewed {reviewed.at}
      {reviewed.by ? ` by ${reviewed.by}` : ""}
      {reviewed.note ? `: “${reviewed.note}”` : ""}
    </div>
  );
}

export const REVIEW_HINT = (hours: number, min: number) =>
  `Each marker compares up to ${hours / 24} days before with up to ${hours / 24} days after, stopping at the markers either side. A metric is called worse or better only when its p75 moved 5% or more and the share of good visits changed by more than chance would explain (about 99% confidence); it needs ${min} measurements each side first. Page types need a 10% move and a stricter test, because many are checked at once.`;
