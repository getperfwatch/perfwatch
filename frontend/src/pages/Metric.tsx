import { useMemo } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/layouts/AppShell";
import { ChartContainer, ChartLegend, ChartLegendContent, type ChartConfig } from "@/components/ui/chart";
import {
  ChartFrame,
  PHASE_COLOURS,
  RatingPatterns,
  TipBox,
  TipRow,
  markerLines,
  ratingBands,
  ratingFill,
  ratingSwatch,
  useDrill,
} from "@/components/chart-kit";
import { Code, Empty, Hint, Section, Tag } from "@/components/kit";
import { LowSample, RatingBar, RatingPill, SHAPE, TEXT } from "@/components/rating";
import { LinkRow, RowLink, ScriptsTable, SplitTable, trimUrl } from "@/components/tables";
import { AppLink } from "@/components/app-link";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHashTab } from "@/hooks/use-hash-tab";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import {
  FIXES,
  LABELS,
  NAMES,
  delta,
  int,
  isLow,
  maybe,
  num,
  rating,
  shortLabel,
  split,
  value,
  type Thresholds,
  pageViews,
} from "@/lib/fmt";
import { Lightbulb } from "lucide-react";
import { metricPath, withFilters } from "@/lib/filters";
import type { Metric as M, Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type SplitProps = { label: string; key: string | null; rows: Row[]; sparks: Record<string, (number | null)[]> };

type Props = ShellProps & {
  metric: M;
  about: string;
  summary: Row;
  previous: Row;
  trend: Row[];
  previousTrend: Row[];
  histogram: Row[];
  splits: SplitProps[];
  parts?: Row;
  partsTrend?: Row[];
  elements?: Row[];
  resources?: Row[];
  scripts?: Row[];
};

/** Threshold as people say it: "2.5 s", "200 ms", "0.1". */
const th = (m: string, x: number) => (m === "cls" ? String(x) : x >= 1000 ? `${x / 1000} s` : `${x} ms`);

/** Compact axis label. */
const axis = (m: string, v: number) =>
  m === "cls" ? v.toFixed(2) : v >= 1000 ? `${+(v / 1000).toFixed(1)} s` : `${Math.round(v)} ms`;

export default function MetricPage(props: Props) {
  const { metric, summary, previous, thresholds, filters, routes } = props;
  const [goodT, poorT] = thresholds[metric];
  const path = metricPath(routes, metric);
  const hasWhy =
    ((metric === "lcp" || metric === "inp") && num(props.parts?.n) > 0) ||
    (metric === "cls" && !!props.elements?.length);
  const [tab, pick] = useHashTab(hasWhy ? ["time", "where", "why"] : ["time", "where"]);

  return (
    <AppShell
      shell={props}
      title={`${NAMES[metric]} (${LABELS[metric]})`}
      intro={
        <>
          {props.about} Good is {th(metric, goodT)} or less; poor is over {th(metric, poorT)}.
        </>
      }
    >
      <Headline metric={metric} summary={summary} previous={previous} thresholds={thresholds} />

      <p className="flex items-start gap-2 rounded-xl border border-dashed px-4 py-3 text-sm leading-relaxed text-muted-foreground">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-primary" aria-hidden />
        <span>
          <strong className="font-medium text-foreground">Usually fixed by</strong> {FIXES[metric]} The tabs below show
          when, where and why it's slow on your site.
        </span>
      </p>

      <Tabs value={tab} onValueChange={pick} className="gap-5">
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="time">Over time</TabsTrigger>
          <TabsTrigger value="where">Where it's slow</TabsTrigger>
          {hasWhy && <TabsTrigger value="why">Why</TabsTrigger>}
        </TabsList>
        <TabsContent value="time" className="flex flex-col gap-5">
          <div className="grid gap-5 xl:grid-cols-5">
            <Section
              className="xl:col-span-3"
              title="Over time"
              description="p75 against Google's limits, and below it the share of page views in each rating. The dashed line is the period before."
            >
              <OverTime {...props} path={path} />
            </Section>
            <Section
              className="xl:col-span-2"
              title="Distribution"
              description="How many page views fall at each value. Plain bars are good, striped need improvement, cross-hatched are poor."
            >
              <Histogram metric={metric} rows={props.histogram} thresholds={thresholds} />
            </Section>
          </div>
        </TabsContent>
        <TabsContent value="where" className="flex flex-col gap-5">
          <p className="text-sm text-muted-foreground">
            The busiest few in each breakdown. Click a row to filter the whole dashboard to it.
          </p>
          <div className="grid gap-5 lg:grid-cols-2">
            {props.splits.map((s) => (
              <Section key={s.label} title={`By ${s.label.toLowerCase()}`}>
                {s.rows.length ? (
                  <SplitTable
                    m={metric}
                    label={s.label}
                    filterKey={s.key}
                    rows={s.rows}
                    sparks={s.sparks}
                    thresholds={thresholds}
                    hrefFor={(v) =>
                      s.key && v !== "(not set)" ? `${withFilters(path, filters, { [s.key]: v })}#where` : null
                    }
                  />
                ) : (
                  <Empty>No data.</Empty>
                )}
              </Section>
            ))}
          </div>
        </TabsContent>
        {hasWhy && (
          <TabsContent value="why" className="flex flex-col gap-5">
            {metric === "lcp" && num(props.parts?.n) > 0 && <LcpDetails {...props} path={path} />}
            {metric === "inp" && num(props.parts?.n) > 0 && <InpDetails {...props} path={path} />}
            {metric === "cls" && !!props.elements?.length && (
              <ClsElements elements={props.elements} thresholds={thresholds} />
            )}
          </TabsContent>
        )}
      </Tabs>
    </AppShell>
  );
}

function Headline({
  metric,
  summary,
  previous,
  thresholds,
}: {
  metric: M;
  summary: Row;
  previous: Row;
  thresholds: Thresholds;
}) {
  const s = split(summary, metric);
  const v = summary[metric];
  const r = rating(thresholds, metric, v);
  const chg = delta(summary, previous, metric);
  return (
    <Section>
      <div className="flex flex-wrap items-center gap-x-10 gap-y-4">
        <div>
          <div className="text-xs text-muted-foreground">75th percentile</div>
          <div
            className={cn(
              "flex items-baseline gap-2 text-4xl font-semibold tracking-tight tabular-nums",
              s.n ? TEXT[r] : "text-muted-foreground",
            )}
          >
            {s.n ? value(metric, v) : "–"}
            {s.n > 0 && (
              <span className="text-base" aria-hidden>
                {SHAPE[r]}
              </span>
            )}
          </div>
          {chg !== null && Math.abs(chg) >= 1 && (
            <div className={cn("text-xs font-medium", chg < 0 ? "text-good" : "text-poor")}>
              {chg > 0 ? "▲" : "▼"} {Math.round(Math.abs(chg))}% vs previous period ({value(metric, previous[metric])})
            </div>
          )}
        </div>
        <div className="min-w-64 flex-1">
          <RatingBar good={s.good} ni={s.ni} poor={s.poor} className="h-2.5" />
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span>
              <span className="text-good">{SHAPE.good}</span> {Math.round(s.good)}% good
            </span>
            <span>
              <span className="text-ni">{SHAPE.ni}</span> {Math.round(s.ni)}% needs improvement
            </span>
            <span>
              <span className="text-poor">{SHAPE.poor}</span> {Math.round(s.poor)}% poor
            </span>
            <span>{pageViews(s.n)} measured</span>
            {isLow(s.n) && <LowSample n={s.n} />}
          </div>
        </div>
      </div>
    </Section>
  );
}

type TrendPoint = {
  t: string;
  p75: number | null;
  prev: number | null;
  pt: string;
  n: number;
  good: number | null;
  ni: number | null;
  poor: number | null;
};

function OverTime({ metric, trend, previousTrend, thresholds, deploys, filters, path }: Props & { path: string }) {
  const [goodT, poorT] = thresholds[metric];
  const { drillable, drill } = useDrill(filters, path);
  const data = useMemo<TrendPoint[]>(
    () =>
      trend.map((r, i) => {
        const s = split(r, metric);
        const pr = previousTrend[i];
        return {
          t: String(r.t).slice(0, 16),
          p75: maybe(r[metric]),
          prev: pr ? maybe(pr[metric]) : null,
          pt: pr ? String(pr.pt ?? "").slice(0, 16) : "",
          n: s.n,
          good: s.n ? s.good : null,
          ni: s.n ? s.ni : null,
          poor: s.n ? s.poor : null,
        };
      }),
    [trend, previousTrend, metric],
  );
  // The axis always reaches a fifth past the poor threshold, so all three bands show and a good line sits
  // visibly far from poor; values above that stretch it further, plus 10%. The bands stop at the same top.
  const top = Math.max(poorT * 1.2, ...data.flatMap((d) => [(d.p75 ?? 0) * 1.1, (d.prev ?? 0) * 1.1]));
  if (!data.length) return <Empty>No page views in this period yet.</Empty>;
  const times = data.map((d) => d.t);
  const hasPrev = data.some((d) => d.prev !== null);
  const color = `var(--s-${metric})`;
  const lineConfig: ChartConfig = {
    p75: { label: `${LABELS[metric]} p75`, color },
    prev: { label: "p75, period before", color: "var(--muted-foreground)" },
  };
  const shareConfig: ChartConfig = {
    good: { label: "Good", color: "var(--good)" },
    ni: { label: "Needs improvement", color: "var(--ni)", icon: ratingSwatch("share", "ni") },
    poor: { label: "Poor", color: "var(--poor)", icon: ratingSwatch("share", "poor") },
  };
  const onClick = (s: { activeTooltipIndex?: unknown } | null) => drill(data[Number(s?.activeTooltipIndex)]?.t);
  const pct = (v: number | null) => (v == null ? null : `${Math.round(v)}%`);

  return (
    <ChartFrame
      rows={data}
      filename={`${metric}-over-time`}
      hint={drillable ? "Click a slot to zoom into that time." : undefined}
      columns={[
        { label: "Time", get: (d) => d.t },
        { label: "p75", get: (d) => value(metric, d.p75), num: true },
        ...(hasPrev ? [{ label: "p75 period before", get: (d: TrendPoint) => value(metric, d.prev), num: true }] : []),
        { label: "% good", get: (d) => pct(d.good), num: true },
        { label: "% needs improvement", get: (d) => pct(d.ni), num: true },
        { label: "% poor", get: (d) => pct(d.poor), num: true },
        { label: "Views", get: (d) => d.n, num: true },
      ]}
    >
      <ChartContainer
        config={lineConfig}
        className="aspect-auto h-80 w-full"
        style={drillable ? { cursor: "zoom-in" } : undefined}
      >
        <LineChart
          data={data}
          margin={{ top: 16, right: 12, left: 4, bottom: 0 }}
          syncId="metric-trend"
          onClick={onClick}
        >
          <CartesianGrid vertical={false} />
          <XAxis dataKey="t" tickFormatter={shortLabel} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis
            width={52}
            tickLine={false}
            axisLine={false}
            tickFormatter={(v: number) => axis(metric, v)}
            domain={[0, top]}
          />
          {ratingBands(goodT, poorT, { top })}
          <ReferenceLine
            y={goodT}
            stroke="var(--good)"
            strokeDasharray="3 3"
            label={{
              value: `good ≤ ${th(metric, goodT)}`,
              position: "insideBottomRight",
              fill: "var(--muted-foreground)",
              fontSize: 10,
            }}
          />
          <ReferenceLine
            y={poorT}
            stroke="var(--poor)"
            strokeDasharray="3 3"
            label={{
              value: `poor > ${th(metric, poorT)}`,
              position: "insideTopRight",
              fill: "var(--muted-foreground)",
              fontSize: 10,
            }}
          />
          {markerLines(deploys, times)}
          {hasPrev && (
            <Line
              dataKey="prev"
              stroke="var(--color-prev)"
              strokeWidth={1.5}
              strokeDasharray="5 4"
              dot={false}
              connectNulls
              isAnimationActive={false}
            />
          )}
          <Line
            dataKey="p75"
            stroke="var(--color-p75)"
            strokeWidth={2}
            dot={data.length < 40 ? { r: 2.5, strokeWidth: 0, fill: "var(--color-p75)" } : false}
            activeDot={{ r: 4 }}
            connectNulls
            isAnimationActive={false}
          />
          <Tooltip
            cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as TrendPoint | undefined;
              if (!active || !d) return null;
              return (
                <TipBox title={d.t}>
                  <TipRow
                    swatch={color}
                    label="p75"
                    value={`${value(metric, d.p75)} ${d.p75 != null ? SHAPE[rating(thresholds, metric, d.p75)] : ""}`}
                  />
                  {hasPrev && (
                    <TipRow
                      swatch="var(--muted-foreground)"
                      dashed
                      label={`before (${d.pt})`}
                      value={value(metric, d.prev)}
                    />
                  )}
                  <TipRow label="views" value={int(d.n)} />
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </LineChart>
      </ChartContainer>
      <ChartContainer
        config={shareConfig}
        className="aspect-auto h-48 w-full"
        style={drillable ? { cursor: "zoom-in" } : undefined}
      >
        <BarChart
          data={data}
          margin={{ top: 4, right: 12, left: 4, bottom: 0 }}
          syncId="metric-trend"
          onClick={onClick}
          barCategoryGap="12%"
        >
          <RatingPatterns prefix="share" />
          <CartesianGrid vertical={false} />
          <XAxis dataKey="t" tickFormatter={shortLabel} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis
            width={52}
            tickLine={false}
            axisLine={false}
            domain={[0, 100]}
            ticks={[0, 50, 100]}
            tickFormatter={(v: number) => `${v}%`}
          />
          <Bar dataKey="good" stackId="s" fill="var(--good)" maxBarSize={28} isAnimationActive={false} />
          <Bar dataKey="ni" stackId="s" fill="url(#share-ni)" maxBarSize={28} isAnimationActive={false} />
          <Bar
            dataKey="poor"
            stackId="s"
            fill="url(#share-poor)"
            maxBarSize={28}
            radius={[3, 3, 0, 0]}
            isAnimationActive={false}
          />
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as TrendPoint | undefined;
              if (!active || !d) return null;
              return (
                <TipBox title={d.t}>
                  <TipRow swatch="var(--good)" label={`${SHAPE.good} good`} value={pct(d.good) ?? "–"} />
                  <TipRow swatch="var(--ni)" label={`${SHAPE.ni} needs improvement`} value={pct(d.ni) ?? "–"} />
                  <TipRow swatch="var(--poor)" label={`${SHAPE.poor} poor`} value={pct(d.poor) ?? "–"} />
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}

function Histogram({ metric, rows, thresholds }: { metric: M; rows: Row[]; thresholds: Thresholds }) {
  const [goodT, poorT] = thresholds[metric];
  const total = rows.reduce((s, r) => s + num(r.n), 0);
  if (!total) return <Empty>No page views in this range.</Empty>;
  if (total < 20)
    return (
      <Empty>
        Only {total} page view{total === 1 ? "" : "s"} in this range. The distribution appears from 20; try a longer
        range.
      </Empty>
    );
  const data = rows.map((r, i) => {
    const b = num(r.bucket);
    return {
      label: value(metric, b) + (i === rows.length - 1 ? "+" : ""),
      n: num(r.n),
      r: b < goodT ? "good" : b < poorT ? "ni" : "poor",
    };
  });
  return (
    <ChartFrame
      rows={data}
      filename={`${metric}-distribution`}
      columns={[
        { label: "From", get: (d) => d.label },
        { label: "Page views", get: (d) => d.n, num: true },
        { label: "Rating", get: (d) => d.r },
      ]}
    >
      <ChartContainer
        config={{ n: { label: "Page views", color: "var(--good)" } }}
        className="aspect-auto h-[26rem] w-full xl:h-[25rem]"
      >
        <BarChart data={data} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} barCategoryGap={2}>
          <RatingPatterns prefix="hist" />
          <CartesianGrid vertical={false} />
          <XAxis dataKey="label" tickLine={false} axisLine={false} minTickGap={12} />
          <YAxis
            width={44}
            tickLine={false}
            axisLine={false}
            allowDecimals={false}
            tickFormatter={(v: number) => int(v)}
          />
          <Bar dataKey="n" radius={[3, 3, 0, 0]} isAnimationActive={false}>
            {data.map((d, i) => (
              <Cell key={i} fill={ratingFill("hist", d.r)} />
            ))}
          </Bar>
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
              if (!active || !d) return null;
              return (
                <TipBox title={`${d.label} ${SHAPE[d.r as "good"]}`}>
                  <TipRow label="page views" value={int(d.n)} />
                </TipBox>
              );
            }}
          />
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}

/** Horizontal bar split into phases with their ms, plus a legend underneath. */
function PhaseBar({ parts, keys, prefix = "" }: { parts: Row; keys: string[]; prefix?: string }) {
  const vals = keys.map((k) => num(parts[prefix + k]));
  const sum = Math.max(
    1,
    vals.reduce((a, b) => a + b, 0),
  );
  return (
    <div
      className="flex h-7 w-full gap-0.5 overflow-hidden rounded-md"
      role="img"
      aria-label={keys.map((k, i) => `${k.replace("_", " ")} ${vals[i]} ms`).join(", ")}
    >
      {vals.map((v, i) =>
        v > 0 ? (
          <div
            key={keys[i]}
            className="flex min-w-0 items-center justify-center overflow-hidden text-[0.7rem] font-medium whitespace-nowrap text-white first:rounded-l-md last:rounded-r-md"
            style={{ width: `${(100 * v) / sum}%`, background: PHASE_COLOURS[i] }}
            title={`${v} ms`}
          >
            {(100 * v) / sum > 9 ? `${v} ms` : ""}
          </div>
        ) : null,
      )}
    </div>
  );
}

function PhaseLegend({ names }: { names: string[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {names.map((n, i) => (
        <span key={n} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-[3px]" style={{ background: PHASE_COLOURS[i] }} />
          {n}
        </span>
      ))}
    </div>
  );
}

function PartsTrend({
  rows,
  keys,
  names,
  deploys,
  filters,
  path,
  filename,
}: {
  rows: Row[];
  keys: string[];
  names: string[];
  deploys: Props["deploys"];
  filters: Props["filters"];
  path: string;
  filename: string;
}) {
  const { drillable, drill } = useDrill(filters, path);
  const data = rows.map((r) => {
    const p: Record<string, string | number | null> = { t: String(r.t).slice(0, 16), n: num(r.n) };
    for (const k of keys) p[k] = maybe(r[k]);
    return p;
  });
  const config: ChartConfig = Object.fromEntries(keys.map((k, i) => [k, { label: names[i], color: PHASE_COLOURS[i] }]));
  return (
    <ChartFrame
      rows={data}
      filename={filename}
      hint={drillable ? "Click a slot to zoom into that time." : undefined}
      columns={[
        { label: "Time", get: (d) => d.t },
        ...keys.map((k, i) => ({ label: `${names[i]} (ms)`, get: (d: (typeof data)[number]) => d[k], num: true })),
      ]}
    >
      <ChartContainer
        config={config}
        className="aspect-auto h-56 w-full"
        style={drillable ? { cursor: "zoom-in" } : undefined}
      >
        <BarChart
          data={data}
          margin={{ top: 16, right: 12, left: 4, bottom: 0 }}
          onClick={(s) => drill(String(data[Number(s?.activeTooltipIndex)]?.t ?? ""))}
        >
          <CartesianGrid vertical={false} />
          <XAxis dataKey="t" tickFormatter={shortLabel} tickLine={false} axisLine={false} minTickGap={24} />
          <YAxis width={52} tickLine={false} axisLine={false} tickFormatter={(v: number) => axis("ms", v)} />
          {markerLines(
            deploys,
            data.map((d) => String(d.t)),
          )}
          {keys.map((k, i) => (
            <Bar
              key={k}
              dataKey={k}
              stackId="s"
              fill={`var(--color-${k})`}
              maxBarSize={28}
              radius={i === keys.length - 1 ? [3, 3, 0, 0] : 0}
              isAnimationActive={false}
            />
          ))}
          <Tooltip
            cursor={{ fill: "var(--muted)", opacity: 0.5 }}
            content={({ active, payload }) => {
              const d = payload?.[0]?.payload as (typeof data)[number] | undefined;
              if (!active || !d) return null;
              const total = keys.reduce((s, k) => s + num(d[k]), 0);
              return (
                <TipBox title={d.t}>
                  {[...keys].reverse().map((k) => (
                    <TipRow
                      key={k}
                      swatch={PHASE_COLOURS[keys.indexOf(k)]}
                      label={names[keys.indexOf(k)]}
                      value={d[k] == null ? "–" : `${int(num(d[k]))} ms`}
                    />
                  ))}
                  <div className="mt-1 border-t pt-1">
                    <TipRow label="Total" value={`${int(total)} ms`} />
                  </div>
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
        </BarChart>
      </ChartContainer>
    </ChartFrame>
  );
}

const LCP_PARTS: Record<string, string> = {
  ttfb: "Time to first byte",
  load_delay: "Resource load delay",
  load_time: "Resource load time",
  render_delay: "Element render delay",
};
const LCP_ADVICE: Record<string, string> = {
  ttfb: ": look at server response and caching.",
  load_delay: ": the LCP image is discovered late. Preload it or remove lazy-loading.",
  load_time: ": the LCP file is large or slow to download. Compress it or serve it from a CDN.",
  render_delay: ": something blocks rendering after the file arrives (CSS, fonts or JavaScript).",
};

function biggest(parts: Row, keys: string[]) {
  return [...keys].sort((a, b) => num(parts[`slow_${b}`]) - num(parts[`slow_${a}`]))[0];
}

function LcpDetails(props: Props & { path: string }) {
  const { parts = {}, partsTrend = [], elements = [], resources = [], thresholds } = props;
  const keys = Object.keys(LCP_PARTS);
  const big = biggest(parts, keys);
  const [goodT] = thresholds.lcp;
  return (
    <>
      <Section
        title="Where LCP time goes"
        description={
          <>
            Average time in each phase. For slow page views the biggest part is{" "}
            <strong className="text-foreground">{LCP_PARTS[big].toLowerCase()}</strong>
            {LCP_ADVICE[big]}
          </>
        }
      >
        <div className="grid gap-3">
          <div className="grid gap-1.5">
            <div className="text-xs text-muted-foreground">All page views</div>
            <PhaseBar parts={parts} keys={keys} />
          </div>
          <div className="grid gap-1.5">
            <div className="text-xs text-muted-foreground">Slow page views (LCP over {th("lcp", goodT)})</div>
            <PhaseBar parts={parts} keys={keys} prefix="slow_" />
          </div>
          <PhaseLegend names={Object.values(LCP_PARTS)} />
          {partsTrend.filter((r) => num(r.n)).length > 1 && (
            <div className="mt-3 grid gap-1">
              <h3 className="text-sm font-medium">Over time</h3>
              <Hint>Average of each phase per slot. After a release, the part that grew is where to look.</Hint>
              <PartsTrend
                rows={partsTrend}
                keys={keys}
                names={Object.values(LCP_PARTS)}
                deploys={props.deploys}
                filters={props.filters}
                path={props.path}
                filename="lcp-parts"
              />
            </div>
          )}
        </div>
      </Section>

      <div className="grid gap-5 lg:grid-cols-2">
        <Section title="LCP elements" description="The element that was the largest paint, and how fast it was.">
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Element</TableHead>
                  <TableHead className="text-right">Views</TableHead>
                  <TableHead className="text-right">p75</TableHead>
                  <TableHead className="text-right">Render delay</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {elements.map((e, i) => (
                  <TableRow key={i}>
                    <TableCell className="max-w-72">
                      <Code>{String(e.element)}</Code>
                      <div className="mt-0.5 text-xs text-muted-foreground">{e.template}</div>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{int(num(e.n))}</TableCell>
                    <TableCell className="text-right">
                      <RatingPill rating={rating(thresholds, "lcp", e.p75)}>{value("lcp", e.p75)}</RatingPill>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{int(num(e.render_delay))} ms</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        </Section>
        <Section title="LCP resources" description="Images and other files that became the LCP element.">
          {resources.length === 0 ? (
            <Empty>LCP was text on every page view (no file to load).</Empty>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>File</TableHead>
                    <TableHead className="text-right">Views</TableHead>
                    <TableHead className="text-right">p75</TableHead>
                    <TableHead className="text-right">Load delay</TableHead>
                    <TableHead className="text-right">Load time</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {resources.map((r, i) => (
                    <TableRow key={i}>
                      <TableCell className="max-w-72" title={String(r.resource)}>
                        <Code>{trimUrl(r.resource, 70)}</Code>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{int(num(r.n))}</TableCell>
                      <TableCell className="text-right">
                        <RatingPill rating={rating(thresholds, "lcp", r.p75)}>{value("lcp", r.p75)}</RatingPill>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{int(num(r.load_delay))} ms</TableCell>
                      <TableCell className="text-right tabular-nums">{int(num(r.load_time))} ms</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </Section>
      </div>
    </>
  );
}

const INP_PARTS: Record<string, string> = {
  input_delay: "Input delay",
  processing: "Processing",
  presentation: "Presentation delay",
};
const INP_ADVICE: Record<string, string> = {
  input_delay: ": the main thread was busy when the visitor clicked, usually with other scripts.",
  processing: ": the event handlers themselves are slow. Check the scripts below.",
  presentation: ": rendering the next frame is slow (large DOM or layout changes).",
};

function InpDetails(props: Props & { path: string }) {
  const { parts = {}, partsTrend = [], elements = [], scripts = [], thresholds, routes, filters } = props;
  const keys = Object.keys(INP_PARTS);
  const big = biggest(parts, keys);
  return (
    <>
      <Section
        title="Where interaction time goes"
        description={
          <>
            For slow interactions the biggest part is{" "}
            <strong className="text-foreground">{INP_PARTS[big].toLowerCase()}</strong>
            {INP_ADVICE[big]}
          </>
        }
      >
        <div className="grid gap-3">
          <PhaseBar parts={parts} keys={keys} prefix="slow_" />
          <PhaseLegend names={Object.values(INP_PARTS)} />
          {partsTrend.filter((r) => num(r.n)).length > 1 && (
            <div className="mt-3 grid gap-1">
              <h3 className="text-sm font-medium">Over time, all interactions</h3>
              <PartsTrend
                rows={partsTrend}
                keys={keys}
                names={Object.values(INP_PARTS)}
                deploys={props.deploys}
                filters={filters}
                path={props.path}
                filename="inp-phases"
              />
            </div>
          )}
        </div>
      </Section>

      <Section
        title="Interactions by element"
        description="What visitors clicked or typed into, most slow interactions first."
      >
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Element</TableHead>
                <TableHead className="text-right">Interactions</TableHead>
                <TableHead className="text-right">Slow</TableHead>
                <TableHead className="text-right">p75</TableHead>
                <TableHead className="min-w-40">Delay / processing / presentation</TableHead>
                <TableHead>Longest script</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {elements.map((e, i) => (
                <TableRow key={i}>
                  <TableCell className="max-w-64">
                    <Code>{String(e.element)}</Code> <Tag>{String(e.type || "n/a")}</Tag>
                    <div className="mt-0.5 text-xs text-muted-foreground">{e.template}</div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{int(num(e.n))}</TableCell>
                  <TableCell className="text-right tabular-nums">{int(num(e.slow))}</TableCell>
                  <TableCell className="text-right">
                    <RatingPill rating={rating(thresholds, "inp", e.p75)}>{value("inp", e.p75)}</RatingPill>
                  </TableCell>
                  <TableCell>
                    <div className="flex h-1.5 w-full gap-0.5 overflow-hidden rounded-full">
                      {keys.map((k, j) => {
                        const tot = Math.max(
                          1,
                          keys.reduce((s, x) => s + num(e[x]), 0),
                        );
                        return (
                          <span
                            key={k}
                            className="h-full rounded-full"
                            style={{ width: `${(100 * num(e[k])) / tot}%`, background: PHASE_COLOURS[j] }}
                          />
                        );
                      })}
                    </div>
                    <div className="mt-1 text-xs text-muted-foreground tabular-nums">
                      {keys.map((k) => int(num(e[k]))).join(" / ")} ms
                    </div>
                  </TableCell>
                  <TableCell className="max-w-64">
                    {e.script ? (
                      <>
                        <Code>{trimUrl(e.script, 60)}</Code> {num(e.third_party) > 0 && <Tag>3rd party</Tag>}
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">not attributed</span>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      {scripts.length > 0 && (
        <Section
          title="Scripts running during interactions"
          description={
            <>
              The script that ran longest during each interaction, grouped by host.{" "}
              <AppLink
                className="text-primary underline-offset-4 hover:underline"
                href={withFilters(routes.third, filters)}
              >
                All scripts and third parties
              </AppLink>
            </>
          }
        >
          <ScriptsTable scripts={scripts} thresholds={thresholds} />
        </Section>
      )}
    </>
  );
}

function ClsElements({ elements, thresholds }: { elements: Row[]; thresholds: Thresholds }) {
  return (
    <Section
      title="Elements that shift"
      description="The element that moved most in each page view's largest layout shift. Give it a fixed size, or reserve space before content loads above it."
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Element</TableHead>
              <TableHead className="text-right">Page views</TableHead>
              <TableHead className="text-right">Shifted noticeably</TableHead>
              <TableHead className="text-right">Poor</TableHead>
              <TableHead className="text-right">p75 CLS</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {elements.map((e, i) => (
              <LinkRow key={i}>
                <TableCell className="max-w-80">
                  <RowLink>
                    <Code>{String(e.element)}</Code>
                  </RowLink>
                  <div className="mt-0.5 text-xs text-muted-foreground">{e.template}</div>
                </TableCell>
                <TableCell className="text-right tabular-nums">{int(num(e.n))}</TableCell>
                <TableCell className="text-right tabular-nums">{int(num(e.shifted))}</TableCell>
                <TableCell className="text-right tabular-nums">{int(num(e.poor))}</TableCell>
                <TableCell className="text-right">
                  <RatingPill rating={rating(thresholds, "cls", e.p75)}>{value("cls", e.p75)}</RatingPill>
                </TableCell>
              </LinkRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}
