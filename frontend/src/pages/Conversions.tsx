import { useState } from "react";
import { Bar, BarChart, CartesianGrid, Cell, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { ChartFrame, TipBox, TipRow } from "@/components/chart-kit";
import { Code, CopyBlock, Empty, Hint, Section } from "@/components/kit";
import { SHAPE, TEXT, WORD } from "@/components/rating";
import { LinkRow, RowLink } from "@/components/tables";
import { Card } from "@/components/ui/card";
import { ChartContainer } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { LABELS, int, num, value } from "@/lib/fmt";
import { withFilters } from "@/lib/filters";
import type { Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Bucket = { from: number; to: number | null; sessions: number; conversions: number };
type M = "lcp" | "inp" | "cls" | "ttfb";
type Props = ShellProps & {
  enabled: boolean;
  summary: {
    sessions: number;
    conversions: number;
    values: { currency: string; value: number; conversions: number }[];
    names: { name: string; n: string | number }[];
  };
  byRating: Row;
  buckets: Partial<Record<M, Bucket[]>>;
  types: Row[];
  settingsUrl: string | null;
};

const METRICS: M[] = ["lcp", "inp", "cls", "ttfb"];
/** Below this many visits a rate is too noisy to read. */
const MIN = 30;

const rate = (c: unknown, n: unknown) => (num(n) ? (100 * num(c)) / num(n) : null);
const rateText = (r: number | null) => (r === null ? "–" : `${r.toFixed(r < 10 ? 2 : 1)}%`);

function bucketLabel(m: M, b: Bucket) {
  const f = (v: number) => (m === "cls" ? String(v) : m === "inp" ? `${v}` : v >= 1000 ? `${v / 1000}` : `${v}`);
  const unit = m === "cls" ? "" : m === "inp" || (b.to ?? b.from) < 1000 ? " ms" : " s";
  if (b.to === null) return `> ${f(b.from)}${unit}`;
  if (b.from === 0) return `≤ ${f(b.to)}${unit}`;
  return `${f(b.from)}–${f(b.to)}${unit}`;
}

export default function Conversions(props: Props) {
  const { enabled, summary, settingsUrl } = props;
  const has = summary.sessions > 0;

  return (
    <AppShell
      shell={props}
      title="Conversions"
      intro="Do faster pages sell more? Each visit is grouped by how fast its first page was, then compared on how often it went on to convert."
    >
      {!enabled && !has ? (
        <Section
          title="Conversion tracking is off"
          description="It links the pages of one visit with a random ID kept in the browser tab's session storage. No cookies, and nothing that identifies a person, but it's off until you choose to use it."
        >
          {settingsUrl ? (
            <Hint>
              Turn on “Track conversions” in{" "}
              <AppLink className="text-primary hover:underline" href={`${settingsUrl}#s-conv`}>
                Site settings
              </AppLink>
              , then mark the pages that convert (below). The snippet stays the same.
            </Hint>
          ) : (
            <Hint>Ask an admin to turn on “Track conversions” in this site's settings.</Hint>
          )}
        </Section>
      ) : !has ? (
        <Section
          title="Waiting for visits"
          description="Tracking is on. Visits show here once someone lands on the site, within about five minutes. Make sure the converting pages are marked (below)."
        />
      ) : (
        <Results {...props} />
      )}
      <Setup />
    </AppShell>
  );
}

function Results({ summary, byRating, buckets, types, filters, routes }: Props) {
  const [m, setM] = useState<M>("lcp");
  const overall = rate(summary.conversions, summary.sessions);
  const good = rate(byRating[`${m}_good_c`], byRating[`${m}_good_n`]);
  const poor = rate(byRating[`${m}_poor_c`], byRating[`${m}_poor_n`]);
  const enough = num(byRating[`${m}_good_n`]) >= MIN && num(byRating[`${m}_poor_n`]) >= MIN;
  const rows = (buckets[m] ?? []).map((b) => ({
    ...b,
    label: bucketLabel(m, b),
    rate: rate(b.conversions, b.sessions),
    thin: b.sessions < MIN,
  }));

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Visits" value={int(summary.sessions)} detail="Starting in this range" />
        <StatCard
          label="Converted"
          value={int(summary.conversions)}
          detail={summary.names.map((n) => `${n.name} ${int(num(n.n))}`).join(" · ") || "–"}
        />
        <StatCard label="Conversion rate" value={rateText(overall)} detail="Visits that converted at least once" />
        <StatCard
          label="Conversion value"
          value={summary.values.length ? money(summary.values[0]) : "–"}
          detail={
            summary.values.length > 1
              ? `Plus ${summary.values.slice(1).map(money).join(" · ")}`
              : summary.values.length
                ? "Sum of the values sent"
                : "Send a value to see revenue"
          }
        />
      </div>

      <Section
        title="Conversion rate by landing page speed"
        description="Visits grouped by how their first page performed. Bars with fewer than 30 visits are hatched: too few to read much into."
        action={
          <Tabs switcher value={m} onValueChange={(v) => setM(v as M)}>
            <TabsList>
              {METRICS.map((x) => (
                <TabsTrigger key={x} value={x}>
                  {LABELS[x]}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        }
      >
        <div className="grid gap-4">
          {enough && good !== null && poor !== null && (
            <p className="text-sm">
              Visits whose first page had a <span className="font-medium">good {LABELS[m]}</span> converted at{" "}
              {rateText(good)}, against {rateText(poor)} when it was <span className="font-medium">poor</span>
              {poor > 0 && good > poor ? (
                <>
                  : <span className="font-semibold">{(good / poor).toFixed(1)}×</span> as often.
                </>
              ) : (
                "."
              )}
            </p>
          )}
          <ChartFrame
            rows={rows}
            filename={`conversion-by-${m}`}
            columns={[
              { label: `Landing ${LABELS[m]}`, get: (r) => r.label },
              { label: "Visits", get: (r) => r.sessions, num: true },
              { label: "Converted", get: (r) => r.conversions, num: true },
              { label: "Conversion rate %", get: (r) => (r.rate === null ? null : r.rate.toFixed(2)), num: true },
            ]}
          >
            <ChartContainer
              config={{ rate: { label: "Conversion rate", color: "var(--s-lcp)" } }}
              className="aspect-auto h-60 w-full"
            >
              <BarChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
                <defs>
                  <pattern
                    id="conv-thin"
                    width="6"
                    height="6"
                    patternUnits="userSpaceOnUse"
                    patternTransform="rotate(45)"
                  >
                    <rect width="6" height="6" fill="var(--s-lcp)" fillOpacity="0.35" />
                    <line x1="0" y1="0" x2="0" y2="6" stroke="var(--s-lcp)" strokeWidth="2" />
                  </pattern>
                </defs>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="label" tickLine={false} axisLine={false} interval={0} fontSize={11} />
                <YAxis width={44} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} />
                <Bar dataKey="rate" radius={[4, 4, 0, 0]} isAnimationActive={false}>
                  {rows.map((r, i) => (
                    <Cell key={i} fill={r.thin ? "url(#conv-thin)" : "var(--color-rate)"} />
                  ))}
                </Bar>
                <Tooltip
                  cursor={{ fill: "var(--muted)", opacity: 0.4 }}
                  content={({ active, payload }) => {
                    const d = payload?.[0]?.payload as (typeof rows)[number] | undefined;
                    if (!active || !d) return null;
                    return (
                      <TipBox title={`Landing ${LABELS[m]} ${d.label}`}>
                        <TipRow label="Conversion rate" value={rateText(d.rate)} />
                        <TipRow label="Visits" value={int(d.sessions)} />
                        <TipRow label="Converted" value={int(d.conversions)} />
                        {d.thin && <div className="text-muted-foreground">Too few visits to rely on</div>}
                      </TipBox>
                    );
                  }}
                />
              </BarChart>
            </ChartContainer>
          </ChartFrame>
          <RatingTable byRating={byRating} />
        </div>
      </Section>

      <Section
        title="By landing page type"
        description="Where visits start, how often they convert, and how fast that first page was for visits that converted and those that didn't."
      >
        {types.length === 0 ? (
          <Empty>No visits in this range.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Landing page type</TableHead>
                  <TableHead className="text-right">Visits</TableHead>
                  <TableHead className="text-right">Conversion rate</TableHead>
                  <TableHead className="text-right">LCP: converted / didn't</TableHead>
                  <TableHead className="text-right">INP: converted / didn't</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {types.map((t) => {
                  const href = withFilters(routes.conversions, filters, { type: String(t.type) });
                  return (
                    <LinkRow key={String(t.type)} href={href}>
                      <TableCell className="font-medium">
                        <RowLink href={href}>{t.type}</RowLink>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{int(num(t.sessions))}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {rateText(rate(t.conversions, t.sessions))}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {value("lcp", t.lcp_conv)} / {value("lcp", t.lcp_other)}
                      </TableCell>
                      <TableCell className="text-right whitespace-nowrap tabular-nums">
                        {value("inp", t.inp_conv)} / {value("inp", t.inp_other)}
                      </TableCell>
                    </LinkRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>
        )}
        <Hint className="mt-3">
          This shows what happens together, not what causes what: fast and slow visits can differ in other ways (device,
          traffic source). Use it to size the opportunity, and releases to check a speed fix actually moved conversion.
        </Hint>
      </Section>
    </>
  );
}

function RatingTable({ byRating }: { byRating: Row }) {
  const ratings = ["good", "ni", "poor"] as const;
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Landing page rating</TableHead>
            {METRICS.map((x) => (
              <TableHead key={x} className="text-right">
                {LABELS[x]}
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {ratings.map((r) => (
            <TableRow key={r}>
              <TableCell className={cn("whitespace-nowrap font-medium", TEXT[r])}>
                <span aria-hidden>{SHAPE[r]}</span> {WORD[r]}
              </TableCell>
              {METRICS.map((x) => {
                const n = num(byRating[`${x}_${r}_n`]);
                return (
                  <TableCell key={x} className="text-right whitespace-nowrap tabular-nums">
                    {n >= MIN ? (
                      rateText(rate(byRating[`${x}_${r}_c`], n))
                    ) : (
                      <span className="text-muted-foreground">few visits</span>
                    )}
                    <div className="text-xs text-muted-foreground">{int(n)} visits</div>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/** £7,592 for a known currency; a plain number when the value came without one. Never added across currencies. */
function money(v: { currency: string; value: number }) {
  if (v.currency) {
    try {
      return v.value.toLocaleString("en-GB", { style: "currency", currency: v.currency, maximumFractionDigits: 0 });
    } catch {
      // Not a currency the browser knows: fall through to the code.
    }
  }
  return `${v.value.toLocaleString("en-GB", { maximumFractionDigits: 0 })}${v.currency ? ` ${v.currency}` : ""}`;
}

function StatCard({ label, value: v, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="gap-1 px-4 py-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">{v}</div>
      <div className="truncate text-xs text-muted-foreground" title={detail}>
        {detail}
      </div>
    </Card>
  );
}

function Setup() {
  return (
    <Section
      title="Marking conversions"
      description="On the page a visitor reaches when they convert (order success, sign-up done), use one of these. The value is optional."
    >
      <div className="grid gap-3">
        <Hint>In the page's HTML:</Hint>
        <CopyBlock text={`<meta name="perfwatch-conversion" content="order" data-value="49.99" data-currency="GBP">`} />
        <Hint>Or from JavaScript, for example when a form is sent without a page load:</Hint>
        <CopyBlock text={`window.PerfWatch && PerfWatch.conversion('order', 49.99, 'GBP');`} />
        <Hint>
          Name conversions however you like (<Code>order</Code>, <Code>signup</Code>, <Code>lead</Code>). A visit counts
          as converted if any of its pages sends one. Value and currency are optional; values are only ever added up
          within one currency.
        </Hint>
        <Hint>
          To filter by currency, say on every page what the visitor is shopping in. A conversion without its own
          currency uses this one:
        </Hint>
        <CopyBlock text={`<meta name="perfwatch-currency" content="EUR">`} />
        <Hint>On Magento, the PerfWatch_Meta module adds both tags.</Hint>
      </div>
    </Section>
  );
}
