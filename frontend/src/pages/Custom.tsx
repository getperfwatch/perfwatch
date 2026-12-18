import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { ChartFrame, TipBox, TipRow, markerLines } from "@/components/chart-kit";
import { Code, Empty, Hint, ScrollPre, Section, Tag } from "@/components/kit";
import { LinkRow, RowLink } from "@/components/tables";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { filterQuery } from "@/lib/filters";
import { int, maybe, num, shortLabel, value } from "@/lib/fmt";
import type { Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Dimension = { key: string; views: number; values: { value: string; views: number }[] };
type Point = { t: string; views: number | string; p75?: number | null; median?: number | null };
type Props = ShellProps & {
  timings: Row[];
  dimensions: Dimension[];
  timing: string;
  by: string;
  trend: Point[];
  breakdown: Row[];
};

const ms = (v: unknown) => value("ttfb", v);

const SNIPPET = `<script>
  // Time anything: performance.measure() names starting "pw:" are picked up
  performance.mark('search-start');
  // ... later ...
  performance.measure('pw:search', 'search-start');

  // Or send a number yourself (milliseconds)
  PerfWatch.timing('checkout.address', 412);

  // Label the page view, so every page can be filtered by it
  PerfWatch.dimension('plan', 'pro');
</script>
<meta name="perfwatch:dim:experiment" content="new-header">`;

export default function Custom(props: Props) {
  const { timings, dimensions, timing, by, trend, breakdown, routes, filters, deploys } = props;

  /** A link to this page with the current filters, a timing and a dimension to split by. */
  const link = (t: string, d: string, changes: Record<string, string | null> = {}) => {
    const q = new URLSearchParams(filterQuery(filters, changes));
    if (t) q.set("timing", t);
    if (d) q.set("by", d);
    return `${routes.custom}?${q.toString()}`;
  };

  return (
    <AppShell
      shell={props}
      title="Custom timings"
      intro="Your own numbers: timings your pages send with PerfWatch.timing() or performance.measure('pw:…'), and the labels (dimensions) you put on page views, which any dashboard can be filtered by."
    >
      {timings.length === 0 && dimensions.length === 0 ? (
        <Section
          title="Nothing sent yet"
          description="No page view in this range carried a custom timing or dimension. Add a few lines to your pages and they show here within minutes."
        >
          <Setup />
        </Section>
      ) : (
        <>
          <Section
            title="Timings"
            description="Each custom timing in this range, busiest first. Click one to see its trend and split it by a dimension."
          >
            {timings.length === 0 ? (
              <Empty>No custom timings in this range.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Timing</TableHead>
                      <TableHead className="text-right">Page views</TableHead>
                      <TableHead className="text-right">p75</TableHead>
                      <TableHead className="text-right">Median</TableHead>
                      <TableHead className="text-right">p95</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {timings.map((t) => {
                      const name = String(t.name);
                      const href = link(name, by);
                      return (
                        <LinkRow key={name} href={href} className={cn(name === timing && "bg-muted/50")}>
                          <TableCell className="font-medium">
                            <RowLink href={href}>
                              <Code>{name}</Code>
                            </RowLink>
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{int(num(t.views))}</TableCell>
                          <TableCell className="text-right tabular-nums">{ms(t.p75)}</TableCell>
                          <TableCell className="text-right tabular-nums">{ms(t.median)}</TableCell>
                          <TableCell className="text-right tabular-nums">{ms(t.p95)}</TableCell>
                        </LinkRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>

          {timing !== "" && <Trend name={timing} trend={trend} deploys={deploys} />}

          {timing !== "" && (
            <Section
              title={`${timing} by dimension`}
              description="Pick a dimension to compare its values. Click a value to filter every page by it."
              action={
                dimensions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5">
                    {dimensions.map((d) => (
                      <AppLink
                        key={d.key}
                        href={link(timing, d.key)}
                        className={cn(
                          "rounded-full border px-2.5 py-0.5 text-xs",
                          d.key === by
                            ? "border-primary/50 bg-secondary font-medium"
                            : "text-muted-foreground hover:text-foreground",
                        )}
                      >
                        {d.key}
                      </AppLink>
                    ))}
                  </div>
                ) : undefined
              }
            >
              {dimensions.length === 0 ? (
                <Empty>No custom dimensions yet. Add PerfWatch.dimension('plan', 'pro') to label page views.</Empty>
              ) : breakdown.length === 0 ? (
                <Empty>No page views carried both this timing and the “{by}” dimension.</Empty>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>{by}</TableHead>
                        <TableHead className="text-right">Page views</TableHead>
                        <TableHead className="text-right">p75</TableHead>
                        <TableHead className="text-right">Median</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {breakdown.map((r) => {
                        const href = link(timing, by, { [`dim.${by}`]: String(r.value) });
                        return (
                          <LinkRow key={String(r.value)} href={href}>
                            <TableCell className="font-medium">
                              <RowLink href={href}>{String(r.value)}</RowLink>
                            </TableCell>
                            <TableCell className="text-right tabular-nums">{int(num(r.views))}</TableCell>
                            <TableCell className="text-right tabular-nums">{ms(r.p75)}</TableCell>
                            <TableCell className="text-right tabular-nums">{ms(r.median)}</TableCell>
                          </LinkRow>
                        );
                      })}
                    </TableBody>
                  </Table>
                </div>
              )}
            </Section>
          )}

          <Section
            title="Dimensions"
            description="The labels your pages send. Filter the whole dashboard by one from the filter bar, or click a value."
          >
            {dimensions.length === 0 ? (
              <Empty>No custom dimensions in this range.</Empty>
            ) : (
              <div className="grid gap-4">
                {dimensions.map((d) => (
                  <div key={d.key} className="grid gap-1.5">
                    <div className="text-sm font-medium">
                      <Code>{d.key}</Code>{" "}
                      <span className="text-xs font-normal text-muted-foreground">{int(d.views)} page views</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {d.values.slice(0, 12).map((v) => (
                        <AppLink
                          key={v.value}
                          href={withDim(routes.overview, filters, d.key, v.value)}
                          className="hover:opacity-80"
                        >
                          <Tag>
                            {v.value} · {int(v.views)}
                          </Tag>
                        </AppLink>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </Section>

          <Section title="Sending more" description="Up to 10 timings (0 to 120 s) and 5 dimensions per page view.">
            <Setup />
          </Section>
        </>
      )}
    </AppShell>
  );
}

function withDim(path: string, f: Props["filters"], key: string, v: string) {
  return `${path}?${new URLSearchParams(filterQuery(f, { [`dim.${key}`]: v })).toString()}`;
}

function Setup() {
  return (
    <div className="grid gap-3">
      <ScrollPre className="overflow-x-auto rounded-md border bg-muted/40 p-3 text-xs leading-relaxed">
        {SNIPPET}
      </ScrollPre>
      <Hint>
        Names are lower-cased to <Code>a-z 0-9 _ . -</Code> (dimension names without the dot) and cut at 40 characters;
        dimension values at 100. Don't put anything personal in a value: use plan names, test variants and the like, not
        emails or ids.
      </Hint>
    </div>
  );
}

function Trend({ name, trend, deploys }: { name: string; trend: Point[]; deploys: Props["deploys"] }) {
  const config = { p75: { label: "p75", color: "var(--s-lcp)" }, median: { label: "Median", color: "var(--s-inp)" } };
  const times = trend.map((r) => r.t);
  const shown = trend.filter((r) => num(r.views) > 0);

  return (
    <Section title={`${name} over time`} description="75th percentile and median of the timing, per slot of the range.">
      {shown.length < 2 ? (
        <Empty>Not enough data for a trend yet.</Empty>
      ) : (
        <ChartFrame
          rows={trend}
          filename={`custom-${name}`}
          columns={[
            { label: "Time (UTC)", get: (r) => r.t },
            { label: "Page views", get: (r) => num(r.views), num: true },
            { label: "p75 (ms)", get: (r) => maybe(r.p75), num: true },
            { label: "Median (ms)", get: (r) => maybe(r.median), num: true },
          ]}
        >
          <ChartContainer config={config} className="aspect-auto h-60 w-full">
            <LineChart data={trend} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="t" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={shortLabel} />
              <YAxis width={56} tickLine={false} axisLine={false} tickFormatter={(v) => ms(v)} />
              {markerLines(deploys, times)}
              <Line
                dataKey="p75"
                stroke="var(--color-p75)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                dataKey="median"
                stroke="var(--color-median)"
                strokeWidth={2}
                strokeDasharray="6 4"
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Tooltip
                cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
                content={({ active, payload }) => {
                  const d = payload?.[0]?.payload as Point | undefined;
                  if (!active || !d) return null;
                  return (
                    <TipBox title={d.t}>
                      <TipRow swatch="var(--s-lcp)" label="p75" value={ms(d.p75)} />
                      <TipRow swatch="var(--s-inp)" dashed label="Median" value={ms(d.median)} />
                      <TipRow label="Page views" value={int(num(d.views))} />
                    </TipBox>
                  );
                }}
              />
              <ChartLegend content={<ChartLegendContent />} />
            </LineChart>
          </ChartContainer>
        </ChartFrame>
      )}
    </Section>
  );
}
