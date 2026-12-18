import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/layouts/AppShell";
import { ChartFrame, TipBox, TipRow, markerLines } from "@/components/chart-kit";
import { Code, CopyBlock, Empty, Hint, Section, Stat, Tag } from "@/components/kit";
import { RatingPill } from "@/components/rating";
import { LinkRow, RowLink } from "@/components/tables";
import { Card } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { int, maybe, num, rating, shortLabel, value } from "@/lib/fmt";
import { withFilters } from "@/lib/filters";
import type { Row, ShellProps } from "@/lib/types";

type Point = { t: string; reported: number | string; any: number | null; cdn: number | null; server: number | null };
type Props = ShellProps & { summary: Row; trend: Point[]; types: Row[]; misses: Row[] };

const pct = (a: unknown, b: unknown) => (num(b) ? (100 * num(a)) / num(b) : null);
const pctText = (p: number | null) => (p === null ? "–" : `${p < 10 && p > 0 ? p.toFixed(1) : Math.round(p)}%`);

const VARNISH = `sub vcl_deliver {
    if (obj.uncacheable) {
        set resp.http.Server-Timing = "varnish;desc=BYPASS";
    } elsif (obj.hits > 0) {
        set resp.http.Server-Timing = "varnish;desc=HIT";
    } else {
        set resp.http.Server-Timing = "varnish;desc=MISS";
    }
}`;

