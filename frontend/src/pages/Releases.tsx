import { useForm } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { ConfirmAction, Empty, Field, Hint, Section } from "@/components/kit";
import { LinkRow, RowLink } from "@/components/tables";
import { AppLink } from "@/components/app-link";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  MetricChange,
  NotComparable,
  REVIEW_HINT,
  ReviewButton,
  ReviewedLine,
  VerdictBadge,
  windowText,
  type Review,
  type Reviewed,
  type VerdictWord,
} from "@/components/verdict";
import { LABELS } from "@/lib/fmt";
import type { ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

export type MarkerRow = {
  id: number;
  at: string;
  kind: string;
  release: string;
  note: string | null;
  user: string | null;
  reviewed: Reviewed;
  review: Review | null;
  href: string;
  reviewUrl: string | null;
  destroyUrl: string | null;
};

type Props = ShellProps & {
  markers: MarkerRow[];
  noteUrl: string | null;
  now: string;
  reviewHours: number;
  minSamples: number;
};

const ORDER: Record<VerdictWord, number> = { worse: 0, better: 1, same: 2, collecting: 3 };

export function KindTag({ kind }: { kind: string }) {
  const note = kind === "note";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[0.7rem] font-medium whitespace-nowrap",
        note
          ? "border border-dashed border-muted-foreground/60 text-muted-foreground"
          : "bg-foreground text-background",
      )}
    >
      {note ? "✎ note" : "release"}
    </span>
  );
}

