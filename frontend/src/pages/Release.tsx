import { AppShell } from "@/layouts/AppShell";
import { Empty, Hint, Section } from "@/components/kit";
import { LinkRow, RowLink } from "@/components/tables";
import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  MetricChange,
  NotComparable,
  ReviewButton,
  ReviewedLine,
  VerdictBadge,
  windowText,
  type MetricReview,
  type Review,
} from "@/components/verdict";
import { LABELS, NAMES, int, num } from "@/lib/fmt";
import type { Metric, Row, ShellProps } from "@/lib/types";
import { KindTag, type MarkerRow } from "./Releases";
import { KindTag as ErrorKind } from "./Errors";

type Props = ShellProps & {
  deploy: Omit<MarkerRow, "review">;
  review: Review;
  types: { type: string; before: Row; after: Row; verdicts: Record<string, MetricReview>; href: string }[];
  spanUrl: string;
  minSamples: number;
  a11y: A11yChange | null;
};

type A11yIssue = { fingerprint: string; help: string; criteria: string[]; impact: string; pages: number };
type A11yChange = {
  href: string;
  auto: boolean;
  before: string | null;
  after: string | null;
  alsoAfter: string | null;
  compared?: number;
  reachedOnlyOnce?: number;
  checkedDifferently?: number;
  state: "none" | "first" | "running" | "done";
  newCount?: number;
  fixedCount?: number;
  new?: A11yIssue[];
  fixed?: A11yIssue[];
};

const SUMMARY: Record<string, string> = {
  worse: "Something got measurably slower for real visitors after this.",
  better: "Real visitors got a measurably faster site after this, and nothing got worse.",
  same: "No change big and clear enough to call either way.",
  collecting: "Not enough visits yet on one side to call it. The verdict updates as data arrives.",
};

const DELETED =
  "Page views are kept for 90 days. Some from before or after this release have been deleted, so it can’t be compared any more.";

