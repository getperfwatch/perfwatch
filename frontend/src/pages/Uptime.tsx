import { useState } from "react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { ChartFrame, TipBox, TipRow } from "@/components/chart-kit";
import { Code, Empty, Hint, Section, Tag } from "@/components/kit";
import { Card } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { int } from "@/lib/fmt";
import { cn } from "@/lib/utils";
import type { ShellProps } from "@/lib/types";

type Point = {
  t: string;
  checks: number;
  failed: number;
  avg: number | null;
  p95: number | null;
};
type Outage = {
  start: string;
  end: string | null;
  seconds: number;
  checks: number;
  error: string;
};
type Report = {
  availability: {
    "24h": number | null;
    "7d": number | null;
    "30d": number | null;
  };
  median: number | null;
  series: Point[];
  outages: Outage[];
  /** Seconds per block, and days in the window. */
  bucket: number;
  days: number;
};
type Props = ShellProps & {
  enabled: boolean;
  url: string;
  interval: number;
  state: "up" | "down" | null;
  since: string | null;
  lastCheck: string | null;
  lastError: string | null;
  cert: { expires: string; days: number; issuer: string | null } | null;
  window: string;
  windows: Record<string, string>;
  report: Report | null;
  error: string | null;
  settingsUrl: string | null;
};

const pctText = (p: number | null) =>
  p === null ? "–" : p === 100 ? "100%" : `${p >= 99 ? p.toFixed(2) : p.toFixed(1)}%`;

/** "45 seconds", "12 minutes", "3 h 5 min", "2 days 4 h". */
function duration(s: number): string {
  if (s < 60) return `${s} seconds`;
  if (s < 3600) return `${Math.round(s / 60)} minutes`;
  if (s < 86400) {
    const m = Math.round((s % 3600) / 60);
    return `${Math.floor(s / 3600)} h${m ? ` ${m} min` : ""}`;
  }
  const h = Math.round((s % 86400) / 3600);
  return `${Math.floor(s / 86400)} days${h ? ` ${h} h` : ""}`;
}

const when = (t: string) => `${t.slice(0, 16).replace("T", " ")} UTC`;