export default function Releases(props: Props) {
  const { markers, noteUrl, routes, reviewHours, minSamples } = props;
  // Newest first within each verdict, worst verdicts on top.
  const queue = markers
    .filter((d) => d.review && !d.reviewed)
    .sort((a, b) => ORDER[a.review!.verdict] - ORDER[b.review!.verdict]);
  const reviewedCount = markers.filter((d) => d.reviewed).length;

  return (
    <AppShell
      shell={props}
      title="Releases & review"
      intro="What changed, whether it made the site faster or slower for real visitors, and whether someone has looked. Releases come from your deploy pipeline; notes are added by hand."
    >
      <Section
        title="Waiting for review"
        description={
          queue.length
            ? `${queue.length} marker${queue.length === 1 ? "" : "s"} not yet signed off, worst first.`
            : undefined
        }
      >
        {queue.length === 0 ? (
          <Empty>
            {markers.length === 0
              ? "No releases or notes yet."
              : `Nothing waiting. ${reviewedCount} reviewed in the last 90 days.`}
          </Empty>
        ) : (
          <div className="grid gap-3">
            {queue.map((d) => (
              <QueueCard key={d.id} d={d} minSamples={minSamples} />
            ))}
          </div>
        )}
        <Hint className="mt-3">{REVIEW_HINT(reviewHours, minSamples)}</Hint>
      </Section>

      {noteUrl && <NoteForm url={noteUrl} now={props.now} />}

      <Section title="Last 90 days">
        {markers.length === 0 ? (
          <Empty>
            No releases or notes yet.
            {noteUrl && (
              <>
                {" "}
                Add a note above, or send releases from your deploy pipeline (see{" "}
                <AppLink className="text-primary hover:underline" href={routes.install}>
                  Install
                </AppLink>
                ).
              </>
            )}
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>When (UTC)</TableHead>
                  <TableHead>Marker</TableHead>
                  <TableHead>Verdict</TableHead>
                  {(["lcp", "inp", "cls"] as const).map((m) => (
                    <TableHead key={m}>{LABELS[m]} p75</TableHead>
                  ))}
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {markers.map((d) => (
                  <LinkRow key={d.id} href={d.href}>
                    <TableCell className="whitespace-nowrap tabular-nums">{d.at}</TableCell>
                    <TableCell className="min-w-48">
                      <div className="flex flex-wrap items-center gap-2">
                        <KindTag kind={d.kind} />
                        <RowLink href={d.href}>
                          <span className="font-medium">{d.release}</span>
                        </RowLink>
                      </div>
                      {d.note && <div className="mt-0.5 text-xs text-muted-foreground">{d.note}</div>}
                      <ReviewedLine reviewed={d.reviewed} />
                    </TableCell>
                    {d.review ? (
                      <>
                        <TableCell>
                          {d.review.partial ? <NotComparable /> : <VerdictBadge verdict={d.review.verdict} />}
                          {(d.review.errors?.new.length ?? 0) > 0 && (
                            <div className="mt-1 text-xs whitespace-nowrap text-poor">
                              {d.review.errors!.new.length} new error{d.review.errors!.new.length === 1 ? "" : "s"}
                            </div>
                          )}
                        </TableCell>
                        {(["lcp", "inp", "cls"] as const).map((m) => (
                          <TableCell key={m}>
                            {d.review!.partial ? (
                              "–"
                            ) : (
                              <MetricChange m={m} r={d.review!.metrics[m]} minSamples={minSamples} compact />
                            )}
                          </TableCell>
                        ))}
                      </>
                    ) : (
                      <TableCell colSpan={4} className="text-xs text-muted-foreground">
                        Older than the latest 25: open it for the verdict
                      </TableCell>
                    )}
                    <TableCell>
                      <div className="flex justify-end gap-1">
                        {d.reviewUrl && d.review && (
                          <ReviewButton url={d.reviewUrl} reviewed={d.reviewed} release={d.release} />
                        )}
                        {d.destroyUrl && (
                          <ConfirmAction
                            url={d.destroyUrl}
                            title={`Remove this ${d.kind === "note" ? "note" : "release marker"}?`}
                            description={`“${d.release}” disappears from every chart.`}
                          >
                            Remove
                          </ConfirmAction>
                        )}
                      </div>
                    </TableCell>
                  </LinkRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </AppShell>
  );
}

function QueueCard({ d, minSamples }: { d: MarkerRow; minSamples: number }) {
  const r = d.review!;
  return (
    <Card className={cn("gap-3 px-4 py-4", r.verdict === "worse" && "border-poor/40")}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="grid gap-1">
          <div className="flex flex-wrap items-center gap-2">
            {r.partial ? <NotComparable /> : <VerdictBadge verdict={r.verdict} />}
            <KindTag kind={d.kind} />
            <AppLink href={d.href} className="font-medium hover:underline">
              {d.release}
            </AppLink>
          </div>
          <div className="text-xs text-muted-foreground">
            {d.at} UTC · {windowText(r.window, r.closed)}
            {d.note ? ` · ${d.note}` : ""}
          </div>
        </div>
        <div className="flex gap-1">
          <AppLink href={d.href} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Details<span className="sr-only"> for release {d.release}</span>
          </AppLink>
          {d.reviewUrl && <ReviewButton url={d.reviewUrl} reviewed={d.reviewed} release={d.release} />}
        </div>
      </div>
      <div className="flex flex-wrap gap-x-6 gap-y-1">
        {r.partial ? (
          <span className="text-sm text-muted-foreground">
            Some of the page views it needs are older than 90 days and have been deleted.
          </span>
        ) : (
          (["lcp", "inp", "cls", "ttfb"] as const).map((m) => (
            <MetricChange key={m} m={m} r={r.metrics[m]} minSamples={minSamples} />
          ))
        )}
      </div>
      {r.flags.length > 0 && (
        <ul className="grid gap-0.5 text-sm">
          {r.flags.slice(0, 4).map((f, i) => (
            <li key={i} className={f.verdict === "worse" ? "text-poor" : "text-good"}>
              <span aria-hidden>{f.verdict === "worse" ? "▲" : "▼"}</span> {f.type}: {LABELS[f.metric]} {f.verdict} by{" "}
              {Math.abs(f.change)}%
            </li>
          ))}
          {r.flags.length > 4 && (
            <li className="text-xs text-muted-foreground">and {r.flags.length - 4} more on the details page</li>
          )}
        </ul>
      )}
    </Card>
  );
}

function NoteForm({ url, now }: { url: string; now: string }) {
  const form = useForm({ release: "", note: "", at: now });
  return (
    <Section
      title="Add a note"
      description="Mark something that isn't a code release, like a CDN change, a marketing campaign or a third-party outage. Notes show on every time chart and get reviewed like releases."
    >
      <form
        className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1.5fr_auto_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          form.post(url, { preserveScroll: true, onSuccess: () => form.reset("release", "note") });
        }}
      >
        <Field label="Note" htmlFor="n-release" error={form.errors.release}>
          <Input
            id="n-release"
            required
            maxLength={100}
            placeholder="Switched CDN"
            value={form.data.release}
            onChange={(e) => form.setData("release", e.target.value)}
          />
        </Field>
        <Field label="Details" htmlFor="n-note" error={form.errors.note}>
          <Input
            id="n-note"
            maxLength={255}
            placeholder="Optional"
            value={form.data.note}
            onChange={(e) => form.setData("note", e.target.value)}
          />
        </Field>
        <Field label="When (UTC)" htmlFor="n-at" error={form.errors.at}>
          <Input
            id="n-at"
            type="datetime-local"
            value={form.data.at}
            onChange={(e) => form.setData("at", e.target.value)}
          />
        </Field>
        <Button type="submit" disabled={form.processing}>
          Add note
        </Button>
      </form>
    </Section>
  );
}
