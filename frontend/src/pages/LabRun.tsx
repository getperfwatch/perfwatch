import { useMemo, useState } from "react";
import { router } from "@inertiajs/react";
import { Download, ExternalLink } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { Code, Empty, Hint, NativeSelect, Section, Stat, Tag } from "@/components/kit";
import { AppLink } from "@/components/app-link";
import { PHASE_COLOURS } from "@/components/chart-kit";
import { buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { int, maybe, num, value } from "@/lib/fmt";
import type { Row, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Rect = { top: number; left: number; width: number; height: number } | null;
type Req = {
  url: string;
  type: string;
  mime: string;
  start: number | null;
  end: number | null;
  bytes: number;
  size: number;
  status: number;
  priority: string;
  protocol: string;
  firstParty: boolean;
  blocking: boolean;
  preload: boolean;
};
type Debug = {
  lighthouse: string;
  throttling: string;
  viewport: { width: number | null; height: number | null };
  timings: {
    fcp: number | null;
    lcp: number | null;
    dcl: number | null;
    load: number | null;
    end: number | null;
    speedIndex: number | null;
  };
  frames: { t: number | null; img: number | null }[];
  final: number | null;
  images: string[];
  lcp: {
    selector: string;
    label: string;
    snippet: string;
    rect: Rect;
    phases: { part: string; label: string; ms: number | null }[];
    url: string;
  } | null;
  requests: Req[];
  fonts: {
    url: string;
    start: number | null;
    end: number | null;
    bytes: number;
    preload: boolean;
    firstParty: boolean;
    displaySavings: number | null;
  }[];
  shifts: { selector: string; label: string; score: number | null; rect: Rect }[];
  tasks: { start: number | null; ms: number | null }[];
  console: { level: string; source: string; text: string; url: string; line: number | null }[];
};
type Props = ShellProps & {
  run: Row & { debug: Debug; opportunities: { title: string; ms?: number }[] };
  others: { run_id: string; run_at: string; score: number | null; lcp: number | null; href: string }[];
  reportUrl: string | null;
  currentUrl: string;
};

/** Resource types in a fixed order, each with its own colour; anything else is "Other". */
const TYPES: { key: string; label: string; color: string }[] = [
  { key: "Document", label: "HTML", color: "var(--chart-1)" },
  { key: "Stylesheet", label: "CSS", color: "var(--chart-3)" },
  { key: "Script", label: "JavaScript", color: "var(--chart-4)" },
  { key: "Font", label: "Fonts", color: "#8b74d6" },
  { key: "Image", label: "Images", color: "var(--chart-5)" },
  { key: "Fetch", label: "Fetch / XHR", color: "var(--chart-2)" },
  { key: "Other", label: "Other", color: "var(--muted-foreground)" },
];
const typeOf = (r: Req) => (r.type === "XHR" ? "Fetch" : TYPES.some((t) => t.key === r.type) ? r.type : "Other");
const colourOf = (key: string) => TYPES.find((t) => t.key === key)!.color;

const ms = (v: number | null | undefined) =>
  v == null ? "–" : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${int(v)} ms`;
const kb = (b: number) =>
  !b ? "–" : b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
const fileName = (u: string) => {
  try {
    const x = new URL(u);
    const last = x.pathname.split("/").filter(Boolean).pop();
    return { name: last || x.pathname || "/", host: x.host };
  } catch {
    return { name: u, host: "" };
  }
};

export default function LabRun(props: Props) {
  const { run, others, reportUrl, routes } = props;
  const d = run.debug;
  const link = "text-primary underline-offset-4 hover:underline";
  return (
    <AppShell
      shell={props}
      title={`Lab timeline: ${run.path}`}
      intro={
        <>
          <Tag>{String(run.device)}</Tag> Tested {String(run.run_at)} UTC with Lighthouse {d.lighthouse}.{" "}
          <AppLink className={link} href={routes.lab}>
            All lab tests
          </AppLink>{" "}
          ·{" "}
          <a className={link} href={String(run.url)} target="_blank" rel="noopener">
            Open the page
          </a>
        </>
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {others.length > 1 && (
            <NativeSelect
              aria-label="Other runs of this page"
              className="w-auto"
              value={props.currentUrl}
              onChange={(e) => router.visit(e.target.value)}
            >
              {others.map((o) => (
                <option key={o.run_id} value={o.href}>
                  {o.run_at} UTC · score {o.score == null ? "–" : Math.round(o.score)}
                </option>
              ))}
            </NativeSelect>
          )}
          {reportUrl && (
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href={reportUrl}>
              <Download /> Lighthouse report
            </a>
          )}
        </div>
      }
    >
      <Section>
        <div className="grid grid-cols-2 gap-6 sm:grid-cols-4 lg:grid-cols-7">
          <Stat label="Lighthouse score">{maybe(run.score) == null ? "–" : Math.round(num(run.score))}</Stat>
          <Stat label="LCP (scored)">{value("lcp", run.lcp)}</Stat>
          <Stat label="FCP (scored)">{value("fcp", run.fcp)}</Stat>
          <Stat label="Blocking time">{value("tbt", run.tbt)}</Stat>
          <Stat label="CLS">{value("cls", run.cls)}</Stat>
          <Stat label="Page weight">{kb(num(run.page_bytes))}</Stat>
          <Stat label="Requests">{int(num(run.requests))}</Stat>
        </div>
        {d.throttling === "simulate" && (
          <Hint className="mt-4">
            The scores model a slow phone on a slow connection. The filmstrip and waterfall below show the page as the
            test browser actually loaded it, which is faster, so their times are smaller than the scored ones. The order
            and the gaps are what matter.
          </Hint>
        )}
      </Section>

      <Filmstrip d={d} />
      <LcpSection d={d} />
      <Waterfall d={d} />
      <Fonts d={d} />
      <Console d={d} />

      <Hint>
        The downloaded report opens in{" "}
        <a className={link} href="https://googlechrome.github.io/lighthouse/viewer/" target="_blank" rel="noopener">
          Lighthouse's viewer <ExternalLink className="inline size-3" />
        </a>{" "}
        (drag the file onto it) with every audit. Timelines are kept for 30 days.
      </Hint>
    </AppShell>
  );
}

function Filmstrip({ d }: { d: Debug }) {
  const { fcp, lcp } = d.timings;
  // The first frame at or after each paint gets its label.
  const firstAt = (t: number | null) => (t == null ? -1 : d.frames.findIndex((f) => f.t != null && f.t >= t));
  const fcpAt = firstAt(fcp);
  const lcpAt = firstAt(lcp);
  if (!d.frames.length) return null;
  return (
    <Section
      title="Filmstrip"
      description="What the screen showed as the page loaded. The frame where the largest element appeared (LCP) is outlined."
    >
      <div className="flex gap-3 overflow-x-auto pb-2">
        {d.frames.map((f, i) => (
          <figure key={i} className="grid shrink-0 gap-1 text-center">
            <div
              className={cn(
                "overflow-hidden rounded-md border bg-white",
                i === lcpAt && "ring-2 ring-[var(--s-lcp)] ring-offset-2 ring-offset-background",
              )}
            >
              {f.img != null && d.images[f.img] ? (
                <img
                  src={d.images[f.img]}
                  alt={`The page at ${ms(f.t)}`}
                  className="block h-44 w-auto"
                  loading="lazy"
                />
              ) : (
                <div className="h-44 w-24" />
              )}
            </div>
            <figcaption className="text-xs tabular-nums text-muted-foreground">
              {ms(f.t)}
              {i === fcpAt && <span className="ml-1 font-medium text-foreground">FCP</span>}
              {i === lcpAt && <span className="ml-1 font-medium text-foreground">LCP</span>}
            </figcaption>
          </figure>
        ))}
      </div>
    </Section>
  );
}

function LcpSection({ d }: { d: Debug }) {
  const shot = d.final != null ? d.images[d.final] : null;
  const { width: vw, height: vh } = d.viewport;
  const lcp = d.lcp;
  const total = (lcp?.phases ?? []).reduce((s, p) => s + (p.ms ?? 0), 0);
  const inView = (r: Rect) => !!r && !!vw && !!vh && r.top < vh && r.left < vw;
  const box = (r: NonNullable<Rect>, colour: string, dashed = false, key?: number) => (
    <rect
      key={key}
      x={r.left}
      y={r.top}
      width={Math.max(2, r.width)}
      height={Math.max(2, r.height)}
      fill="none"
      stroke={colour}
      strokeWidth={3}
      strokeDasharray={dashed ? "8 5" : undefined}
      vectorEffect="non-scaling-stroke"
    />
  );
  if (!shot && !lcp) return null;
  return (
    <Section
      title="Largest element and layout shifts"
      description="The final screen, with the LCP element outlined in blue and the elements that shifted dashed in red."
    >
      <div className="grid gap-6 lg:grid-cols-[auto_1fr]">
        {shot && (
          <div className="relative w-fit max-w-full self-start overflow-hidden rounded-md border bg-white">
            <img src={shot} alt="The page when loading finished" className="block max-h-[28rem] w-auto max-w-full" />
            {vw && vh && (
              <svg
                className="absolute inset-0 size-full"
                viewBox={`0 0 ${vw} ${vh}`}
                preserveAspectRatio="none"
                aria-hidden
              >
                {d.shifts.map((s, i) => (inView(s.rect) ? box(s.rect!, "var(--poor)", true, i) : null))}
                {lcp?.rect && inView(lcp.rect) && box(lcp.rect, "var(--s-lcp)")}
              </svg>
            )}
          </div>
        )}
        <div className="grid content-start gap-4 text-sm">
          {lcp && (
            <div className="grid gap-1.5">
              <h3 className="font-medium">LCP element</h3>
              {lcp.selector && <Code>{lcp.selector}</Code>}
              {lcp.label && <p className="text-muted-foreground">“{lcp.label}”</p>}
              {lcp.url && (
                <p>
                  Loads <Code>{lcp.url}</Code>
                </p>
              )}
              {lcp.rect && !inView(lcp.rect) && <Hint>It's below the first screen, so it isn't outlined.</Hint>}
              {total > 0 && (
                <div className="grid gap-1.5 pt-1">
                  <div className="flex h-3 overflow-hidden rounded-full" role="img" aria-label="LCP time split">
                    {lcp.phases.map((p, i) => (
                      <div
                        key={p.part}
                        style={{ width: `${((p.ms ?? 0) / total) * 100}%`, background: PHASE_COLOURS[i % 4] }}
                        className="border-r-2 border-card last:border-r-0"
                      />
                    ))}
                  </div>
                  <ul className="grid gap-0.5">
                    {lcp.phases.map((p, i) => (
                      <li key={p.part} className="flex items-center gap-2">
                        <span className="size-2.5 rounded-sm" style={{ background: PHASE_COLOURS[i % 4] }} />
                        {p.label}
                        <span className="ml-auto tabular-nums">{ms(p.ms)}</span>
                      </li>
                    ))}
                  </ul>
                  <Hint>
                    Lighthouse's split of the scored LCP. A long load delay means the browser found the resource late:
                    preload it or put it in the HTML.
                  </Hint>
                </div>
              )}
            </div>
          )}
          {d.shifts.length > 0 && (
            <div className="grid gap-1.5">
              <h3 className="font-medium">Layout shifts</h3>
              <ul className="grid gap-1">
                {d.shifts.map((s, i) => (
                  <li key={i} className="flex items-baseline gap-2">
                    <Code>{s.selector || "unknown element"}</Code>
                    <span className="ml-auto tabular-nums text-muted-foreground">
                      {s.score == null ? "–" : s.score.toFixed(3)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

function Waterfall({ d }: { d: Debug }) {
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [third, setThird] = useState(false);
  const reqs = d.requests;
  const max = useMemo(
    () => Math.max(1, d.timings.lcp ?? 0, d.timings.load ?? 0, ...reqs.map((r) => r.end ?? r.start ?? 0)) * 1.04,
    [d, reqs],
  );
  const counts = useMemo(() => {
    const c: Record<string, number> = {};
    for (const r of reqs) c[typeOf(r)] = (c[typeOf(r)] ?? 0) + 1;
    return c;
  }, [reqs]);
  const shown = reqs.filter((r) => !hidden.has(typeOf(r)) && (!third || !r.firstParty));
  const pct = (t: number | null) => `${(Math.max(0, t ?? 0) / max) * 100}%`;
  const step = [50, 100, 200, 250, 500, 1000, 2000, 5000, 10000].find((s) => max / s <= 8) ?? 20000;
  const ticks = Array.from({ length: Math.floor(max / step) + 1 }, (_, i) => i * step);
  const lines = [
    { t: d.timings.fcp, label: "FCP", colour: "var(--s-fcp)" },
    { t: d.timings.lcp, label: "LCP", colour: "var(--s-lcp)" },
    { t: d.timings.load, label: "Load", colour: "var(--muted-foreground)" },
  ].filter((l) => l.t != null);
  const toggle = (k: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <Section
      title="Waterfall"
      description={`${reqs.length} requests in the order they started. Bars run from request to last byte. Red rows failed; “blocks render” held up the first paint.`}
    >
      <div className="mb-3 flex flex-wrap items-center gap-1.5">
        {TYPES.filter((t) => counts[t.key]).map((t) => (
          <button
            key={t.key}
            type="button"
            aria-pressed={!hidden.has(t.key)}
            onClick={() => toggle(t.key)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs",
              hidden.has(t.key) ? "text-muted-foreground opacity-60" : "bg-muted/60",
            )}
          >
            <span className="size-2.5 rounded-sm" style={{ background: t.color }} />
            {t.label} <span className="tabular-nums text-muted-foreground">{counts[t.key]}</span>
          </button>
        ))}
        <button
          type="button"
          aria-pressed={third}
          onClick={() => setThird(!third)}
          className={cn(
            "inline-flex items-center rounded-full border px-2.5 py-1 text-xs",
            third ? "bg-foreground text-background" : "text-muted-foreground",
          )}
        >
          Third parties only
        </button>
      </div>

      <TooltipProvider delayDuration={0}>
        <div className="overflow-x-auto">
          <div className="min-w-[44rem] text-xs">
            <div className="grid grid-cols-[16rem_1fr] border-b pb-1 text-muted-foreground">
              <div>Request</div>
              <div className="relative h-4">
                {ticks.map((t) => (
                  <span
                    key={t}
                    className="absolute -translate-x-1/2 tabular-nums first:translate-x-0"
                    style={{ left: pct(t) }}
                  >
                    {ms(t)}
                  </span>
                ))}
              </div>
            </div>
            <div className="relative">
              <div className="pointer-events-none absolute inset-y-0 right-0 left-[16rem]">
                {ticks.map((t) => (
                  <div key={t} className="absolute inset-y-0 border-l border-border/60" style={{ left: pct(t) }} />
                ))}
                {lines.map((l) => (
                  <div
                    key={l.label}
                    className="absolute inset-y-0 border-l-2 border-dashed"
                    style={{ left: pct(l.t), borderColor: l.colour }}
                  >
                    <span className="absolute -top-0.5 left-1 rounded bg-background/90 px-1 text-[0.65rem] font-medium">
                      {l.label}
                    </span>
                  </div>
                ))}
              </div>
              {d.tasks.length > 0 && (
                <div className="grid grid-cols-[16rem_1fr] items-center py-1">
                  <div className="truncate pr-2 text-muted-foreground">Main thread busy (50 ms+)</div>
                  <div className="relative h-3">
                    {d.tasks.map((t, i) => (
                      <div
                        key={i}
                        className="absolute inset-y-0 rounded-sm bg-poor/70"
                        style={{ left: pct(t.start), width: `max(2px, ${pct(t.ms)})` }}
                        title={`${ms(t.ms)} task at ${ms(t.start)}`}
                      />
                    ))}
                  </div>
                </div>
              )}
              {shown.map((r, i) => {
                const f = fileName(r.url);
                const failed = r.status >= 400;
                const k = typeOf(r);
                return (
                  <Tooltip key={i}>
                    <TooltipTrigger asChild>
                      <div
                        className={cn(
                          "grid grid-cols-[16rem_1fr] items-center py-[3px] hover:bg-muted/60",
                          failed && "bg-destructive/5",
                        )}
                        tabIndex={0}
                      >
                        <div className="flex min-w-0 items-center gap-1.5 pr-2">
                          <span
                            className={cn(
                              "truncate",
                              failed && "text-destructive",
                              !r.firstParty && "text-muted-foreground",
                            )}
                          >
                            {f.name}
                          </span>
                          {r.blocking && (
                            <span className="shrink-0 rounded bg-poor/15 px-1 text-[0.65rem] text-poor">
                              blocks render
                            </span>
                          )}
                          {r.preload && <span className="shrink-0 rounded bg-muted px-1 text-[0.65rem]">preload</span>}
                          {failed && (
                            <span className="shrink-0 text-[0.65rem] font-medium text-destructive">{r.status}</span>
                          )}
                        </div>
                        <div className="relative h-3">
                          <div
                            className="absolute inset-y-0 rounded-sm"
                            style={{
                              left: pct(r.start),
                              width: `max(3px, calc(${pct((r.end ?? r.start ?? 0) - (r.start ?? 0))}))`,
                              background: colourOf(k),
                            }}
                          />
                        </div>
                      </div>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-md">
                      <div className="grid gap-0.5 text-xs">
                        <div className="font-medium break-all">{r.url}</div>
                        <div>
                          {TYPES.find((t) => t.key === k)!.label} ·{" "}
                          {r.firstParty ? "first party" : `third party (${f.host})`}
                        </div>
                        <div className="tabular-nums">
                          {ms(r.start)} → {ms(r.end)} ({ms((r.end ?? 0) - (r.start ?? 0))}) · {kb(r.bytes)} transferred
                        </div>
                        <div>
                          {r.status ? `HTTP ${r.status}` : "no response"}
                          {r.protocol && ` · ${r.protocol}`}
                          {r.priority && ` · ${r.priority} priority`}
                        </div>
                      </div>
                    </TooltipContent>
                  </Tooltip>
                );
              })}
            </div>
          </div>
        </div>
      </TooltipProvider>
      {shown.length === 0 && <Empty>No requests match.</Empty>}
    </Section>
  );
}

function Fonts({ d }: { d: Debug }) {
  if (!d.fonts.length) {
    return (
      <Section title="Fonts">
        <Empty>No web fonts loaded in this test.</Empty>
      </Section>
    );
  }
  return (
    <Section
      title="Fonts"
      description="When each web font arrived. Text using a font that arrives after the first paint flashes or stays invisible until it does."
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Font</TableHead>
              <TableHead className="text-right">Requested</TableHead>
              <TableHead className="text-right">Arrived</TableHead>
              <TableHead className="text-right">Size</TableHead>
              <TableHead>Notes</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {d.fonts.map((f, i) => {
              const late = d.timings.fcp != null && f.end != null && f.end > d.timings.fcp;
              return (
                <TableRow key={i}>
                  <TableCell className="max-w-80">
                    <div className="truncate font-medium" title={f.url}>
                      {fileName(f.url).name}
                    </div>
                    <div className="truncate text-xs text-muted-foreground">
                      {f.firstParty ? "your site" : fileName(f.url).host}
                    </div>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{ms(f.start)}</TableCell>
                  <TableCell className={cn("text-right tabular-nums", late && "text-ni")}>{ms(f.end)}</TableCell>
                  <TableCell className="text-right tabular-nums">{kb(f.bytes)}</TableCell>
                  <TableCell className="text-xs">
                    {[
                      f.preload ? "preloaded" : late ? "not preloaded" : null,
                      late ? "arrived after first paint" : null,
                      f.displaySavings ? `font-display could save ${ms(f.displaySavings)}` : null,
                      !f.firstParty ? "from another domain" : null,
                    ]
                      .filter(Boolean)
                      .join(" · ") || "–"}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <Hint className="mt-3">
        Fonts that arrive after the first paint: preload the one or two used above the fold, serve them from your own
        domain, and use <Code>font-display: swap</Code> or <Code>optional</Code>.
      </Hint>
    </Section>
  );
}

function Console({ d }: { d: Debug }) {
  return (
    <Section
      title="Console"
      description="Errors and warnings the browser logged during the test, including failed requests and deprecated features."
    >
      {d.console.length === 0 ? (
        <Empty>Nothing logged. Clean console.</Empty>
      ) : (
        <ul className="grid divide-y text-sm">
          {d.console.map((c, i) => (
            <li key={i} className="grid gap-0.5 py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={cn(
                    "rounded px-1.5 text-[0.7rem] font-medium",
                    c.level === "error" ? "bg-poor/15 text-poor" : "bg-ni/15 text-ni",
                  )}
                >
                  {c.level}
                </span>
                {c.source && <span className="text-xs text-muted-foreground">{c.source}</span>}
              </div>
              <div className="font-mono text-xs break-words">{c.text}</div>
              {c.url && (
                <div className="truncate text-xs text-muted-foreground">
                  {c.url}
                  {c.line != null && `:${c.line}`}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}
