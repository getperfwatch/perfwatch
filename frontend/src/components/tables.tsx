import { isValidElement, useState, type ReactNode } from "react";
import { TriangleAlert } from "lucide-react";
import { AppLink, visit } from "@/components/app-link";
import { Code, Tag } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { RatingBar, RatingPill } from "@/components/rating";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { int, isLow, maybe, num, rating, split, value, valueName, views, type Thresholds } from "@/lib/fmt";
import type { Rating, Row } from "@/lib/types";
import { cn } from "@/lib/utils";

export const trimUrl = (u: unknown, max = 60) => {
  const s = String(u ?? "").replace(/^https?:\/\//, "");
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
};

/** A table row that follows a link when clicked anywhere; the first cell holds a real link for keyboards. */
export function LinkRow({
  href,
  children,
  className,
}: {
  href?: string | null;
  children: ReactNode;
  className?: string;
}) {
  return (
    <TableRow
      className={cn(href && "cursor-pointer", className)}
      onClick={(e) => {
        if (!href || (e.target as HTMLElement).closest("a,button")) return;
        visit(href);
      }}
    >
      {children}
    </TableRow>
  );
}

/** A link whose text is only "/" (the home page's path) is read as "slash": say what it is too. */
export function homeLabel(text: ReactNode): string | undefined {
  const inner = isValidElement<{ children?: ReactNode }>(text) ? text.props.children : text;
  return inner === "/" ? "/ (home page)" : undefined;
}

export function RowLink({ href, children }: { href?: string | null; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return (
    <AppLink href={href} aria-label={homeLabel(children)} className="hover:underline focus-visible:underline">
      {children}
    </AppLink>
  );
}

/** Page views, with an amber warning when there are too few for the ratings beside them to be reliable. */
export function Views({ row }: { row: Row }) {
  const v = views(row);
  const n = num(row.views);
  if (n > 0 && isLow(n)) {
    return (
      <span
        className="inline-flex items-center gap-1 text-ni"
        title={`Low sample: only ${int(n)} page views. With fewer than 50, one slow visit can move the 75th percentile a long way.`}
      >
        <TriangleAlert className="size-3.5" aria-hidden />
        {v.text}
        <span className="sr-only">(low sample)</span>
      </span>
    );
  }
  return <span title={v.title}>{v.text}</span>;
}

/** Tiny p75 line over time; higher is worse, as in the charts. The last point carries the rating shape. */
export function Sparkline({
  m,
  values,
  thresholds,
  w = 72,
  h = 20,
}: {
  m: string;
  values: (number | string | null)[];
  thresholds: Thresholds;
  w?: number;
  h?: number;
}) {
  const pts = values.map((v, i) => [i, maybe(v)] as const).filter((p): p is readonly [number, number] => p[1] !== null);
  if (pts.length < 2) return <span className="text-xs text-muted-foreground">–</span>;
  const ys = pts.map((p) => p[1]);
  const min = Math.min(...ys);
  const span = Math.max(...ys) - min || 1;
  const n = Math.max(1, values.length - 1);
  const xy = pts.map(([i, v]) => [2 + ((w - 4) * i) / n, h - 3 - ((h - 6) * (v - min)) / span]);
  const [lx, ly] = xy[xy.length - 1];
  const last = ys[ys.length - 1];
  const r = rating(thresholds, m, last);
  const label = `p75 from ${value(m, ys[0])} to ${value(m, last)}`;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} role="img" aria-label={label} className="overflow-visible">
      <title>{label}</title>
      <polyline
        points={xy.map((p) => p.join(",")).join(" ")}
        fill="none"
        stroke="var(--muted-foreground)"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <circle
        cx={lx}
        cy={ly}
        r="2.75"
        fill={r === "none" ? "var(--muted-foreground)" : `var(--${r})`}
        stroke="var(--card)"
        strokeWidth="1"
      />
    </svg>
  );
}

