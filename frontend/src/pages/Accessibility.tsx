import { Fragment, useEffect, useMemo, useState, type FormEvent } from "react";
import { router, useForm, usePage } from "@inertiajs/react";
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink, Loader2 } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import {
  CheckField,
  Code,
  ConfirmAction,
  Empty,
  Field,
  Hint,
  InfoTip,
  NativeSelect,
  PostButton,
  Section,
  Tag,
} from "@/components/kit";
import { StatusPill, usePollWhile } from "@/components/lab-kit";
import { trimUrl } from "@/components/tables";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useHashTab } from "@/hooks/use-hash-tab";
import { cn } from "@/lib/utils";
import type { ShellProps } from "@/lib/types";

type Status = "fail" | "review" | "pass" | "na" | "untested";
type Impact = "critical" | "serious" | "moderate" | "minor";

type CriterionRow = {
  id: string;
  name: string;
  level: string;
  status: Status;
  impact: Impact | null;
  elements: number;
  types: number;
  penalty: number;
  byHand: boolean;
  looked?: boolean;
  /** The scan counted none of what it's about on any page: not on these pages, never a pass. */
  absent?: boolean;
};

type PathStep = { ids: string[]; name: string; impact: Impact | null; score: number; grade: string; gain: number };

type Grade = {
  label: string;
  score: number;
  grade: "A" | "B" | "C" | "D" | "F";
  criteria: CriterionRow[];
  counts: Record<Status, number>;
  coverage: { tested: number; auto: number; byHand: number; total: number };
  version: string;
  path: PathStep[];
};

type Obligation = { standard: string; wcag: string; level: string; from: string | null; status: string; note?: string };

type Law = {
  id: string;
  name: string;
  short: string;
  jurisdiction: string;
  summary: string;
  instrument: string | null;
  sources: string[];
  verified_at: string | null;
  deadlines: { date: string; label: string }[];
  current: Obligation | null;
  target: string | null;
  upcoming: (Obligation & { target: string; extra: number; extraFailing: string[]; grade: string })[];
};

type Issue = {
  fingerprint: string;
  rule: string;
  kind: "fail" | "review";
  help: string;
  help_url: string;
  criteria: string[];
  impact: Impact;
  elements: number;
  pages: number;
  types: string[];
  devices: string[];
  selector: string;
  html: string;
  summary: string;
  example_url: string;
  change: "new" | "still" | "back" | null;
  states: string[];
  status: IssueStatus | null;
  shot: boolean;
  /** A failure a person recorded, rather than one the scan found. */
  byHand: { by: string | null; at: string; pages: string[]; tools: string | null } | null;
};

type IssueStatus = {
  status: "in_progress" | "false_positive" | "accepted" | "checked";
  label: string;
  note: string | null;
  by: string | null;
  at: string;
  assignee: { id: number; name: string } | null;
};

type Fix = { why: string; before: string; after: string };

type ManualCheck = {
  result: "pass" | "fail" | "na";
  impact: Impact | null;
  note: string | null;
  by: string | null;
  pages: string[];
  tools: string | null;
  evidence: { id: number; name: string; kb: number }[];
  at: string;
  expires: string;
  applies: boolean;
  expired: boolean;
  expiring: boolean;
  /** Why it may be out of date: releases, new page types or new elements since it was checked. */
  stale: string[];
};

type Guide = { steps: string[]; pass: string };

type Feature = { key: string; label: string; hint: string; criteria: string[]; absent: boolean };

type Element = {
  url: string;
  path: string;
  page_type: string;
  device: string;
  state: string;
  selector: string;
  html: string;
  summary: string;
};

type Report = {
  id: string;
  status: string;
  at: string;
  ago: string;
  by: string | null;
  pages: number;
  types: number;
  errors: number;
  /** Page scans where some checks didn't finish. */
  unfinished: number;
  scans: number;
  expected: number;
  axe: string;
  grades: Record<string, Grade>;
  laws: Law[];
  issues: Issue[];
  fixes: Record<string, Fix>;
  manual: Record<string, ManualCheck>;
  /** Criteria covered by something the site said it doesn't have, and which. */
  absent: Record<string, string>;
  /** Criterion → what the scan found none of on the pages scanned. */
  absentWhy?: Record<string, string>;
  reportUrl: string;
  fixed: {
    fingerprint: string;
    rule: string;
    help: string;
    criteria: string[];
    impact: Impact;
    pages: number;
    selector: string;
  }[];
  pageRows: {
    url: string;
    path: string;
    page_type: string;
    device: string;
    violations: number;
    incomplete: number;
    error: string;
    at: string;
    /** Checks that timed out or went wrong on this page, so their rules have no result here. */
    unfinished: string[];
    checks: number;
    /** Scanned a second time (it didn't load, or its checks ran out of time); `changed`: rules that failed on only one run. */
    retried: number | boolean;
    changed: string[];
  }[];
  compared: boolean;
  csvUrl: string;
  elementsUrl: string;
  pictureUrl: string;
  readoutUrl: string;
  readoutPages: { url: string; devices: string[] }[];
  excluded: number;
  releases: { release: string; at: string; href: string }[];
};

type Props = ShellProps & {
  report: Report | null;
  running: { id: string; done: number; expected: number; ago: string } | null;
  scans: { id: string; status: string; at: string; pages: number | null; href: string }[];
  history: { id: string; at: string; score: number; grade: string; failing: number }[];
  target: string;
  targets: { key: string; label: string }[];
  siteLaws: string[];
  allLaws: { id: string; short: string; name: string; jurisdiction: string }[];
  setup: {
    urls: number;
    urlSample: string[];
    sample: number;
    sampleChoices: number[];
    weekly: boolean;
    shared: boolean;
    interact: boolean;
    flashes: boolean;
    onRelease: boolean;
    maxPages: number;
    maxUrls: number;
    origin: string;
    githubRepo: string | null;
  };
  urls: {
    scan: string | null;
    import: string | null;
    clear: string | null;
    settings: string | null;
    preview: string | null;
    status: string | null;
    manual: string | null;
    features: string | null;
    evidence: string | null;
    evidenceView: string | null;
    statement: string | null;
    conformance: string | null;
  };
  statuses: { key: IssueStatus["status"]; label: string }[];
  users: { id: number; name: string }[];
  me: number | null;
  manualResults: { key: ManualCheck["result"]; label: string }[];
  guide: Record<string, Guide>;
  features: Feature[];
  evidenceLimits: { count: number; kb: number };
};

const STATUS_WORD: Record<Status, string> = {
  fail: "Fails",
  review: "Needs a check",
  pass: "No problems found",
  na: "Not on these pages",
  untested: "Check by hand",
};
const STATUS_CLASS: Record<Status, string> = {
  fail: "border-poor/40 bg-poor/10 text-poor",
  review: "border-ni/40 bg-ni/10 text-ni",
  pass: "border-good/40 bg-good/10 text-good",
  na: "text-muted-foreground",
  untested: "text-muted-foreground border-dashed",
};
const STATUS_SHAPE: Record<Status, string> = { fail: "▲", review: "■", pass: "●", na: "·", untested: "○" };
const IMPACT_ORDER: Impact[] = ["critical", "serious", "moderate", "minor"];
const IMPACT_WORD: Record<Impact, string> = {
  critical: "Critical",
  serious: "Serious",
  moderate: "Moderate",
  minor: "Minor",
};
const CHANGE_WORD = { new: "New", still: "Still there", back: "Back again" } as const;

const gradeClass = (g: string) => (g === "A" || g === "B" ? "text-good" : g === "C" ? "text-ni" : "text-poor");

function StatusBadge({ status, byHand }: { status: Status; byHand?: boolean }) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-medium whitespace-nowrap",
        STATUS_CLASS[status],
      )}
    >
      <span aria-hidden>{STATUS_SHAPE[status]}</span>
      {byHand ? (status === "pass" ? "Passes" : STATUS_WORD[status]) : STATUS_WORD[status]}
      {byHand && <span className="font-normal">(by hand)</span>}
    </span>
  );
}

function GradeLetter({ grade, className }: { grade: string; className?: string }) {
  return <span className={cn("font-semibold tabular-nums", gradeClass(grade), className)}>{grade}</span>;
}

const TABS = ["summary", "fix", "history", "setup"];

export default function AccessibilityPage(props: Props) {
  const { report, running, urls, target } = props;
  usePollWhile(!!running, 10000);
  const errors = usePage().props.errors as Record<string, string> | undefined;
  const canSetUp = !!(urls.import || urls.settings);
  const [tab, setTab] = useHashTab(
    report ? (canSetUp ? TABS : TABS.slice(0, 3)) : canSetUp ? ["summary", "setup"] : ["summary"],
    {
      elements: "fix",
      criteria: "fix",
      "screen-reader": "fix",
      "pages-to-scan": "setup",
    },
  );
  // The grade being looked at, shared by the Summary and Fix tabs.
  const [view, setView] = useState(target);

  return (
    <AppShell
      shell={props}
      title="Accessibility"
      intro={
        <>
          Automated checks of your pages against the Web Content Accessibility Guidelines (WCAG), graded for the version
          and level you’re working to and for the laws you choose. Automated tools find roughly a third of accessibility
          problems, so a good grade means fewer known problems, not that a site conforms.{" "}
          <strong className="font-medium">This is guidance, not legal advice.</strong>
        </>
      }
      actions={
        urls.scan ? (
          <PostButton url={urls.scan} variant="default" disabled={!!running}>
            {running ? "Scan running…" : "Scan now"}
          </PostButton>
        ) : undefined
      }
    >
      {errors?.scan && (
        <p role="alert" className="rounded-lg border border-poor/40 bg-poor/5 px-4 py-2.5 text-sm">
          {errors.scan}
        </p>
      )}
      {running && <Progress r={running} />}
      <Tabs value={tab} onValueChange={setTab} className="min-w-0 gap-5">
        <TabsList className="w-full sm:w-fit">
          <TabsTrigger value="summary">Summary</TabsTrigger>
          {report && <TabsTrigger value="fix">What to fix</TabsTrigger>}
          {report && <TabsTrigger value="history">History</TabsTrigger>}
          {canSetUp && <TabsTrigger value="setup">Setup</TabsTrigger>}
        </TabsList>
        <TabsContent value="summary" className="flex flex-col gap-5">
          {report ? (
            <SummaryTab {...props} report={report} view={view} setView={setView} openFix={() => setTab("fix")} />
          ) : (
            !running && (
              <Section title="No scans yet">
                <Empty>
                  Scans check your lab test pages, the busiest pages from real traffic, and any pages you import in
                  Setup, at desktop and mobile sizes.
                  {urls.scan ? " Press Scan now to start one." : " Ask someone with an account to start one."}
                </Empty>
              </Section>
            )
          )}
        </TabsContent>
        {report && (
          <TabsContent value="fix" className="flex flex-col gap-5">
            <FixTab {...props} report={report} view={view} setView={setView} />
          </TabsContent>
        )}
        {report && (
          <TabsContent value="history" className="flex flex-col gap-5">
            {report.compared && <Fixed rows={report.fixed} />}
            <History {...props} report={report} />
            <PagesScanned rows={report.pageRows} />
          </TabsContent>
        )}
        {canSetUp && (
          <TabsContent value="setup" className="flex flex-col gap-5">
            <Setup {...props} />
          </TabsContent>
        )}
      </Tabs>
    </AppShell>
  );
}

function Progress({ r }: { r: NonNullable<Props["running"]> }) {
  const pct = r.expected ? Math.round((100 * r.done) / r.expected) : 0;
  return (
    <Section
      title="Scan in progress"
      description={`Started ${r.ago}. Pages are scanned one at a time, after any waiting lab tests. This page updates by itself.`}
    >
      <div className="grid gap-2">
        <div className="flex items-center gap-2 text-sm">
          <Loader2 className="size-4 animate-spin" aria-hidden />
          {r.done} of {r.expected} page scans done ({pct}%)
        </div>
        <div
          className="h-2 overflow-hidden rounded-full bg-muted"
          role="progressbar"
          aria-label="Scan progress"
          aria-valuemin={0}
          aria-valuemax={r.expected}
          aria-valuenow={r.done}
        >
          <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
        </div>
      </div>
    </Section>
  );
}

type ViewProps = { view: string; setView: (k: string) => void };

/** Which of the nine WCAG grades the page shows. */
function ViewPicker({
  targets,
  target,
  view,
  setView,
  id,
}: Pick<Props, "targets" | "target"> & ViewProps & { id: string }) {
  return (
    <div className="grid gap-1.5">
      <label htmlFor={id} className="text-xs text-muted-foreground">
        Show grade for
      </label>
      <NativeSelect id={id} className="w-60 max-w-full" value={view} onChange={(e) => setView(e.target.value)}>
        {targets.map((t) => (
          <option key={t.key} value={t.key}>
            {t.label}
            {t.key === target ? " (your target)" : ""}
          </option>
        ))}
      </NativeSelect>
    </div>
  );
}

