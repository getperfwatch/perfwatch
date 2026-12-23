import { useState } from "react";
import { Area, CartesianGrid, ComposedChart, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { Download, ExternalLink, Film } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { usePage } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { ChartFrame, TipBox, TipRow, markerLines, ratingBands } from "@/components/chart-kit";
import { Empty, Hint, PostButton, Section, Tag } from "@/components/kit";
import { homeLabel } from "@/components/tables";
import { LowSample, RatingPill, SHAPE, TEXT } from "@/components/rating";
import { AppLink } from "@/components/app-link";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LABELS, int, isLow, maybe, num, pageViews, rating, value, type Thresholds } from "@/lib/fmt";
import type { Marker, Rating, Row, SharedProps, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";
import { BudgetChips, type BudgetCheck } from "@/components/lab-kit";
import { CompetitorComparison, type CompetitorLab } from "@/components/competitor-lab";

type Issue = { title: string; ms?: number; count?: number };
type LabRow = Row & {
  budgets: BudgetCheck[];
  field: Row | null;
  psi: (Row & { opportunities: Issue[]; a11y_issues: Issue[] }) | null;
  opportunities: Issue[];
  a11y_issues: Issue[];
};
type Score = {
  t: string;
  lab: number | null;
  psi: number | null;
  a11y: number | null;
  /** How the lab run was throttled: "simulate" or "devtools" (null for a PSI-only point). */
  method: string | null;
};
const THROTTLING_LABEL: Record<string, string> = {
  simulate: "Simulated throttling",
  devtools: "Applied throttling",
};
type Weight = {
  t: string;
  total: number;
  requests: number | null;
  js: number | null;
  img: number | null;
  css: number | null;
  html: number | null;
  other: number | null;
};

type Props = ShellProps & {
  lab: LabRow[];
  scores: Record<string, Score[]>;
  weights: Record<string, Weight[]>;
  labDeploys: Marker[];
  interval: string;
  psiEnabled: boolean;
  /** Set only when Google's tests have been failing, or have stopped. */
  psiHealth: { total: number; failed: number; error: string; lastSuccess: string | null } | null;
  throttling: string;
  labPicks: Record<string, { type: string; views: number }>;
  runUrl: string | null;
  competitorLab: CompetitorLab;
};

const scoreRating = (s: unknown): Rating => {
  const n = maybe(s);
  return n === null ? "none" : n >= 90 ? "good" : n >= 50 ? "ni" : "poor";
};

const bytes = (b: unknown) => {
  const n = num(b);
  if (!n) return "–";
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${int(n / 1024)} KB`;
};

const RANK: Record<Rating, number> = { good: 0, ni: 1, poor: 2, none: -1 };

export default function Lab(props: Props) {
  const { lab, runUrl, psiEnabled, interval, routes } = props;
  const { auth } = usePage<SharedProps>().props;
  return (
    <AppShell
      shell={props}
      title="Lab tests"
      intro={
        <>
          Scheduled Lighthouse tests of speed and accessibility (median of 3 runs) every {interval}, next to what real
          visitors experienced on the same page over the {props.filters.label.toLowerCase()}. Tests use{" "}
          {props.throttling === "devtools"
            ? "applied throttling (a really slowed-down browser)"
            : "simulated throttling (the same method as PageSpeed Insights)"}
          .
          {psiEnabled &&
            " Google PageSpeed Insights also tests the same pages once a day, as a second opinion from Google's servers."}
          {auth?.admin && (
            <>
              {" "}
              Choose the pages
              {psiEnabled ? "" : " or turn on PageSpeed Insights"} in{" "}
              <AppLink className="text-primary hover:underline" href={routes.settings}>
                settings
              </AppLink>
              .
            </>
          )}
        </>
      }
      actions={
        <div className="flex flex-wrap gap-2">
          {lab.length > 0 && (
            <Button variant="outline" asChild>
              <a href={routes.labCsv} download>
                <Download /> Download CSV
              </a>
            </Button>
          )}
          {runUrl && (
            <PostButton url={runUrl} variant="default">
              Run tests now
            </PostButton>
          )}
        </div>
      }
    >
      {props.psiHealth && <PsiNotice h={props.psiHealth} />}
      {lab.length === 0 ? (
        <Section>
          <Empty>
            No lab results yet.
            {runUrl && " Click “Run tests now”; results appear here after a few minutes."}
          </Empty>
        </Section>
      ) : (
        lab.map((r) => (
          <LabCard
            key={`${r.url}|${r.device}`}
            r={r}
            history={props.scores[`${r.url}|${r.device}`] ?? []}
            weights={props.weights[`${r.url}|${r.device}`] ?? []}
            deploys={props.labDeploys}
            thresholds={props.thresholds}
            pick={props.labPicks[String(r.url)]}
          />
        ))
      )}
      <CompetitorComparison data={props.competitorLab} settingsHref={auth?.admin ? routes.settings : null} />
    </AppShell>
  );
}

/** How often Google's own tests fail, so one failed card isn't mistaken for a problem with that page. */
function PsiNotice({ h }: { h: NonNullable<Props["psiHealth"]> }) {
  return (
    <div className="grid gap-1 rounded-lg border border-ni/40 bg-ni/5 px-4 py-3 text-sm">
      <p className="font-medium">
        {h.total
          ? `Google PageSpeed Insights: ${h.failed} of ${h.total} tests failed in the last 7 days`
          : "Google PageSpeed Insights: no tests in the last 7 days"}
      </p>
      <p className="break-words text-muted-foreground">
        {h.lastSuccess ? `A test last worked ${h.lastSuccess} ago.` : "No test has worked yet."}
        {h.error && ` Most common error: ${h.error.slice(0, 300)}`}
      </p>
    </div>
  );
}

function Score({ label, v }: { label: string; v: unknown }) {
  const r = scoreRating(v);
  return (
    <div className="text-right">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className={cn("text-3xl font-semibold tabular-nums", TEXT[r])}>
        {maybe(v) === null ? "–" : Math.round(num(v))}
        <span className="ml-1 text-sm" aria-hidden>
          {SHAPE[r]}
        </span>
      </div>
    </div>
  );
}

/** The anchor a "got heavier" notice links to; the server builds the same one. */
const labAnchor = (device: unknown, path: unknown) =>
  `lab-${String(device)}-${String(path)
    .replace(/[^a-z0-9]+/gi, "-")
    .replace(/^-|-$/g, "")}`;

function LabCard({
  r,
  history,
  weights,
  deploys,
  thresholds,
  pick,
}: {
  r: LabRow;
  history: Score[];
  weights: Weight[];
  deploys: Marker[];
  thresholds: Thresholds;
  pick?: { type: string; views: number };
}) {
  const p = r.psi;
  const labOk = num(r.runs_total) > 0 && !r.error;
  const psiOk = !!p && !p.error;
  const a11y = labOk && r.a11y_score != null ? r.a11y_score : psiOk ? p!.a11y_score : null;
  const src = labOk ? r : psiOk ? p : null;
  const f = r.field;

  // Where the lab and real visitors land in different ratings, say which way and why it usually happens.
  const gaps: { m: string; worse: boolean; lab: unknown; field: unknown }[] = [];
  if (src && f && num(f.views) >= 20) {
    for (const m of ["lcp", "cls", "ttfb"]) {
      const lr = rating(thresholds, m, src[m]);
      const fr = rating(thresholds, m, f[m]);
      if (lr !== "none" && fr !== "none" && lr !== fr)
        gaps.push({ m, worse: RANK[fr] > RANK[lr], lab: src[m], field: f[m] });
    }
  }
  const list = (set: typeof gaps) =>
    set
      .map((g) => `${LABELS[g.m as "lcp"]} (${value(g.m, g.field)} for visitors, ${value(g.m, g.lab)} in the lab)`)
      .join(", ")
      .replace(/, ([^,]*)$/, " and $1");
  const worse = gaps.filter((g) => g.worse);
  const better = gaps.filter((g) => !g.worse);

  const opps = labOk && r.opportunities.length ? r.opportunities : psiOk ? p!.opportunities : [];
  const issues = labOk && r.a11y_score != null ? r.a11y_issues : psiOk ? (p!.a11y_issues ?? []) : [];
  const psiUrl = `https://pagespeed.web.dev/report?${new URLSearchParams({ url: String(r.url), form_factor: r.device === "desktop" ? "desktop" : "mobile" })}`;
  const pill = (m: string, v: unknown) => <RatingPill rating={rating(thresholds, m, v)}>{value(m, v)}</RatingPill>;
  const fewVisits = isLow(f?.views);

  return (
    <Section
      id={labAnchor(r.device, r.path)}
      title={
        <span className="flex flex-wrap items-center gap-2">
          <a
            href={String(r.url)}
            target="_blank"
            rel="noopener"
            aria-label={homeLabel(r.path)}
            className="break-all hover:underline"
          >
            {r.path}
          </a>
          <Tag>{r.device}</Tag>
          {pick && (
            <span
              className="rounded-md border border-dashed px-1.5 py-0.5 text-xs font-normal text-muted-foreground"
              title={`The busiest ${pick.type} page last week (${int(pick.views)} page views). Chosen automatically; change this in Site settings.`}
            >
              Picked from traffic: {pick.type}
            </span>
          )}
          {r.debugUrl && (
            <AppLink
              href={String(r.debugUrl)}
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "h-auto min-h-8 shrink whitespace-normal py-1 text-left",
              )}
            >
              <Film />
              Filmstrip, waterfall &amp; console
            </AppLink>
          )}
        </span>
      }
      description={
        <>
          {num(r.runs_total) ? `Last tested ${r.last_run} UTC · ${r.runs_total} tests so far` : "Not lab-tested yet"}
          {p && ` · PSI ${p.last_run} UTC`}
        </>
      }
      action={
        <div className="flex gap-6">
          {labOk && <Score label="Lighthouse" v={r.score} />}
          {psiOk && <Score label="Google PSI" v={p!.score} />}
          {a11y != null && <Score label="Accessibility" v={a11y} />}
        </div>
      }
    >
      <div className="grid gap-4">
        {p?.error && <ErrorLine>Google PageSpeed Insights: {String(p.error).slice(0, 300)}</ErrorLine>}
        {r.error && <ErrorLine>{String(r.error).slice(0, 300)}</ErrorLine>}
        {labOk && <BudgetChips checks={r.budgets ?? []} />}
        {(labOk || psiOk) && (
          <>
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead />
                    {["LCP", "CLS", "TTFB", "FCP", "TBT", "INP"].map((h) => (
                      <TableHead key={h} className="text-right">
                        {h}
                      </TableHead>
                    ))}
                    <TableHead className="text-right">Page weight</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {labOk && (
                    <TableRow>
                      <TableCell className="font-medium">Lab</TableCell>
                      {["lcp", "cls", "ttfb", "fcp"].map((m) => (
                        <TableCell key={m} className="text-right">
                          {pill(m, r[m])}
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums">{value("tbt", r.tbt)}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">not measurable</TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {bytes(r.page_bytes)} · {r.requests} requests
                      </TableCell>
                    </TableRow>
                  )}
                  {psiOk && (
                    <TableRow>
                      <TableCell className="whitespace-nowrap">
                        <span className="font-medium">Google PSI</span>{" "}
                        <a
                          className="inline-flex items-center gap-0.5 text-xs text-muted-foreground hover:underline"
                          href={psiUrl}
                          target="_blank"
                          rel="noopener"
                        >
                          open<span className="sr-only"> the Google PageSpeed Insights report</span>{" "}
                          <ExternalLink className="size-3" />
                        </a>
                      </TableCell>
                      {["lcp", "cls", "ttfb", "fcp"].map((m) => (
                        <TableCell key={m} className="text-right">
                          {pill(m, p![m])}
                        </TableCell>
                      ))}
                      <TableCell className="text-right tabular-nums">{value("tbt", p!.tbt)}</TableCell>
                      <TableCell className="text-right text-xs text-muted-foreground">not measurable</TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {bytes(p!.page_bytes)} · {p!.requests} requests
                      </TableCell>
                    </TableRow>
                  )}
                  <TableRow>
                    <TableCell className="whitespace-nowrap">
                      <span className="font-medium">Real visitors</span>{" "}
                      <span className="text-xs text-muted-foreground">p75</span>
                    </TableCell>
                    {["lcp", "cls", "ttfb"].map((m) => (
                      <TableCell key={m} className="text-right">
                        {pill(m, f?.[m])}
                      </TableCell>
                    ))}
                    <TableCell className="text-right text-muted-foreground">–</TableCell>
                    <TableCell className="text-right text-muted-foreground">–</TableCell>
                    <TableCell className="text-right">{pill("inp", f?.inp)}</TableCell>
                    <TableCell className="text-right text-xs whitespace-nowrap text-muted-foreground">
                      {f ? pageViews(num(f.views)) : "no visits yet"}
                      {fewVisits && <LowSample n={num(f!.views)} className="ml-1.5" />}
                    </TableCell>
                  </TableRow>
                </TableBody>
              </Table>
            </div>

            {gaps.length > 0 && (
              <div className="grid gap-1.5 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
                {worse.length > 0 && (
                  <p>
                    <strong>Real visitors fare worse than the lab</strong> on {list(worse)}. They're likely on slower
                    devices or networks than the test, or get content the test doesn't: personalisation, consent
                    banners, cache misses.
                  </p>
                )}
                {better.length > 0 && (
                  <p>
                    <strong>The lab is harsher than real visitors</strong> on {list(better)}. The lab simulates a slow
                    phone and most visitors are faster, so go by real visitors here.
                  </p>
                )}
              </div>
            )}

            <History scores={history} weights={weights} deploys={deploys} title={`${r.path}-${r.device}`} />

            <div className="grid gap-4 lg:grid-cols-2">
              {opps.length > 0 && (
                <div>
                  <h3 className="mb-1.5 text-sm font-medium">
                    Top opportunities{" "}
                    {!(labOk && r.opportunities.length) && (
                      <span className="font-normal text-muted-foreground">from Google PSI</span>
                    )}
                  </h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {opps.slice(0, 5).map((o, i) => (
                      <li key={i}>
                        {o.title}
                        {!!o.ms && <span className="text-muted-foreground"> · could save about {int(o.ms)} ms</span>}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {issues.length > 0 && (
                <div>
                  <h3 className="mb-1.5 text-sm font-medium">
                    Accessibility issues{" "}
                    {!(labOk && r.a11y_score != null) && (
                      <span className="font-normal text-muted-foreground">from Google PSI</span>
                    )}
                  </h3>
                  <ul className="list-disc space-y-1 pl-5 text-sm">
                    {issues.slice(0, 6).map((o, i) => (
                      <li key={i}>
                        {o.title}
                        {!!o.count && (
                          <span className="text-muted-foreground">
                            {" "}
                            · {o.count} {o.count === 1 ? "element" : "elements"}
                          </span>
                        )}
                      </li>
                    ))}
                  </ul>
                  <Hint className="mt-1.5">
                    Automated checks catch about a third of accessibility problems. A perfect score doesn't mean the
                    page is accessible.
                  </Hint>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </Section>
  );
}

function ErrorLine({ children }: { children: React.ReactNode }) {
  return (
    <div className="rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm break-words text-destructive">
      {children}
    </div>
  );
}

/** Score or page weight over time; "?show=weight" opens every card on page weight (where a notice links). */
function History({
  scores,
  weights,
  deploys,
  title,
}: {
  scores: Score[];
  weights: Weight[];
  deploys: Marker[];
  title: string;
}) {
  const initial =
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("show") === "weight"
      ? "weight"
      : "score";
  const [tab, setTab] = useState<"score" | "weight">(weights.length > 1 ? initial : "score");
  if (scores.length < 2 && weights.length < 2) return null;
  return (
    // Real tab panels, so each tab's aria-controls points at something on the page.
    <Tabs
      value={tab === "weight" && weights.length > 1 ? "weight" : "score"}
      onValueChange={(v) => setTab(v as "score" | "weight")}
      className="gap-1"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-sm font-medium">
          {tab === "score" || weights.length < 2 ? "Score history" : "Page weight"}
        </h3>
        {weights.length > 1 && scores.length > 1 && (
          <TabsList className="h-8">
            <TabsTrigger value="score" className="text-xs">
              Score
            </TabsTrigger>
            <TabsTrigger value="weight" className="text-xs">
              Page weight
            </TabsTrigger>
          </TabsList>
        )}
      </div>
      <TabsContent value="score">
        <ScoreHistory rows={scores} deploys={deploys} title={title} />
      </TabsContent>
      <TabsContent value="weight">
        <WeightHistory rows={weights} deploys={deploys} title={title} />
      </TabsContent>
    </Tabs>
  );
}

const WEIGHT_SERIES = [
  { key: "js", label: "JavaScript", color: "var(--s-lcp)" },
  { key: "img", label: "Images", color: "var(--s-inp)" },
  { key: "css", label: "CSS", color: "var(--s-cls)" },
  { key: "html", label: "HTML", color: "var(--s-fcp)" },
  { key: "other", label: "Fonts & other", color: "var(--s-ttfb)" },
] as const;

const mb = (b: number | null | undefined) =>
  b == null ? "–" : b >= 1048576 ? `${(b / 1048576).toFixed(2)} MB` : `${int(b / 1024)} KB`;

/**
 * Bytes transferred per run, stacked by type. Runs from before the split was
 * recorded only have the total, drawn as a dashed line over the stack.
 */
function WeightHistory({ rows, deploys, title }: { rows: Weight[]; deploys: Marker[]; title: string }) {
  const split = rows.some((r) => r.js != null);
  const onlyTotal = rows.some((r) => r.js == null);
  const config = {
    ...Object.fromEntries(split ? WEIGHT_SERIES.map((s) => [s.key, { label: s.label, color: s.color }]) : []),
    ...(onlyTotal ? { total: { label: "Total", color: "var(--muted-foreground)" } } : {}),
  };
  const times = rows.map((r) => r.t);
  return (
    <ChartFrame
      rows={rows}
      filename={`lab-weight-${title.replace(/[^\w-]+/g, "_")}`}
      hint="Bytes the page downloaded in each lab run, by type. The lab runs with an empty cache, like a first visit."
      columns={[
        { label: "Run (UTC)", get: (r) => r.t },
        { label: "Total bytes", get: (r) => r.total, num: true },
        { label: "Requests", get: (r) => r.requests, num: true },
        ...WEIGHT_SERIES.map((s) => ({
          label: `${s.label} bytes`,
          get: (r: Weight) => r[s.key],
          num: true,
        })),
      ]}
    >
      <ChartContainer config={config} className="aspect-auto h-52 w-full">
        <ComposedChart data={rows} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="t"
            tickFormatter={(t: string) => t.slice(5, 10)}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis
            width={52}
            tickFormatter={(b: number) =>
              b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`
            }
            tickLine={false}
            axisLine={false}
          />
          {markerLines(deploys, times)}
          {split &&
            WEIGHT_SERIES.map((s) => (
              <Area
                key={s.key}
                dataKey={s.key}
                stackId="w"
                type="monotone"
                stroke="var(--background)"
                strokeWidth={1}
                fill={`var(--color-${s.key})`}
                fillOpacity={0.85}
                isAnimationActive={false}
              />
            ))}
          {onlyTotal && (
            <Line
              dataKey="total"
              stroke="var(--color-total)"
              strokeWidth={2}
              strokeDasharray="4 3"
              dot={{ r: 2, strokeWidth: 0, fill: "var(--color-total)" }}
              isAnimationActive={false}
            />
          )}
          <Tooltip
            cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as Weight | undefined;
              if (!active || !d) return null;
              return (
                <TipBox title={`${d.t} UTC`}>
                  <TipRow label={<strong>Total</strong>} value={<strong>{mb(d.total)}</strong>} />
                  {d.js != null &&
                    [...WEIGHT_SERIES]
                      .reverse()
                      .map((s) => <TipRow key={s.key} swatch={s.color} label={s.label} value={mb(d[s.key])} />)}
                  {d.requests != null && <TipRow label="Requests" value={int(d.requests)} />}
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </ComposedChart>
      </ChartContainer>
    </ChartFrame>
  );
}

/** Lighthouse solid, Google PSI dashed, accessibility dotted; one 0-100 scale. */
function ScoreHistory({ rows, deploys, title }: { rows: Score[]; deploys: Marker[]; title: string }) {
  const hasPsi = rows.some((r) => r.psi != null);
  const hasA11y = rows.some((r) => r.a11y != null);
  const config = {
    lab: { label: "Lighthouse score", color: "var(--s-lcp)" },
    ...(hasPsi ? { psi: { label: "Google PSI score", color: "var(--s-inp)" } } : {}),
    ...(hasA11y ? { a11y: { label: "Accessibility score", color: "var(--s-cls)" } } : {}),
  };
  const times = rows.map((r) => r.t);
  // Where the lab throttling method changed: scores either side aren't like for like.
  const switches: Score[] = [];
  let last: string | null = null;
  for (const r of rows) {
    if (!r.method) continue;
    if (last && r.method !== last) switches.push(r);
    last = r.method;
  }
  return (
    <ChartFrame
      rows={rows}
      filename={`lab-scores-${title.replace(/[^\w-]+/g, "_")}`}
      columns={[
        { label: "Run (UTC)", get: (r) => r.t },
        { label: "Lighthouse", get: (r) => r.lab, num: true },
        ...(hasPsi ? [{ label: "Google PSI", get: (r: Score) => r.psi, num: true }] : []),
        ...(hasA11y ? [{ label: "Accessibility", get: (r: Score) => r.a11y, num: true }] : []),
        {
          label: "Throttling",
          get: (r: Score) => (r.method ? THROTTLING_LABEL[r.method] : ""),
        },
      ]}
    >
      <ChartContainer config={config} className="aspect-auto h-64 w-full">
        <LineChart data={rows} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="t"
            tickFormatter={(t: string) => t.slice(5, 10)}
            tickLine={false}
            axisLine={false}
            minTickGap={24}
          />
          <YAxis width={32} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickLine={false} axisLine={false} />
          {/* Lighthouse's own score colours: 90 and up good, 50 to 89 needs improvement, under 50 poor. */}
          {ratingBands(90, 50, { higherIsBetter: true, top: 100 })}
          {markerLines(deploys, times)}
          {switches.map((r) => (
            <ReferenceLine
              key={`th${r.t}`}
              x={r.t}
              stroke="var(--s-lcp)"
              strokeOpacity={0.7}
              strokeDasharray="2 2"
              label={{
                value: `⇄ ${THROTTLING_LABEL[r.method ?? ""] ?? r.method}`,
                position: "insideBottomRight",
                fill: "var(--muted-foreground)",
                fontSize: 10,
              }}
            />
          ))}
          <Line
            dataKey="lab"
            stroke="var(--color-lab)"
            strokeWidth={2}
            dot={{ r: 2.5, strokeWidth: 0, fill: "var(--color-lab)" }}
            connectNulls
            isAnimationActive={false}
          />
          {hasPsi && (
            <Line
              dataKey="psi"
              stroke="var(--color-psi)"
              strokeWidth={2}
              strokeDasharray="6 4"
              dot={{ r: 2.5, strokeWidth: 0, fill: "var(--color-psi)" }}
              connectNulls
              isAnimationActive={false}
            />
          )}
          {hasA11y && (
            <Line
              dataKey="a11y"
              stroke="var(--color-a11y)"
              strokeWidth={2}
              strokeDasharray="2 3"
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          <Tooltip
            cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as Score | undefined;
              if (!active || !d) return null;
              return (
                <TipBox title={`${d.t} UTC`}>
                  <TipRow swatch="var(--s-lcp)" label="Lighthouse" value={d.lab ?? "–"} />
                  {d.method && (
                    <div className="text-muted-foreground pt-0.5 text-[11px]">
                      {THROTTLING_LABEL[d.method] ?? d.method}
                    </div>
                  )}
                  {hasPsi && <TipRow swatch="var(--s-inp)" dashed label="Google PSI" value={d.psi ?? "–"} />}
                  {hasA11y && <TipRow swatch="var(--s-cls)" dashed label="Accessibility" value={d.a11y ?? "–"} />}
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </LineChart>
      </ChartContainer>
    </ChartFrame>
  );
}