export default function Uptime(props: Props) {
  const {
    enabled,
    url,
    interval,
    state,
    since,
    lastCheck,
    lastError,
    cert,
    window,
    windows,
    report,
    error,
    settingsUrl,
    routes,
  } = props;

  const turnOn = settingsUrl ? (
    <AppLink className="text-primary hover:underline" href={settingsUrl}>
      Turn it on in site settings
    </AppLink>
  ) : (
    "An admin can turn it on in site settings"
  );

  return (
    <AppShell
      shell={props}
      title="Uptime"
      intro={`Whether ${url} answers when PerfWatch asks for it, how long it takes, and when it didn't.`}
    >
      {!enabled && !report && (
        <Section
          title="Uptime checks are off"
          description="PerfWatch can request a page on this site every 1, 5 or 15 minutes from its own server and tell you when it stops answering."
        >
          <p className="text-sm">{turnOn}.</p>
        </Section>
      )}
      {error && <Hint>{error}</Hint>}

      {(enabled || report) && (
        <>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Card className={cn("gap-1 px-4 py-4", state === "down" && "border-[var(--poor)]")}>
              <div className="text-xs text-muted-foreground">Now</div>
              <div className="flex items-center gap-2 text-3xl font-semibold tracking-tight">
                <span
                  aria-hidden
                  className={cn(
                    "size-3 rounded-full",
                    state === "up"
                      ? "bg-[var(--good)]"
                      : state === "down"
                        ? "bg-[var(--poor)]"
                        : "bg-muted-foreground/40",
                  )}
                />
                {state === "up" ? "Up" : state === "down" ? "Down" : enabled ? "Waiting" : "Off"}
              </div>
              <div className="text-xs text-muted-foreground">
                {state && since
                  ? `Since ${when(since)}`
                  : enabled
                    ? "The first check runs within a minute or so."
                    : "Checks are turned off."}
                {lastCheck && ` · last checked ${lastCheck}`}
              </div>
              {state === "down" && lastError && <div className="text-xs">{lastError}</div>}
            </Card>
            {(["24h", "7d", "30d"] as const).map((k) => (
              <Card key={k} className="gap-1 px-4 py-4">
                <div className="text-xs text-muted-foreground">
                  Available, {k === "24h" ? "last 24 hours" : k === "7d" ? "last 7 days" : "last 30 days"}
                </div>
                <div className="text-3xl font-semibold tracking-tight tabular-nums">
                  {pctText(report?.availability[k] ?? null)}
                </div>
                <div className="text-xs text-muted-foreground">
                  {k === "24h" && report?.median != null
                    ? `Median response ${int(report.median)} ms`
                    : "Share of checks that got an answer"}
                </div>
              </Card>
            ))}
          </div>
          {cert && <CertLine cert={cert} />}

          <Section
            title="Response time"
            description={
              <>
                Time for PerfWatch to get <Code>{url.replace(/^https?:\/\/[^/]+/, "") || "/"}</Code> from this server,
                following redirects, every {interval === 1 ? "minute" : `${interval} minutes`}. This is not what
                visitors wait for (see Time to First Byte for that) but it shows when the server slows down for
                everyone.
              </>
            }
          >
            <div className="mb-3 flex flex-wrap gap-1" role="group" aria-label="Period">
              {Object.entries(windows).map(([k, label]) => (
                <AppLink
                  key={k}
                  href={`${routes.uptime}?window=${k}`}
                  aria-current={k === window ? "page" : undefined}
                  className={cn(
                    "rounded-md border px-2.5 py-1 text-xs",
                    k === window ? "bg-primary text-primary-foreground" : "hover:bg-muted",
                  )}
                >
                  {label}
                </AppLink>
              ))}
            </div>
            {!report || report.series.length < 2 ? (
              <Empty>Not enough checks for a chart yet.</Empty>
            ) : (
              <ResponseChart series={report.series} />
            )}
            {report && report.series.length > 0 && (
              <StatusStrip series={report.series} bucket={report.bucket} days={report.days} />
            )}
          </Section>

          <Section
            title="Outages"
            description={`Two or more failed checks in a row in the last 30 days. Those are what send alerts; a single failed check is treated as a blip.`}
          >
            {!report || report.outages.length === 0 ? (
              <Empty>No outages in the last 30 days.</Empty>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Started</TableHead>
                      <TableHead>Back</TableHead>
                      <TableHead className="text-right">Length</TableHead>
                      <TableHead className="text-right">Failed checks</TableHead>
                      <TableHead>Error</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.outages.map((o) => (
                      <TableRow key={o.start}>
                        <TableCell className="whitespace-nowrap tabular-nums">{when(o.start)}</TableCell>
                        <TableCell className="whitespace-nowrap tabular-nums">
                          {o.end ? when(o.end) : <Tag>still down</Tag>}
                        </TableCell>
                        <TableCell className="text-right whitespace-nowrap">{duration(o.seconds)}</TableCell>
                        <TableCell className="text-right tabular-nums">{int(o.checks)}</TableCell>
                        <TableCell className="text-muted-foreground">{o.error}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </Section>
        </>
      )}
    </AppShell>
  );
}

const config = {
  avg: { label: "Average", color: "var(--s-ttfb)" },
  p95: { label: "95th percentile", color: "var(--muted-foreground)" },
};

function ResponseChart({ series }: { series: Point[] }) {
  // Times of day for a day or less, dates beyond that.
  const ms = (t: string) => Date.parse(`${t.replace(" ", "T")}Z`);
  const span = ms(series[series.length - 1].t) - ms(series[0].t);
  const multiDay = !(span <= 86_400_000);
  return (
    <ChartFrame
      rows={series}
      filename="uptime-response-time"
      columns={[
        { label: "Time (UTC)", get: (r) => r.t },
        { label: "Checks", get: (r) => r.checks, num: true },
        { label: "Failed", get: (r) => r.failed, num: true },
        { label: "Average ms", get: (r) => r.avg, num: true },
        { label: "95th percentile ms", get: (r) => r.p95, num: true },
      ]}
    >
      <ChartContainer config={config} className="aspect-auto h-60 w-full">
        <LineChart data={series} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
          <CartesianGrid vertical={false} />
          <XAxis
            dataKey="t"
            tickLine={false}
            axisLine={false}
            minTickGap={32}
            tickFormatter={(t: string) => (multiDay ? t.slice(5, 10) : t.slice(11, 16))}
          />
          <YAxis width={64} tickFormatter={(v) => `${int(v)} ms`} tickLine={false} axisLine={false} />
          <Tooltip
            content={({ active, payload }) => {
              const p = active && (payload?.[0]?.payload as Point | undefined);
              if (!p) return null;
              return (
                <TipBox title={when(p.t)}>
                  <TipRow swatch="var(--s-ttfb)" label="Average" value={p.avg == null ? "–" : `${int(p.avg)} ms`} />
                  <TipRow
                    swatch="var(--muted-foreground)"
                    dashed
                    label="95th percentile"
                    value={p.p95 == null ? "–" : `${int(p.p95)} ms`}
                  />
                  <TipRow label="Checks" value={p.failed ? `${p.checks} (${p.failed} failed)` : String(p.checks)} />
                </TipBox>
              );
            }}
          />
          <ChartLegend content={<ChartLegendContent />} />
          <Line
            dataKey="avg"
            stroke="var(--color-avg)"
            strokeWidth={2}
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
          <Line
            dataKey="p95"
            stroke="var(--color-p95)"
            strokeWidth={2}
            strokeDasharray="4 3"
            dot={false}
            connectNulls
            isAnimationActive={false}
          />
        </LineChart>
      </ChartContainer>
    </ChartFrame>
  );
}

/** "2026-11-22 15:30:00" for a Unix time, the way ClickHouse sends bucket times. */
const slot = (sec: number) => new Date(sec * 1000).toISOString().slice(0, 19).replace("T", " ");

/**
 * One block per period across the whole window: green when every check
 * answered, red with a stripe when any failed, empty when there were none.
 */
function StatusStrip({ series, bucket, days }: { series: Point[]; bucket: number; days: number }) {
  const [hover, setHover] = useState<number | null>(null);
  const byT = new Map(series.map((p) => [p.t.slice(0, 19), p]));
  const now = Math.floor(Date.now() / 1000);
  const last = Math.floor(now / bucket) * bucket;
  const first = Math.floor((now - days * 86400) / bucket) * bucket + bucket;
  const blocks: { start: number; p: Point | undefined }[] = [];
  for (let t = first; t <= last; t += bucket) {
    blocks.push({ start: t, p: byT.get(slot(t)) });
  }
  const hm = (sec: number) => slot(sec).slice(11, 16);
  const range = (start: number) =>
    bucket >= 86400
      ? `${slot(start).slice(0, 10)} UTC`
      : `${slot(start).slice(0, 10)} ${hm(start)}–${hm(start + bucket)} UTC`;
  const h = hover === null ? null : blocks[hover];
  const checks = series.reduce((n, p) => n + p.checks, 0);
  const failed = series.reduce((n, p) => n + p.failed, 0);
  return (
    <div className="mt-4 flex flex-col gap-1">
      <div className="relative">
        {/* No gaps on a phone: a week is 168 blocks, which with gaps is wider than a 320px screen. */}
        <div
          className="flex h-6 overflow-hidden rounded-sm sm:gap-px"
          role="img"
          aria-label={`Checks over the last ${days === 1 ? "24 hours" : `${days} days`}: ${
            failed ? `${int(failed)} of ${int(checks)} failed` : `all ${int(checks)} answered`
          }`}
          onMouseLeave={() => setHover(null)}
        >
          {blocks.map(({ start, p }, i) => (
            <div
              key={start}
              onMouseEnter={() => setHover(i)}
              className={cn("min-w-px flex-1", !p && "bg-muted", hover === i && "opacity-70")}
              style={
                p
                  ? {
                      background: p.failed
                        ? "repeating-linear-gradient(135deg, var(--poor) 0 3px, color-mix(in oklab, var(--poor) 65%, transparent) 3px 6px)"
                        : "var(--good)",
                    }
                  : undefined
              }
            />
          ))}
        </div>
        {h && (
          <div
            className="pointer-events-none absolute bottom-full z-10 mb-1.5 -translate-x-1/2 whitespace-nowrap rounded-md border bg-popover px-2.5 py-1.5 text-xs text-popover-foreground shadow-md"
            style={{
              left: `clamp(5.5rem, ${((hover! + 0.5) / blocks.length) * 100}%, calc(100% - 5.5rem))`,
            }}
          >
            <div className="font-medium">{range(h.start)}</div>
            <div className="text-muted-foreground">
              {!h.p
                ? "No checks"
                : h.p.failed
                  ? `${h.p.failed} of ${h.p.checks} checks failed`
                  : `All ${h.p.checks} checks answered`}
              {h.p?.avg != null && `, ${int(h.p.avg)} ms average`}
            </div>
          </div>
        )}
      </div>
      <div className="flex flex-wrap justify-between gap-x-3 text-xs text-muted-foreground">
        <span>{when(slot(first))}</span>
        <span className="order-last w-full sm:order-none sm:w-auto">
          Striped: at least one failed check · Grey: no checks
        </span>
        <span>Now</span>
      </div>
    </div>
  );
}

/** The HTTPS certificate's expiry: amber within 14 days, red within 3 or once expired. */
function CertLine({ cert }: { cert: NonNullable<Props["cert"]> }) {
  const { days } = cert;
  const tone =
    days < 3
      ? "border-[var(--poor)] text-[var(--poor)]"
      : days < 14
        ? "border-[var(--ni)] text-[var(--ni)]"
        : "text-muted-foreground";
  const left =
    days < 0 ? "expired" : days === 0 ? "less than a day left" : `${days} ${days === 1 ? "day" : "days"} left`;
  return (
    <div className={cn("rounded-lg border px-4 py-2.5 text-sm", tone)}>
      HTTPS certificate {days < 0 ? "expired" : "expires"} {cert.expires} ({left})
      {cert.issuer && `, issued by ${cert.issuer}`}. PerfWatch warns at 14 days, 3 days and on expiry.
    </div>
  );
}
