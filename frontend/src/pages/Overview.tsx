import { useEffect, useState } from "react";
import { router, usePage } from "@inertiajs/react";
import { ArrowDownRight, ArrowUpRight, Check, CircleCheck, CircleHelp, CircleX, Minus, Wrench, X } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { AppLink, visit } from "@/components/app-link";
import { GoodShareChart } from "@/components/good-share-chart";
import { LowSample, RatingBar, RatingPill, SHAPE, TEXT, WORD } from "@/components/rating";
import { InfoTip } from "@/components/kit";
import { CountryMap } from "@/components/country-map";
import { InstallStatus, SnippetSteps, isReceiving, useInstallStatus, type Status } from "@/components/install-setup";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ALL,
  CORE,
  LABELS,
  NAMES,
  PLAIN,
  delta,
  int,
  isLow,
  num,
  rating,
  split,
  value,
  views,
  pageViews,
} from "@/lib/fmt";
import { metricPath, withFilters } from "@/lib/filters";
import type { Metric, Notice, Rating, Row, SharedProps, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Target = {
  type: string;
  metric: Metric;
  value: number;
  p75: number | null;
  n: number;
  met: boolean | null;
  over: number | null;
};
type Insight = {
  level: "good" | "ni" | "poor";
  title: string;
  detail: string;
  metric: Metric | null;
  filter: Record<string, string>;
  page: string | null;
};

type SetupCheck = { id: string; title: string; detail: string; href: string | null; action: string | null };

type Setup = { status: Status; statusUrl: string; snippet: string; src: string; host: string };

type Props = ShellProps & {
  /** Only for a site that has never had a page view: the setup screen replaces the dashboard. */
  setup?: Setup;
  summary: Row;
  previous: Row;
  targets: Target[];
  trend: Row[];
  previousTrend: Row[];
  heatmap: Row[];
  pageTypes: Row[];
  countries: Row[];
  insights: Insight[];
  notices: Notice[];
  /** Install problems seen in the data, for signed-in people. */
  setupChecks?: SetupCheck[];
  accessibility: {
    grade: string;
    score: number;
    failing: number;
    review: number;
    label: string;
    pages: number;
    ago: string;
    href: string;
  } | null;
};

const PREV_KEY = "pw.showprev";

export default function Overview(props: Props) {
  return props.setup ? <SetupScreen shell={props} setup={props.setup} /> : <Dashboard {...props} />;
}

const HIDDEN_KEY = "pw.setup.hidden";

/** Ids of setup checks this browser has hidden, per site. Browser storage can be missing or blocked. */
function useHiddenChecks(site: string | number) {
  const read = (): string[] => {
    try {
      return JSON.parse(localStorage.getItem(`${HIDDEN_KEY}.${site}`) || "[]");
    } catch {
      return [];
    }
  };
  const [hidden, setHidden] = useState<string[]>(read);
  const hide = (id: string) => {
    const next = [...new Set([...hidden, id])];
    setHidden(next);
    try {
      localStorage.setItem(`${HIDDEN_KEY}.${site}`, JSON.stringify(next));
    } catch {
      /* kept for this visit only */
    }
  };
  return [hidden, hide] as const;
}

/** Install problems PerfWatch can see in the data, each with what to do. */
function SetupChecks({ checks, site }: { checks: SetupCheck[]; site: string | number }) {
  const [hidden, hide] = useHiddenChecks(site);
  const shown = checks.filter((c) => !hidden.includes(c.id));
  if (shown.length === 0) return null;
  return (
    <section
      aria-labelledby="setup-checks"
      className="grid gap-2 rounded-lg border border-ni/40 bg-ni/5 px-4 py-3 text-sm"
    >
      <h2 id="setup-checks" className="flex items-center gap-2 font-semibold">
        <Wrench className="size-4 text-ni" aria-hidden /> Setup {shown.length === 1 ? "check" : "checks"}
      </h2>
      <ul className="grid gap-2">
        {shown.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
            <div className="min-w-0 flex-1 basis-72">
              <div className="font-medium">{c.title}</div>
              <div className="text-muted-foreground">{c.detail}</div>
            </div>
            <div className="flex items-center gap-2">
              {c.href && (
                <AppLink href={c.href} className="text-primary underline-offset-2 hover:underline">
                  {c.action ?? "Fix it"}
                </AppLink>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="text-muted-foreground"
                onClick={() => hide(c.id)}
                aria-label={`Hide “${c.title}”`}
              >
                Hide
              </Button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One line on the latest accessibility scan, linked to the full page. */
function AccessibilityStrip({ a }: { a: NonNullable<Props["accessibility"]> }) {
  const tone = a.grade === "A" || a.grade === "B" ? "text-good" : a.grade === "C" ? "text-ni" : "text-poor";
  return (
    <section
      aria-labelledby="a11y-strip"
      className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-4 py-3 text-sm"
    >
      <h2 id="a11y-strip" className="font-semibold">
        Accessibility: <span className={tone}>grade {a.grade}</span>
      </h2>
      <span className="text-muted-foreground">
        {a.score}/100 at {a.label} · {a.failing} {a.failing === 1 ? "criterion fails" : "criteria fail"}, {a.review} to
        check · {a.pages} pages scanned {a.ago}
      </span>
      <AppLink href={a.href} className="text-primary underline underline-offset-2">
        See what to fix
      </AppLink>
      <InfoTip label="About this grade">
        Automated checks only, so guidance rather than legal advice: some criteria need a person to check.
      </InfoTip>
    </section>
  );
}

function Dashboard(props: Props) {
  const {
    summary,
    previous,
    targets,
    trend,
    previousTrend,
    heatmap,
    pageTypes,
    countries,
    insights,
    notices,
    routes,
    filters,
    thresholds,
  } = props;
  const { auth } = usePage<SharedProps>().props;
  const path = routes.overview;
  const metricHref = (m: string, changes: Record<string, string | null> = {}) =>
    withFilters(metricPath(routes, m), filters, changes);
  const r = (m: string, v: unknown) => rating(thresholds, m, v);

  const ratings = CORE.map((m) => (num(summary[`${m}_n`]) ? r(m, summary[m]) : "none"));
  // Decided as in the client report (Report::assessment): a metric measured on few views can't pass or fail the site,
  // so without a miss on enough views the verdict only leans one way, "so far".
  const missing = ratings.includes("none");
  const misses = CORE.filter((_, i) => ratings[i] !== "good");
  const sureMisses = misses.filter((m) => !isLow(summary[`${m}_n`]));
  // The verdict rests on its thinnest metric: INP needs an interaction, so it often has fewest views.
  const fewest = Math.min(...CORE.map((m) => num(summary[`${m}_n`])));
  const soFar = !missing && !sureMisses.length && isLow(fewest);
  const assessment = missing ? "none" : misses.length ? "poor" : "good";
  const failing = (soFar ? misses : sureMisses).map((m) => LABELS[m]);
  const v = views(summary);

  const [showPrev, setShowPrev] = useState(() => {
    try {
      return localStorage.getItem(PREV_KEY) === "1";
    } catch {
      return false;
    }
  });
  const togglePrev = (on: boolean) => {
    setShowPrev(on);
    try {
      localStorage.setItem(PREV_KEY, on ? "1" : "0");
    } catch {
      /* not remembered */
    }
  };

  const verdictText = missing
    ? "Not enough data yet"
    : soFar
      ? assessment === "good"
        ? "Passing so far"
        : "Needs work so far"
      : assessment === "good"
        ? "Passed"
        : "Not passed yet";
  // Whose visits, and when: the client report judges mobile over a calendar month, so the two can differ.
  const others = Object.keys(filters.active).some((k) => k !== "device");
  const scope = `${filters.active.device ? `${filters.active.device} visitors` : "visitors on all devices"}${others ? " matching your filters" : ""}, ${filters.label.replace(/^Last/, "last")}`;
  const thinnest = CORE.filter((m) => num(summary[`${m}_n`]) === fewest);
  const thin =
    thinnest.length === CORE.length
      ? `Based on ${pageViews(fewest)}`
      : `Only ${pageViews(fewest)} measured ${listJoin(thinnest.map((m) => LABELS[m]))}`;
  const unmeasured = CORE.filter((_, i) => ratings[i] === "none").map((m) => LABELS[m]);
  const missed = targets.filter((t) => t.met !== true);
  const attention = notices.length + insights.length;
  const [allAttention, setAllAttention] = useState(false);
  // Top four by default: notices first (they're about specific pages), then insights.
  const SHOW = 4;
  const shownNotices = allAttention ? notices : notices.slice(0, SHOW);
  const shownInsights = allAttention ? insights : insights.slice(0, Math.max(0, SHOW - notices.length));

  return (
    <AppShell
      shell={props}
      title="Overview"
      intro={
        <>
          <span title={v.title}>{v.text}</span> page {v.text === "1" ? "view" : "views"} across{" "}
          {int(num(summary.pages))} {num(summary.pages) === 1 ? "page" : "pages"}, {filters.label.toLowerCase()}.{" "}
          <InfoTip label="How these numbers work">
            Every value is the 75th percentile (p75): three quarters of page views were this fast or faster. It's the
            same measure Google uses for Core Web Vitals, and it comes from your real visitors, not a test browser.
          </InfoTip>
        </>
      }
    >
      <HowToRead />

      {/* 1. The answer: pass or fail, and the five numbers behind it. */}
      <section aria-labelledby="cwv-verdict" className="grid gap-3">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
          <StateIcon state={soFar ? "none" : assessment} className="mt-0 size-5" />
          <h2 id="cwv-verdict" className="text-base font-semibold">
            Core Web Vitals:{" "}
            <span className={cn(assessment !== "none" && !soFar && TEXT[assessment])}>{verdictText}</span>
          </h2>
          <span className="text-sm text-muted-foreground">
            {assessment === "good" && "LCP, INP and CLS are all good. "}
            {assessment === "poor" && `${listJoin(failing)} ${failing.length === 1 ? "needs" : "need"} work. `}
            {soFar && `${thin}, too few to be sure. `}
            {!missing && `Your ${scope}.`}
            {missing && num(summary.views) > 0 && `No visits measured ${listJoin(unmeasured)} for your ${scope}.`}
            {missing && !num(summary.views) && (
              <>
                Install the snippet and visit a few pages.{" "}
                <AppLink className="text-primary underline underline-offset-2" href={routes.install}>
                  Install
                </AppLink>
              </>
            )}
          </span>
          <InfoTip label="How the assessment works">
            A site passes when LCP, INP and CLS are all rated good, which means at least 75% of page views were good for
            each. FCP and TTFB don't count towards it, but they often explain a slow LCP. The verdict covers the whole
            site, or whatever you've filtered to. To compare it with PageSpeed Insights, select Origin there rather than
            This URL, and compare the same device. Google's figures may still differ slightly: they cover Chrome users
            over a rolling 28 days. The client report judges mobile visitors over a calendar month, so its verdict can
            differ too.
            {soFar &&
              " “So far” means fewer than 50 page views measured at least one of the three, so it could easily change."}
          </InfoTip>
        </div>
        {/* Three core cards to a row, then the two supporting ones: no card left on its own at any width. */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-6 xl:grid-cols-5">
          {ALL.map((m) => (
            <MetricCard
              key={m}
              m={m}
              summary={summary}
              previous={previous}
              rating={r(m, summary[m])}
              href={metricHref(m)}
              core={CORE.includes(m)}
            />
          ))}
        </div>
      </section>

      {props.setupChecks && props.setupChecks.length > 0 && (
        <SetupChecks checks={props.setupChecks} site={props.site.id} />
      )}

      {props.accessibility && <AccessibilityStrip a={props.accessibility} />}

      {/* 2. What to act on. */}
      <div className={cn("grid gap-4", targets.length > 0 && "lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]")}>
        <Card className="gap-4">
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              What needs attention
              {attention > 0 && (
                <span className="rounded-full bg-ni/15 px-2 py-0.5 text-xs font-medium text-ni tabular-nums">
                  {attention}
                </span>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent>
            {attention === 0 ? (
              <p className="flex items-center gap-2 text-sm text-muted-foreground">
                <CircleCheck className="size-4 text-good" aria-hidden /> Nothing stands out right now.
              </p>
            ) : (
              <ul className="grid gap-3" aria-label="Things to look at">
                {shownNotices.map((n) => (
                  <NoticeItem key={n.id} n={n} />
                ))}
                {shownInsights.map((i, k) => {
                  const href =
                    i.page === "third"
                      ? withFilters(routes.third, filters)
                      : i.metric
                        ? metricHref(i.metric, i.filter)
                        : null;
                  return (
                    <li key={k} className="flex gap-3">
                      <StateIcon state={i.level} />
                      <div className="text-sm">
                        <div className="font-medium">
                          {href ? (
                            <AppLink href={href} className="hover:underline">
                              {i.title}
                            </AppLink>
                          ) : (
                            i.title
                          )}
                        </div>
                        <div className="text-muted-foreground">{i.detail}</div>
                      </div>
                    </li>
                  );
                })}
                {attention > SHOW && (
                  <li>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="-ml-2 text-muted-foreground"
                      onClick={() => setAllAttention(!allAttention)}
                    >
                      {allAttention ? "Show fewer" : `Show all ${attention}`}
                    </Button>
                  </li>
                )}
              </ul>
            )}
          </CardContent>
        </Card>

        {targets.length > 0 && (
          <Card className="gap-4">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                Targets
                <span className="text-sm font-normal text-muted-foreground tabular-nums">
                  {targets.length - missed.length} of {targets.length} met
                </span>
                <InfoTip label="About targets">
                  Your own goals for the 75th percentile, {filters.label.toLowerCase()}.
                  {auth?.admin && (
                    <>
                      {" "}
                      Change them in{" "}
                      <a className="text-primary underline" href={`${routes.settings}#targets`}>
                        site settings
                      </a>
                      .
                    </>
                  )}
                </InfoTip>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {missed.length === 0 ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <CircleCheck className="size-4 text-good" aria-hidden /> Every target is met.
                </p>
              ) : (
                <ul className="grid gap-1">
                  {missed.map((t, i) => {
                    const state: Rating = t.met === null ? "none" : (t.over ?? 0) >= 0.25 ? "poor" : "ni";
                    return (
                      <li key={i}>
                        <AppLink
                          href={metricHref(t.metric, t.type === "*" ? {} : { type: t.type })}
                          className="-mx-2 flex items-center gap-3 rounded-md px-2 py-1.5 text-sm transition-colors hover:bg-muted/50"
                        >
                          <StateIcon state={state} className="mt-0" />
                          <span className="min-w-0 flex-1 truncate">
                            <span className="font-medium">{t.type === "*" ? "Whole site" : t.type}</span> ·{" "}
                            {LABELS[t.metric]}
                          </span>
                          <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                            {t.p75 === null ? "no data" : `${value(t.metric, t.p75)} / ${value(t.metric, t.value)}`}
                          </span>
                          <span className="sr-only">{t.met === null ? "no data" : "missed"}</span>
                        </AppLink>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>
        )}
      </div>

      {/* 3. Detail, for when you want to dig in. */}
      <div className="mt-3 flex items-center gap-3">
        <h2 className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Explore</h2>
        <div className="h-px flex-1 bg-border" />
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            Good experiences over time
            <InfoTip label="About this chart">
              Share of page views rated good, per metric. A metric passes when at least 75% of views are good. Vertical
              lines are releases; dashed ones marked ✎ are notes.
            </InfoTip>
          </CardTitle>
          {previousTrend.length > 0 && (
            <CardAction>
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground">
                <Checkbox checked={showPrev} onCheckedChange={(c) => togglePrev(c === true)} /> Compare with previous
                period
              </label>
            </CardAction>
          )}
        </CardHeader>
        <CardContent>
          <GoodShareChart
            rows={trend}
            previous={previousTrend}
            showPrevious={showPrev}
            markers={props.deploys}
            filters={filters}
            path={path}
          />
        </CardContent>
      </Card>

      {heatmap.length > 1 && <Heatmap rows={heatmap} metricHref={metricHref} r={r} />}

      <CountryMap rows={countries} filters={filters} path={path} r={r} />

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-1.5">
            Page types
            <InfoTip label="About page types">
              Click a row to see everything for that page type.
              {auth?.admin && (
                <>
                  {" "}
                  Page types come from the page's <code className="rounded bg-muted px-1 text-xs">page-type</code> meta
                  tag, your{" "}
                  <a className="text-primary underline" href={routes.settings}>
                    template rules
                  </a>
                  , or automatic URL grouping.
                </>
              )}
            </InfoTip>
          </CardTitle>
        </CardHeader>
        <CardContent>
          {pageTypes.length === 0 ? (
            <p className="text-sm text-muted-foreground">No data yet.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page type</TableHead>
                  <TableHead className="text-right">Views</TableHead>
                  {CORE.map((m) => (
                    <TableHead key={m} colSpan={2} className="text-center">
                      {LABELS[m]}
                    </TableHead>
                  ))}
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageTypes.map((t) => {
                  const tv = views(t);
                  const href = withFilters(path, filters, { type: String(t.value) });
                  return (
                    <TableRow key={String(t.value)} className="cursor-pointer" onClick={() => visit(href)}>
                      <TableCell className="font-medium">
                        <AppLink href={href} onClick={(e) => e.stopPropagation()}>
                          {String(t.value)}
                        </AppLink>
                      </TableCell>
                      <TableCell className="text-right tabular-nums" title={tv.title}>
                        {tv.text}
                      </TableCell>
                      {CORE.map((m) => {
                        const s = split(t, m);
                        return [
                          <TableCell key={m} className="text-right">
                            <RatingPill rating={r(m, t[m])}>{value(m, t[m])}</RatingPill>
                          </TableCell>,
                          <TableCell key={`${m}-bar`} className="w-28">
                            <RatingBar {...s} />
                          </TableCell>,
                        ];
                      })}
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </AppShell>
  );
}

function MetricCard({
  m,
  summary,
  previous,
  rating: rt,
  href,
  core,
}: {
  m: Metric;
  summary: Row;
  previous: Row;
  rating: Rating;
  href: string;
  core: boolean;
}) {
  const s = split(summary, m);
  const chg = delta(summary, previous, m);
  const low = isLow(s.n);
  const changed = chg !== null && Math.abs(chg) >= 1 && s.n > 0;
  return (
    <AppLink
      href={href}
      className={cn(
        "group rounded-xl focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none xl:col-span-1",
        core ? "sm:col-span-2" : "sm:col-span-3",
      )}
    >
      <Card className="relative h-full gap-3 overflow-hidden py-4 transition-all group-hover:-translate-y-px group-hover:border-foreground/20 group-hover:shadow-md">
        {/* Core metrics carry a rating-coloured edge: they decide the pass. */}
        {core && s.n > 0 && <span aria-hidden className={cn("absolute inset-x-0 top-0 h-0.5", BAR[rt])} />}
        <CardHeader className="px-4">
          <CardDescription className="flex items-center justify-between gap-2">
            <span className="truncate">
              <span className="font-semibold text-foreground">{LABELS[m]}</span> ·{" "}
              <span title={NAMES[m]}>{PLAIN[m]}</span>
            </span>
            {core && (
              <span
                className="shrink-0 text-[10px] font-medium tracking-wide text-muted-foreground/80 uppercase"
                title="Counts towards the Core Web Vitals pass"
              >
                Core
              </span>
            )}
          </CardDescription>
          <CardTitle className="flex items-baseline gap-2 text-3xl font-semibold tabular-nums">
            {s.n ? value(m, summary[m]) : "–"}
            {s.n > 0 && (
              <span className={cn("text-base", TEXT[rt])} title={WORD[rt]}>
                {SHAPE[rt]}
                <span className="sr-only">{WORD[rt]}</span>
              </span>
            )}
          </CardTitle>
        </CardHeader>
        <CardContent className="mt-auto flex flex-col gap-2.5 px-4">
          <RatingBar {...s} />
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs">
            {low ? (
              <LowSample n={s.n} />
            ) : changed ? (
              <span
                className={cn("inline-flex items-center gap-0.5 font-medium", chg! < 0 ? "text-good" : "text-poor")}
              >
                {chg! > 0 ? <ArrowUpRight className="size-3.5" /> : <ArrowDownRight className="size-3.5" />}
                {Math.round(Math.abs(chg!))}% {chg! < 0 ? "faster" : "slower"}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-muted-foreground">
                <Minus className="size-3" />
                {!s.n ? "No data yet" : chg === null ? "No earlier data" : "No change"}
              </span>
            )}
            {s.n > 0 && <span className="ml-auto text-muted-foreground tabular-nums">{Math.round(s.good)}% good</span>}
          </div>
        </CardContent>
      </Card>
    </AppLink>
  );
}

const BAR: Record<Rating, string> = { good: "bg-good", ni: "bg-ni", poor: "bg-poor", none: "bg-transparent" };

function Heatmap({
  rows,
  metricHref,
  r,
}: {
  rows: Row[];
  metricHref: (m: string, c?: Record<string, string>) => string;
  r: (m: string, v: unknown) => Rating;
}) {
  const [m, setM] = useState<Metric>("lcp");
  const sum = (key: "type" | "device") => {
    const totals = new Map<string, number>();
    for (const row of rows) totals.set(String(row[key]), (totals.get(String(row[key])) ?? 0) + num(row.views));
    return [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  };
  const types = sum("type");
  const devices = sum("device");
  const cell = new Map(rows.map((row) => [`${row.type}|${row.device}`, row]));
  const tint: Record<Rating, string> = {
    good: "bg-good/10 hover:bg-good/20",
    ni: "bg-ni/10 hover:bg-ni/20",
    poor: "bg-poor/10 hover:bg-poor/20",
    none: "",
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          Where it's slow: page type × device
          <InfoTip label="About this table">
            p75 for each combination, coloured by rating. Click a cell to see that metric for just those visits. Cells
            with fewer than 5 page views are left blank.
          </InfoTip>
        </CardTitle>
        <CardAction>
          <Tabs switcher value={m} onValueChange={(v) => setM(v as Metric)}>
            <TabsList>
              {CORE.map((x) => (
                <TabsTrigger key={x} value={x}>
                  {LABELS[x]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </CardAction>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <table className="w-full border-separate border-spacing-1 text-sm">
          <thead>
            <tr>
              <th className="px-2 text-left font-medium text-muted-foreground">Page type</th>
              {devices.map((d) => (
                <th key={d} className="px-2 text-center font-medium text-muted-foreground">
                  {d}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {types.map((t) => (
              <tr key={t}>
                <td className="px-2 font-medium whitespace-nowrap">{t}</td>
                {devices.map((d) => {
                  const c = cell.get(`${t}|${d}`);
                  const n = c ? num(c[`${m}_n`]) : 0;
                  if (!c || n < 5) {
                    return (
                      <td key={d} className="rounded-md bg-muted/30 px-2 py-2 text-center text-muted-foreground">
                        {n ? "–" : ""}
                      </td>
                    );
                  }
                  const rt = r(m, c[m]);
                  const href = metricHref(m, { type: t, device: d });
                  return (
                    <td
                      key={d}
                      className={cn("cursor-pointer rounded-md px-2 py-2 text-center transition-colors", tint[rt])}
                      onClick={() => visit(href)}
                    >
                      <AppLink href={href} className="flex flex-col items-center" onClick={(e) => e.stopPropagation()}>
                        <span className={cn("inline-flex items-center gap-1 font-medium tabular-nums", TEXT[rt])}>
                          <span aria-hidden className="text-[0.6rem]">
                            {SHAPE[rt]}
                          </span>
                          {value(m, c[m])}
                        </span>
                        <span className="text-[11px] text-muted-foreground">{int(n)} views</span>
                      </AppLink>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

/** A page that got slower or heavier, found by the hourly check; stays until it recovers or someone says "got it". */
function NoticeItem({ n }: { n: Notice }) {
  return (
    <li className="flex gap-3">
      <StateIcon state={n.level} />
      <div className="min-w-0 flex-1 text-sm">
        <div className="font-medium break-words">
          {n.href ? (
            <AppLink href={n.href} className="hover:underline">
              {n.title}
            </AppLink>
          ) : (
            n.title
          )}
        </div>
        <div className="text-muted-foreground">
          {n.detail} <span className="whitespace-nowrap">· Since {n.since}</span>
        </div>
      </div>
      <Button
        variant="ghost"
        size="sm"
        className="-my-1 shrink-0 text-muted-foreground"
        title="Hide this for everyone until it gets clearly worse"
        onClick={() => router.post(n.dismissUrl, {}, { preserveScroll: true })}
      >
        Got it
      </Button>
    </li>
  );
}

function StateIcon({ state, className }: { state: Rating; className?: string }) {
  const cls = cn("mt-0.5 size-4 shrink-0", className);
  if (state === "good") return <CircleCheck className={cn(cls, "text-good")} aria-hidden />;
  if (state === "none") return <CircleHelp className={cn(cls, "text-muted-foreground")} aria-hidden />;
  return <CircleX className={cn(cls, state === "ni" ? "text-ni" : "text-poor")} aria-hidden />;
}

function listJoin(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
}

/** A new site's Overview: three steps, live status, and the dashboard swaps in by itself when the first page view lands. */
function SetupScreen({ shell, setup }: { shell: ShellProps; setup: Setup }) {
  const status = useInstallStatus(setup.status, setup.statusUrl);
  const receiving = isReceiving(status);
  const { routes, site } = shell;

  // The first page view has arrived: reload so the server sends the dashboard instead.
  useEffect(() => {
    if (!receiving) return;
    const id = setTimeout(() => router.reload(), 1500);
    return () => clearTimeout(id);
  }, [receiving]);

  const steps = [
    { title: "Paste the snippet", detail: "One line in the <head> of every page." },
    { title: `Open a page on ${setup.host}`, detail: "Any page, in any browser. Your own visit counts." },
    { title: "Watch it arrive", detail: "This page turns into your dashboard by itself." },
  ];

  return (
    <AppShell shell={shell} title="Overview" intro={`Let's get ${site.name} measuring. It takes about two minutes.`}>
      <ol className="grid gap-3 sm:grid-cols-3">
        {steps.map((s, i) => {
          const done = receiving;
          return (
            <li key={s.title} className="flex gap-3 rounded-xl border bg-card p-4">
              <span
                className={cn(
                  "flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold",
                  done
                    ? "bg-good text-background"
                    : i === 0
                      ? "bg-primary text-primary-foreground"
                      : "bg-muted text-muted-foreground",
                )}
              >
                {done ? <Check className="size-4" /> : i + 1}
              </span>
              <span className="min-w-0">
                <span className="block text-sm font-medium">{s.title}</span>
                <span className="block text-sm text-muted-foreground">{s.detail}</span>
              </span>
            </li>
          );
        })}
      </ol>

      <InstallStatus status={status} host={setup.host} />
      {receiving && <p className="-mt-2 text-sm text-muted-foreground">Loading your dashboard…</p>}

      <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <Card className="min-w-0">
          <CardHeader>
            <CardTitle>Your snippet</CardTitle>
            <CardDescription>
              Paste it as high in the &lt;head&gt; as you can. Pick your platform for exact steps.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid min-w-0 gap-4">
            <SnippetSteps snippet={setup.snippet} src={setup.src} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>While you wait</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-1 text-sm">
            {[
              {
                href: routes.lab,
                title: "Run a lab test",
                detail: "Test your home page in a lab browser. No snippet needed.",
              },
              { href: routes.help, title: "What the numbers mean", detail: "LCP, INP and CLS in plain English." },
              { href: routes.install, title: "More install options", detail: "Page types, releases, custom timings." },
            ].map((l) => (
              <AppLink key={l.href} href={l.href} className="-mx-2 rounded-md px-2 py-2 hover:bg-muted">
                <span className="block font-medium">{l.title} →</span>
                <span className="block text-muted-foreground">{l.detail}</span>
              </AppLink>
            ))}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}

const HOWTO_KEY = "pw.howto.dismissed";

/** A first-visit guide to reading the page. Dismissed once, per browser. */
function HowToRead() {
  const [open, setOpen] = useState(() => {
    try {
      return localStorage.getItem(HOWTO_KEY) !== "1";
    } catch {
      return false;
    }
  });
  if (!open) return null;
  const close = () => {
    setOpen(false);
    try {
      localStorage.setItem(HOWTO_KEY, "1");
    } catch {
      /* private mode: it shows again next time */
    }
  };
  return (
    <section
      aria-label="How to read this page"
      className="relative rounded-xl border border-primary/30 bg-primary/5 px-4 py-3 pr-12"
    >
      <h2 className="text-sm font-semibold">How to read this page</h2>
      <ul className="mt-1.5 grid gap-1 text-sm text-muted-foreground md:grid-cols-3 md:gap-4">
        <li>
          <strong className="font-medium text-foreground">Three numbers decide pass or fail:</strong> loading (LCP),
          responsiveness (INP) and visual stability (CLS). The other two help explain them.
        </li>
        <li>
          <strong className="font-medium text-foreground">Each number is the 75th percentile:</strong> three in four
          visits were this fast or faster. That's how Google judges a site.
        </li>
        <li>
          <strong className="font-medium text-foreground">
            <span className="text-good">●</span> good, <span className="text-ni">■</span> needs work,{" "}
            <span className="text-poor">▲</span> poor.
          </strong>{" "}
          Click any card to see where it's slow and why.
        </li>
      </ul>
      <Button
        variant="ghost"
        size="icon"
        className="absolute top-2 right-2 size-8 text-muted-foreground"
        onClick={close}
        aria-label="Dismiss: I know how to read this"
      >
        <X />
      </Button>
    </section>
  );
}
