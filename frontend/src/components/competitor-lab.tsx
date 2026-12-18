import { useState } from "react";
import { CartesianGrid, Line, LineChart, Tooltip, XAxis, YAxis } from "recharts";
import { ChartFrame, TipBox, TipRow } from "@/components/chart-kit";
import { Empty, Section, Tag } from "@/components/kit";
import { ChartContainer, ChartLegend, ChartLegendContent } from "@/components/ui/chart";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { int, maybe, num, value } from "@/lib/fmt";
import { cn } from "@/lib/utils";

export type CompetitorRow = {
  device: string;
  key: string;
  origin: string;
  you: boolean;
  last_run: string | null;
  score: number | null;
  lcp: number | null;
  tbt: number | null;
  cls: number | null;
  page_bytes: number | null;
};

export type CompetitorLab = {
  enabled: boolean;
  devices: string[];
  competitors: string[];
  rows: CompetitorRow[];
  trend: Record<string, Array<{ t: string } & Record<string, number | string>>>;
  method: string;
};

const COLOURS = [
  "var(--s-lcp)",
  "var(--s-inp)",
  "var(--s-cls)",
  "var(--s-fcp)",
  "var(--s-ttfb)",
  "var(--muted-foreground)",
];

const host = (origin: string) => origin.replace(/^https?:\/\//, "");

const bytes = (b: unknown) => {
  const n = num(b);
  if (!n) return "–";
  return n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${int(n / 1024)} KB`;
};

/** The site's homepage lab results beside each competitor's, with a 30-day score trend. */
export function CompetitorComparison({ data, settingsHref }: { data: CompetitorLab; settingsHref: string | null }) {
  const [device, setDevice] = useState(data.devices[0] ?? "mobile");
  if (!data.enabled && !data.rows.some((r) => !r.you && r.score !== null)) {
    return null;
  }
  const rows = data.rows.filter((r) => r.device === device);
  const trend = data.trend[device] ?? [];
  const keys = rows.map((r) => r.key);
  const colour = (k: string) => COLOURS[keys.indexOf(k) % COLOURS.length];
  const label = (r: CompetitorRow) => (r.you ? "You" : host(r.origin));
  const anyData = rows.some((r) => r.score !== null);
  const config = Object.fromEntries(rows.map((r) => [r.key, { label: label(r), color: colour(r.key) }]));

  return (
    <Section
      id="competitors"
      title={
        <span className="flex flex-wrap items-center gap-2">
          Competitors <Tag>homepage</Tag>
        </span>
      }
      description={`Your homepage and each competitor's, tested the same way (${data.method === "devtools" ? "applied" : "simulated"} throttling, median of 3 runs) once a day. Their results are kept apart and never count towards your scores, alerts or reports.`}
      action={
        data.devices.length > 1 ? (
          <Tabs switcher value={device} onValueChange={setDevice}>
            <TabsList>
              {data.devices.map((d) => (
                <TabsTrigger key={d} value={d}>
                  {d === "desktop" ? "Desktop" : "Mobile"}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        ) : undefined
      }
    >
      {!anyData ? (
        <Empty>
          No competitor results yet. The first tests run overnight
          {settingsHref ? " after you turn them on" : ""}; the site's own homepage needs a lab test too.
        </Empty>
      ) : (
        <div className="space-y-6">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Site</TableHead>
                <TableHead className="text-right">Score</TableHead>
                <TableHead className="text-right">LCP</TableHead>
                <TableHead className="text-right">TBT</TableHead>
                <TableHead className="text-right">CLS</TableHead>
                <TableHead className="text-right">Weight</TableHead>
                <TableHead className="text-right">Tested (UTC)</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={r.key} className={cn(r.you && "bg-muted/40")}>
                  <TableCell>
                    <span className="flex items-center gap-2">
                      <span
                        aria-hidden
                        className="inline-block size-2.5 rounded-full"
                        style={{ background: colour(r.key) }}
                      />
                      {r.you ? (
                        <>
                          <strong>You</strong> <span className="text-muted-foreground">{host(r.origin)}</span>
                        </>
                      ) : (
                        host(r.origin)
                      )}
                    </span>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {maybe(r.score) === null ? "–" : Math.round(num(r.score))}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{value("lcp", r.lcp)}</TableCell>
                  <TableCell className="text-right tabular-nums">{value("tbt", r.tbt)}</TableCell>
                  <TableCell className="text-right tabular-nums">{value("cls", r.cls)}</TableCell>
                  <TableCell className="text-right tabular-nums">{bytes(r.page_bytes)}</TableCell>
                  <TableCell className="text-right text-muted-foreground">
                    {r.last_run ? String(r.last_run).slice(0, 16) : "–"}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          <ChartFrame
            rows={trend}
            filename={`competitor-scores-${device}`}
            columns={[
              { label: "Day (UTC)", get: (r) => r.t },
              ...rows.map((r) => ({
                label: label(r),
                get: (t: (typeof trend)[number]) => t[r.key] as number | undefined,
                num: true,
              })),
            ]}
          >
            <ChartContainer config={config} className="aspect-auto h-52 w-full">
              <LineChart data={trend} margin={{ top: 16, right: 12, left: 0, bottom: 0 }}>
                <CartesianGrid vertical={false} />
                <XAxis
                  dataKey="t"
                  tickFormatter={(t: string) => t.slice(5)}
                  tickLine={false}
                  axisLine={false}
                  minTickGap={24}
                />
                <YAxis width={32} domain={[0, 100]} ticks={[0, 25, 50, 75, 100]} tickLine={false} axisLine={false} />
                {rows.map((r) => (
                  <Line
                    key={r.key}
                    dataKey={r.key}
                    name={label(r)}
                    stroke={colour(r.key)}
                    strokeWidth={r.you ? 3 : 2}
                    strokeDasharray={r.you ? undefined : "6 4"}
                    dot={{ r: 2.5, strokeWidth: 0, fill: colour(r.key) }}
                    connectNulls
                    isAnimationActive={false}
                  />
                ))}
                <Tooltip
                  cursor={{ stroke: "var(--border)", strokeDasharray: "3 3" }}
                  content={({ active, payload }) => {
                    const d = payload?.[0]?.payload as (typeof trend)[number] | undefined;
                    if (!active || !d) return null;
                    return (
                      <TipBox title={d.t}>
                        {rows.map((r) => (
                          <TipRow
                            key={r.key}
                            swatch={colour(r.key)}
                            dashed={!r.you}
                            label={label(r)}
                            value={d[r.key] ?? "–"}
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
        </div>
      )}
    </Section>
  );
}