export default function Release(props: Props) {
  const { deploy, review, types, routes, spanUrl, minSamples, a11y } = props;
  const link = "text-primary underline-offset-4 hover:underline";
  return (
    <AppShell
      shell={props}
      title={deploy.release}
      intro={
        <>
          <KindTag kind={deploy.kind} /> {deploy.at} UTC.{deploy.note ? ` ${deploy.note}.` : ""} Comparing{" "}
          {windowText(review.window, review.closed)}.{" "}
          <AppLink className={link} href={routes.releases}>
            All releases
          </AppLink>{" "}
          ·{" "}
          <AppLink className={link} href={spanUrl}>
            See these days on the overview
          </AppLink>
        </>
      }
    >
      <Section
        title={
          <span className="flex flex-wrap items-center gap-2">
            Verdict {review.partial ? <NotComparable /> : <VerdictBadge verdict={review.verdict} />}
          </span>
        }
        description={review.partial ? DELETED : SUMMARY[review.verdict]}
        action={
          deploy.reviewUrl ? (
            <ReviewButton url={deploy.reviewUrl} reviewed={deploy.reviewed} release={deploy.release} />
          ) : undefined
        }
      >
        <div className="grid gap-3">
          <ReviewedLine reviewed={deploy.reviewed} />
          {review.flags.length > 0 && (
            <ul className="grid gap-0.5 text-sm">
              {review.flags.map((f, i) => (
                <li key={i} className={f.verdict === "worse" ? "text-poor" : "text-good"}>
                  <span aria-hidden>{f.verdict === "worse" ? "▲" : "▼"}</span> {f.type}: {LABELS[f.metric]} {f.verdict}{" "}
                  by {Math.abs(f.change)}%
                </li>
              ))}
            </ul>
          )}
        </div>
      </Section>

      {!review.partial && (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
          {(["lcp", "inp", "cls", "ttfb"] as Metric[]).map((m) => {
            const r = review.metrics[m];
            return (
              <Card key={m} className="gap-2 px-4 py-4">
                <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                  <span>
                    <span className="font-semibold text-foreground">{LABELS[m]}</span> · {NAMES[m]}
                  </span>
                  <VerdictBadge verdict={r.verdict} />
                </div>
                <MetricChange m={m} r={r} minSamples={minSamples} compact />
                <div className="text-xs text-muted-foreground tabular-nums">
                  Good: {r.good_before ?? "–"}% → {r.good_after ?? "–"}% · {int(r.n_before)} → {int(r.n_after)}{" "}
                  measurements
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {review.errors && (
        <ReleaseErrors errors={review.errors} href={routes.errors + spanUrl.slice(Math.max(0, spanUrl.indexOf("?")))} />
      )}

      {a11y && <ReleaseA11y a={a11y} />}

      {!review.partial && (
        <Section
          title="By page type"
          description="Where the change landed. Click a row to see that page type across these days."
        >
          {types.length === 0 ? (
            <Empty>No page views either side of this marker.</Empty>
          ) : (
            <>
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Page type</TableHead>
                      <TableHead className="text-right">Views before → after</TableHead>
                      {(["lcp", "inp", "cls"] as const).map((m) => (
                        <TableHead key={m}>{LABELS[m]} p75</TableHead>
                      ))}
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {types.map((t) => (
                      <LinkRow key={t.type} href={t.href}>
                        <TableCell className="font-medium">
                          <RowLink href={t.href}>{t.type}</RowLink>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {int(num(t.before.views))} → {int(num(t.after.views))}
                        </TableCell>
                        {(["lcp", "inp", "cls"] as const).map((m) => (
                          <TableCell key={m}>
                            <MetricChange m={m} r={t.verdicts[m]} minSamples={minSamples} compact />
                          </TableCell>
                        ))}
                      </LinkRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
              <Hint className="mt-3">
                ▲ worse and ▼ better only when the change is 10% or more and very unlikely to be chance (stricter than
                the site-wide check, because many page types are tested at once). A fraction such as 40/{minSamples}{" "}
                means there aren't enough measurements yet to call it.
              </Hint>
            </>
          )}
        </Section>
      )}
    </AppShell>
  );
}

function ReleaseErrors({ errors: e, href }: { errors: NonNullable<Review["errors"]>; href: string }) {
  const share = (x: number | null) => (x === null ? "–" : `${x}%`);
  const up =
    e.before.share !== null &&
    e.after.share !== null &&
    e.after.share > e.before.share * 1.25 &&
    e.after.share - e.before.share >= 0.5;
  return (
    <Section
      title="Errors"
      description="Share of page views with a JavaScript error either side of this marker, and problems never seen before it. Shown for context; it doesn't change the verdict."
      action={
        <AppLink href={href} className="text-sm text-primary underline-offset-4 hover:underline">
          All errors for these days
        </AppLink>
      }
    >
      <div className="grid gap-4">
        <div className={up ? "text-poor" : undefined}>
          <span className="text-2xl font-semibold tabular-nums">
            {share(e.before.share)} → {share(e.after.share)}
          </span>{" "}
          <span className="text-sm text-muted-foreground">
            of page views ({int(e.before.js_views)} of {int(e.before.views)} → {int(e.after.js_views)} of{" "}
            {int(e.after.views)})
          </span>
          {up && <span className="ml-2 text-sm">▲ up</span>}
        </div>
        {e.new.length === 0 ? (
          <Hint>No new errors since this marker.</Hint>
        ) : (
          <ul className="grid gap-2">
            {e.new.map((n) => (
              <li key={n.fingerprint} className="flex flex-wrap items-baseline gap-2 text-sm">
                <ErrorKind kind={n.kind} />
                <span className="font-medium break-all">{n.message || "(no message)"}</span>
                <span className="text-xs text-muted-foreground">
                  {n.source ? `${n.source.replace(/^https?:\/\//, "")} · ` : ""}
                  {int(n.views)} page view{n.views === 1 ? "" : "s"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Section>
  );
}

function ReleaseA11y({ a }: { a: A11yChange }) {
  const off = a.auto
    ? null
    : " Turn on “Scan after each release” in the accessibility settings to scan after every release.";
  const said: Record<Exclude<A11yChange["state"], "done">, string> = {
    none: `No accessibility scan since this release. The last one was on ${a.before}.${off ?? ""}`,
    first: `The scan on ${a.after} is the site’s first, so there’s nothing to compare it with.`,
    running: "An accessibility scan is running. Its changes show here when it finishes.",
  };
  const list = (rows: A11yIssue[], more: number) => (
    <ul className="grid gap-1.5 text-sm">
      {rows.map((i) => (
        <li key={i.fingerprint} className="flex flex-wrap items-baseline gap-x-2">
          <span className="font-medium">{i.help}</span>
          <span className="text-xs text-muted-foreground">
            {i.impact}
            {i.criteria.length ? ` · WCAG ${i.criteria.join(", ")}` : ""} · {i.pages} page{i.pages === 1 ? "" : "s"}
          </span>
        </li>
      ))}
      {more > 0 && <li className="text-xs text-muted-foreground">and {more} more</li>}
    </ul>
  );
  return (
    <Section
      title="Accessibility"
      description={
        a.state === "done"
          ? `Problems in the scan on ${a.after} that weren’t in the one on ${a.before}, and the other way round. Automated checks only.`
          : said[a.state]
      }
      action={
        <AppLink href={a.href} className="text-sm text-primary underline-offset-4 hover:underline">
          Accessibility
        </AppLink>
      }
    >
      {a.state === "done" && (
        <div className="grid gap-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid content-start gap-2">
              <h3 className={`text-sm font-semibold ${a.newCount ? "text-poor" : ""}`}>
                {a.newCount ? <span aria-hidden>▲ </span> : null}
                {a.newCount} new {a.newCount === 1 ? "problem" : "problems"}
              </h3>
              {a.newCount ? list(a.new ?? [], (a.newCount ?? 0) - (a.new?.length ?? 0)) : <Hint>Nothing new.</Hint>}
            </div>
            <div className="grid content-start gap-2">
              <h3 className={`text-sm font-semibold ${a.fixedCount ? "text-good" : ""}`}>
                {a.fixedCount ? <span aria-hidden>▼ </span> : null}
                {a.fixedCount} fixed
              </h3>
              {a.fixedCount ? (
                list(a.fixed ?? [], (a.fixedCount ?? 0) - (a.fixed?.length ?? 0))
              ) : (
                <Hint>Nothing fixed.</Hint>
              )}
            </div>
          </div>
          {((a.reachedOnlyOnce ?? 0) > 0 || (a.checkedDifferently ?? 0) > 0) && (
            <Hint>
              Compared on the {a.compared} {a.compared === 1 ? "page" : "pages"} (each device counted) both scans
              reached and checked the same way
              {(a.reachedOnlyOnce ?? 0) > 0 && (
                <>
                  ; {a.reachedOnlyOnce} only one of them reached {a.reachedOnlyOnce === 1 ? "is" : "are"} left out
                </>
              )}
              {(a.checkedDifferently ?? 0) > 0 && (
                <>
                  ; {a.checkedDifferently} checked more lightly in one of them{" "}
                  {a.checkedDifferently === 1 ? "is" : "are"} left out
                </>
              )}
              .
            </Hint>
          )}
          {a.alsoAfter && (
            <Hint>Release {a.alsoAfter} also went out before that scan, so some of these may be down to it.</Hint>
          )}
          {off && <Hint>{off.trim()}</Hint>}
        </div>
      )}
    </Section>
  );
}
