export type Metric = "lcp" | "inp" | "cls" | "fcp" | "ttfb";
export type Rating = "good" | "ni" | "poor" | "none";

/** A ClickHouse row: counts arrive as strings (UInt64), p75s as numbers or null. */
export type Row = Record<string, string | number | null | undefined>;

export type FilterProps = {
  range: string;
  defaultRange: string;
  label: string;
  ranges: { value: string; label: string }[];
  window: { from: string; to: string } | null;
  active: Record<string, string>;
  labels: Record<string, string>;
  options: Record<string, string[]>;
  bucketMinutes: number;
  /** Share links only: the fewest page views that show figures, set when fewer match. */
  tooFew?: number | null;
};

export type Marker = { t: string; release: string; kind: "release" | "note" | string };

export type Routes = {
  overview: string;
  metric: string;
  pages: string;
  pagesCsv: string;
  labCsv: string;
  third: string;
  releases: string;
  cache: string;
  conversions: string;
  custom: string;
  errors: string;
  /** Null on share links, and for sites that don't record clicks and scrolling. */
  clicks: string | null;
  lab: string;
  crux: string;
  uptime: string;
  checks: string;
  experiments: string;
  flows: string;
  accessibility: string | null;
  report: string;
  help: string;
  install: string;
  settings: string;
};

export type Nav = {
  sites: string;
  account: string;
  users: string;
  appSettings: string;
  audit: string;
  apiTokens: string;
  upgrade: string;
  newSite: string;
  logout: string;
};

/** Props every page inside the site shell gets. */
export type ShellProps = {
  site: { id: number; name: string };
  sites: { id: number; name: string; href: string }[];
  section: string;
  routes: Routes;
  filters: FilterProps;
  deploys: Marker[];
  thresholds: Record<string, [number, number]>;
  /** Set when the site usually sends page views and has gone quiet. */
  silence?: Silence | null;
  /** False until the site has ever received a page view. */
  hasData?: boolean;
  /** Open "have a look" notices for this site (0 on share links). */
  noticeCount?: number;
};

/** A "have a look at this" item on a site's overview: a page that got slower or heavier. */
export type Notice = {
  id: number;
  kind: string;
  level: "ni" | "poor";
  title: string;
  detail: string;
  href: string | null;
  since: string;
  dismissUrl: string;
};

export type Ingest = {
  ok: boolean;
  problem: string | null;
  lastFlush: number | null;
  secondsSince: number | null;
  queued: number | null;
};
export type HealthLevel = "off" | "ok" | "warn" | "down";
export type Silence = { lastSeen: string; hours: number; expected: number };

/** Shared by HandleInertiaRequests on every page. */
export type SharedProps = {
  /** The name and square icon to show: PerfWatch, or the agency's when it brands the dashboard. */
  appBrand: { name: string; icon: string | null };
  auth: { id: number; name: string; email: string; admin: boolean } | null;
  shareLink: { label: string; site: number } | null;
  flash: { status: string | null };
  /** Whether page views are still reaching ClickHouse; null when signed out. */
  ingest: Ingest | null;
  /** Overall system status for admins (sidebar link); null for everyone else. */
  health: { level: HealthLevel; url: string } | null;
  /** Admins: whether a newer PerfWatch release is out (sidebar badge); null for everyone else. */
  update: { available: boolean; url: string } | null;
  /** This install's version (1.4.4, 1.4.4-3-gabc1234 after it, or dev) for signed-in users; null for everyone else. */
  appVersion: string | null;
  nav: Nav | null;
  errors: Record<string, string>;
};
