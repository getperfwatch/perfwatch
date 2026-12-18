import { CartesianGrid, Line, LineChart, ReferenceLine, Tooltip, XAxis, YAxis } from "recharts";
import { router, usePage } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { ChartFrame, TipBox, TipRow, passBand } from "@/components/chart-kit";
import { Code, Empty, Hint, PostButton, Section, Tag } from "@/components/kit";
import { RatingPill } from "@/components/rating";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ALL, CORE, LABELS, int, maybe, rating, value } from "@/lib/fmt";
import { filterQuery } from "@/lib/filters";
import type { Row, SharedProps, ShellProps } from "@/lib/types";

type CruxRow = Row & { target: string; competitor: boolean; device: string };
type History = { period_end: string; metric: string; p75: number | null; good: number | null };
type LastPull = { at: string; ago: string; errors: string[]; not_found: string[]; targets: number; rows: number };

type Props = ShellProps & {
  crux: CruxRow[];
  history: History[];
  device: "mobile" | "desktop";
  origin: string;
  hasKey: boolean;
  lastPull: LastPull | null;
  pullUrl: string | null;
};

export default function Crux(props: Props) {
  const { crux, device, routes, filters } = props;
  return (
    <AppShell
      shell={props}
      title="Google CrUX"
      intro="Google's own field data from Chrome users: a rolling 28-day window, updated weekly. This is what Google Search uses for Core Web Vitals."
      actions={
        crux.length > 0 && (
          <Tabs
            switcher
            value={device}
            onValueChange={(d) =>
              router.get(routes.crux, filterQuery(filters, { device: d === "mobile" ? null : d }), {
                preserveScroll: true,
              })
            }
          >
            <TabsList>
              <TabsTrigger value="mobile">Mobile</TabsTrigger>
              <TabsTrigger value="desktop">Desktop</TabsTrigger>
            </TabsList>
          </Tabs>
        )
      }
    >
      {crux.length === 0 ? <NoData {...props} /> : <Latest {...props} />}
      {crux.length > 0 && <OriginHistory history={props.history} device={device} />}
    </AppShell>
  );
}

function NoData({ hasKey, lastPull, pullUrl, routes, site }: Props) {
  const { auth, nav } = usePage<SharedProps>().props;
  const l = lastPull;
  return (
    <Section>
      <Empty>
        No CrUX data yet.{" "}
        {!hasKey ? (
          <>
            It needs a free Google CrUX API key.{" "}
            {auth?.admin && nav ? (
              <>
                Add a default one in{" "}
                <AppLink className="text-primary hover:underline" href={nav.appSettings}>
                  Settings
                </AppLink>
                , or one just for this site in its{" "}
                <AppLink className="text-primary hover:underline" href={routes.settings}>
                  settings
                </AppLink>
                .
              </>
            ) : (
              "Ask an admin to add one."
            )}
          </>
        ) : (
          "It's pulled once a day. Sites or pages with little Chrome traffic may have none."
        )}
      </Empty>
      {l && (
        <Hint className="mt-2">
          Last pull {l.ago}:{" "}
          {l.errors.length
            ? `Google returned an error. ${l.errors[0].slice(0, 300)}`
            : l.not_found.length >= l.targets
              ? `the key works, but Google has no CrUX data for ${l.targets === 1 ? "this site" : "this site, its lab pages or competitors"}. CrUX only covers sites with enough Chrome visitors over 28 days, so smaller or newer sites often have none. Your own real-visitor data on the other pages isn't affected.`
              : `${int(l.rows)} rows saved.`}
        </Hint>
      )}
      {pullUrl && (
        <div className="mt-3">
          <PostButton url={pullUrl} data={{ site: site.id }}>
            Pull CrUX now
          </PostButton>
        </div>
      )}
    </Section>
  );
}