function SummaryTab(props: Props & { report: Report; openFix: () => void } & ViewProps) {
  const { report, target, view, setView, history, openFix } = props;
  const g = report.grades[view] ?? report.grades[target];

  return (
    <>
      <Section
        title={
          <span className="flex flex-wrap items-center gap-2">
            Grade
            {report.status !== "done" && <StatusPill status={report.status} />}
          </span>
        }
        description={
          <>
            Scan of {report.pages} {report.pages === 1 ? "page" : "pages"} ({report.types} page{" "}
            {report.types === 1 ? "type" : "types"}) at desktop and mobile, {report.ago}
            {report.by ? ` by ${report.by}` : ""}.
            {report.errors > 0 &&
              ` ${report.errors} of ${report.scans} page scans couldn’t load the page; see History.`}
            {report.unfinished > 0 &&
              ` On ${report.unfinished} of ${report.scans} page scans some checks didn’t finish; see Pages scanned.`}
          </>
        }
        action={<ViewPicker {...props} id="a11y-view" />}
      >
        <div className="grid gap-5">
          <div className="flex flex-wrap items-center gap-x-6 gap-y-3">
            <div className="flex items-baseline gap-3">
              <GradeLetter grade={g.grade} className="text-5xl leading-none" />
              <div>
                <div className="text-2xl font-semibold">
                  <span className="sr-only">Grade {g.grade}, </span>
                  <span className="tabular-nums">{g.score}</span>
                  <span className="text-base font-normal text-muted-foreground"> / 100</span>
                </div>
                <div className="text-sm text-muted-foreground">
                  {g.label}
                  {view === target ? ", your target" : ""}, on automated checks
                  {g.coverage.byHand > 0 ? " and checks by hand" : ""}
                </div>
              </div>
            </div>
            {view === target && <Trend history={history} />}
            {g.path.length > 0 && (
              <p className="text-sm sm:ml-auto">
                Fixing {g.path.length === 1 ? "1 criterion" : `${g.path.length} criteria`} gets this to{" "}
                <GradeLetter grade={g.path[g.path.length - 1].grade} />.{" "}
                <Button variant="link" className="h-auto p-0" onClick={openFix}>
                  See what to fix
                </Button>
              </p>
            )}
          </div>
          <Coverage g={g} />
          <GradeMatrix grades={report.grades} view={view} target={target} onPick={setView} />
        </div>
        <Hint className="mt-4">
          A: 90 or more with no critical or serious failures. B: 80 or more with no critical failures. C: 65 or more. D:
          50 or more. F: below 50, or a critical failure on a key journey. Each failing criterion costs points by how
          serious it is and how many page types it’s on. Criteria nobody has checked yet don’t count either way. Grading
          version {g.version}, axe-core {report.axe || "unknown"}.
          {report.excluded > 0 &&
            ` ${report.excluded} ${report.excluded === 1 ? "element" : "elements"} marked “not a real problem” are left out of the grade.`}
        </Hint>
      </Section>

      <Laws laws={report.laws} grades={report.grades} onPick={setView} admin={!!props.urls.settings} />
      <Documents report={report} urls={props.urls} />
    </>
  );
}

/** Score over recent scans at the target: a small line, with the words for screen readers. */
function Trend({ history }: { history: Props["history"] }) {
  if (history.length < 2) return null;
  const w = 120;
  const h = 32;
  const pts = history.map((s, i) => [
    (i / (history.length - 1)) * (w - 4) + 2,
    h - 2 - (Math.max(0, Math.min(100, s.score)) / 100) * (h - 4),
  ]);
  const first = history[0];
  const last = history[history.length - 1];
  const diff = Math.round((last.score - first.score) * 10) / 10;
  return (
    <div className="flex items-center gap-2 text-xs text-muted-foreground">
      <svg viewBox={`0 0 ${w} ${h}`} className="h-8 w-30" aria-hidden>
        <line
          x1="2"
          x2={w - 2}
          y1={h - 2 - 0.9 * (h - 4)}
          y2={h - 2 - 0.9 * (h - 4)}
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeDasharray="2 2"
        />
        <polyline
          points={pts.map((p) => p.join(",")).join(" ")}
          fill="none"
          stroke="var(--wcag-aa)"
          strokeWidth={2}
          strokeLinejoin="round"
          strokeLinecap="round"
        />
        <circle cx={pts[pts.length - 1][0]} cy={pts[pts.length - 1][1]} r={2.5} fill="var(--wcag-aa)" />
      </svg>
      <span>
        <span className="sr-only">
          Over the last {history.length} scans, from {first.score} on {first.at} to {last.score} on {last.at}:{" "}
        </span>
        {diff === 0 ? "No change" : `${diff > 0 ? "Up" : "Down"} ${Math.abs(diff)}`} over {history.length} scans
      </span>
    </div>
  );
}

const COVERAGE: { key: Status; label: string; className: string }[] = [
  { key: "fail", label: "Fail", className: "bg-poor" },
  { key: "review", label: "Need a check", className: "bg-ni" },
  { key: "pass", label: "No problems found", className: "bg-good" },
  { key: "na", label: "Not on these pages", className: "bg-muted-foreground/40" },
  { key: "untested", label: "Need a person", className: "bg-transparent" },
];

/** Where each criterion stands, as one bar: the grade only knows about the coloured part. */
function Coverage({ g }: { g: Grade }) {
  const total = g.coverage.total || 1;
  return (
    <div className="grid gap-2">
      <div
        className="flex h-3 overflow-hidden rounded-full border bg-[repeating-linear-gradient(135deg,transparent_0_4px,var(--muted)_4px_8px)]"
        aria-hidden
      >
        {COVERAGE.map(
          (c) =>
            g.counts[c.key] > 0 && (
              <div
                key={c.key}
                className={cn("h-full", c.className)}
                style={{ width: `${(100 * g.counts[c.key]) / total}%` }}
              />
            ),
        )}
      </div>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {COVERAGE.map((c) => (
          <li key={c.key} className="flex items-center gap-1.5">
            <span
              className={cn(
                "inline-block size-2.5 rounded-sm border",
                c.className,
                c.key === "untested" &&
                  "bg-[repeating-linear-gradient(135deg,transparent_0_2px,var(--muted-foreground)_2px_3px)]",
              )}
              aria-hidden
            />
            <span className="font-medium text-foreground tabular-nums">{g.counts[c.key]}</span> {c.label}
          </li>
        ))}
        <li>
          of {g.coverage.total} criteria. {g.coverage.auto} had automated checks
          {g.coverage.byHand > 0 &&
            `; ${g.coverage.byHand} ${g.coverage.byHand === 1 ? "has" : "have"} a result by hand`}
          .
          {g.counts.review + g.counts.untested > 0 &&
            ` ${g.counts.review + g.counts.untested} ${g.counts.review + g.counts.untested === 1 ? "question is" : "questions are"} left for a person.`}
        </li>
      </ul>
    </div>
  );
}

/** The quickest way to an A at the level being viewed: fix the costliest criterion first. */
function PathToTarget({ g }: { g: Grade }) {
  if (g.path.length === 0) {
    return g.counts.fail === 0 ? null : (
      <p className="text-sm text-muted-foreground">
        {g.label} is already an A on automated checks. Fixing the {g.counts.fail}{" "}
        {g.counts.fail === 1 ? "criterion" : "criteria"} still failing gets the score to 100.
      </p>
    );
  }
  const end = g.path[g.path.length - 1];
  return (
    <Section
      title={`The quickest way to ${end.grade === "A" ? "an A" : `a ${end.grade}`} at ${g.label}`}
      description={`Now ${g.grade} (${g.score}). Fix these in order: each step is the criterion costing the most points, with the score after it. One fix often clears many pages, because it’s usually one template or component.`}
    >
      <ol className="grid gap-2">
        {g.path.map((s, n) => (
          <li
            key={s.ids.join()}
            className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm"
          >
            <span
              className="grid size-6 place-items-center rounded-full bg-muted text-xs font-medium tabular-nums"
              aria-hidden
            >
              {n + 1}
            </span>
            <span className="min-w-0 flex-1">
              <span className="sr-only">Step {n + 1}: </span>
              Fix <span className="font-medium tabular-nums">{s.ids[0]}</span> {s.name}
              {s.ids.length > 1 && (
                <span className="text-muted-foreground"> (and {s.ids.slice(1).join(", ")}, which it depends on)</span>
              )}
              {s.impact && <span className="text-muted-foreground"> · {IMPACT_WORD[s.impact]}</span>}
            </span>
            <span className="tabular-nums">
              <span className="text-good">+{s.gain}</span>
              <span className="text-muted-foreground"> → </span>
              {s.score} <GradeLetter grade={s.grade} />
            </span>
          </li>
        ))}
      </ol>
    </Section>
  );
}

const VERSIONS = ["2.0", "2.1", "2.2"];
const LEVELS = ["A", "AA", "AAA"];
/** Rings, outer to inner: A, AA, AAA, each in its own level colour so they read apart. */
const RING_R = [52, 38, 24];
const RING_COLOR = ["var(--wcag-a)", "var(--wcag-aa)", "var(--wcag-aaa)"];

/**
 * All nine grades at a glance: one card per WCAG version, each with a ring per level
 * filled to its score. The card and ring being viewed are highlighted. The rings are
 * a picture of the list under them, which holds the words (and switches the view).
 */
