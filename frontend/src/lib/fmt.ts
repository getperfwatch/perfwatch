import type { Metric, Rating, Row } from "./types";

/** Same as App\Support\Fmt on the server. */
export const LABELS: Record<Metric, string> = { lcp: "LCP", inp: "INP", cls: "CLS", fcp: "FCP", ttfb: "TTFB" };
export const NAMES: Record<Metric, string> = {
  lcp: "Largest Contentful Paint",
  inp: "Interaction to Next Paint",
  cls: "Cumulative Layout Shift",
  fcp: "First Contentful Paint",
  ttfb: "Time to First Byte",
};
/** What each metric means in plain words, for navigation and card headings. */
export const PLAIN: Record<Metric, string> = {
  lcp: "Loading",
  inp: "Responsiveness",
  cls: "Visual stability",
  fcp: "First paint",
  ttfb: "Server response",
};
/** The fixes that most often move each metric, for the top of its page. */
export const FIXES: Record<Metric, string> = {
  lcp: "a smaller hero image that is preloaded and not lazy-loaded, a faster server response, and fewer render-blocking scripts and fonts.",
  inp: "breaking up long JavaScript tasks, deferring or removing heavy third-party scripts, and doing less work in click and input handlers.",
  cls: "setting width and height on images and embeds, reserving space for banners, ads and late content, and fallback fonts sized to match.",
  fcp: "a faster server response, inlining the CSS needed for the first screen, and deferring scripts and fonts that block the first paint.",
  ttfb: "full-page caching or a CDN, fewer redirects, and faster back-end work on pages that can't be cached.",
};
export const CORE: Metric[] = ["lcp", "inp", "cls"];
export const ALL: Metric[] = ["lcp", "inp", "cls", "fcp", "ttfb"];

export type Thresholds = Record<string, [number, number]>;

export const num = (v: unknown): number => (v == null || v === "" ? 0 : Number(v));
export const maybe = (v: unknown): number | null =>
  v == null || v === "" || Number.isNaN(Number(v)) ? null : Number(v);
export const int = (v: number) => Math.round(v).toLocaleString("en-GB");

export function value(m: string, v: unknown): string {
  const n = maybe(v);
  if (n === null) return "–";
  if (m === "cls") return n.toFixed(2);
  if (m === "inp" || m === "tbt") return `${int(n)} ms`;
  return n >= 1000 ? `${(n / 1000).toFixed(2)} s` : `${int(n)} ms`;
}

export function rating(t: Thresholds, m: string, v: unknown): Rating {
  const n = maybe(v);
  if (n === null || !t[m]) return "none";
  const [good, poor] = t[m];
  return n <= good ? "good" : n <= poor ? "ni" : "poor";
}

/** Good / needs improvement / poor shares (0-100) and the count. */
export function split(row: Row, m: string): { good: number; ni: number; poor: number; n: number } {
  const n = num(row[`${m}_n`]);
  if (!n) return { good: 0, ni: 0, poor: 0, n: 0 };
  const good = (100 * num(row[`${m}_good`])) / n;
  const poor = (100 * num(row[`${m}_poor`])) / n;
  return { good, ni: Math.max(0, 100 - good - poor), poor, n };
}

/**
 * Below this many page views a p75 is mostly noise: one slow visit (or a bot)
 * can move it by seconds. Such numbers are shown grey with a "low sample" tag.
 */
export const LOW_SAMPLE = 50;
export const isLow = (n: unknown) => num(n) > 0 && num(n) < LOW_SAMPLE;

/** p75 change in percent, or null when either period is too thin to compare. */
export function delta(now: Row, before: Row, m: string): number | null {
  const n = num(now[`${m}_n`]);
  const prevN = num(before[`${m}_n`]);
  const a = maybe(now[m]);
  const b = maybe(before[m]);
  if (n < 30 || prevN < 30 || prevN < 0.1 * n || a === null || !b) return null;
  return ((a - b) / b) * 100;
}

/** "1 page view", "1,234 page views". */
export const pageViews = (n: number) => `${int(n)} page ${Math.round(n) === 1 ? "view" : "views"}`;

/** Views, or "~estimate" when the site samples. */
export function views(row: Row): { text: string; title?: string } {
  const v = num(row.views);
  const est = num(row.est_views ?? row.views);
  if (est <= v * 1.01) return { text: int(v) };
  return { text: `~${int(est)}`, title: `Estimated from a sample: ${int(v)} collected` };
}

/** "2026-11-18 14:00" → "14:00", "2026-11-18 00:00" or "2026-11-18" → "18 Nov", so multi-day slots show where each day starts. */
export function shortLabel(l: string): string {
  if (l.length > 10 && l.slice(11, 16) !== "00:00") return l.slice(11, 16);
  const d = new Date(`${l.slice(0, 10)}T00:00:00Z`);
  return d.toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
}

/** Readable names for navigation types (filter key "nav"); other values show as they are. */
const NAV_NAMES: Record<string, string> = {
  navigate: "Normal page load",
  reload: "Reload",
  "back-forward": "Back/forward",
  "back-forward-cache": "Back/forward cache",
  prerender: "Prerendered",
  restore: "Restored tab",
  "soft-navigation": "Single-page navigation",
};

export function valueName(key: string | null | undefined, v: string): string {
  if (key === "nav") return NAV_NAMES[v] ?? v;
  if (key === "country" && /^[A-Z]{2}$/.test(v)) {
    try {
      return new Intl.DisplayNames(["en-GB"], { type: "region" }).of(v) ?? v;
    } catch {
      return v;
    }
  }
  return v;
}

/** One number as a percentage of another, with a decimal only where it matters. */
export const share = (part: number, whole: number) => {
  if (!whole) return "–";
  const p = (100 * part) / whole;
  return p > 0 && p < 0.1 ? "<0.1%" : p > 0 && p < 10 ? `${p.toFixed(1)}%` : `${Math.round(p)}%`;
};
