import { Fragment, useState } from "react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { ChevronDown, ChevronRight } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { ChartFrame, TipBox, TipRow, markerLines } from "@/components/chart-kit";
import { Code, Empty, Hint, ScrollPre, Section, Tag } from "@/components/kit";
import { trimUrl } from "@/components/tables";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { int, num, shortLabel } from "@/lib/fmt";
import { withFilters } from "@/lib/filters";
import type { Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Point = { t: string; views: number | string; js: number | null; requests: number | null };
type Group = {
  fingerprint: string;
  kind: string;
  message: string;
  source: string;
  line: number | string;
  col: number | string;
  stack: string;
  third_party: number | string;
  views: number | string;
  occurrences: number | string;
  last_seen: string;
  first_seen: string | null;
  first_release: string;
  browsers: string[];
  types: string[];
  releases: string[];
  paths: string[];
  devices: string[];
  new: boolean;
};
type Props = ShellProps & {
  summary: Row;
  trend: Point[];
  groups: Group[];
  latestRelease: { release: string; t: string } | null;
  fonts: Row[];
  consoleEnabled: boolean;
  settingsUrl: string | null;
};

const TABS = {
  js: { label: "JavaScript", kinds: ["error", "rejection", "console"] },
  requests: { label: "Failed requests", kinds: ["resource", "http"] },
  reports: { label: "Warnings & reports", kinds: ["warning", "csp", "deprecation", "intervention"] },
} as const;
type Tab = keyof typeof TABS;

export const KIND_LABELS: Record<string, string> = {
  error: "JavaScript error",
  rejection: "Unhandled rejection",
  console: "console.error",
  warning: "console.warn",
  resource: "Failed to load",
  http: "HTTP error",
  csp: "Blocked by CSP",
  deprecation: "Deprecation",
  intervention: "Intervention",
};

const pct = (a: unknown, b: unknown) => (num(b) ? (100 * num(a)) / num(b) : null);
const pctText = (p: number | null) =>
  p === null ? "–" : p > 0 && p < 0.1 ? "<0.1%" : p > 0 && p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
const ms = (v: unknown) => (v == null ? "–" : `${int(num(v))} ms`);

export function KindTag({ kind }: { kind: string }) {
  const bad = kind === "error" || kind === "rejection" || kind === "http" || kind === "resource";
  return <Tag className={cn("whitespace-nowrap", bad && "border-poor/50 text-poor")}>{KIND_LABELS[kind] ?? kind}</Tag>;
}

export default function Errors(props: Props) {
  const { summary: s, trend, groups, deploys, latestRelease, fonts, consoleEnabled, settingsUrl } = props;
  const [tab, setTab] = useState<Tab>("js");
  const views = num(s.views);
  const shown = groups.filter((g) => (TABS[tab].kinds as readonly string[]).includes(g.kind));
  const count = (t: Tab) => groups.filter((g) => (TABS[t].kinds as readonly string[]).includes(g.kind)).length;

  return (
    <AppShell
      shell={props}
      title="Errors & console"
      intro="JavaScript errors, failed requests and browser warnings from real visitors, grouped so the same problem counts once however many times it happened. Messages are cleaned of emails, long numbers and tokens before they're stored."
    >
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Page views with a JavaScript error"
          value={pctText(pct(s.js_views, views))}
          detail={`${int(num(s.js_views))} of ${int(views)} page views`}
        />
        <StatCard
          label="Distinct JavaScript errors"
          value={int(num(s.js_issues))}
          detail="Grouped by message and file"
        />
        <StatCard
          label="Page views with a failed request"
          value={pctText(pct(s.request_views, views))}
          detail={`${int(num(s.request_issues))} different URLs`}
        />
        <StatCard
          label="Warnings & browser reports"
          value={int(num(s.report_issues))}
          detail={`On ${int(num(s.report_views))} page views`}
        />
      </div>

      <ErrorTrend trend={trend} deploys={deploys} />

      <Section
        title="Problems"
        description={
          <>
            Most page views affected first. Click a row for the stack, browsers and pages.
            {latestRelease && (
              <>
                {" "}
                <Tag className="border-poor/50 text-poor">new</Tag> means first seen after release{" "}
                <Code>{latestRelease.release}</Code> ({latestRelease.t} UTC).
              </>
            )}
          </>
        }
        action={
          <div className="flex flex-wrap gap-1" role="tablist">
            {(Object.keys(TABS) as Tab[]).map((t) => (
              <Button
                key={t}
                size="sm"
                variant={tab === t ? "secondary" : "ghost"}
                role="tab"
                aria-selected={tab === t}
                onClick={() => setTab(t)}
              >
                {TABS[t].label} <span className="text-muted-foreground tabular-nums">{count(t)}</span>
              </Button>
            ))}
          </div>
        }
      >
        {shown.length === 0 ? (
          <Empty>
            {groups.length === 0
              ? "Nothing reported in this range."
              : `No ${TABS[tab].label.toLowerCase()} in this range.`}
          </Empty>
        ) : (
          <GroupTable groups={shown} views={views} props={props} />
        )}
        {tab === "reports" && !consoleEnabled && (
          <Hint className="mt-3">
            console.error and console.warn calls aren't collected for this site.{" "}
            {settingsUrl ? (
              <AppLink href={settingsUrl} className="underline">
                Turn on console capture in settings
              </AppLink>
            ) : (
              "An admin can turn on console capture in the site settings"
            )}
            .
          </Hint>
        )}
      </Section>

      <Section
        title="Web fonts"
        description="Fonts real visitors downloaded and when the slowest quarter got them, in milliseconds from navigation start. A font that lands after the first paint can make text invisible or swap in late."
      >
        {fonts.length === 0 ? (
          <Empty>
            No font downloads reported yet. Fonts are collected from the tracking script's resource timings.
          </Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Font</TableHead>
                  <TableHead className="text-right">Page views</TableHead>
                  <TableHead className="text-right">Download p75</TableHead>
                  <TableHead className="text-right">Arrived p75</TableHead>
                  <TableHead className="text-right">After first paint</TableHead>
                  <TableHead className="text-right">Size</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {fonts.map((f) => (
                  <TableRow key={String(f.url)}>
                    <TableCell className="max-w-96">
                      <Code className="break-all">{trimUrl(f.url, 80)}</Code>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{int(num(f.views))}</TableCell>
                    <TableCell className="text-right tabular-nums">{ms(f.dur_p75)}</TableCell>
                    <TableCell className="text-right tabular-nums">{ms(f.end_p75)}</TableCell>
                    <TableCell
                      className={cn("text-right tabular-nums", num(pct(f.after_fcp, f.views)) > 25 && "text-poor")}
                    >
                      {pctText(pct(f.after_fcp, f.views))}
                    </TableCell>
                    <TableCell className="text-right tabular-nums">
                      {num(f.bytes) ? `${Math.round(num(f.bytes) / 1024)} KB` : "–"}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </AppShell>
  );
}

function GroupTable({ groups, views, props }: { groups: Group[]; views: number; props: Props }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Problem</TableHead>
            <TableHead className="text-right">Page views</TableHead>
            <TableHead className="text-right">Times</TableHead>
            <TableHead className="text-right">Last seen</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {groups.map((g) => {
            const isOpen = open === g.fingerprint;
            return (
              <Fragment key={g.fingerprint}>
                <TableRow className="cursor-pointer align-top" onClick={() => setOpen(isOpen ? null : g.fingerprint)}>
                  <TableCell className="max-w-[40rem] whitespace-normal">
                    <div className="flex items-start gap-2">
                      <button
                        type="button"
                        className="mt-0.5 text-muted-foreground"
                        aria-expanded={isOpen}
                        aria-label={isOpen ? "Hide details" : "Show details"}
                      >
                        {isOpen ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
                      </button>
                      <div className="grid min-w-0 gap-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <KindTag kind={g.kind} />
                          {g.new && <Tag className="border-poor/50 text-poor">new</Tag>}
                          {num(g.third_party) === 1 && <Tag>third party</Tag>}
                        </div>
                        <div className="font-medium break-words">{g.message || "(no message)"}</div>
                        {g.source && (
                          <div className="text-xs break-all text-muted-foreground">
                            {trimUrl(g.source, 90)}
                            {num(g.line) > 0 && `:${g.line}${num(g.col) > 0 ? `:${g.col}` : ""}`}
                          </div>
                        )}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell className="text-right whitespace-nowrap tabular-nums">
                    {int(num(g.views))}{" "}
                    <span className="text-xs text-muted-foreground">{pctText(pct(g.views, views))}</span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{int(num(g.occurrences))}</TableCell>
                  <TableCell className="text-right text-xs whitespace-nowrap text-muted-foreground">
                    {g.last_seen}
                  </TableCell>
                </TableRow>
                {isOpen && (
                  <TableRow className="hover:bg-transparent">
                    <TableCell colSpan={4} className="whitespace-normal">
                      <GroupDetail g={g} props={props} />
                    </TableCell>
                  </TableRow>
                )}
              </Fragment>
            );
          })}
        </TableBody>
      </Table>
    </div>
  );
}

function GroupDetail({ g, props }: { g: Group; props: Props }) {
  const { routes, filters } = props;
  const lists: [string, string[], ((v: string) => string) | null][] = [
    ["Browsers", g.browsers, (v) => withFilters(routes.errors, filters, { browser: v })],
    ["Devices", g.devices, (v) => withFilters(routes.errors, filters, { device: v })],
    ["Page types", g.types, (v) => withFilters(routes.errors, filters, { type: v })],
    ["Releases", g.releases.filter(Boolean), (v) => withFilters(routes.errors, filters, { release: v })],
    ["Pages", g.paths, (v) => withFilters(routes.errors, filters, { path: v })],
  ];
  return (
    <div className="grid gap-4 py-2 pl-6">
      {g.stack ? (
        <ScrollPre className="max-h-64 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap">
          {g.stack}
        </ScrollPre>
      ) : (
        g.kind === "error" &&
        !g.source && (
          <Hint>
            No stack: errors from scripts on another domain show only “Script error.” unless the script tag has
            crossorigin and the server sends CORS headers.
          </Hint>
        )
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {lists
          .filter(([, v]) => v.length > 0)
          .map(([label, values, href]) => (
            <div key={label} className="grid content-start gap-1">
              <div className="text-xs text-muted-foreground">{label}</div>
              <div className="flex flex-wrap gap-1">
                {values.map((v) =>
                  href ? (
                    <AppLink key={v} href={href(v)} className="hover:underline">
                      <Tag className="break-all">{v}</Tag>
                    </AppLink>
                  ) : (
                    <Tag key={v}>{v}</Tag>
                  ),
                )}
              </div>
            </div>
          ))}
      </div>
      <Hint>
        First seen {g.first_seen ?? "–"}
        {g.first_release && (
          <>
            {" "}
            on release <Code>{g.first_release}</Code>
          </>
        )}
        . Group id <Code>{g.fingerprint}</Code>
      </Hint>
    </div>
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

function ErrorTrend({ trend, deploys }: { trend: Point[]; deploys: Props["deploys"] }) {
  const config = {
    js: { label: "JavaScript error", color: "var(--s-cls)" },
    requests: { label: "Failed request", color: "var(--s-inp)" },
  };
  const times = trend.map((r) => r.t);
  return (
    <Section
      title="Over time"
      description="Share of page views that hit at least one problem. Release markers show whether a deploy brought errors with it."
    >
      {trend.filter((r) => num(r.views) > 0).length < 2 ? (
        <Empty>Not enough data for a trend yet.</Empty>
      ) : (
        <ChartFrame
          rows={trend}
          filename="errors"
          columns={[
            { label: "Time (UTC)", get: (r) => r.t },
            { label: "Page views", get: (r) => num(r.views), num: true },
            { label: "With a JavaScript error %", get: (r) => r.js, num: true },
            { label: "With a failed request %", get: (r) => r.requests, num: true },
          ]}
        >
          <ChartContainer config={config} className="aspect-auto h-60 w-full">
            <LineChart data={trend} margin={{ top: 12, right: 12, left: 0, bottom: 0 }}>
              <CartesianGrid vertical={false} />
              <XAxis dataKey="t" tickLine={false} axisLine={false} minTickGap={32} tickFormatter={shortLabel} />
              <YAxis width={40} tickFormatter={(v) => `${v}%`} tickLine={false} axisLine={false} />
              {markerLines(deploys, times)}
              <Line
                dataKey="js"
                stroke="var(--color-js)"
                strokeWidth={2}
                dot={false}
                connectNulls
                isAnimationActive={false}
              />
              <Line
                dataKey="requests"
                stroke="var(--color-requests)"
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
                      <TipRow
                        swatch="var(--s-cls)"
                        label="With a JavaScript error"
                        value={d.js == null ? "–" : `${d.js}%`}
                      />
                      <TipRow
                        swatch="var(--s-inp)"
                        dashed
                        label="With a failed request"
                        value={d.requests == null ? "–" : `${d.requests}%`}
                      />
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