function GradeMatrix({
  grades,
  view,
  target,
  onPick,
}: {
  grades: Record<string, Grade>;
  view: string;
  target: string;
  onPick: (k: string) => void;
}) {
  const [viewVersion] = view.split("-");
  return (
    <div className="grid gap-3 sm:grid-cols-3">
      {VERSIONS.map((v) => {
        const active = v === viewVersion;
        return (
          <section
            key={v}
            aria-labelledby={`wcag-card-${v}`}
            className={cn(
              "grid justify-items-center gap-3 rounded-xl border p-4 motion-safe:transition-colors",
              active ? "border-primary bg-primary/5" : "border-border",
            )}
          >
            <h3 id={`wcag-card-${v}`} className={cn("text-sm font-medium", !active && "text-muted-foreground")}>
              WCAG {v}
            </h3>
            <Rings version={v} grades={grades} view={view} />
            <ul className="grid w-full gap-1">
              {LEVELS.map((l, i) => {
                const k = `${v}-${l}`;
                const gr = grades[k];
                if (!gr) return null;
                return (
                  <li key={k}>
                    <button
                      type="button"
                      onClick={() => onPick(k)}
                      aria-pressed={view === k}
                      className={cn(
                        "flex w-full items-center gap-2 rounded-md px-2 py-1 text-sm outline-none hover:bg-muted focus-visible:ring-[3px] focus-visible:ring-ring/50",
                        view === k && "bg-muted",
                      )}
                    >
                      <RingKey index={i} />
                      {/* Hidden words around the visible ones, so the button's name starts with what people see (WCAG 2.5.3). */}
                      <span className="sr-only">WCAG {v} </span>
                      <span className="w-9 text-left font-medium">{l}</span>
                      <span className="sr-only"> grade </span>
                      <GradeLetter grade={gr.grade} />{" "}
                      <span className="text-xs text-muted-foreground tabular-nums">{Math.round(gr.score)}</span>
                      <span className="sr-only"> out of 100</span>{" "}
                      {k === target && <span className="ml-auto text-[0.65rem] font-medium text-primary">target</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

/** Three rings, outer A to inner AAA, each filled to its score. Decorative: the list under them says the same in words. */
function Rings({ version, grades, view }: { version: string; grades: Record<string, Grade>; view: string }) {
  return (
    <svg viewBox="0 0 120 120" className="size-44 sm:size-36 md:size-44 lg:size-52 xl:size-60" aria-hidden>
      {LEVELS.map((l, i) => {
        const k = `${version}-${l}`;
        const gr = grades[k];
        const r = RING_R[i];
        const c = 2 * Math.PI * r;
        const score = Math.max(0, Math.min(100, gr?.score ?? 0));
        const picked = view === k;
        return (
          <g key={k} transform="rotate(-90 60 60)">
            <circle cx="60" cy="60" r={r} fill="none" strokeWidth={9} stroke={RING_COLOR[i]} strokeOpacity={0.15} />
            {gr && score > 0 && (
              <circle
                cx="60"
                cy="60"
                r={r}
                fill="none"
                strokeWidth={picked ? 11 : 9}
                strokeLinecap="round"
                stroke={RING_COLOR[i]}
                strokeDasharray={`${(score / 100) * c} ${c}`}
                className={cn(
                  "motion-safe:transition-all motion-safe:duration-500",
                  view.startsWith(version) && !picked && "opacity-60",
                )}
              />
            )}
          </g>
        );
      })}
      <text
        x="60"
        y="60"
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-foreground text-[15px] font-semibold"
      >
        {version}
      </text>
    </svg>
  );
}

/** Which ring a row is: a small bullseye with that ring drawn in its colour. */
function RingKey({ index }: { index: number }) {
  return (
    <svg viewBox="0 0 16 16" className="size-4 shrink-0" aria-hidden>
      {[7, 4.75, 2.5].map((r, i) => (
        <circle
          key={r}
          cx="8"
          cy="8"
          r={r}
          fill="none"
          strokeWidth={i === index ? 2 : 1}
          stroke={i === index ? RING_COLOR[i] : "currentColor"}
          strokeOpacity={i === index ? 1 : 0.25}
        />
      ))}
    </svg>
  );
}

function Laws({
  laws,
  grades,
  onPick,
  admin,
}: {
  laws: Law[];
  grades: Record<string, Grade>;
  onPick: (k: string) => void;
  admin: boolean;
}) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <Section
      title="Laws and standards"
      description="The laws chosen in Setup, how the site does against what each checks today, and what changes are coming. Which laws apply depends on who you are and who you serve: ask a lawyer if you’re unsure."
    >
      <div className="overflow-x-auto">
        <Table>
          <caption className="sr-only">Laws and standards the site is checked against</caption>
          <TableHeader>
            <TableRow>
              <TableHead className="w-8">
                <span className="sr-only">Open</span>
              </TableHead>
              <TableHead>Law</TableHead>
              <TableHead>Checks against</TableHead>
              <TableHead className="text-right">Grade</TableHead>
              <TableHead>Coming</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {laws.map((l) => {
              const gr = l.target ? grades[l.target] : null;
              const isOpen = open === l.id;
              const id = `law-${l.id}`;
              return (
                <Fragment key={l.id}>
                  <TableRow className="align-top">
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="icon"
                        className="size-7"
                        aria-expanded={isOpen}
                        aria-controls={id}
                        onClick={() => setOpen(isOpen ? null : l.id)}
                        aria-label={`${isOpen ? "Close" : "Open"} ${l.name}`}
                      >
                        {isOpen ? (
                          <ChevronDown className="size-4" aria-hidden />
                        ) : (
                          <ChevronRight className="size-4" aria-hidden />
                        )}
                      </Button>
                    </TableCell>
                    <TableCell className="min-w-48 whitespace-normal">
                      <div className="font-medium">{l.name}</div>
                      <div className="text-xs text-muted-foreground">{l.jurisdiction}</div>
                    </TableCell>
                    <TableCell className="whitespace-normal text-sm">
                      {l.current ? standardName(l.current) : "Nothing in force yet"}
                      {gr && <div className="text-xs text-muted-foreground">{gr.counts.fail} failing criteria</div>}
                    </TableCell>
                    <TableCell className="text-right">
                      {gr && l.target && (
                        <button
                          type="button"
                          onClick={() => onPick(l.target!)}
                          className="rounded hover:underline focus-visible:ring-[3px] focus-visible:ring-ring/50 outline-none"
                        >
                          <span className="sr-only">Show the {gr.label} grade: </span>
                          <GradeLetter grade={gr.grade} className="text-lg" />{" "}
                          <span className="text-xs text-muted-foreground tabular-nums">{gr.score}</span>
                        </button>
                      )}
                    </TableCell>
                    <TableCell className="whitespace-normal text-sm">
                      {l.upcoming.length === 0 ? (
                        <span className="text-muted-foreground">No change announced</span>
                      ) : (
                        l.upcoming.map((u) => (
                          <div key={u.standard}>
                            {standardName(u)} {u.from ? `from ${u.from}` : "(date to be confirmed)"}:{" "}
                            <GradeLetter grade={u.grade} />
                          </div>
                        ))
                      )}
                    </TableCell>
                  </TableRow>
                  {isOpen && (
                    <TableRow id={id}>
                      <TableCell />
                      <TableCell colSpan={4} className="whitespace-normal">
                        <div className="grid gap-2 py-1 text-sm">
                          <p className="text-muted-foreground">{l.summary}</p>
                          {l.instrument && <p className="text-xs text-muted-foreground">{l.instrument}</p>}
                          {l.current?.status === "benchmark" && (
                            <p>{standardName(l.current)} is the usual benchmark for this law, not written into it.</p>
                          )}
                          {l.upcoming.map((u) => (
                            <div key={u.standard} className="rounded-md border border-ni/40 bg-ni/5 p-2.5">
                              <div className="font-medium">
                                Coming: {standardName(u)}
                                {u.from ? ` from ${u.from}` : ", date to be confirmed"}
                              </div>
                              <div className="text-muted-foreground">
                                Adds {u.extra} criteria;{" "}
                                {u.extraFailing.length
                                  ? `${u.extraFailing.length} of them fail now (${u.extraFailing.join(", ")})`
                                  : "none of them fail now"}
                                .
                              </div>
                              {u.note && <div className="mt-1 text-xs text-muted-foreground">{u.note}</div>}
                            </div>
                          ))}
                          {l.deadlines.length > 0 && (
                            <ul className="grid gap-0.5">
                              {l.deadlines.map((d) => (
                                <li key={d.date}>
                                  <span className="font-medium tabular-nums">{d.date}</span>: {d.label}
                                </li>
                              ))}
                            </ul>
                          )}
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                            {admin && !l.verified_at && (
                              <span className="inline-flex items-center gap-1 text-ni">
                                <AlertTriangle className="size-3" aria-hidden /> Not yet checked against the source
                              </span>
                            )}
                            {l.sources.map((s) => (
                              <a
                                key={s}
                                href={s}
                                target="_blank"
                                rel="noreferrer"
                                className="inline-flex items-center gap-1 text-primary hover:underline"
                              >
                                {sourceName(s)} <span className="sr-only">for {l.short} (opens in a new tab)</span>
                                <ExternalLink className="size-3" aria-hidden />
                              </a>
                            ))}
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}

const SOURCE_NAMES: [RegExp, string][] = [
  [/(^|\.)eur-lex\.europa\.eu$/, "Official text (EUR-Lex)"],
  [/(^|\.)nda\.ie$/, "NDA Ireland"],
  [/(^|\.)federalregister\.gov$/, "Federal Register"],
  [/(^|\.)legislation\.gov\.uk$/, "legislation.gov.uk"],
  [/(^|\.)gov\.uk$/, "GOV.UK"],
  [/(^|\.)w3\.org$/, "W3C"],
  [/(^|\.)ada\.gov$/, "ADA.gov"],
  [/(^|\.)section508\.gov$/, "Section508.gov"],
  [/(^|\.)access-board\.gov$/, "US Access Board"],
  [/(^|\.)ecfr\.gov$/, "eCFR"],
  [/(^|\.)laws-lois\.justice\.gc\.ca$/, "Justice Laws (Canada)"],
  [/(^|\.)ontario\.ca$/, "Ontario.ca"],
  [/(^|\.)etsi\.org$/, "ETSI"],
  [/(^|\.)ec\.europa\.eu$/, "European Commission"],
];

/** A link's name from its host, so several sources on one law read apart. */
function sourceName(url: string) {
  let host = "";
  try {
    host = new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Source";
  }
  return SOURCE_NAMES.find(([re]) => re.test(host))?.[1] ?? host;
}

/** "WCAG 2.2 (GDS monitoring)" at AA reads "WCAG 2.2 AA (GDS monitoring)"; "EN 301 549 v3.2.1" reads "EN 301 549 v3.2.1 (WCAG 2.1 AA)". */
function standardName(o: Obligation) {
  const v = `WCAG ${o.wcag}`;
  return o.standard.startsWith(v) ? `${v} ${o.level}${o.standard.slice(v.length)}` : `${o.standard} (${v} ${o.level})`;
}

function FixTab(props: Props & { report: Report } & ViewProps) {
  const { report, target, view, urls } = props;
  const g = report.grades[view] ?? report.grades[target];
  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <p className="max-w-2xl text-sm text-muted-foreground">
          Everything below counts for <strong className="font-medium text-foreground">{g.label}</strong>: grade{" "}
          <GradeLetter grade={g.grade} />, {g.score} / 100.
        </p>
        <ViewPicker {...props} id="a11y-view-fix" />
      </div>
      <PathToTarget g={g} />
      <Issues
        report={report}
        criteria={g}
        statusUrl={urls.status}
        statuses={props.statuses}
        users={props.users}
        me={props.me}
        githubRepo={props.setup.githubRepo}
      />
      <Criteria
        g={g}
        report={report}
        urls={urls}
        manualResults={props.manualResults}
        guide={props.guide}
        features={props.features}
        evidenceLimits={props.evidenceLimits}
      />
      <Features features={props.features} url={urls.features} />
      <ScreenReader report={report} />
    </>
  );
}

const PAGE = 50;

type Team = {
  statusUrl: string | null;
  statuses: Props["statuses"];
  users: Props["users"];
  me: number | null;
  githubRepo: string | null;
};

function Issues({ report, criteria, ...team }: { report: Report; criteria: Grade } & Team) {
  // Start on failures, or on everything when nothing fails, so an all-clear scan still shows what to check.
  const [kind, setKind] = useState<"fail" | "review" | "all" | "mine">(() =>
    report.issues.some((i) => i.kind === "fail") ? "fail" : "all",
  );
  const [impact, setImpact] = useState("");
  const [criterion, setCriterion] = useState("");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [shown, setShown] = useState(PAGE);
  const inView = useMemo(() => new Set(criteria.criteria.map((c) => c.id)), [criteria]);
  const types = useMemo(() => [...new Set(report.issues.flatMap((i) => i.types))].sort(), [report.issues]);
  const failingCriteria = criteria.criteria.filter((c) => c.status === "fail" || c.status === "review");

  const rows = report.issues.filter(
    (i) =>
      // Only issues that count at the level being viewed: an AAA-only problem isn't something to fix for AA.
      (i.criteria.length === 0 ? kind !== "fail" : i.criteria.some((c) => inView.has(c))) &&
      (kind === "all" || i.kind === kind || (kind === "mine" && i.status?.assignee?.id === team.me)) &&
      (!impact || i.impact === impact) &&
      (!criterion || i.criteria.includes(criterion)) &&
      (!type || i.types.includes(type)) &&
      (!q || `${i.help} ${i.selector} ${i.rule} ${i.html}`.toLowerCase().includes(q.toLowerCase())),
  );
  const fails = report.issues.filter((i) => i.kind === "fail" && i.criteria.some((c) => inView.has(c)));

  return (
    <Section
      id="elements"
      title="Elements to fix"
      description={
        <>
          The same problem on many pages is one row, most serious first. Open a row for every element and page. “Needs a
          check” means the scanner couldn’t decide (often colour contrast over an image): look at it yourself. Showing
          issues that count for {criteria.label}.
          {report.releases.length > 0 && report.issues.some((i) => i.change === "new" || i.change === "back") && (
            <>
              {" "}
              New issues most likely came with a release since the last scan:{" "}
              {report.releases.map((r, n) => (
                <Fragment key={r.href}>
                  {n > 0 && ", "}
                  <AppLink href={r.href} className="text-primary hover:underline">
                    {r.release}
                  </AppLink>{" "}
                  ({r.at})
                </Fragment>
              ))}
              .
            </>
          )}
        </>
      }
      action={
        <Button asChild variant="outline" size="sm">
          <a href={report.csvUrl}>Download all elements (CSV)</a>
        </Button>
      }
    >
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        <Field label="Show" htmlFor="i-kind">
          <NativeSelect
            id="i-kind"
            value={kind}
            onChange={(e) => (setKind(e.target.value as typeof kind), setShown(PAGE))}
          >
            <option value="fail">Failures ({fails.length})</option>
            <option value="review">Needs a check</option>
            <option value="all">Both</option>
            {team.me && report.issues.some((i) => i.status?.assignee) && <option value="mine">Given to me</option>}
          </NativeSelect>
        </Field>
        <Field label="Impact" htmlFor="i-impact">
          <NativeSelect id="i-impact" value={impact} onChange={(e) => (setImpact(e.target.value), setShown(PAGE))}>
            <option value="">Any</option>
            {IMPACT_ORDER.map((i) => (
              <option key={i} value={i}>
                {IMPACT_WORD[i]}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="WCAG criterion" htmlFor="i-crit">
          <NativeSelect id="i-crit" value={criterion} onChange={(e) => (setCriterion(e.target.value), setShown(PAGE))}>
            <option value="">Any</option>
            {failingCriteria.map((c) => (
              <option key={c.id} value={c.id}>
                {c.id} {c.name}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Page type" htmlFor="i-type">
          <NativeSelect id="i-type" value={type} onChange={(e) => (setType(e.target.value), setShown(PAGE))}>
            <option value="">Any</option>
            {types.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </NativeSelect>
        </Field>
        <Field label="Search" htmlFor="i-q">
          <Input
            id="i-q"
            type="search"
            value={q}
            placeholder="Selector, rule or text"
            onChange={(e) => (setQ(e.target.value), setShown(PAGE))}
          />
        </Field>
      </div>

      {rows.length === 0 ? (
        <Empty>
          {report.issues.length === 0
            ? "The scanner found nothing to fix on these pages. Check the criteria it can’t test by hand."
            : kind === "fail" && fails.length === 0 && !impact && !criterion && !type && !q
              ? `No failures that count for ${criteria.label}. Choose “Both” to see what needs a check.`
              : "Nothing matches these filters."}
        </Empty>
      ) : (
        <>
          <p className="mb-2 text-sm text-muted-foreground" aria-live="polite">
            {rows.length} {rows.length === 1 ? "issue" : "issues"}, {rows.reduce((n, r) => n + r.elements, 0)} elements
          </p>
          <div className="overflow-x-auto">
            <Table>
              <caption className="sr-only">Accessibility issues, grouped by element</caption>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-8">
                    <span className="sr-only">Open</span>
                  </TableHead>
                  <TableHead>Issue</TableHead>
                  <TableHead>Impact</TableHead>
                  <TableHead>WCAG</TableHead>
                  <TableHead className="text-right">Pages</TableHead>
                  <TableHead className="text-right">Elements</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.slice(0, shown).map((i) => (
                  <IssueRow key={i.fingerprint} issue={i} report={report} {...team} />
                ))}
              </TableBody>
            </Table>
          </div>
          {rows.length > shown && (
            <Button variant="outline" size="sm" className="mt-3" onClick={() => setShown(shown + PAGE)}>
              Show {Math.min(PAGE, rows.length - shown)} more
            </Button>
          )}
        </>
      )}
    </Section>
  );
}

const STATE_WORD: Record<string, string> = {
  "menu open": "With the menu open",
  "basket open": "With the basket open",
  "search open": "With search open",
  "pop-up open": "With a pop-up open",
  "cookie banner answered": "After the cookie banner",
};

/** A prefilled "new issue" page on GitHub: nothing is sent until the person presses Submit there. */
function githubIssueUrl(repo: string, i: Issue, report: Report, fix?: Fix) {
  const body = [
    `**${i.help}**`,
    i.byHand
      ? `Impact: ${IMPACT_WORD[i.impact] ?? i.impact} · WCAG ${i.criteria.join(", ")}`
      : `Impact: ${IMPACT_WORD[i.impact] ?? i.impact} · WCAG ${i.criteria.join(", ") || "best practice"} · ${i.pages} ${i.pages === 1 ? "page" : "pages"}, ${i.elements} ${i.elements === 1 ? "element" : "elements"} (${i.devices.join(" and ")})`,
    "",
    i.byHand
      ? `Found by hand${i.byHand.by ? ` by ${i.byHand.by}` : ""} on ${i.byHand.at}${i.byHand.tools ? ` (${i.byHand.tools})` : ""}.`
      : "",
    i.byHand
      ? i.byHand.pages.length
        ? `Pages checked:\n${i.byHand.pages.map((u) => `- ${u}`).join("\n")}`
        : ""
      : `Example page: ${i.example_url}`,
    i.byHand ? "" : `Element: \`${i.selector}\``,
    i.html ? "```html\n" + i.html.slice(0, 1500) + "\n```" : "",
    i.summary ? `What to fix:\n${i.summary.slice(0, 1500)}` : "",
    fix ? `Usually fixed like this:\n\`\`\`html\n${fix.after}\n\`\`\`` : "",
    `${i.byHand ? "What the criterion asks" : "How to fix"}: ${i.help_url}`,
    `Report: ${report.reportUrl}#fix`,
    "",
    `<sub>From a PerfWatch accessibility scan (rule ${i.rule}, issue ${i.fingerprint}). Guidance, not legal advice.</sub>`,
  ]
    .filter((l, n, all) => l !== "" || all[n - 1] !== "")
    .join("\n");
  const q = new URLSearchParams({
    title: `Accessibility: ${i.help}${i.criteria.length ? ` (WCAG ${i.criteria.join(", ")})` : ""}`,
    body: body.slice(0, 6000),
    labels: "accessibility",
  });
  return `https://github.com/${repo}/issues/new?${q}`;
}

function IssueRow({
  issue: i,
  report,
  statusUrl,
  statuses,
  users,
  githubRepo,
}: { issue: Issue; report: Report } & Team) {
  const { elementsUrl, pictureUrl } = report;
  const fix = report.fixes[i.rule];
  const [open, setOpen] = useState(false);
  const [elements, setElements] = useState<Element[] | null>(null);
  const [failed, setFailed] = useState(false);
  const id = `issue-${i.fingerprint.slice(0, 12)}`;
  const toggle = async () => {
    setOpen(!open);
    if (!open && elements === null && !i.byHand) {
      try {
        const res = await fetch(`${elementsUrl}&fingerprint=${i.fingerprint}`, {
          headers: { Accept: "application/json" },
          credentials: "same-origin",
        });
        if (!res.ok) throw new Error(String(res.status));
        setElements((await res.json()).elements);
      } catch {
        setFailed(true);
      }
    }
  };

  return (
    <Fragment>
      <TableRow
        className={cn(
          "align-top",
          (i.status?.status === "false_positive" || i.status?.status === "checked") && "opacity-60",
        )}
      >
        <TableCell>
          <Button
            variant="ghost"
            size="icon"
            className="size-7"
            aria-expanded={open}
            aria-controls={id}
            onClick={toggle}
            aria-label={`${open ? "Close" : "Open"} ${i.help}`}
          >
            {open ? <ChevronDown className="size-4" aria-hidden /> : <ChevronRight className="size-4" aria-hidden />}
          </Button>
        </TableCell>
        <TableCell className="min-w-64 whitespace-normal">
          <div className="font-medium">{i.help}</div>
          <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
            {i.kind === "review" && <Tag className="border-ni/40 text-ni">Needs a check</Tag>}
            {i.byHand && <Tag className="border-poor/40 text-poor">Found by hand</Tag>}
            {i.change && (
              <Tag className={i.change === "still" ? "" : "border-poor/40 text-poor"}>{CHANGE_WORD[i.change]}</Tag>
            )}
            {i.status && <Tag>{i.status.label}</Tag>}
            {i.status?.assignee && <Tag>Given to {i.status.assignee.name}</Tag>}
            {i.types.length > 1 && <Tag>On {i.types.length} page types</Tag>}
            {i.states.map((st) => (
              <Tag key={st}>{STATE_WORD[st] ?? st}</Tag>
            ))}
            {i.selector && <Code className="text-xs break-all">{trimUrl(i.selector, 80)}</Code>}
          </div>
        </TableCell>
        <TableCell className="whitespace-nowrap">{IMPACT_WORD[i.impact] ?? i.impact}</TableCell>
        <TableCell className="text-sm whitespace-nowrap">{i.criteria.join(", ") || "Best practice"}</TableCell>
        <TableCell className="text-right tabular-nums">{i.byHand ? i.pages || "" : i.pages}</TableCell>
        <TableCell className="text-right tabular-nums">
          {i.byHand ? <span className="text-xs text-muted-foreground">By hand</span> : i.elements}
        </TableCell>
      </TableRow>
      {open && (
        <TableRow id={id}>
          <TableCell />
          <TableCell colSpan={5} className="whitespace-normal">
            <div className="grid gap-3 py-1">
              {i.summary && (
                <pre className="text-sm whitespace-pre-wrap font-sans text-muted-foreground">{i.summary}</pre>
              )}
              {i.shot && (
                <figure className="grid gap-1">
                  <img
                    src={`${pictureUrl}&key=${i.fingerprint}`}
                    alt={`The element with this problem, outlined in red: ${i.selector}`}
                    loading="lazy"
                    className="max-h-72 max-w-full justify-self-start rounded border object-contain"
                  />
                  <figcaption className="text-xs text-muted-foreground">
                    One of the elements, outlined, at desktop size.
                  </figcaption>
                </figure>
              )}
              {fix && <FixExample fix={fix} />}
              {i.byHand && (
                <div className="grid gap-1 text-sm">
                  <p className="text-muted-foreground">
                    Recorded as failing by hand{i.byHand.by ? ` by ${i.byHand.by}` : ""} on {i.byHand.at}
                    {i.byHand.tools ? `, with ${i.byHand.tools}` : ""}. Change it in the criteria list below.
                  </p>
                  {i.byHand.pages.length > 0 && (
                    <ul className="grid gap-0.5">
                      {i.byHand.pages.map((u) => (
                        <li key={u}>
                          <a
                            href={u}
                            target="_blank"
                            rel="noreferrer"
                            className="break-all text-primary hover:underline"
                          >
                            {trimUrl(u, 90)}
                          </a>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
              {i.status && (
                <p className="text-sm text-muted-foreground">
                  Marked “{i.status.label}”{i.status.by ? ` by ${i.status.by}` : ""} on {i.status.at}
                  {i.status.assignee ? `, given to ${i.status.assignee.name}` : ""}
                  {i.status.note ? `: ${i.status.note}` : "."}
                </p>
              )}
              {statusUrl && <StatusForm issue={i} url={statusUrl} statuses={statuses} users={users} />}
              <div className="flex flex-wrap gap-3 text-sm">
                <a
                  href={i.help_url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 text-primary hover:underline"
                >
                  {i.byHand ? "What the criterion asks" : "How to fix this"}{" "}
                  <span className="sr-only">(opens in a new tab)</span>
                  <ExternalLink className="size-3" aria-hidden />
                </a>
                {githubRepo && (
                  <a
                    href={githubIssueUrl(githubRepo, i, report, fix)}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex items-center gap-1 text-primary hover:underline"
                  >
                    Create GitHub issue <span className="sr-only">in {githubRepo} (opens in a new tab)</span>
                    <ExternalLink className="size-3" aria-hidden />
                  </a>
                )}
                {!i.byHand && (
                  <span className="text-muted-foreground">
                    Rule <Code>{i.rule}</Code> · {i.types.join(", ")} · {i.devices.join(" and ")}
                  </span>
                )}
              </div>
              {i.byHand ? null : failed ? (
                <p className="text-sm text-poor">Couldn’t load the elements. Try again, or download the CSV.</p>
              ) : !elements ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="size-4 animate-spin" aria-hidden /> Loading elements…
                </p>
              ) : (
                <ul className="grid gap-2">
                  {elements.map((e, n) => (
                    <li key={n} className="grid gap-1 rounded-md border p-2 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={e.url}
                          target="_blank"
                          rel="noreferrer"
                          className="text-primary hover:underline break-all"
                        >
                          {trimUrl(e.path || e.url, 80)}
                        </a>
                        <Tag>{e.device}</Tag>
                        <Tag>{e.page_type}</Tag>
                        {e.state && <Tag>{STATE_WORD[e.state] ?? e.state}</Tag>}
                      </div>
                      <Code className="text-xs">{e.selector}</Code>
                      {e.html && (
                        <pre className="overflow-x-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap break-all">
                          {e.html}
                        </pre>
                      )}
                    </li>
                  ))}
                  {elements.length >= 500 && <Hint>Showing the first 500. The CSV has them all.</Hint>}
                </ul>
              )}
            </div>
          </TableCell>
        </TableRow>
      )}
    </Fragment>
  );
}

/** Admins: mark an issue as being fixed, not a real problem, or accepted for now. */
function StatusForm({
  issue,
  url,
  statuses,
  users,
}: {
  issue: Issue;
  url: string;
  statuses: Props["statuses"];
  users: Props["users"];
}) {
  const [status, setStatus] = useState<string>(issue.status?.status ?? "");
  const [who, setWho] = useState<string>(issue.status?.assignee ? String(issue.status.assignee.id) : "");
  const [note, setNote] = useState(issue.status?.note ?? "");
  const [saving, setSaving] = useState(false);
  const id = `st-${issue.fingerprint.slice(0, 12)}`;
  const save = (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    router.put(
      url,
      {
        key: issue.fingerprint,
        status: status || null,
        note: note || null,
        rule: issue.rule,
        assigned_to: who ? Number(who) : null,
      },
      { preserveScroll: true, onFinish: () => setSaving(false) },
    );
  };
  return (
    <form
      onSubmit={save}
      className="grid gap-2 rounded-md border border-dashed p-2 sm:grid-cols-[12rem_12rem_1fr_auto] sm:items-end"
    >
      <Field label="Status" htmlFor={`${id}-s`}>
        <NativeSelect id={`${id}-s`} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">None</option>
          {statuses
            .filter((s) =>
              s.key === "checked" ? issue.kind === "review" : s.key === "false_positive" ? !issue.byHand : true,
            )
            .map((s) => (
              <option key={s.key} value={s.key}>
                {s.label}
              </option>
            ))}
        </NativeSelect>
      </Field>
      <Field label="Given to" htmlFor={`${id}-w`}>
        <NativeSelect id={`${id}-w`} value={who} onChange={(e) => setWho(e.target.value)}>
          <option value="">Nobody</option>
          {users.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
            </option>
          ))}
        </NativeSelect>
      </Field>
      <Field label="Note (optional)" htmlFor={`${id}-n`}>
        <Input
          id={`${id}-n`}
          value={note}
          maxLength={1000}
          placeholder="Why, or the ticket number"
          onChange={(e) => setNote(e.target.value)}
        />
      </Field>
      <Button type="submit" size="sm" variant="outline" disabled={saving}>
        Save status
      </Button>
      <Hint className="sm:col-span-4">
        {issue.kind === "review"
          ? "“Checked: passes” means a person looked and it’s fine. Recording the criterion as passing by hand can mark all of its flagged elements at once."
          : issue.byHand
            ? "“Accepted for now” is still graded but doesn’t stop a release. If it was recorded by mistake, change the result in the criteria list."
            : "“Not a real problem” leaves it out of the grade and the release check; “Accepted for now” is still graded but doesn’t stop a release."}{" "}
        Giving it to someone with no status marks it “Being fixed”.
      </Hint>
    </form>
  );
}

/** The usual fix for a rule, as before and after code. */
function FixExample({ fix }: { fix: Fix }) {
  return (
    <div className="grid gap-2 rounded-md border p-3">
      <p className="text-sm">
        <span className="font-medium">The usual fix. </span>
        {fix.why}
      </p>
      <div className="grid gap-2 md:grid-cols-2">
        {(
          [
            ["Before", fix.before, "border-poor/40"],
            ["After", fix.after, "border-good/40"],
          ] as const
        ).map(([label, code, border]) => (
          <figure key={label} className="grid min-w-0 content-start gap-1">
            <figcaption className="text-xs font-medium text-muted-foreground">{label}</figcaption>
            <pre
              className={cn(
                "overflow-x-auto rounded border-l-4 bg-muted p-2 text-xs whitespace-pre-wrap break-words",
                border,
              )}
            >
              <code>{code}</code>
            </pre>
          </figure>
        ))}
      </div>
    </div>
  );
}

type CriteriaFilter = "problems" | "person" | "hand" | "all";

const LEVEL_ORDER: Record<string, number> = { A: 0, AA: 1, AAA: 2 };

/** W3C's Understanding page for a criterion. */
function understanding(c: { name: string }) {
  return `https://www.w3.org/WAI/WCAG22/Understanding/${c.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")}`;
}

type CheckProps = Pick<Props, "urls" | "manualResults" | "guide" | "features" | "evidenceLimits"> & { report: Report };

function Criteria({ g, report, ...rest }: { g: Grade } & CheckProps) {
  const url = rest.urls.manual;
  const needsPerson = (c: CriterionRow) => !c.byHand && (c.status === "untested" || c.status === "review");
  const [filter, setFilter] = useState<CriteriaFilter>("problems");
  const [open, setOpen] = useState<{ id: string; result?: string } | null>(null);
  const [run, setRun] = useState<{ ids: string[]; at: number; saved: number } | null>(null);
  const keep: Record<CriteriaFilter, (c: CriterionRow) => boolean> = {
    problems: (c) => c.status === "fail" || c.status === "review",
    person: needsPerson,
    hand: (c) => !!report.manual[c.id] || !!report.absent[c.id],
    all: () => true,
  };
  const rows = g.criteria.filter(keep[filter]);
  const counts = Object.fromEntries(
    (Object.keys(keep) as CriteriaFilter[]).map((k) => [k, g.criteria.filter(keep[k]).length]),
  ) as Record<CriteriaFilter, number>;
  const featureLabel = (key: string) => rest.features.find((f) => f.key === key)?.label.toLowerCase() ?? key;
  const queue = () =>
    g.criteria
      .filter(needsPerson)
      // A first; within a level, the ones the scan looked at and found nothing to flag come last (lower risk).
      .sort(
        (a, b) => (LEVEL_ORDER[a.level] ?? 3) - (LEVEL_ORDER[b.level] ?? 3) || Number(!!a.looked) - Number(!!b.looked),
      )
      .map((c) => c.id);
  const flaggedFor = (id: string) => report.issues.filter((i) => i.kind === "review" && i.criteria.includes(id));

  if (run && url) {
    return <RunThrough g={g} report={report} run={run} setRun={setRun} {...rest} />;
  }

  return (
    <Section
      id="criteria"
      title={`${g.label} criteria`}
      description={
        <>
          Each success criterion and what the scan found. “Check by hand” criteria (like captions, or whether link text
          makes sense) need a person; “No problems found” means the automated rules passed, not that a person has
          checked.
          {url &&
            " Record what you find by hand and it counts in the grade for this scan and later ones, for a year. A failure the scan finds always wins."}
        </>
      }
      action={
        <div className="flex flex-wrap items-center gap-2">
          {url && counts.person > 0 && (
            <Button size="sm" onClick={() => setRun({ ids: queue(), at: 0, saved: 0 })}>
              Start checking ({counts.person})
            </Button>
          )}
          <NativeSelect
            aria-label="Which criteria to show"
            className="w-56"
            value={filter}
            onChange={(e) => setFilter(e.target.value as CriteriaFilter)}
          >
            <option value="problems">With problems ({counts.problems})</option>
            <option value="person">Need a person ({counts.person})</option>
            <option value="hand">Checked by hand ({counts.hand})</option>
            <option value="all">All {g.criteria.length}</option>
          </NativeSelect>
        </div>
      }
    >
      {rows.length === 0 ? (
        <Empty>
          {filter === "hand"
            ? "Nothing has been checked by hand yet."
            : filter === "person"
              ? "Nothing left for a person to check at this level."
              : "No criteria fail or need a check at this level."}
        </Empty>
      ) : (
        <div className="overflow-x-auto">
          <Table>
            <caption className="sr-only">{g.label} success criteria and results</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Criterion</TableHead>
                <TableHead>Level</TableHead>
                <TableHead>Result</TableHead>
                <TableHead>Worst impact</TableHead>
                <TableHead className="text-right">Elements</TableHead>
                <TableHead className="text-right">Page types</TableHead>
                <TableHead className="text-right">Points lost</TableHead>
                <TableHead>
                  <span className="sr-only">How to check, and check by hand</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => {
                const m = report.manual[c.id];
                const autoFail = c.status === "fail" && !c.byHand;
                const formId = `manual-${c.id.replace(/\./g, "-")}`;
                const flagged = flaggedFor(c.id);
                const allChecked = flagged.length > 0 && flagged.every((i) => i.status?.status === "checked");
                return (
                  <Fragment key={c.id}>
                    <TableRow className="align-top">
                      <TableCell className="whitespace-normal">
                        <span className="tabular-nums">{c.id}</span> {c.name}
                      </TableCell>
                      <TableCell>{c.level}</TableCell>
                      <TableCell className="min-w-52 whitespace-normal">
                        <StatusBadge status={c.status} byHand={c.byHand} />
                        {m ? (
                          <div className="mt-1 grid gap-1 text-xs text-muted-foreground">
                            <span>
                              {m.applies
                                ? `${c.byHand ? "Checked" : "Also checked"} by hand${m.by ? ` by ${m.by}` : ""} on ${m.at}${autoFail ? "; the scan’s failure wins" : ""}.`
                                : `By hand on ${m.at}: doesn’t count for this scan (${m.expired ? "over a year old: check it again" : "recorded after it"}).`}
                              {m.note && <> “{m.note}”</>}
                            </span>
                            {(m.tools || m.pages.length > 0) && (
                              <span>
                                {m.tools ? `With ${m.tools}` : ""}
                                {m.tools && m.pages.length ? ", on " : m.pages.length ? "On " : ""}
                                {m.pages.length ? `${m.pages.length} ${m.pages.length === 1 ? "page" : "pages"}` : ""}.
                              </span>
                            )}
                            {rest.urls.evidenceView && m.evidence.length > 0 && (
                              <span className="flex flex-wrap gap-x-2">
                                {m.evidence.map((e, n) => (
                                  <a
                                    key={e.id}
                                    href={`${rest.urls.evidenceView}/${e.id}`}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="text-primary hover:underline"
                                  >
                                    Screenshot {n + 1}
                                    <span className="sr-only"> for {c.id} (opens in a new tab)</span>
                                  </a>
                                ))}
                              </span>
                            )}
                            {(m.stale.length > 0 || (m.expiring && m.applies)) && (
                              <span className="flex flex-wrap gap-1">
                                {m.expiring && m.applies && (
                                  <Tag className="border-ni/40 text-ni">Expires {m.expires}</Tag>
                                )}
                                {m.stale.length > 0 && <Tag className="border-ni/40 text-ni">May be out of date</Tag>}
                              </span>
                            )}
                            {m.stale.length > 0 && <span>{m.stale.join(". ")}. Check it again.</span>}
                          </div>
                        ) : report.absent[c.id] ? (
                          <div className="mt-1 text-xs text-muted-foreground">
                            The site has no {featureLabel(report.absent[c.id])}.
                          </div>
                        ) : c.absent && report.absentWhy?.[c.id] ? (
                          <div className="mt-1 text-xs text-muted-foreground">
                            {report.absentWhy[c.id]} If other pages have it, record a result by hand.
                          </div>
                        ) : url && allChecked ? (
                          <Button
                            variant="link"
                            className="mt-1 h-auto p-0 text-xs"
                            onClick={() => setOpen({ id: c.id, result: "pass" })}
                          >
                            All {flagged.length} flagged {flagged.length === 1 ? "element" : "elements"} checked: record
                            as passing
                          </Button>
                        ) : (
                          c.looked && (
                            <div className="mt-1 text-xs text-muted-foreground">
                              The scan looked for this and found nothing to flag. A person still decides.
                            </div>
                          )
                        )}
                      </TableCell>
                      <TableCell>{c.impact ? IMPACT_WORD[c.impact] : ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.elements || ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.byHand ? "" : c.types || ""}</TableCell>
                      <TableCell className="text-right tabular-nums">{c.penalty ? c.penalty.toFixed(1) : ""}</TableCell>
                      <TableCell className="text-right">
                        <Button
                          variant="outline"
                          size="sm"
                          aria-expanded={open?.id === c.id}
                          aria-controls={formId}
                          onClick={() => setOpen(open?.id === c.id ? null : { id: c.id })}
                        >
                          {!url || autoFail ? "How to check" : m ? "Change" : "Record"}
                          <span className="sr-only"> {c.id}</span>
                        </Button>
                      </TableCell>
                    </TableRow>
                    {open?.id === c.id && (
                      <TableRow id={formId}>
                        <TableCell colSpan={8} className="whitespace-normal">
                          {url && !autoFail ? (
                            <CheckPanel
                              key={`${c.id}-${open.result ?? ""}`}
                              criterion={c}
                              report={report}
                              initial={open.result}
                              onDone={() => setOpen(null)}
                              {...rest}
                            />
                          ) : (
                            <HowToCheck criterion={c} guide={rest.guide[c.id]} />
                          )}
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                );
              })}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

/** The steps for checking one criterion by hand, and what a pass looks like. */
function HowToCheck({ criterion: c, guide }: { criterion: CriterionRow; guide?: Guide }) {
  if (!guide) return null;
  return (
    <div className="grid gap-2 text-sm">
      <h4 className="font-medium">How to check {c.id}</h4>
      <ol className="ml-5 grid list-decimal gap-1">
        {guide.steps.map((st) => (
          <li key={st}>{st}</li>
        ))}
      </ol>
      <p>
        <span className="font-medium">It passes when: </span>
        {guide.pass}
      </p>
      <a
        href={understanding(c)}
        target="_blank"
        rel="noreferrer"
        className="inline-flex w-fit items-center gap-1 text-primary hover:underline"
      >
        W3C’s explanation of {c.id} <span className="sr-only">(opens in a new tab)</span>
        <ExternalLink className="size-3" aria-hidden />
      </a>
    </div>
  );
}

const TOOLS = [
  "Keyboard only",
  "VoiceOver on Safari (macOS)",
  "VoiceOver on Safari (iOS)",
  "NVDA on Firefox",
  "NVDA on Chrome",
  "JAWS on Chrome",
  "TalkBack on Chrome (Android)",
  "Browser zoom at 200% and 400%",
  "Colour contrast checker",
  "Greyscale filter",
];

/** Pages worth trying for a criterion: those with flagged elements on it, then one of each page type. */
function pagesToTry(report: Report, id: string, max = 6) {
  const out: string[] = [];
  for (const i of report.issues)
    if (i.criteria.includes(id) && i.example_url && !i.byHand && !out.includes(i.example_url)) out.push(i.example_url);
  const types = new Set<string>();
  for (const p of report.pageRows) {
    if (p.error || types.has(p.page_type)) continue;
    types.add(p.page_type);
    if (!out.includes(p.url)) out.push(p.url);
  }
  return out.slice(0, max);
}

/** Testers and admins: what a person found for one criterion, with the pages checked, the tools used and screenshots. */
function CheckPanel({
  criterion: c,
  report,
  urls,
  manualResults: results,
  guide,
  evidenceLimits,
  initial,
  submitLabel = "Save",
  onDone,
}: { criterion: CriterionRow; initial?: string; submitLabel?: string; onDone: (saved: boolean) => void } & CheckProps) {
  const check = report.manual[c.id];
  const [result, setResult] = useState<string>(initial ?? check?.result ?? "");
  const [impact, setImpact] = useState<string>(check?.impact ?? "serious");
  const [note, setNote] = useState(check?.note ?? "");
  const [tools, setTools] = useState(check?.tools ?? "");
  const [pages, setPages] = useState<string[]>(check?.pages ?? []);
  const [another, setAnother] = useState("");
  const flagged = report.issues.filter(
    (i) => i.kind === "review" && i.criteria.includes(c.id) && i.status?.status !== "checked",
  );
  const [markReviewed, setMarkReviewed] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const errors = usePage().props.errors as Record<string, string> | undefined;
  const id = `mf-${c.id.replace(/\./g, "-")}`;
  const suggested = pagesToTry(report, c.id);
  const listed = [...suggested, ...pages.filter((p) => !suggested.includes(p))];
  const pageError = errors && Object.entries(errors).find(([k]) => k.startsWith("pages"))?.[1];
  const addAnother = () => {
    const u = another.trim();
    if (u && !pages.includes(u)) setPages([...pages, u]);
    setAnother("");
  };
  const save = (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    router.put(
      urls.manual!,
      {
        criterion: c.id,
        result: result || null,
        impact: result === "fail" ? impact : null,
        note: note || null,
        tools: tools || null,
        pages,
        scan: report.id,
        mark_reviewed: result === "pass" && flagged.length > 0 && markReviewed,
      },
      { preserveScroll: true, preserveState: true, onSuccess: () => onDone(true), onFinish: () => setSaving(false) },
    );
  };
  const upload = (file: File | undefined) => {
    if (!file || !urls.evidence) return;
    setUploading(true);
    router.post(
      urls.evidence,
      { criterion: c.id, file },
      { forceFormData: true, preserveScroll: true, preserveState: true, onFinish: () => setUploading(false) },
    );
  };

  return (
    <div className="grid gap-4 rounded-md border border-dashed p-3 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
      <div className="grid content-start gap-3">
        <HowToCheck criterion={c} guide={guide[c.id]} />
        {suggested.length > 0 && (
          <p className="text-xs text-muted-foreground">
            Pages to try are listed with the form: those the scan flagged for {c.id} first, then one of each page type.
          </p>
        )}
      </div>
      <form onSubmit={save} className="grid content-start gap-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Result" htmlFor={`${id}-r`}>
            <NativeSelect id={`${id}-r`} value={result} onChange={(e) => setResult(e.target.value)}>
              <option value="">Not checked</option>
              {results.map((r) => (
                <option key={r.key} value={r.key}>
                  {r.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="How serious" htmlFor={`${id}-i`} error={errors?.impact}>
            <NativeSelect
              id={`${id}-i`}
              value={impact}
              disabled={result !== "fail"}
              onChange={(e) => setImpact(e.target.value)}
            >
              {IMPACT_ORDER.map((i) => (
                <option key={i} value={i}>
                  {IMPACT_WORD[i]}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        {result === "pass" && flagged.length > 0 && (
          <CheckField id={`${id}-rv`} checked={markReviewed} onChange={setMarkReviewed}>
            Also mark the {flagged.length} {flagged.length === 1 ? "element" : "elements"} the scan flagged to check on{" "}
            {c.id} as “Checked: passes”
          </CheckField>
        )}
        <fieldset className="grid gap-1.5">
          <legend className="mb-1 text-sm font-medium">Pages checked</legend>
          {listed.length > 0 ? (
            <ul className="grid gap-1">
              {listed.map((u, n) => (
                <li key={u} className="flex min-w-0 items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    id={`${id}-p${n}`}
                    className="mt-1 size-4 accent-primary"
                    checked={pages.includes(u)}
                    onChange={(e) => setPages(e.target.checked ? [...pages, u] : pages.filter((p) => p !== u))}
                  />
                  <label htmlFor={`${id}-p${n}`} className="min-w-0 break-all">
                    {trimUrl(u, 80)}
                  </label>
                  <a
                    href={u}
                    target="_blank"
                    rel="noreferrer"
                    className="shrink-0 text-primary hover:underline"
                    aria-label={`Open ${u} in a new tab`}
                  >
                    <ExternalLink className="mt-1 size-3" aria-hidden />
                  </a>
                </li>
              ))}
            </ul>
          ) : (
            <Hint>No scanned pages to suggest. Add the ones you checked.</Hint>
          )}
          <div className="flex gap-2">
            <Input
              aria-label="Another page you checked"
              type="url"
              value={another}
              placeholder="Another page you checked (https://…)"
              onChange={(e) => setAnother(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addAnother();
                }
              }}
            />
            <Button type="button" variant="outline" size="sm" onClick={addAnother} disabled={!another.trim()}>
              Add
            </Button>
          </div>
          {pageError && <p className="text-sm text-poor">{pageError}</p>}
        </fieldset>
        <Field label="Checked with (optional)" htmlFor={`${id}-t`}>
          <Input
            id={`${id}-t`}
            list={`${id}-tl`}
            value={tools}
            maxLength={200}
            placeholder="e.g. VoiceOver on Safari (iOS)"
            onChange={(e) => setTools(e.target.value)}
          />
          <datalist id={`${id}-tl`}>
            {TOOLS.map((t) => (
              <option key={t} value={t} />
            ))}
          </datalist>
        </Field>
        <Field label="Note (optional)" htmlFor={`${id}-n`}>
          <Textarea
            id={`${id}-n`}
            value={note}
            maxLength={1000}
            rows={2}
            placeholder="What you checked, what you found, and where"
            onChange={(e) => setNote(e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" size="sm" disabled={saving}>
            {submitLabel}
          </Button>
          <Button type="button" size="sm" variant="ghost" onClick={() => onDone(false)}>
            {submitLabel === "Save" ? "Cancel" : "Skip"}
          </Button>
        </div>
        <Hint>
          Counts for this scan and later ones, for a year. A failure found by hand counts as site-wide and goes in the
          issues list.
        </Hint>
        {urls.evidence && (
          <div className="grid gap-1.5 border-t pt-3">
            <p className="text-sm font-medium">Screenshots</p>
            {check?.evidence.length ? (
              <ul className="grid gap-1 text-sm">
                {check.evidence.map((e) => (
                  <li key={e.id} className="flex flex-wrap items-center gap-2">
                    <a
                      href={`${urls.evidence}/${e.id}`}
                      target="_blank"
                      rel="noreferrer"
                      className="break-all text-primary hover:underline"
                    >
                      {e.name}
                    </a>
                    <span className="text-xs text-muted-foreground">{e.kb} KB</span>
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs text-poor"
                      onClick={() =>
                        router.delete(`${urls.evidence}/${e.id}`, { preserveScroll: true, preserveState: true })
                      }
                    >
                      Remove<span className="sr-only"> {e.name}</span>
                    </Button>
                  </li>
                ))}
              </ul>
            ) : null}
            {!check ? (
              <Hint>Save the result first, then add screenshots to back it up.</Hint>
            ) : check.evidence.length < evidenceLimits.count ? (
              <div className="grid gap-1">
                <label htmlFor={`${id}-f`} className="text-xs text-muted-foreground">
                  Add a screenshot (PNG, JPEG or WebP, up to {Math.round(evidenceLimits.kb / 1024)} MB)
                </label>
                <input
                  id={`${id}-f`}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  disabled={uploading}
                  className="text-sm file:mr-2 file:rounded file:border file:bg-muted file:px-2 file:py-1"
                  onChange={(e) => (upload(e.target.files?.[0]), (e.target.value = ""))}
                />
              </div>
            ) : (
              <Hint>Up to {evidenceLimits.count} screenshots. Remove one to add another.</Hint>
            )}
            {errors?.file && <p className="text-sm text-poor">{errors.file}</p>}
          </div>
        )}
      </form>
    </div>
  );
}

/** Step through the criteria that need a person, one at a time. */
function RunThrough({
  g,
  report,
  run,
  setRun,
  ...rest
}: {
  g: Grade;
  report: Report;
  run: { ids: string[]; at: number; saved: number };
  setRun: (r: { ids: string[]; at: number; saved: number } | null) => void;
} & Omit<CheckProps, "report">) {
  const done = run.at >= run.ids.length;
  const c = g.criteria.find((x) => x.id === run.ids[run.at]);
  const pct = run.ids.length ? Math.round((100 * run.at) / run.ids.length) : 100;
  const next = (saved: boolean) => {
    setRun({ ...run, at: run.at + 1, saved: run.saved + (saved ? 1 : 0) });
    document.getElementById("criteria")?.scrollIntoView({ block: "start" });
  };
  return (
    <Section
      id="criteria"
      title="Checking by hand"
      description={`The ${g.label} criteria automated checks can’t decide, A first. Save what you find, or skip one to come back to it later.`}
      action={
        <Button variant="outline" size="sm" onClick={() => setRun(null)}>
          {done ? "Back to the list" : "Stop"}
        </Button>
      }
    >
      <div className="grid gap-4">
        <div className="grid gap-1.5">
          <p className="text-sm" aria-live="polite">
            {done ? `Done: ${run.saved} of ${run.ids.length} recorded.` : `${run.at + 1} of ${run.ids.length}`}
            {!done && run.saved > 0 && <span className="text-muted-foreground"> · {run.saved} recorded so far</span>}
          </p>
          <div
            className="h-2 overflow-hidden rounded-full bg-muted"
            role="progressbar"
            aria-label="Criteria checked"
            aria-valuemin={0}
            aria-valuemax={run.ids.length}
            aria-valuenow={run.at}
          >
            <div className="h-full bg-primary transition-[width]" style={{ width: `${pct}%` }} />
          </div>
        </div>
        {done || !c ? (
          <Empty>
            {run.saved === run.ids.length
              ? "Everything that needed a person has a result. The grade and coverage now include them."
              : `${run.ids.length - run.saved} skipped. They’re still under “Need a person” in the list.`}
          </Empty>
        ) : (
          <>
            <h3 className="text-base font-semibold">
              {c.id} {c.name} <span className="text-sm font-normal text-muted-foreground">(Level {c.level})</span>
            </h3>
            <CheckPanel
              key={c.id}
              criterion={c}
              report={report}
              submitLabel={run.at + 1 < run.ids.length ? "Save and next" : "Save and finish"}
              onDone={next}
              {...rest}
            />
          </>
        )}
      </div>
    </Section>
  );
}

/** Things the site may not have at all: saying so once marks their criteria as not on these pages. */
function Features({ features, url }: { features: Feature[]; url: string | null }) {
  const [absent, setAbsent] = useState<string[]>(features.filter((f) => f.absent).map((f) => f.key));
  const [saving, setSaving] = useState(false);
  const changed =
    absent.slice().sort().join() !==
    features
      .filter((f) => f.absent)
      .map((f) => f.key)
      .sort()
      .join();
  if (!url && !features.some((f) => f.absent)) return null;
  return (
    <Section
      id="features"
      title="What this site doesn’t have"
      description="Tick what the site has none of, and their criteria count as not on these pages, so nobody has to check each one. A failure the scan finds, or a result recorded by hand, still wins."
    >
      {url ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            setSaving(true);
            router.put(
              url,
              { absent },
              { preserveScroll: true, preserveState: true, onFinish: () => setSaving(false) },
            );
          }}
          className="grid gap-3"
        >
          <div className="grid gap-2 sm:grid-cols-2">
            {features.map((f) => (
              <CheckField
                key={f.key}
                id={`feat-${f.key}`}
                checked={absent.includes(f.key)}
                onChange={(v) => setAbsent(v ? [...absent, f.key] : absent.filter((k) => k !== f.key))}
                hint={`${f.hint}. Covers ${f.criteria.join(", ")}.`}
              >
                No {f.label.toLowerCase()}
              </CheckField>
            ))}
          </div>
          <Button type="submit" size="sm" variant="outline" className="w-fit" disabled={saving || !changed}>
            Save
          </Button>
        </form>
      ) : (
        <ul className="ml-5 list-disc text-sm">
          {features
            .filter((f) => f.absent)
            .map((f) => (
              <li key={f.key}>
                No {f.label.toLowerCase()} ({f.criteria.join(", ")})
              </li>
            ))}
        </ul>
      )}
    </Section>
  );
}

/** A draft accessibility statement and a conformance report, from this scan and the checks by hand. */
function Documents({ report, urls }: { report: Report; urls: Props["urls"] }) {
  if (!urls.statement || !urls.conformance) return null;
  const q = `?scan=${report.id}`;
  const link = (href: string, label: string, note: string) => (
    <li className="grid gap-0.5">
      <a
        href={href}
        target="_blank"
        rel="noreferrer"
        className="inline-flex w-fit items-center gap-1 font-medium text-primary hover:underline"
      >
        {label} <span className="sr-only">(opens in a new tab)</span>
        <ExternalLink className="size-3" aria-hidden />
      </a>
      <span className="text-sm text-muted-foreground">{note}</span>
    </li>
  );
  return (
    <Section
      title="Statement and conformance report"
      description="Drafts made from this scan and the results checked by hand, at your target. Check them and fill in the gaps before you publish or send them. Not legal advice."
    >
      <ul className="grid gap-3 sm:grid-cols-2">
        {link(
          `${urls.statement}${q}`,
          "Accessibility statement",
          "In the sections UK public sector sites publish. Download as Markdown or HTML to edit.",
        )}
        {link(
          `${urls.conformance}${q}`,
          "Conformance report",
          "Each criterion as Supports, Partially Supports, Does Not Support, Not Applicable or Not Evaluated, as in the WCAG table of a VPAT®. HTML or CSV.",
        )}
      </ul>
    </Section>
  );
}

type Readout = {
  lines: string[];
  summary: {
    headings: { text: string; level: number }[];
    landmarks: { role: string; name: string }[];
    counts: { links: number; buttons: number; fields: number; images: number; headings: number };
    notes: string[];
    lines: number;
  };
};

const NAMEABLE = new Set([
  "link",
  "button",
  "image",
  "img",
  "textbox",
  "searchbox",
  "combobox",
  "listbox",
  "checkbox",
  "radio",
  "switch",
  "slider",
  "spinbutton",
  "menuitem",
  "tab",
  "figure",
  "dialog",
]);
const STATE_WORDS = new Set([
  "required",
  "checked",
  "not checked",
  "partially checked",
  "expanded",
  "collapsed",
  "disabled",
  "pressed",
  "not pressed",
  "selected",
  "not selected",
  "invalid",
  "read only",
  "current page",
  "current",
  "busy",
  "has popup",
]);
const LANDMARK_ROLES = new Set([
  "banner",
  "navigation",
  "main",
  "contentinfo",
  "complementary",
  "search",
  "region",
  "form",
]);
const READOUT_FILTERS: Record<string, { label: string; keep: (role: string, line: string) => boolean }> = {
  all: { label: "Everything, in reading order", keep: () => true },
  headings: { label: "Headings", keep: (r) => r === "heading" },
  landmarks: { label: "Landmarks", keep: (r, l) => LANDMARK_ROLES.has(r) && !l.startsWith("end of ") },
  links: { label: "Links", keep: (r) => r === "link" },
  controls: {
    label: "Buttons and form fields",
    keep: (r) =>
      [
        "button",
        "textbox",
        "searchbox",
        "combobox",
        "listbox",
        "checkbox",
        "radio",
        "switch",
        "slider",
        "spinbutton",
      ].includes(r),
  },
  unnamed: { label: "Things with no name", keep: (r, l) => unnamed(l) },
};

/** A role read out with nothing but state words after it, e.g. "button" or "checkbox, not checked". */
function unnamed(line: string) {
  const [role, ...rest] = line.split(", ");
  return NAMEABLE.has(role) && rest.every((p) => STATE_WORDS.has(p));
}

/** What a screen reader would say on a page, from the worker's Virtual Screen Reader run. */
function ScreenReader({ report }: { report: Report }) {
  const pages = report.readoutPages;
  const [url, setUrl] = useState(pages[0]?.url ?? "");
  const devices = pages.find((p) => p.url === url)?.devices ?? [];
  const [device, setDevice] = useState("desktop");
  const dev = devices.includes(device) ? device : (devices[0] ?? "desktop");
  const [filter, setFilter] = useState("all");
  const [hideEnds, setHideEnds] = useState(true);
  const [data, setData] = useState<Readout | null>(null);
  const [state, setState] = useState<"idle" | "loading" | "failed">("idle");
  const query = `${report.readoutUrl}&url=${encodeURIComponent(url)}&device=${dev}`;

  // Read the chosen page as soon as it's picked, starting with the first one.
  useEffect(() => {
    if (!url) return;
    let gone = false;
    setState("loading");
    fetch(query, { headers: { Accept: "application/json" }, credentials: "same-origin" })
      .then((res) => {
        if (!res.ok) throw new Error(String(res.status));
        return res.json();
      })
      .then((d: Readout) => !gone && (setData(d), setState("idle")))
      .catch(() => !gone && (setData(null), setState("failed")));
    return () => {
      gone = true;
    };
  }, [query, url]);

  const shown = useMemo(() => {
    if (!data) return [];
    const keep = READOUT_FILTERS[filter].keep;
    return data.lines
      .map((line, n) => ({ line, n }))
      .filter(
        ({ line }) => (filter !== "all" || !hideEnds || !line.startsWith("end of ")) && keep(line.split(", ")[0], line),
      );
  }, [data, filter, hideEnds]);

  return (
    <Section
      id="screen-reader"
      title="Screen reader view"
      description="What a screen reader would announce on a page, top to bottom, so you can hear the page the way a blind visitor would. Read it for things a scan can’t judge: does the order make sense, do links and buttons say what they do, do images describe what matters?"
    >
      {pages.length === 0 ? (
        <Empty>No screen reader view in this scan. Scans from now on include one for every page.</Empty>
      ) : (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="grid min-w-0 flex-1 gap-1.5">
              <label htmlFor="sr-page" className="text-xs text-muted-foreground">
                Page
              </label>
              <NativeSelect
                id="sr-page"
                className="w-full min-w-0 sm:min-w-72"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              >
                {pages.map((p) => (
                  <option key={p.url} value={p.url}>
                    {trimUrl(p.url, 90)}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <div className="grid gap-1.5">
              <label htmlFor="sr-device" className="text-xs text-muted-foreground">
                Viewport
              </label>
              <NativeSelect id="sr-device" className="w-32" value={dev} onChange={(e) => setDevice(e.target.value)}>
                {devices.map((d) => (
                  <option key={d} value={d}>
                    {d === "desktop" ? "Desktop" : "Mobile"}
                  </option>
                ))}
              </NativeSelect>
            </div>
            <Button variant="outline" asChild>
              <a href={`${query}&format=txt`}>Download as text</a>
            </Button>
            {state === "loading" && (
              <span className="flex items-center gap-2 self-center text-sm text-muted-foreground">
                <Loader2 className="size-4 animate-spin" aria-hidden /> Reading…
              </span>
            )}
          </div>

          <div aria-live="polite" className="sr-only">
            {state === "loading" ? "Loading the screen reader view." : data ? `Loaded ${data.lines.length} lines.` : ""}
          </div>
          {state === "failed" && (
            <p className="text-sm text-poor">
              Couldn’t load the screen reader view for that page. Try again, or pick another page.
            </p>
          )}

          {data && (
            <>
              <div className="flex flex-wrap gap-1.5 text-sm">
                <Tag>{data.summary.counts.headings} headings</Tag>
                <Tag>{data.summary.landmarks.length} landmarks</Tag>
                <Tag>{data.summary.counts.links} links</Tag>
                <Tag>{data.summary.counts.buttons} buttons</Tag>
                <Tag>{data.summary.counts.fields} form fields</Tag>
                <Tag>{data.summary.counts.images} images</Tag>
              </div>
              {data.summary.notes.length > 0 && (
                <div className="rounded-lg border p-3">
                  <h3 className="flex items-center gap-1.5 text-sm font-medium">
                    <AlertTriangle className="size-4 text-ni" aria-hidden />
                    Worth a look
                  </h3>
                  <ul className="mt-2 grid list-disc gap-1 pl-5 text-sm">
                    {data.summary.notes.map((n) => (
                      <li key={n}>{n}</li>
                    ))}
                  </ul>
                </div>
              )}

              <div className="grid gap-4 lg:grid-cols-[minmax(0,18rem)_1fr]">
                <div className="grid content-start gap-2">
                  <h3 className="text-sm font-medium">Headings outline</h3>
                  {data.summary.headings.length === 0 ? (
                    <p className="text-sm text-muted-foreground">No headings.</p>
                  ) : (
                    <ul className="grid gap-1 text-sm">
                      {data.summary.headings.map((h, n) => (
                        <li
                          key={n}
                          style={{ paddingLeft: `${(Math.min(h.level, 6) - 1) * 0.75}rem` }}
                          className="break-words"
                        >
                          <span className="mr-1.5 font-mono text-xs text-muted-foreground">H{h.level}</span>
                          {h.text || <span className="text-poor">(no text)</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="grid min-w-0 content-start gap-2">
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="grid gap-1.5">
                      <label htmlFor="sr-filter" className="text-xs text-muted-foreground">
                        Show
                      </label>
                      <NativeSelect
                        id="sr-filter"
                        className="w-60 max-w-full"
                        value={filter}
                        onChange={(e) => setFilter(e.target.value)}
                      >
                        {Object.entries(READOUT_FILTERS).map(([k, f]) => (
                          <option key={k} value={k}>
                            {f.label}
                          </option>
                        ))}
                      </NativeSelect>
                    </div>
                    {filter === "all" && (
                      <CheckField id="sr-hide-ends" checked={hideEnds} onChange={setHideEnds}>
                        Hide “end of …” lines
                      </CheckField>
                    )}
                  </div>
                  <div
                    role="region"
                    aria-label="Screen reader announcements"
                    tabIndex={0}
                    className="max-h-[28rem] overflow-auto rounded-lg border bg-muted/30 p-3 outline-none focus-visible:ring-2 focus-visible:ring-ring"
                  >
                    {shown.length === 0 ? (
                      <p className="text-sm text-muted-foreground">Nothing of that kind on this page.</p>
                    ) : (
                      <ol className="grid gap-0.5 font-mono text-xs">
                        {shown.map(({ line, n }) => {
                          const role = line.split(", ")[0];
                          return (
                            <li
                              key={n}
                              className={cn(
                                "flex gap-3",
                                line.startsWith("end of ") && "text-muted-foreground",
                                (role === "heading" || LANDMARK_ROLES.has(role)) &&
                                  !line.startsWith("end of ") &&
                                  "font-semibold",
                                unnamed(line) && "text-poor",
                              )}
                            >
                              <span className="w-10 shrink-0 text-right text-muted-foreground tabular-nums" aria-hidden>
                                {n + 1}
                              </span>
                              <span className="min-w-0 break-words">
                                {line}
                                {unnamed(line) && <span className="sr-only"> (no name)</span>}
                              </span>
                            </li>
                          );
                        })}
                      </ol>
                    )}
                  </div>
                </div>
              </div>
            </>
          )}
          <Hint>
            From Guidepup’s Virtual Screen Reader, which reads the page’s roles, names and states the way VoiceOver and
            NVDA announce them. Real screen readers word things a little differently and differ from each other, so
            treat this as a close guide and still try VoiceOver (Mac and iPhone) or NVDA (Windows) on key journeys. Red
            lines are read out with no name.
          </Hint>
        </div>
      )}
    </Section>
  );
}

function Fixed({ rows }: { rows: Report["fixed"] }) {
  return (
    <Section title="Fixed since the last scan" description="Failures the previous scan found that this one didn’t.">
      {rows.length === 0 ? (
        <Empty>Nothing from the last scan has gone yet.</Empty>
      ) : (
        <ul className="grid gap-1.5 text-sm">
          {rows.map((r) => (
            <li key={r.fingerprint} className="flex flex-wrap items-center gap-2">
              <span className="text-good" aria-hidden>
                ●
              </span>
              <span>{r.help}</span>
              <Code className="text-xs">{trimUrl(r.selector, 60)}</Code>
              <span className="text-muted-foreground">
                {r.criteria.join(", ")} · was on {r.pages} {r.pages === 1 ? "page" : "pages"}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function PagesScanned({ rows }: { rows: Report["pageRows"] }) {
  const [open, setOpen] = useState(false);
  const errors = rows.filter((r) => r.error).length;
  const unfinished = rows.filter((r) => !r.error && r.unfinished?.length).length;
  return (
    <Section
      title="Pages scanned"
      description={`${rows.length} page scans${errors ? `, ${errors} of which couldn’t load the page` : ""}${unfinished ? `${errors ? ";" : ","} on ${unfinished} some checks didn’t finish, so their rules have no result there` : ""}.`}
      action={
        <Button variant="outline" size="sm" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide pages" : "Show pages"}
        </Button>
      }
    >
      {open && (
        <div className="overflow-x-auto">
          <Table>
            <caption className="sr-only">Each page and viewport scanned</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Page</TableHead>
                <TableHead>Type</TableHead>
                <TableHead>Viewport</TableHead>
                <TableHead className="text-right">Failing rules</TableHead>
                <TableHead className="text-right">To check</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.url}-${r.device}`}>
                  <TableCell className="whitespace-normal">
                    <a href={r.url} target="_blank" rel="noreferrer" className="break-all text-primary hover:underline">
                      {trimUrl(r.path || r.url, 70)}
                    </a>
                    {r.error && <div className="text-xs text-poor">{r.error}</div>}
                    {!r.error && r.unfinished?.length > 0 && (
                      <div className="text-xs text-muted-foreground">
                        {r.unfinished.length} of {r.checks} checks didn’t finish: {r.unfinished.join(", ")}
                      </div>
                    )}
                    {!r.error && Boolean(r.retried) && (
                      <div className="text-xs text-muted-foreground">
                        Scanned twice
                        {r.changed?.length
                          ? `; ${r.changed.length === 1 ? "1 rule" : `${r.changed.length} rules`} failed on one run only, so ${r.changed.length === 1 ? "it’s" : "they’re"} to check by hand`
                          : ""}
                      </div>
                    )}
                  </TableCell>
                  <TableCell>{r.page_type}</TableCell>
                  <TableCell>{r.device}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.error ? "" : r.violations}</TableCell>
                  <TableCell className="text-right tabular-nums">{r.error ? "" : r.incomplete}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </Section>
  );
}

function History({ history, scans, report, targets, target }: Props & { report: Report }) {
  if (scans.length < 2) return null;
  const label = targets.find((t) => t.key === target)?.label ?? target;
  const byId = new Map(history.map((h) => [h.id, h]));
  return (
    <Section title="Earlier scans" description={`Grades at ${label}, your target. Open one to see its report.`}>
      <div className="overflow-x-auto">
        <Table>
          <caption className="sr-only">Earlier accessibility scans</caption>
          <TableHeader>
            <TableRow>
              <TableHead>Scan</TableHead>
              <TableHead>Result</TableHead>
              <TableHead className="text-right">Pages</TableHead>
              <TableHead className="text-right">Grade</TableHead>
              <TableHead className="text-right">Failing criteria</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {scans.map((s) => {
              const h = byId.get(s.id);
              return (
                <TableRow
                  key={s.id}
                  aria-current={s.id === report.id ? "true" : undefined}
                  className={s.id === report.id ? "bg-muted/50" : undefined}
                >
                  <TableCell>
                    <AppLink href={s.href} className="text-primary hover:underline">
                      {s.at}
                    </AppLink>
                    {s.id === report.id && <span className="ml-2 text-xs text-muted-foreground">(shown)</span>}
                  </TableCell>
                  <TableCell>
                    <StatusPill status={s.status} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{s.pages ?? ""}</TableCell>
                  <TableCell className="text-right">
                    {h ? (
                      <>
                        <GradeLetter grade={h.grade} />{" "}
                        <span className="text-xs text-muted-foreground tabular-nums">{h.score}</span>
                      </>
                    ) : (
                      ""
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{h?.failing ?? ""}</TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}

function Setup(props: Props) {
  const { setup, urls } = props;
  return (
    <>
      {urls.import && <ImportForm setup={setup} url={urls.import} clearUrl={urls.clear} previewUrl={urls.preview} />}
      {urls.settings && <Settings {...props} url={urls.settings} />}
    </>
  );
}

function ImportForm({
  setup,
  url,
  clearUrl,
  previewUrl,
}: {
  setup: Props["setup"];
  url: string;
  clearUrl: string | null;
  previewUrl: string | null;
}) {
  const [how, setHow] = useState<"sitemap" | "file" | "text">("sitemap");
  const form = useForm<{ sitemap_url: string; file: File | null; text: string; mode: "replace" | "add" }>({
    sitemap_url: `${setup.origin.replace(/\/$/, "")}/sitemap.xml`,
    file: null,
    text: "",
    mode: "replace",
  });
  const [preview, setPreview] = useState<{ pages: number; types: number; bySource: Record<string, number> } | null>(
    null,
  );
  const loadPreview = async () => {
    if (!previewUrl) return;
    const res = await fetch(previewUrl, { headers: { Accept: "application/json" }, credentials: "same-origin" });
    if (res.ok) setPreview(await res.json());
  };

  return (
    <Section
      id="pages-to-scan"
      title="Pages to scan"
      description={
        <>
          Scans always include your lab test pages and the busiest pages from real traffic. Add more from a sitemap, a
          CSV (a column named url, or the first web address on each row) or a plain list. Only pages on{" "}
          {setup.origin.replace(/^https?:\/\//, "")} or a staging host are kept, up to {setup.maxUrls.toLocaleString()}.
        </>
      }
    >
      <div className="grid gap-4">
        <p className="text-sm">
          {setup.urls === 0
            ? "No imported pages."
            : setup.urls === 1
              ? "1 imported page."
              : `${setup.urls.toLocaleString()} imported pages.`}{" "}
          {previewUrl && (
            <Button variant="link" size="sm" className="h-auto p-0" onClick={loadPreview}>
              How many pages will the next scan cover?
            </Button>
          )}
        </p>
        {preview && (
          <p className="text-sm text-muted-foreground" role="status">
            Next scan: {preview.pages} pages across {preview.types} page types (
            {Object.entries(preview.bySource)
              .map(([k, v]) => `${v} from ${k === "lab" ? "lab tests" : k === "traffic" ? "traffic" : "imports"}`)
              .join(", ")}
            ), each at desktop and mobile. Large lists are sampled per page type: see Settings.
          </p>
        )}
        {setup.urlSample.length > 0 && (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted-foreground">
              First {setup.urlSample.length} imported pages
            </summary>
            <ul className="mt-2 grid gap-0.5 font-mono text-xs">
              {setup.urlSample.map((u) => (
                <li key={u} className="break-all">
                  {u}
                </li>
              ))}
            </ul>
          </details>
        )}
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            form.transform((d) => ({
              mode: d.mode,
              ...(how === "sitemap"
                ? { sitemap_url: d.sitemap_url }
                : how === "file"
                  ? { file: d.file }
                  : { text: d.text }),
            }));
            form.post(url, {
              preserveScroll: true,
              forceFormData: how === "file",
              onSuccess: () => form.reset("file", "text"),
            });
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">Import from</legend>
            <div className="flex flex-wrap gap-4 text-sm">
              {(
                [
                  ["sitemap", "Sitemap address"],
                  ["file", "File (XML, CSV or text)"],
                  ["text", "Paste a list"],
                ] as const
              ).map(([k, label]) => (
                <label key={k} className="flex items-center gap-2">
                  <input
                    type="radio"
                    name="how"
                    value={k}
                    checked={how === k}
                    onChange={() => setHow(k)}
                    className="accent-primary"
                  />
                  {label}
                </label>
              ))}
            </div>
          </fieldset>
          {how === "sitemap" && (
            <Field
              label="Sitemap address"
              htmlFor="imp-sitemap"
              error={form.errors.sitemap_url}
              hint="A sitemap index is followed, up to 25 sitemaps."
            >
              <Input
                id="imp-sitemap"
                type="url"
                value={form.data.sitemap_url}
                onChange={(e) => form.setData("sitemap_url", e.target.value)}
              />
            </Field>
          )}
          {how === "file" && (
            <Field
              label="File"
              htmlFor="imp-file"
              error={form.errors.file}
              hint="sitemap.xml (or .xml.gz), a .csv export from a crawler, or a .txt with one address per line. Up to 20 MB."
            >
              <Input
                id="imp-file"
                type="file"
                accept=".xml,.gz,.csv,.txt,text/xml,text/csv,text/plain"
                onChange={(e) => form.setData("file", e.target.files?.[0] ?? null)}
              />
            </Field>
          )}
          {how === "text" && (
            <Field
              label="Web addresses"
              htmlFor="imp-text"
              error={form.errors.text}
              hint="One per line. Pasted CSV works too."
            >
              <Textarea
                id="imp-text"
                rows={6}
                value={form.data.text}
                placeholder={`${setup.origin}/\n${setup.origin}/about`}
                onChange={(e) => form.setData("text", e.target.value)}
              />
            </Field>
          )}
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="sr-only">Replace or add</legend>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                checked={form.data.mode === "replace"}
                onChange={() => form.setData("mode", "replace")}
                className="accent-primary"
              />
              Replace the imported pages
            </label>
            <label className="flex items-center gap-2">
              <input
                type="radio"
                name="mode"
                checked={form.data.mode === "add"}
                onChange={() => form.setData("mode", "add")}
                className="accent-primary"
              />
              Add to them
            </label>
          </fieldset>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={form.processing}>
              {form.processing ? "Importing…" : "Import pages"}
            </Button>
            {clearUrl && setup.urls > 0 && (
              <ConfirmAction
                url={clearUrl}
                method="delete"
                title="Remove imported pages?"
                description="Scans will go back to lab test pages and pages from real traffic."
                confirm="Remove"
              >
                Remove imported pages
              </ConfirmAction>
            )}
          </div>
        </form>
      </div>
    </Section>
  );
}

/** The laws that usually apply, by where you are and who you are: a starting point, not legal advice. */
const SUGGEST: Record<string, Record<string, string[]>> = {
  uk: { business: ["equality-act"], public: ["psbar", "equality-act"] },
  eu: { business: ["eaa"], public: ["wad"] },
  us: { business: ["ada-title-iii"], public: ["ada-title-ii", "section-508"] },
  ca: { business: ["aca", "aoda"], public: ["aca", "aoda"] },
  other: { business: [], public: [] },
};

function LawSuggester({ onPick }: { onPick: (ids: string[]) => void }) {
  const [region, setRegion] = useState("uk");
  const [sector, setSector] = useState("business");
  const [done, setDone] = useState("");
  return (
    <div className="grid gap-2 rounded-md border border-dashed p-3">
      <p className="text-sm">Not sure which? Pick where you are and who you are, and we’ll tick the usual ones.</p>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Where" htmlFor="law-region">
          <NativeSelect id="law-region" value={region} onChange={(e) => setRegion(e.target.value)}>
            <option value="uk">United Kingdom</option>
            <option value="eu">European Union</option>
            <option value="us">United States</option>
            <option value="ca">Canada (Ontario)</option>
            <option value="other">Somewhere else</option>
          </NativeSelect>
        </Field>
        <Field label="Who" htmlFor="law-sector">
          <NativeSelect id="law-sector" value={sector} onChange={(e) => setSector(e.target.value)}>
            <option value="business">A business</option>
            <option value="public">A public sector body</option>
          </NativeSelect>
        </Field>
        <Button
          type="button"
          variant="outline"
          onClick={() => {
            const ids = ["wcag22aa", ...SUGGEST[region][sector]];
            onPick(ids);
            setDone(`Ticked ${ids.length} ${ids.length === 1 ? "law" : "laws"}. Save to keep them.`);
          }}
        >
          Tick the usual laws
        </Button>
      </div>
      <p className="text-xs text-muted-foreground" role="status">
        {done ||
          "Selling into another country can bring its laws in too (the EAA covers anyone selling to EU consumers). Guidance, not legal advice."}
      </p>
    </div>
  );
}

function Settings({ target, targets, siteLaws, allLaws, setup, url }: Props & { url: string }) {
  const form = useForm({
    target,
    laws: siteLaws,
    sample: setup.sample,
    weekly: setup.weekly,
    shared: setup.shared,
    interact: setup.interact,
    flashes: setup.flashes,
    on_release: setup.onRelease,
    github_repo: setup.githubRepo ?? "",
  });
  const toggleLaw = (id: string, on: boolean) =>
    form.setData("laws", on ? [...form.data.laws, id] : form.data.laws.filter((l) => l !== id));
  return (
    <Section
      title="Accessibility settings"
      description="What the headline grade is measured against, which laws to show, and how many pages each scan covers."
    >
      <form
        className="grid gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(url, { preserveScroll: true });
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Your target"
            htmlFor="set-target"
            error={form.errors.target}
            hint="The WCAG version and level your developers are working to. The other grades are still shown."
          >
            <NativeSelect
              id="set-target"
              value={form.data.target}
              onChange={(e) => form.setData("target", e.target.value)}
            >
              {targets.map((t) => (
                <option key={t.key} value={t.key}>
                  {t.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label="Pages per page type"
            htmlFor="set-sample"
            error={form.errors.sample}
            hint={`Pages of one type usually share a template and the same problems, so a few of each covers most of it. Lab test pages are always included. At most ${setup.maxPages} pages a scan.`}
          >
            <NativeSelect
              id="set-sample"
              value={form.data.sample}
              onChange={(e) => form.setData("sample", Number(e.target.value))}
            >
              {setup.sampleChoices.map((n) => (
                <option key={n} value={n}>
                  {n === 0 ? `All (up to ${setup.maxPages})` : n}
                </option>
              ))}
            </NativeSelect>
          </Field>
        </div>
        <fieldset className="grid gap-2">
          <legend className="mb-1 flex items-center gap-1 text-sm font-medium">
            Laws to check against
            <InfoTip label="About laws">
              Leave all unticked to grade against WCAG 2.2 AA only. The rules come from each law’s published standard;
              dates marked “to be confirmed” may change.
            </InfoTip>
          </legend>
          <LawSuggester onPick={(ids) => form.setData("laws", ids)} />
          <div className="grid gap-2 sm:grid-cols-2">
            {allLaws.map((l) => (
              <CheckField
                key={l.id}
                id={`law-${l.id}`}
                checked={form.data.laws.includes(l.id)}
                onChange={(v) => toggleLaw(l.id, v)}
              >
                {l.name} <span className="text-muted-foreground">({l.jurisdiction})</span>
              </CheckField>
            ))}
          </div>
          {form.errors.laws && (
            <p role="alert" className="text-xs text-destructive">
              {form.errors.laws}
            </p>
          )}
        </fieldset>
        <Field
          label="GitHub repository (optional)"
          htmlFor="set-github"
          error={form.errors.github_repo}
          hint="As owner/name. Adds “Create GitHub issue” to each issue: it opens a filled-in issue on GitHub for you to check and submit. PerfWatch doesn’t send anything itself."
        >
          <Input
            id="set-github"
            className="sm:max-w-sm"
            value={form.data.github_repo}
            placeholder="acme/shop"
            onChange={(e) => form.setData("github_repo", e.target.value)}
          />
        </Field>
        <CheckField
          id="set-weekly"
          checked={form.data.weekly}
          onChange={(v) => form.setData("weekly", v)}
          hint="Scans run after lab tests, so they don’t hold them up."
        >
          Scan every week
        </CheckField>
        <CheckField
          id="set-on-release"
          checked={form.data.on_release}
          onChange={(v) => form.setData("on_release", v)}
          hint="When a release is marked through the deploy API, a scan starts, and the release’s page shows the problems it brought in and the ones it fixed, against the scan before it."
        >
          Scan after each release
        </CheckField>
        <CheckField
          id="set-interact"
          checked={form.data.interact}
          onChange={(v) => form.setData("interact", v)}
          hint="Changes sort-by and filter controls to see whether they reload the page or submit by themselves. Every request they start is blocked, nothing is typed in, and buttons like add to basket or buy are never pressed."
        >
          Let the scan try forms and filters. Nothing is sent.
        </CheckField>
        <CheckField
          id="set-flashes"
          checked={form.data.flashes}
          onChange={(v) => form.setData("flashes", v)}
          hint="Records five seconds of each page where something moves or there’s video, and looks for flashing (WCAG 2.3.1 and 2.3.2). Adds about 6 seconds to those pages."
        >
          Look for flashing content
        </CheckField>
        <CheckField
          id="set-shared"
          checked={form.data.shared}
          onChange={(v) => form.setData("shared", v)}
          hint="Off by default: grades can be misread as a legal verdict. When on, people with a share link can see this page, and the client report gets an accessibility page."
        >
          Show accessibility on share links and in the client report
        </CheckField>
        <div>
          <Button type="submit" disabled={form.processing}>
            Save accessibility settings
          </Button>
        </div>
      </form>
    </Section>
  );
}
