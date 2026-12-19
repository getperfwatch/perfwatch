import { useEffect, useId, useRef, useState } from "react";
import { router } from "@inertiajs/react";
import { Code, Empty, Field, Hint, NativeSelect, PostButton, Section } from "@/components/kit";
import { trimUrl } from "@/components/tables";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { withFilters } from "@/lib/filters";
import { int, share } from "@/lib/fmt";
import type { FilterProps } from "@/lib/types";

type Clicked = { selector: string; name: string; clicks: number; clicked: number };
type Placed = Clicked & {
  box: [number, number, number, number];
  /** Page views that got as far as the element, and how many of those clicked it; null when there are too few. */
  reached: number | null;
  reach_clicked: number | null;
};
type Unplaced = Clicked & { why: "missing" | "hidden" | "below" | "new" };
type Shot = { url: string; path: string; takenAt: number; width: number; height: number; pageHeight: number };
/** How the clicks fall on the picture; sent only when there is one. */
type OnPicture = {
  views: number;
  clicks: number;
  placed: number;
  sampled: boolean;
  /** Height of visitors' windows in pixels: the middle one, and the middle half of them. */
  fold: { low: number; typical: number; high: number } | null;
  elements: Placed[];
  unplaced: Unplaced[];
  /** Column, row and number of clicks, in squares of squarePx. */
  points: [number, number, number][];
};
export type HeatmapData = {
  type: string;
  device: string;
  /** The one page filtered to; null for every page of the type. */
  page: string | null;
  /** A made-up site, whose picture came with it. */
  sample: boolean;
  shot: Shot | null;
  error: { at: number; path: string; message: string } | null;
  pending: boolean;
  pages: string[];
  chosen: string | null;
  retakeUrl: string | null;
  squarePx: number;
  /** Too few page views of this type on this device to draw; only their number is sent then. */
  few?: boolean;
} & Partial<OnPicture>;

const WHY: Record<Unplaced["why"], string> = {
  missing: "Not on the pictured page, or it can’t be told apart from others",
  hidden: "Hidden until something is opened, such as a menu",
  below: "Further down than the picture goes",
  new: "Not looked for when the picture was taken",
};
/** Elements numbered on the picture. */
const NUMBERED = 10;
/** Below this share of clicks placed, the picture is a poor guide. */
const ENOUGH_PLACED = 0.6;

const day = (t: number) =>
  new Date(t * 1000).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });

/** A page by its path, except that a lone "/" says little. */
const named = (path: string) => (path === "/" ? "the home page" : trimUrl(path, 60));