function Latest({ crux, device, origin, thresholds }: Props) {
  const rows = crux.filter((c) => c.device === device);
  return (
    <Section
      title="Your origin and competitors"
      description={`${device === "desktop" ? "Desktop" : "Mobile"} visitors, p75 over the last 28 days.`}
    >
      {rows.length === 0 ? (
        <Empty>Google has no {device} data for these sites.</Empty>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Site or page</TableHead>
                {ALL.map((m) => (
                  <TableHead key={m} className="text-right">
                    {LABELS[m]}
                  </TableHead>
                ))}
                <TableHead className="text-right">Assessment</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => {
                const pass = CORE.every((m) => maybe(c[m]) !== null && rating(thresholds, m, c[m]) === "good");
                return (
                  <TableRow key={c.target}>
                    <TableCell className="max-w-80">
                      <span className="flex flex-wrap items-center gap-1.5">
                        <Code>{c.target.replace(/^https?:\/\//, "")}</Code>
                        {c.competitor ? <Tag>competitor</Tag> : c.target === origin ? <Tag>you</Tag> : null}
                      </span>
                    </TableCell>
                    {ALL.map((m) => (
                      <TableCell key={m} className="text-right">
                        <RatingPill rating={rating(thresholds, m, c[m])}>{value(m, c[m])}</RatingPill>
                      </TableCell>
                    ))}
                    <TableCell className="text-right">
                      <RatingPill rating={pass ? "good" : "poor"}>{pass ? "Passed" : "Failed"}</RatingPill>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

type Point = { t: string } & Partial<Record<"lcp" | "inp" | "cls", number | null>>;

/** Share of good visits per Core Web Vital: one 0-100% scale, so the three can share a chart. */
function OriginHistory({ history, device }: { history: History[]; device: string }) {
  const byDay = new Map<string, Point>();
  for (const h of history) {
    if (!CORE.includes(h.metric as "lcp")) continue;
    const p = byDay.get(h.period_end) ?? { t: h.period_end };
    const g = maybe(h.good);
    p[h.metric as "lcp"] = g === null ? null : Math.round(g * 1000) / 10;
    byDay.set(h.period_end, p);
  }
  const rows = [...byDay.values()];
  const p75 = (t: string, m: string) => history.find((h) => h.period_end === t && h.metric === m)?.p75;
  const config = {
    lcp: { label: "LCP good", color: "var(--s-lcp)" },
    inp: { label: "INP good", color: "var(--s-inp)" },
    cls: { label: "CLS good", color: "var(--s-cls)" },
  };
  const dash: Record<string, string | undefined> = { lcp: undefined, inp: "6 4", cls: "2 3" };

  return (
    <Section
      title={`Your origin over time (${device})`}
      description="Share of Chrome visits rated good for each Core Web Vital. A metric passes when at least 75% of visits are good (the dashed line)."
    >
      {rows.length < 2 ? (
        <Empty>Not enough weekly data yet.</Empty>
      ) : (
        <ChartFrame
          rows={rows}
          filename={`crux-${device}`}
          columns={[
            { label: "Week ending", get: (r) => r.t },
            ...CORE.flatMap((m) => [
              { label: `${LABELS[m]} % good`, get: (r: Point) => r[m as "lcp"], num: true },
              { label: `${LABELS[m]} p75`, get: (r: Point) => value(m, p75(r.t, m)), num: true },
            ]),
          ]}
        >
          <ChartContainer config={config} className="aspect-auto h-72 w-full">
            <LineChart data={rows} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis
                dataKey="t"
                tickLine={false}
                axisLine={false}
                minTickGap={32}
                tickFormatter={(t: string) => t.slice(5)}
              />
              <YAxis
                width={40}
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`}
                tickLine={false}
                axisLine={false}
              />
              {passBand(75)}
              <ReferenceLine y={75} stroke="var(--good)" strokeDasharray="4 3" strokeOpacity={0.8} />
              {CORE.map((m) => (
                <Line
                  key={m}
                  dataKey={m}
                  stroke={`var(--color-${m})`}
                  strokeWidth={2}
                  strokeDasharray={dash[m]}
                  dot={false}
                  connectNulls
                  isAnimationActive={false}
                />
              ))}
              <Tooltip
                cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
                content={({ active, payload }) => {
                  const d = payload?.[0]?.payload as Point | undefined;
                  if (!active || !d) return null;
                  return (
                    <TipBox title={`28 days to ${d.t}`}>
                      {CORE.map((m) => (
                        <TipRow
                          key={m}
                          swatch={`var(--s-${m})`}
                          dashed={!!dash[m]}
                          label={LABELS[m]}
                          value={d[m as "lcp"] == null ? "–" : `${d[m as "lcp"]}% good · p75 ${value(m, p75(d.t, m))}`}
                        />
                      ))}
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