export default function Cache(props: Props) {
  const { summary: s, trend, types, misses, thresholds, filters, routes, deploys } = props;
  const reported = num(s.reported);
  const hasCdn = num(s.cdn_n) > 0;
  const hasServer = num(s.server_n) > 0;

  return (
    <AppShell
      shell={props}
      title="Cache"
      intro="How often pages come straight from a cache (your CDN, Varnish or the app's full-page cache) instead of being built by the server, and how much slower visitors get them when they aren't."
    >
      {reported === 0 ? (
        <Section
          title="No cache status yet"
          description="Pages haven't reported whether they came from a cache in this range. Add a Server-Timing header to your page responses (setup below) and hit rates show here within minutes."
        >
          {num(s.views) > 0 && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Stat label="Restored from the browser's back/forward cache">{pctText(pct(s.bfcache, s.views))}</Stat>
              <Stat label="Prerendered by the browser">{pctText(pct(s.prerender, s.views))}</Stat>
            </div>
          )}
        </Section>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <StatCard
              label="Served from a cache"
              value={pctText(pct(s.cached, s.reported))}
              detail={`${int(num(s.cached))} of ${int(reported)} page views that reported`}
            />
            <StatCard
              label="CDN hit rate"
              value={hasCdn ? pctText(pct(s.cdn_hit, s.cdn_n)) : "–"}
              detail={hasCdn ? `${int(num(s.cdn_n))} page views` : "Not reported"}
            />
            <StatCard
              label="Server cache hit rate"
              value={hasServer ? pctText(pct(s.server_hit, s.server_n)) : "–"}
              detail={hasServer ? `${int(num(s.server_n))} page views` : "Not reported"}
            />
            <StatCard
              label="Back/forward cache"
              value={pctText(pct(s.bfcache, s.views))}
              detail="Instant back and forward navigations"
            />
          </div>

          <Section
            title="What a miss costs"
            description="75th percentile for page views served from a cache against those the server had to build."
          >
            <div className="grid gap-4 sm:grid-cols-2">
              {(["ttfb", "lcp"] as const).map((m) => (
                <div key={m} className="grid gap-2">
                  <div className="text-sm font-medium">
                    {m === "ttfb" ? "Time to First Byte" : "Largest Contentful Paint"}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
                    <span className="inline-flex items-center gap-2">
                      <span className="text-muted-foreground">From cache</span>
                      <RatingPill rating={rating(thresholds, m, s[`${m}_hit`])}>{value(m, s[`${m}_hit`])}</RatingPill>
                    </span>
                    <span className="inline-flex items-center gap-2">
                      <span className="text-muted-foreground">Built by the server</span>
                      <RatingPill rating={rating(thresholds, m, s[`${m}_miss`])}>{value(m, s[`${m}_miss`])}</RatingPill>
                    </span>
                  </div>
                  <MissCost hit={maybe(s[`${m}_hit`])} miss={maybe(s[`${m}_miss`])} m={m} />
                </div>
              ))}
            </div>
          </Section>

          <HitTrend trend={trend} hasCdn={hasCdn} hasServer={hasServer} deploys={deploys} />

          <Section
            title="Cache results"
            description="Every status the CDN and the server cache reported. Stale means an expired copy was served while a fresh one was fetched, which visitors experience as a hit."
          >
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Layer</TableHead>
                    {["Hit", "Stale", "Miss", "Bypass"].map((h) => (
                      <TableHead key={h} className="text-right">
                        {h}
                      </TableHead>
                    ))}
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(
                    [
                      ["CDN", "cdn", hasCdn],
                      ["Server cache", "server", hasServer],
                    ] as const
                  )
                    .filter(([, , has]) => has)
                    .map(([label, k]) => {
                      const n = s[`${k}_n`];
                      const hit = num(s[`${k}_hit`]) - num(s[`${k}_stale`]);
                      return (
                        <TableRow key={k}>
                          <TableCell className="font-medium">{label}</TableCell>
                          {[hit, s[`${k}_stale`], s[`${k}_miss`], s[`${k}_bypass`]].map((v, i) => (
                            <TableCell key={i} className="text-right tabular-nums">
                              {pctText(pct(v, n))}{" "}
                              <span className="text-xs text-muted-foreground">({int(num(v))})</span>
                            </TableCell>
                          ))}
                        </TableRow>
                      );
                    })}
                </TableBody>
              </Table>
            </div>
          </Section>

          <Section title="By page type" description="Click a page type to see it across the dashboard.">
            {types.length === 0 ? (
              <Empty>No page types reported a cache status.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Page type</TableHead>
                      <TableHead className="text-right">Views</TableHead>
                      <TableHead className="text-right">From cache</TableHead>
                      <TableHead className="text-right">TTFB hit → miss</TableHead>
                      <TableHead className="text-right">LCP hit → miss</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {types.map((t) => {
                      const href = withFilters(routes.overview, filters, { type: String(t.type) });
                      const p = pct(t.cached, t.reported);
                      return (
                        <LinkRow key={String(t.type)} href={href}>
                          <TableCell className="font-medium">
                            <RowLink href={href}>{t.type}</RowLink>
                            {num(t.cacheable_n) > 0 && <Tag className="ml-2">cacheable</Tag>}
                          </TableCell>
                          <TableCell className="text-right tabular-nums">{int(num(t.views))}</TableCell>
                          <TableCell className="text-right">
                            <HitBar value={p} />
                          </TableCell>
                          {(["ttfb", "lcp"] as const).map((m) => (
                            <TableCell key={m} className="text-right whitespace-nowrap tabular-nums">
                              {value(m, t[`${m}_hit`])} → {value(m, t[`${m}_miss`])}
                            </TableCell>
                          ))}
                        </LinkRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>

          <Section
            title="Pages the server had to build"
            description="Most misses first. Pages marked “should be cached” say they can come from the full-page cache (page-cacheable meta tag) but didn't: often a cookie, a query string or a block that breaks caching."
          >
            {misses.length === 0 ? (
              <Empty>Every page that reported came from a cache.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Page</TableHead>
                      <TableHead>Page type</TableHead>
                      <TableHead className="text-right">Misses</TableHead>
                      <TableHead className="text-right">TTFB on a miss</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {misses.map((p) => {
                      const href = withFilters(routes.overview, filters, { path: String(p.path) });
                      return (
                        <LinkRow key={String(p.path)} href={href}>
                          <TableCell className="max-w-96">
                            <div className="flex flex-wrap items-center gap-2">
                              <RowLink href={href}>
                                <Code className="break-all">{String(p.path)}</Code>
                              </RowLink>
                              {num(p.should_cache) === 1 && (
                                <Tag className="border-poor/50 text-poor">▲ should be cached</Tag>
                              )}
                            </div>
                          </TableCell>
                          <TableCell className="whitespace-nowrap">{p.type}</TableCell>
                          <TableCell className="text-right whitespace-nowrap tabular-nums">
                            {int(num(p.misses))}{" "}
                            <span className="text-xs text-muted-foreground">of {int(num(p.reported))}</span>
                          </TableCell>
                          <TableCell className="text-right">
                            <RatingPill rating={rating(thresholds, "ttfb", p.ttfb_miss)}>
                              {value("ttfb", p.ttfb_miss)}
                            </RatingPill>
                          </TableCell>
                        </LinkRow>
                      );
                    })}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>
        </>
      )}

      <Setup />
    </AppShell>
  );
}

function StatCard({ label, value: v, detail }: { label: string; value: string; detail: string }) {
  return (
    <Card className="gap-1 px-4 py-4">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="text-3xl font-semibold tracking-tight tabular-nums">{v}</div>
      <div className="text-xs text-muted-foreground">{detail}</div>
    </Card>
  );
}

function MissCost({ hit, miss, m }: { hit: number | null; miss: number | null; m: string }) {
  if (hit === null || miss === null) return <Hint>Needs both hits and misses to compare.</Hint>;
  const diff = miss - hit;
  if (diff <= 0) return <Hint>Misses aren't slower here.</Hint>;
  return (
    <Hint>
      A miss adds about <span className="font-medium text-foreground">{value(m, diff)}</span>
      {hit > 0 ? ` (${(miss / hit).toFixed(1)}× the cached time)` : ""}.
    </Hint>
  );
}

function HitBar({ value: p }: { value: number | null }) {
  if (p === null) return <span className="text-muted-foreground">–</span>;
  return (
    <div className="ml-auto flex w-32 items-center gap-2">
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted" aria-hidden>
        <div className="h-full rounded-full bg-[var(--s-lcp)]" style={{ width: `${Math.max(2, p)}%` }} />
      </div>
      <span className="w-10 text-right text-sm tabular-nums">{pctText(p)}</span>
    </div>
  );
}

function HitTrend({
  trend,
  hasCdn,
  hasServer,
  deploys,
}: {
  trend: Point[];
  hasCdn: boolean;
  hasServer: boolean;
  deploys: Props["deploys"];
}) {
  const series = [
    { key: "any", label: "Any cache", color: "var(--s-lcp)", dash: undefined, show: true },
    { key: "cdn", label: "CDN", color: "var(--s-inp)", dash: "6 4", show: hasCdn },
    { key: "server", label: "Server cache", color: "var(--s-cls)", dash: "2 3", show: hasServer },
  ].filter((x) => x.show);
  const config = Object.fromEntries(series.map((x) => [x.key, { label: x.label, color: x.color }]));
  const times = trend.map((r) => r.t);

  return (
    <Section
      title="Hit rate over time"
      description="Share of page views served from a cache, out of those that reported a status."
    >
      {trend.filter((r) => num(r.reported) > 0).length < 2 ? (
        <Empty>Not enough data for a trend yet.</Empty>
      ) : (
        <ChartFrame
          rows={trend}
          filename="cache-hit-rate"
          columns={[
            { label: "Time (UTC)", get: (r) => r.t },
            { label: "Page views reporting", get: (r) => num(r.reported), num: true },
            ...series.map((x) => ({ label: `${x.label} hit %`, get: (r: Point) => r[x.key as "any"], num: true })),
          ]}
        >
          <ChartContainer config={config} className="aspect-auto h-60 w-full">
            <LineChart data={trend} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="t" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={shortLabel} />
              <YAxis
                width={40}
                domain={[0, 100]}
                ticks={[0, 25, 50, 75, 100]}
                tickFormatter={(v) => `${v}%`}
                tickLine={false}
                axisLine={false}
              />
              {markerLines(deploys, times)}
              {series.map((x) => (
                <Line
                  key={x.key}
                  dataKey={x.key}
                  stroke={`var(--color-${x.key})`}
                  strokeWidth={2}
                  strokeDasharray={x.dash}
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
                    <TipBox title={d.t}>
                      {series.map((x) => (
                        <TipRow
                          key={x.key}
                          swatch={x.color}
                          dashed={!!x.dash}
                          label={x.label}
                          value={d[x.key as "any"] == null ? "–" : `${d[x.key as "any"]}%`}
                        />
                      ))}
                      <TipRow label="Page views" value={int(num(d.reported))} />
                    </TipBox>
                  );
                }}
              />
              {series.length > 1 && <ChartLegend content={<ChartLegendContent />} />}
            </LineChart>
          </ChartContainer>
        </ChartFrame>
      )}
    </Section>
  );
}

function Setup() {
  return (
    <Section
      title="How cache status is collected"
      description={
        <>
          Browsers can't read headers like <Code>cf-cache-status</Code> or <Code>X-Cache</Code>, but the tracking script
          can read the page's <Code>Server-Timing</Code> header. Add an entry with the cache result as its description
          and PerfWatch picks it up.
        </>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-2">
          <div className="text-sm font-medium">Varnish (Magento and others)</div>
          <Hint>
            Add this to your VCL. Varnish joins it with the existing vcl_deliver, so Magento's own VCL keeps working. If
            your app already sends a Server-Timing header, append to it instead of replacing it.
          </Hint>
          <CopyBlock text={VARNISH} />
        </div>
        <div className="grid gap-2">
          <div className="text-sm font-medium">CDN (Cloudflare, Fastly, Akamai…)</div>
          <Hint>
            Send an entry such as <Code>cdn-cache;desc=HIT</Code> on HTML responses. Fastly and Akamai can add one from
            their config; on Cloudflare use a Worker or a response header Transform Rule. Check it on a test page first:
            open DevTools, Network, the page request, Timing, and look for the entry under Server Timing.
          </Hint>
        </div>
        <Hint>
          Names recognised: <Code>cdn-cache</Code>, <Code>cfCacheStatus</Code>, <Code>cdn</Code> for the CDN;{" "}
          <Code>varnish</Code>, <Code>cache</Code>, <Code>fpc</Code>, <Code>page-cache</Code> for the server.
          Descriptions: HIT, MISS, STALE / EXPIRED / REVALIDATED, BYPASS / DYNAMIC / PASS.
        </Hint>
      </div>
    </Section>
  );
}
