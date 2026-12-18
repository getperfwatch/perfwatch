import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, router } from "@inertiajs/react";
import { InfoTip } from "@/components/kit";
import { RatingPill, SHAPE, TEXT, WORD } from "@/components/rating";
import { Card, CardAction, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ALL, LABELS, PLAIN, isLow, num, value, views } from "@/lib/fmt";
import { withFilters } from "@/lib/filters";
import type { FilterProps, Metric, Rating, Row } from "@/lib/types";
import { cn } from "@/lib/utils";

type Shapes = { WIDTH: number; HEIGHT: number; COUNTRIES: Record<string, string> };

const names = (() => {
  try {
    return new Intl.DisplayNames(["en-GB"], { type: "region" });
  } catch {
    return null;
  }
})();
export const countryName = (code: string) => {
  try {
    return names?.of(code) ?? code;
  } catch {
    return code;
  }
};

/** Fill per rating. Needs improvement is striped and poor cross-hatched, as in the rating bars, so the map reads without colour. */
const FILL: Record<Rating | "low", string> = {
  good: "var(--good)",
  ni: "url(#map-ni)",
  poor: "url(#map-poor)",
  low: "url(#map-low)",
  none: "var(--muted)",
};

export function CountryMap({
  rows,
  filters,
  path,
  r,
}: {
  rows: Row[];
  filters: FilterProps;
  path: string;
  r: (m: string, v: unknown) => Rating;
}) {
  const [metric, setMetric] = useState<Metric>("lcp");
  const [shapes, setShapes] = useState<Shapes | null>(null);
  const [hover, setHover] = useState<string | null>(null);
  const active = filters.active.country ?? null;

  // The outlines are ~35 KB gzipped, so they load only with this card.
  useEffect(() => {
    let live = true;
    import("@/lib/world-map").then((m) => live && setShapes(m));
    return () => {
      live = false;
    };
  }, []);

  // Zoom to the countries with views (a Europe-only shop shouldn't get a postage stamp of Europe), keeping
  // the map's shape and never closer than a quarter of the world's width.
  const svgRef = useRef<SVGSVGElement>(null);
  const [box, setBox] = useState<string | null>(null);
  useLayoutEffect(() => {
    const svg = svgRef.current;
    if (!svg || !shapes) return;
    let x0 = Infinity,
      y0 = Infinity,
      x1 = -Infinity,
      y1 = -Infinity;
    svg.querySelectorAll<SVGPathElement>("path[data-has]").forEach((p) => {
      const b = p.getBBox();
      x0 = Math.min(x0, b.x);
      y0 = Math.min(y0, b.y);
      x1 = Math.max(x1, b.x + b.width);
      y1 = Math.max(y1, b.y + b.height);
    });
    if (!Number.isFinite(x0)) return setBox(null);
    const { WIDTH: W, HEIGHT: H } = shapes;
    const ratio = H / W;
    let w = Math.max((x1 - x0) * 1.15, ((y1 - y0) * 1.15) / ratio, W / 4);
    w = Math.min(w, W);
    const h = w * ratio;
    const x = Math.min(Math.max((x0 + x1) / 2 - w / 2, 0), W - w);
    const y = Math.min(Math.max((y0 + y1) / 2 - h / 2, 0), H - h);
    setBox(`${x} ${y} ${w} ${h}`);
  }, [shapes, rows]);
  const scale = shapes && box ? Number(box.split(" ")[2]) / shapes.WIDTH : 1;

  const byCode = useMemo(() => new Map(rows.map((row) => [String(row.value), row])), [rows]);
  const state = (row: Row | undefined): Rating | "low" => {
    if (!row || !num(row[`${metric}_n`])) return "none";
    if (isLow(row[`${metric}_n`])) return "low";
    return r(metric, row[metric]);
  };
  const href = (code: string) => withFilters(path, filters, { country: active === code ? null : code });

  // Countries with enough views, slowest first. Falls back to the busiest when none have enough.
  const ranked = useMemo(() => {
    const solid = rows.filter((row) => num(row[`${metric}_n`]) && !isLow(row[`${metric}_n`]));
    return solid.length
      ? { title: "Slowest countries", list: [...solid].sort((a, b) => num(b[metric]) - num(a[metric])).slice(0, 6) }
      : { title: "Busiest countries", list: rows.filter((row) => num(row[`${metric}_n`])).slice(0, 6) };
  }, [rows, metric]);

  const focus = hover ?? active;
  const focusRow = focus ? byCode.get(focus) : undefined;

  const tabs = (
    <Tabs switcher value={metric} onValueChange={(v) => setMetric(v as Metric)}>
      <TabsList className="h-8">
        {ALL.map((m) => (
          <TabsTrigger key={m} value={m} className="px-2 text-xs" title={PLAIN[m]}>
            {LABELS[m]}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-1.5">
          Where visitors are
          <InfoTip label="About the map">
            Each country is coloured by the p75 of the chosen metric there. Striped is needs improvement, cross-hatched
            is poor, and faded means fewer than 50 views, too few to judge. Click a country to see the whole dashboard
            for it; click it again to clear. The country comes from Cloudflare when your site uses it, otherwise from{" "}
            <a href="https://db-ip.com" target="_blank" rel="noreferrer" className="underline underline-offset-2">
              IP geolocation by DB-IP
            </a>{" "}
            (CC BY 4.0). Only the country is kept; visitors' IP addresses are never stored.
          </InfoTip>
        </CardTitle>
        {rows.length > 0 && <CardAction className="hidden sm:block">{tabs}</CardAction>}
      </CardHeader>
      <CardContent>
        {rows.length > 0 && <div className="mb-3 sm:hidden">{tabs}</div>}
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No country data yet. Each new page view gets its visitor's country, from Cloudflare or a free IP-to-country
            database. Only the country is kept; visitors' IP addresses are never stored.
          </p>
        ) : (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_17rem]">
            <div className="min-w-0">
              {/* What the pointer is over (or the filtered country): name, value, rating in words and shape. */}
              <div className="mb-2 flex h-6 items-center gap-2 text-sm" aria-live="polite">
                {focus ? (
                  <>
                    <span className="font-medium">{countryName(focus)}</span>
                    {focusRow && num(focusRow[`${metric}_n`]) ? (
                      <>
                        <span className={cn("tabular-nums", TEXT[r(metric, focusRow[metric])])}>
                          {SHAPE[r(metric, focusRow[metric])]} {value(metric, focusRow[metric])}
                        </span>
                        <span className="text-muted-foreground">
                          {isLow(focusRow[`${metric}_n`])
                            ? "too few views to judge"
                            : WORD[r(metric, focusRow[metric])].toLowerCase()}{" "}
                          · {views(focusRow).text} views
                        </span>
                      </>
                    ) : (
                      <span className="text-muted-foreground">no views</span>
                    )}
                  </>
                ) : (
                  <span className="text-muted-foreground">
                    Point at a country for its {LABELS[metric]}; click one to filter.
                  </span>
                )}
              </div>
              {shapes ? (
                <svg
                  ref={svgRef}
                  viewBox={box ?? `0 0 ${shapes.WIDTH} ${shapes.HEIGHT}`}
                  className="h-auto w-full"
                  role="img"
                  aria-label={`Map of ${LABELS[metric]} by country. The list beside it has the same figures.`}
                  onMouseLeave={() => setHover(null)}
                >
                  <defs>
                    <pattern
                      id="map-ni"
                      width="5"
                      height="5"
                      patternUnits="userSpaceOnUse"
                      patternTransform={`rotate(45) scale(${scale})`}
                    >
                      <rect width="5" height="5" fill="var(--ni)" />
                      <rect width="1.6" height="5" fill="rgb(0 0 0 / 0.35)" />
                    </pattern>
                    <pattern
                      id="map-poor"
                      width="5"
                      height="5"
                      patternUnits="userSpaceOnUse"
                      patternTransform={`rotate(45) scale(${scale})`}
                    >
                      <rect width="5" height="5" fill="var(--poor)" />
                      <rect width="1.6" height="5" fill="rgb(0 0 0 / 0.38)" />
                      <rect width="5" height="1.6" fill="rgb(0 0 0 / 0.38)" />
                    </pattern>
                    <pattern
                      id="map-low"
                      width="4"
                      height="4"
                      patternUnits="userSpaceOnUse"
                      patternTransform={`scale(${scale})`}
                    >
                      <rect width="4" height="4" fill="var(--muted)" />
                      <circle cx="2" cy="2" r="0.7" fill="var(--muted-foreground)" opacity="0.6" />
                    </pattern>
                  </defs>
                  {Object.entries(shapes.COUNTRIES).map(([code, d]) => {
                    const row = byCode.get(code);
                    const s = state(row);
                    const clickable = !!row;
                    return (
                      <path
                        key={code}
                        d={d}
                        data-has={row ? "" : undefined}
                        fill={FILL[s]}
                        className={cn(
                          "stroke-background transition-opacity",
                          clickable && "cursor-pointer",
                          focus && focus !== code && "opacity-60",
                        )}
                        strokeWidth={0.6 * scale}
                        onMouseEnter={() => setHover(code)}
                        onClick={clickable ? () => router.visit(href(code), { preserveScroll: true }) : undefined}
                      />
                    );
                  })}
                  {/* Outline the focused country on top so its border isn't hidden by neighbours. */}
                  {focus && shapes.COUNTRIES[focus] && (
                    <path
                      d={shapes.COUNTRIES[focus]}
                      fill="none"
                      className="pointer-events-none stroke-foreground"
                      strokeWidth={1.4 * scale}
                    />
                  )}
                </svg>
              ) : (
                <div className="aspect-[960/440] w-full animate-pulse rounded-md bg-muted" />
              )}
              <ul className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                {(["good", "ni", "poor", "low"] as const).map((k) => (
                  <li key={k} className="flex items-center gap-1.5">
                    <svg className="size-3 rounded-sm" viewBox="0 0 10 10" aria-hidden>
                      <rect width="10" height="10" fill={FILL[k]} />
                    </svg>
                    {k === "low" ? "Under 50 views" : WORD[k]}
                  </li>
                ))}
              </ul>
            </div>

            <div className="min-w-0">
              <h3 className="mb-2 text-sm font-medium">{ranked.title}</h3>
              <ul className="divide-y">
                {ranked.list.map((row) => {
                  const code = String(row.value);
                  const rt = r(metric, row[metric]);
                  return (
                    <li key={code}>
                      <Link
                        href={href(code)}
                        preserveScroll
                        onMouseEnter={() => setHover(code)}
                        onMouseLeave={() => setHover(null)}
                        className={cn(
                          "-mx-2 flex items-center gap-2 rounded-md px-2 py-2 text-sm hover:bg-muted",
                          active === code && "bg-muted font-medium",
                        )}
                      >
                        <span className="min-w-0 flex-1 truncate">{countryName(code)}</span>
                        <span className="text-xs text-muted-foreground tabular-nums">{views(row).text}</span>
                        <RatingPill rating={isLow(row[`${metric}_n`]) ? "none" : rt}>
                          {value(metric, row[metric])}
                        </RatingPill>
                      </Link>
                    </li>
                  );
                })}
              </ul>
              {active && (
                <Link
                  href={href(active)}
                  preserveScroll
                  className="mt-2 inline-block text-xs text-muted-foreground underline-offset-2 hover:underline"
                >
                  Show all countries
                </Link>
              )}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
