import { useState } from "react";
import { Download, Search, TriangleAlert } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { Code, Empty, Section } from "@/components/kit";
import { RatingBar, RatingPill } from "@/components/rating";
import { CardItem, CardList, LabelledPill, LinkRow, RowLink, Views } from "@/components/tables";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { LABELS, num, rating, split, value } from "@/lib/fmt";
import { withFilters } from "@/lib/filters";
import type { Row, ShellProps } from "@/lib/types";

const COLS = ["lcp", "inp", "cls", "ttfb"] as const;

type Slower = { metric: string | null; title: string; since: string };

/** LCP now against the period just before, for the Change column. Null without both sides. */
function lcpChange(now: Row, before: Row | undefined): number | null {
  const a = num(now.lcp);
  const b = before ? num(before.lcp) : 0;
  return a > 0 && b > 0 ? a / b - 1 : null;
}

function Change({ change }: { change: number | null }) {
  if (change === null) return <span className="text-muted-foreground">–</span>;
  const pct = Math.round(change * 100);
  // Small swings are noise on one page; only colour a clear change.
  const tone = pct >= 25 ? "text-poor" : pct <= -25 ? "text-good" : "text-muted-foreground";
  return (
    <span
      className={`tabular-nums ${tone}`}
      title="LCP at the 75th percentile, against the period of the same length just before"
    >
      {pct > 0 ? "+" : pct < 0 ? "−" : ""}
      {Math.abs(pct)}%
    </span>
  );
}

export default function Pages(
  props: ShellProps & {
    pages: Row[];
    previous: Record<string, Row>;
    slower: Record<string, Slower[]>;
  },
) {
  const { pages, previous, slower, thresholds, filters, routes } = props;
  const [q, setQ] = useState("");
  const [onlySlower, setOnlySlower] = useState(false);
  const slowerCount = Object.keys(slower).length;
  const shown = pages.filter(
    (p) =>
      (!q || `${p.path} ${p.template}`.toLowerCase().includes(q.toLowerCase())) &&
      (!onlySlower || slower[String(p.path)]),
  );

  return (
    <AppShell
      shell={props}
      title="Pages"
      intro="Every URL that real visitors loaded, busiest first. Click a page to filter the whole dashboard to it."
      actions={
        <Button variant="outline" asChild>
          <a href={withFilters(routes.pagesCsv, filters)} download>
            <Download /> Download CSV
          </a>
        </Button>
      }
    >
      <Section>
        <div className="relative mb-3 max-w-md">
          <Search className="pointer-events-none absolute top-2.5 left-2.5 size-4 text-muted-foreground" aria-hidden />
          <Input
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter by URL or page type…"
            className="pl-8"
            aria-label="Filter pages"
          />
        </div>
        {slowerCount > 0 && (
          <p className="mb-3 flex flex-wrap items-center gap-2 text-sm">
            <TriangleAlert className="size-4 text-ni" aria-hidden />
            {slowerCount === 1 ? "1 busy page" : `${slowerCount} busy pages`} got slower for real visitors in the last
            day.
            <Button variant="outline" size="sm" onClick={() => setOnlySlower(!onlySlower)} aria-pressed={onlySlower}>
              {onlySlower ? "Show all pages" : "Show only these"}
            </Button>
          </p>
        )}
        {pages.length === 0 ? (
          <Empty>No page views in this range.</Empty>
        ) : (
          <>
            <CardList className="md:hidden">
              {shown.map((p) => {
                const href = withFilters(routes.overview, filters, { path: String(p.path) });
                const warn = slower[String(p.path)];
                return (
                  <CardItem
                    key={String(p.path)}
                    href={href}
                    title={
                      <span className="inline-flex items-start gap-1.5">
                        {warn && <TriangleAlert className="mt-0.5 size-4 shrink-0 text-ni" aria-label="Got slower" />}
                        <Code className="break-all">{String(p.path)}</Code>
                      </span>
                    }
                    aside={<Change change={lcpChange(p, previous[String(p.path)])} />}
                    meta={
                      <>
                        {p.template} · <Views row={p} /> views
                      </>
                    }
                  >
                    {COLS.map((m) => (
                      <LabelledPill key={m} label={LABELS[m]} rating={rating(thresholds, m, p[m])}>
                        {value(m, p[m])}
                      </LabelledPill>
                    ))}
                  </CardItem>
                );
              })}
              {shown.length === 0 && (
                <li className="py-6 text-center text-sm text-muted-foreground">
                  {onlySlower && !q ? "None of the slower pages had views in this range." : `No pages match “${q}”.`}
                </li>
              )}
            </CardList>
            <div className="hidden overflow-x-auto md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Page</TableHead>
                    <TableHead>Page type</TableHead>
                    <TableHead className="text-right">Views</TableHead>
                    {COLS.map((m) => (
                      <TableHead key={m} className="text-right">
                        {LABELS[m]}
                      </TableHead>
                    ))}
                    <TableHead className="text-right" title="LCP against the period of the same length just before">
                      LCP change
                    </TableHead>
                    <TableHead className="min-w-36">LCP rating split</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {shown.map((p) => {
                    const href = withFilters(routes.overview, filters, {
                      path: String(p.path),
                    });
                    const s = split(p, "lcp");
                    const warn = slower[String(p.path)];
                    return (
                      <LinkRow key={String(p.path)} href={href}>
                        <TableCell className="max-w-80 truncate" title={String(p.path)}>
                          {warn && (
                            <TriangleAlert
                              className="mr-1.5 inline size-4 align-text-bottom text-ni"
                              role="img"
                              aria-label={warn.map((w) => `${w.title}, since ${w.since}`).join("; ")}
                            >
                              <title>{warn.map((w) => `${w.title} (since ${w.since})`).join("\n")}</title>
                            </TriangleAlert>
                          )}
                          <RowLink href={href}>
                            <Code>{String(p.path)}</Code>
                          </RowLink>
                        </TableCell>
                        <TableCell className="whitespace-nowrap">{p.template}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          <Views row={p} />
                        </TableCell>
                        {COLS.map((m) => (
                          <TableCell key={m} className="text-right">
                            <RatingPill rating={rating(thresholds, m, p[m])}>{value(m, p[m])}</RatingPill>
                          </TableCell>
                        ))}
                        <TableCell className="text-right">
                          <Change change={lcpChange(p, previous[String(p.path)])} />
                        </TableCell>
                        <TableCell>
                          <div className="flex items-center gap-2">
                            <RatingBar good={s.good} ni={s.ni} poor={s.poor} className="min-w-20" />
                            <span className="text-xs whitespace-nowrap text-muted-foreground tabular-nums">
                              {num(p.lcp_n) ? `${Math.round((100 * num(p.lcp_poor)) / num(p.lcp_n))}%` : "–"} poor
                            </span>
                          </div>
                        </TableCell>
                      </LinkRow>
                    );
                  })}
                  {shown.length === 0 && (
                    <TableRow>
                      <TableCell colSpan={9} className="py-6 text-center text-muted-foreground">
                        {onlySlower && !q
                          ? "None of the slower pages had views in this range."
                          : `No pages match “${q}”.`}
                      </TableCell>
                    </TableRow>
                  )}
                </TableBody>
              </Table>
            </div>
          </>
        )}
      </Section>
    </AppShell>
  );
}