export function Heatmap({ data, filters }: { data: HeatmapData; filters: FilterProps }) {
  const id = useId();
  const { pending, pages } = data;
  useEffect(() => {
    if (!pending) return;
    const timer = setInterval(() => router.reload({ only: ["heatmap", "elements", "rage", "dead"] }), 10_000);
    return () => clearInterval(timer);
  }, [pending]);

  const types = filters.options.type?.includes(data.type)
    ? filters.options.type
    : [data.type, ...(filters.options.type ?? [])];
  const go = (changes: Record<string, string | null>) =>
    router.visit(withFilters(window.location.pathname, filters, { type: data.type, device: data.device, ...changes }), {
      preserveScroll: true,
    });

  const page = filters.active.path ?? null;
  const on = `${page ? named(page) : data.type} on ${data.device}`;
  // What the rest of the page covers but one picture can't.
  const all = [!filters.active.device && "all devices", !filters.active.type && "all page types"].filter(Boolean);

  return (
    <Section
      title={`Where they click: ${on}`}
      description="Clicks drawn over a picture of the page. Each click is placed on the element it landed on, so it lines up even when visitors’ screens differ in size."
    >
      {all.length > 0 && (
        <p role="note" className="mb-4 rounded-lg border px-4 py-3 text-sm">
          <strong>This section shows {on} only.</strong> The rest of the page covers {all.join(" and ")}, but clicks can
          only be drawn for one kind of page on one device at a time. Choose what to see here:
        </p>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:max-w-4xl lg:grid-cols-3">
        <Field label="Page type" htmlFor={`${id}-type`}>
          <NativeSelect id={`${id}-type`} value={data.type} onChange={(e) => go({ type: e.target.value, path: null })}>
            {types.map((t) => (
              <option key={t}>{t}</option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Page" htmlFor={`${id}-page`}>
          <NativeSelect id={`${id}-page`} value={page ?? ""} onChange={(e) => go({ path: e.target.value || null })}>
            <option value="">All pages of this type</option>
            {(page && !pages.includes(page) ? [page, ...pages] : pages).map((p) => (
              <option key={p} value={p}>
                {named(p)}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Device" htmlFor={`${id}-device`}>
          <NativeSelect id={`${id}-device`} value={data.device} onChange={(e) => go({ device: e.target.value })}>
            <option value="mobile">Mobile</option>
            <option value="tablet">Tablet</option>
            <option value="desktop">Desktop</option>
          </NativeSelect>
        </Field>
      </div>
      <Hint>Changing these filters the whole page.</Hint>
      <Picture data={data} key={`${data.device} ${data.type} ${page}`} />
    </Section>
  );
}

function Picture({ data }: { data: HeatmapData }) {
  const { shot, error, pending, retakeUrl, page, sample } = data;
  // A page without a picture of its own borrows its type's example.
  const borrowed = shot && page && shot.path !== page;
  const take = retakeUrl && page && (
    <div>
      <PostButton
        url={retakeUrl}
        data={{ type: data.type, device: data.device, path: page, only: 1 }}
        size="default"
        disabled={pending}
      >
        {shot && !borrowed ? "Retake picture" : "Take a picture of this page"}
      </PostButton>
    </div>
  );
  const placed = shot && data.elements ? (data as typeof data & OnPicture) : null;
  return (
    <div className="mt-4 grid gap-5">
      {borrowed && (
        <div role="note" className="grid gap-3 rounded-lg border px-4 py-3 text-sm">
          <p>
            <strong>This is a picture of {named(shot.path)}.</strong> The clicks are only those on {named(page)}, which
            has no picture of its own yet, so some may not line up.
          </p>
          {take}
        </div>
      )}
      {shot && placed && <Overlay shot={shot} on={placed} square={data.squarePx} example={!page} />}
      {shot && data.few && (
        <Empty>
          Only {int(data.views ?? 0)} page views here, too few to draw. It takes 10, as fewer could show what one
          visitor did. Pick a longer range or another page.
        </Empty>
      )}
      {!shot && !pending && !error && (
        <Empty>
          No picture yet.{" "}
          {!page &&
            !sample &&
            "They’re taken every week for the ten most viewed page types, once a type has 10 page views on a device."}
        </Empty>
      )}
      {sample && (
        <Hint>
          This is a made-up site, so{" "}
          {shot ? "its picture is a sample and can’t be retaken" : "there’s no real page to take a picture of"}.
        </Hint>
      )}
      {pending && (
        <p role="status" className="text-sm">
          A picture is being taken. It waits behind any lab tests, then appears here by itself.
        </p>
      )}
      {error && !pending && (
        <p className="text-sm">
          <strong>The last try failed</strong> on {day(error.at)}, for {named(error.path)}: {error.message}.{" "}
          {shot && !borrowed ? "This is the picture from before. " : ""}The tables below don&rsquo;t need a picture.
        </p>
      )}
      {page && !borrowed && take}
      {retakeUrl && !page && data.pages.length > 0 && <Retake data={data} url={retakeUrl} />}
    </div>
  );
}

/** Which page stands in for its whole type, and a new picture of it. */
function Retake({ data, url }: { data: HeatmapData; url: string }) {
  const id = useId();
  const [path, setPath] = useState(data.chosen && data.pages.includes(data.chosen) ? data.chosen : "");
  return (
    <div className="grid justify-items-start gap-3">
      <Field
        label="Example page"
        htmlFor={id}
        className="w-full sm:max-w-md"
        hint="Clicks from every page of this type are drawn on this one. Pick another if it isn’t typical, such as a product that’s sold out, then take a new picture."
      >
        <NativeSelect id={id} value={path} onChange={(e) => setPath(e.target.value)}>
          <option value="">The most viewed page</option>
          {data.pages.map((p) => (
            <option key={p} value={p}>
              {named(p)}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <PostButton
        url={url}
        data={{ type: data.type, device: data.device, ...(path ? { path } : {}) }}
        size="default"
        disabled={data.pending}
      >
        {data.shot ? "Retake picture" : "Take a picture"}
      </PostButton>
    </div>
  );
}

function Overlay({
  shot,
  on,
  square,
  example,
}: {
  shot: Shot;
  on: OnPicture;
  square: number;
  /** The clicks come from every page of the type, and this one stands in for them. */
  example: boolean;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const [tip, setTip] = useState<{ e: Placed; x: number; y: number } | null>(null);
  const [active, setActive] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const top = on.elements.slice(0, NUMBERED);
  const fold = on.fold && on.fold.typical < shot.height ? on.fold : null;
  const placedShare = on.clicks ? on.placed / on.clicks : 0;
  const pct = (v: number, of: number) => `${(100 * v) / of}%`;

  const hover = (ev: React.PointerEvent<HTMLDivElement>) => {
    const r = ev.currentTarget.getBoundingClientRect();
    const x = ((ev.clientX - r.left) / r.width) * shot.width;
    const y = ((ev.clientY - r.top) / r.height) * shot.height;
    const under = on.elements.filter(({ box: [l, t, w, h] }) => x >= l && x <= l + w && y >= t && y <= t + h);
    // The smallest one, as a link inside a card is what the pointer is really on.
    const e = under.sort((a, b) => a.box[2] * a.box[3] - b.box[2] * b.box[3])[0];
    setTip(e ? { e, x: (100 * x) / shot.width, y: ev.clientY - r.top } : null);
  };
  const show = (e: Placed) => {
    setActive(e.selector);
    const el = scroller.current;
    if (!el) return;
    const scale = el.scrollHeight / shot.height;
    const middle = (e.box[1] + e.box[3] / 2) * scale;
    el.scrollTo({ top: middle - el.clientHeight / 2 });
  };
  const outlined = tip?.e ?? on.elements.find((e) => e.selector === active);

  return (
    <div className="grid gap-4">
      <p className="text-sm">
        <strong>{share(on.placed, on.clicks)} of clicks placed</strong> ({int(on.placed)} of {int(on.clicks)}, from{" "}
        {int(on.views)} page views{example && " of all pages of this type"}).{" "}
        {example ? "Drawn on one example" : "Picture"}: {named(shot.path)}, taken {day(shot.takenAt)}.
        {shot.pageHeight > shot.height && " The page is longer than the picture."}
      </p>
      {on.clicks > 0 && placedShare < ENOUGH_PLACED && (
        <p role="note" className="rounded-lg border px-4 py-3 text-sm">
          <strong>Use this picture with care.</strong> Many clicks were on things that aren&rsquo;t on it, so the
          busiest spot may be missing. They&rsquo;re listed under the picture.
        </p>
      )}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <div className="grid min-w-0 gap-2">
          <div
            ref={scroller}
            role="region"
            tabIndex={0}
            aria-label="Picture of the page with clicks drawn on it"
            className="relative max-h-[75vh] overflow-y-auto rounded-lg border bg-muted focus-visible:outline-2 focus-visible:outline-ring"
          >
            <div
              className="relative mx-auto w-full overflow-hidden"
              style={{ maxWidth: shot.width, aspectRatio: `${shot.width} / ${shot.height}` }}
              onPointerMove={hover}
              onPointerLeave={() => setTip(null)}
            >
              {failed ? (
                <p className="p-4 text-sm">The picture didn&rsquo;t load. The clicks are still in the table.</p>
              ) : (
                <img
                  src={shot.url}
                  alt=""
                  className="absolute inset-0 size-full"
                  onError={() => setFailed(true)}
                  draggable={false}
                />
              )}
              <Heat points={on.points} shot={shot} square={square} />
              {fold && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 border-t-2 border-dashed border-neutral-950 shadow-[0_-1px_0_white]"
                  style={{ top: pct(fold.typical, shot.height) }}
                >
                  <span className="absolute right-1 bottom-1.5 rounded bg-neutral-950 px-2 py-1 text-xs font-medium text-white ring-1 ring-white">
                    Typical fold
                  </span>
                </div>
              )}
              {outlined && (
                <span
                  aria-hidden
                  className="pointer-events-none absolute rounded-sm outline-2 outline-neutral-950 ring-2 ring-white"
                  style={{
                    left: pct(outlined.box[0], shot.width),
                    top: pct(outlined.box[1], shot.height),
                    width: pct(outlined.box[2], shot.width),
                    height: pct(outlined.box[3], shot.height),
                  }}
                />
              )}
              {top.map((e, i) => (
                <span
                  key={e.selector}
                  aria-hidden
                  className="pointer-events-none absolute flex size-6 items-center justify-center rounded-full bg-neutral-950 text-xs font-semibold text-white tabular-nums ring-2 ring-white"
                  style={{
                    left: `clamp(2px, calc(${pct(e.box[0], shot.width)} - 12px), calc(100% - 26px))`,
                    top: `clamp(2px, calc(${pct(e.box[1], shot.height)} - 12px), calc(100% - 26px))`,
                  }}
                >
                  {i + 1}
                </span>
              ))}
              {tip && (
                <div
                  aria-hidden
                  className="pointer-events-none absolute z-10 w-max max-w-64 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
                  style={{
                    top: tip.y + 16,
                    ...(tip.x > 50 ? { right: `${100 - tip.x}%` } : { left: `${tip.x}%` }),
                  }}
                >
                  <div className="font-medium break-words">{tip.e.name || tip.e.selector}</div>
                  <div>
                    {int(tip.e.clicks)} {tip.e.clicks === 1 ? "click" : "clicks"}, {share(tip.e.clicked, on.views)} of
                    page views
                  </div>
                </div>
              )}
            </div>
          </div>
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span>Fewer clicks</span>
            <span
              aria-hidden
              className="h-2 w-24 rounded-full"
              style={{ background: `linear-gradient(to right, ${RAMP.map((c) => `rgb(${c.join(" ")})`).join(", ")})` }}
            />
            <span>More</span>
          </div>
          {fold && (
            <Hint>
              The dashed line is the typical fold, {int(fold.typical)} px down: what visitors see before scrolling.
              {fold.low !== fold.high &&
                ` Screens differ: for the middle half of page views it fell between ${int(fold.low)} and ${int(fold.high)} px.`}
            </Hint>
          )}
          {on.sampled && (
            <Hint>Drawn from a sample of 10,000 spots that were clicked. The numbers count them all.</Hint>
          )}
        </div>
        <div className="min-w-0 overflow-x-auto">
          {top.length === 0 ? (
            <Empty>No clicks to draw in this range.</Empty>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-12">No.</TableHead>
                  <TableHead>Element</TableHead>
                  <TableHead className="text-right">Clicks</TableHead>
                  <TableHead className="text-right">Share of page views</TableHead>
                  <TableHead className="text-right">Share of those who got that far</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {top.map((e, i) => (
                  <TableRow key={e.selector}>
                    <TableCell className="tabular-nums">{i + 1}</TableCell>
                    <TableCell className="min-w-40 whitespace-normal">
                      <button
                        type="button"
                        onClick={() => show(e)}
                        className="min-h-6 text-left break-words underline underline-offset-2"
                      >
                        {e.name || e.selector}
                        <span className="sr-only">, show on the picture</span>
                      </button>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{int(e.clicks)}</TableCell>
                    <TableCell className="text-right tabular-nums">{share(e.clicked, on.views)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {share(e.reach_clicked ?? 0, e.reached ?? 0)}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </div>
      </div>
      {on.unplaced.length > 0 && (
        <details>
          <summary className="cursor-pointer text-sm font-medium">
            Clicked, but not on the picture ({int(on.unplaced.length)})
          </summary>
          <div className="mt-3 overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Element</TableHead>
                  <TableHead>Why</TableHead>
                  <TableHead className="text-right">Clicks</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {on.unplaced.slice(0, 30).map((e) => (
                  <TableRow key={e.selector}>
                    <TableCell className="min-w-48 whitespace-normal">
                      <ElementName selector={e.selector} name={e.name} />
                    </TableCell>
                    <TableCell className="min-w-48 whitespace-normal">{WHY[e.why]}</TableCell>
                    <TableCell className="text-right tabular-nums">{int(e.clicks)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            {on.unplaced.length > 30 && <Hint>and {int(on.unplaced.length - 30)} more with fewer clicks</Hint>}
          </div>
        </details>
      )}
    </div>
  );
}

/** What an element is called on the page, with the code's name for it underneath. */
export function ElementName({ selector, name }: { selector: string; name: string }) {
  return (
    <div className="grid justify-items-start gap-0.5">
      {name && <span className="break-words">{name}</span>}
      <Code className="break-all">{selector}</Code>
    </div>
  );
}

/** One hue, light to dark: few clicks to many. The same in both themes, as it sits on the page's own colours. */
const RAMP = [
  [253, 186, 116],
  [234, 88, 12],
  [124, 45, 18],
] as const;
/** How far one click spreads, in CSS pixels on the picture. */
const SPREAD = { mobile: 18, desktop: 26 };

/** The clicks as a soft cloud. Worked out on the squares the server counted in, and smoothed by the browser when stretched. */
function Heat({ points, shot, square }: { points: OnPicture["points"]; shot: Shot; square: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const w = Math.ceil(shot.width / square);
  const h = Math.ceil(shot.height / square);
  useEffect(() => {
    const ctx = ref.current?.getContext("2d");
    if (!ctx) return;
    ctx.clearRect(0, 0, w, h);
    const sigma = (shot.width < 600 ? SPREAD.mobile : SPREAD.desktop) / square / 2;
    const reach = Math.ceil(sigma * 3);
    const heat = new Float32Array(w * h);
    for (const [px, py, n] of points) {
      for (let y = Math.max(0, py - reach); y <= Math.min(h - 1, py + reach); y++) {
        for (let x = Math.max(0, px - reach); x <= Math.min(w - 1, px + reach); x++) {
          heat[y * w + x] += n * Math.exp(-((x - px) ** 2 + (y - py) ** 2) / (2 * sigma * sigma));
        }
      }
    }
    let max = 0;
    for (const v of heat) if (v > max) max = v;
    if (!max) return;
    const image = ctx.createImageData(w, h);
    heat.forEach((v, i) => {
      // The square root keeps quieter elements visible beside one very busy one.
      const t = Math.sqrt(v / max);
      if (t < 0.04) return;
      const part = t * (RAMP.length - 1);
      const from = Math.min(Math.floor(part), RAMP.length - 2);
      for (let c = 0; c < 3; c++) {
        image.data[i * 4 + c] = RAMP[from][c] + (RAMP[from + 1][c] - RAMP[from][c]) * (part - from);
      }
      image.data[i * 4 + 3] = 255 * Math.min(0.8, t * 1.6);
    });
    ctx.putImageData(image, 0, 0);
  }, [points, w, h, shot.width, square]);
  return (
    <canvas ref={ref} width={w} height={h} aria-hidden className="pointer-events-none absolute inset-0 size-full" />
  );
}