/** One metric split by a dimension, rows linking to that filter. */
export function SplitTable({
  m,
  label,
  rows,
  sparks,
  thresholds,
  hrefFor,
  filterKey,
  limit = 5,
}: {
  m: string;
  label: string;
  /** Rows shown before "Show all": the busiest few are usually the story. */
  limit?: number;
  /** The filter this split is for, so values get readable names. */
  filterKey?: string | null;
  rows: Row[];
  sparks?: Record<string, (number | null)[]>;
  thresholds: Thresholds;
  hrefFor?: (value: string) => string | null;
}) {
  const showSpark = sparks && Object.keys(sparks).length > 0;
  const [all, setAll] = useState(false);
  const visible = all ? rows : rows.slice(0, limit);
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>{label}</TableHead>
            <TableHead className="text-right">Views</TableHead>
            <TableHead className="text-right">p75</TableHead>
            {showSpark && <TableHead>Trend</TableHead>}
            <TableHead className="min-w-28">Rating split</TableHead>
            <TableHead className="text-right">Poor</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((r) => {
            const v = String(r.value);
            const s = split(r, m);
            const href = hrefFor?.(v) ?? null;
            return (
              <LinkRow key={v} href={href}>
                <TableCell className="max-w-56 truncate font-medium" title={v}>
                  <RowLink href={href}>{valueName(filterKey, v)}</RowLink>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  <Views row={r} />
                </TableCell>
                <TableCell className="text-right">
                  <RatingPill rating={rating(thresholds, m, r[m])}>{value(m, r[m])}</RatingPill>
                </TableCell>
                {showSpark && (
                  <TableCell>
                    <Sparkline m={m} values={sparks[v] ?? []} thresholds={thresholds} />
                  </TableCell>
                )}
                <TableCell>
                  <RatingBar good={s.good} ni={s.ni} poor={s.poor} />
                </TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">{Math.round(s.poor)}%</TableCell>
              </LinkRow>
            );
          })}
        </TableBody>
      </Table>
      {rows.length > limit && (
        <Button
          variant="ghost"
          size="sm"
          className="mt-1 h-7 text-xs text-muted-foreground"
          onClick={() => setAll(!all)}
        >
          {all ? "Show fewer" : `Show all ${rows.length}`}
        </Button>
      )}
    </div>
  );
}

/** Script hosts behind INP interactions. */
export function ScriptsTable({ scripts, thresholds }: { scripts: Row[]; thresholds: Thresholds }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Script host</TableHead>
            <TableHead className="text-right">Interactions</TableHead>
            <TableHead className="text-right">Slow</TableHead>
            <TableHead className="text-right">Script time</TableHead>
            <TableHead className="text-right">Avg per interaction</TableHead>
            <TableHead className="text-right">INP p75</TableHead>
            <TableHead className="text-right">Pages</TableHead>
            <TableHead>Example</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {scripts.map((s, i) => (
            <TableRow key={i}>
              <TableCell className="whitespace-nowrap">
                <span className="font-medium">{s.host}</span>{" "}
                <Tag>{num(s.third_party) ? "3rd party" : "1st party"}</Tag>
              </TableCell>
              <TableCell className="text-right tabular-nums">{int(num(s.interactions))}</TableCell>
              <TableCell className="text-right tabular-nums">{int(num(s.slow))}</TableCell>
              <TableCell className="text-right tabular-nums">{(num(s.script_ms) / 1000).toFixed(1)} s</TableCell>
              <TableCell className="text-right tabular-nums">{int(num(s.avg_ms))} ms</TableCell>
              <TableCell className="text-right">
                <RatingPill rating={rating(thresholds, "inp", s.inp_p75)}>{value("inp", s.inp_p75)}</RatingPill>
              </TableCell>
              <TableCell className="text-right tabular-nums">{int(num(s.pages))}</TableCell>
              <TableCell className="max-w-72">
                <Code>{trimUrl(s.example_url, 50)}</Code>
                {s.invoker && (
                  <div className="mt-0.5 truncate text-xs text-muted-foreground">{trimUrl(s.invoker, 50)}</div>
                )}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

/**
 * Wide tables become a list of small cards on phones. Render one of these next to the table and
 * hide each at the right width (e.g. the list with `md:hidden`, the table's wrapper with `hidden md:block`).
 */
export function CardList({ children, className }: { children: ReactNode; className?: string }) {
  return <ul className={cn("grid gap-2", className)}>{children}</ul>;
}

export function CardItem({
  href,
  title,
  aside,
  meta,
  children,
}: {
  href: string;
  title: ReactNode;
  aside?: ReactNode;
  meta?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <li>
      <AppLink
        href={href}
        className="block rounded-lg border px-3 py-2.5 transition-colors hover:bg-muted/40 active:bg-muted/60"
      >
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1 font-medium break-words">{title}</div>
          {aside && <div className="shrink-0">{aside}</div>}
        </div>
        {meta && <div className="mt-0.5 text-xs text-muted-foreground">{meta}</div>}
        {children && <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1.5">{children}</div>}
      </AppLink>
    </li>
  );
}

/** "LCP 2.5 s" with its rating, for card rows. */
export function LabelledPill({ label, rating: r, children }: { label: string; rating: Rating; children: ReactNode }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-xs">
      <span className="font-medium text-muted-foreground">{label}</span>
      <RatingPill rating={r}>{children}</RatingPill>
    </span>
  );
}
