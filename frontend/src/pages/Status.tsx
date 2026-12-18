import { router, usePage } from "@inertiajs/react";
import { RefreshCw } from "lucide-react";
import { AppLink } from "@/components/app-link";
import { ErrorBox } from "@/components/flash";
import { LEVEL_WORD, LevelMark } from "@/components/health";
import { PostButton, Section } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { PlainShell } from "@/layouts/PlainShell";
import type { HealthLevel, SharedProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Check = {
  key: string;
  label: string;
  level: HealthLevel;
  summary: string;
  help: string | null;
  actions?: ("flush" | "clearLocks" | "testBeacon" | "testMail")[];
  link?: { label: string; href: string };
  spark?: { t: string; n: number }[];
};

type Props = {
  status: { level: HealthLevel; checks: Check[]; checkedAt: string };
  urls: { flush: string; clearLocks: string; testBeacon: string; testMail: string };
  noisy: { rule: string; marked: number; found: number }[];
  a11yTimings: {
    pages: { device: string; tier: string; pages: number; p50: number; p90: number; errors: number }[];
    steps: { device: string; step: string; runs: number; avg: number; p90: number; timedOut: number }[];
  };
};

const HEADLINE: Record<HealthLevel, string> = {
  ok: "Everything is working",
  warn: "Working, but something needs a look",
  down: "PerfWatch isn’t collecting everything",
  off: "Everything is working",
};

const ACTION_LABEL = {
  flush: "Flush now",
  clearLocks: "Clear stuck locks",
  testBeacon: "Send a test page view",
  testMail: "Send a test email",
};

export default function Status({ status, urls, noisy, a11yTimings }: Props) {
  const { errors } = usePage<SharedProps>().props;
  const groups: { title: string; keys: (k: string) => boolean }[] = [
    { title: "Collecting data", keys: (k) => ["ingest", "worker"].includes(k) || k.startsWith("job-") },
    { title: "Services", keys: (k) => ["redis", "clickhouse", "database", "disk"].includes(k) },
    { title: "Backups and email", keys: (k) => ["backup", "mail"].includes(k) },
  ];

  return (
    <PlainShell
      section="status"
      title="System status"
      intro="Whether PerfWatch is still collecting data, with buttons for the usual fixes. Admins get an email (and the Slack or Teams channel a message, if one is set up) when something here goes down, and again when it recovers."
    >
      <ErrorBox errors={[errors.status, errors.mail]} />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card px-4 py-3">
        <div className="flex items-center gap-3">
          <LevelMark level={status.level} className="text-2xl" />
          <div>
            <div className="font-semibold">{HEADLINE[status.level]}</div>
            <div className="text-xs text-muted-foreground">Checked {status.checkedAt} UTC</div>
          </div>
        </div>
        <Button variant="outline" size="sm" onClick={() => router.reload()}>
          <RefreshCw />
          Check again
        </Button>
      </div>

      {groups.map((g) => {
        const rows = status.checks.filter((c) => g.keys(c.key));
        return (
          rows.length > 0 && (
            <Section key={g.title} title={g.title}>
              <ul className="divide-y">
                {rows.map((c) => (
                  <CheckRow key={c.key} c={c} urls={urls} />
                ))}
              </ul>
            </Section>
          )
        );
      })}

      {noisy.length > 0 && (
        <Section
          title="Accessibility checks people disagree with"
          description="Rules whose issues people most often mark “not a real problem”, across every site. A rule near the top may need a stricter check, or to become a hint."
        >
          <table className="w-full text-sm">
            <thead className="text-left text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="py-1.5 pr-3 font-medium">
                  Rule
                </th>
                <th scope="col" className="py-1.5 pr-3 text-right font-medium">
                  Marked not a problem
                </th>
                <th scope="col" className="py-1.5 text-right font-medium">
                  Failing in the latest scans
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {noisy.map((r) => (
                <tr key={r.rule}>
                  <td className="py-1.5 pr-3 font-mono text-xs">{r.rule}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{r.marked}</td>
                  <td className="py-1.5 text-right tabular-nums">{r.found}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Section>
      )}
      {a11yTimings.pages.length > 0 && <A11yTimings t={a11yTimings} />}
    </PlainShell>
  );
}

const TH = "py-1.5 pr-3 font-medium";
const TD = "py-1.5 pr-3 text-right tabular-nums";

/** Where accessibility scans spend their time over the last 7 days, to see which checks to speed up. */
function A11yTimings({ t }: { t: Props["a11yTimings"] }) {
  const devices = [...new Set(t.steps.map((s) => s.device))];
  return (
    <Section
      title="Accessibility scan times"
      description="The last 7 days, across every site. A page’s time covers opening it and every check; each check has 20 seconds before it’s skipped. Also: php artisan a11y:timings."
    >
      <table className="w-full text-sm">
        <caption className="sr-only">Time per page</caption>
        <thead className="text-left text-xs text-muted-foreground">
          <tr>
            <th scope="col" className={TH}>
              Device
            </th>
            <th scope="col" className={TH}>
              Checks
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Pages
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Median
            </th>
            <th scope="col" className={cn(TH, "text-right")}>
              Slowest 10%
            </th>
            <th scope="col" className="py-1.5 text-right font-medium">
              Errors
            </th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {t.pages.map((r) => (
            <tr key={r.device + r.tier}>
              <td className="py-1.5 pr-3 capitalize">{r.device}</td>
              <td className="py-1.5 pr-3 capitalize">{r.tier}</td>
              <td className={TD}>{r.pages}</td>
              <td className={TD}>{r.p50} s</td>
              <td className={TD}>{r.p90} s</td>
              <td className="py-1.5 text-right tabular-nums">{r.errors}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {devices.map((d) => (
        <table key={d} className="mt-4 w-full text-sm">
          <caption className="pb-1 text-left text-xs font-medium capitalize text-muted-foreground">
            {d} checks, slowest first
          </caption>
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th scope="col" className={TH}>
                Check
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Pages
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Average
              </th>
              <th scope="col" className={cn(TH, "text-right")}>
                Slowest 10%
              </th>
              <th scope="col" className="py-1.5 text-right font-medium">
                Ran out of time
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {t.steps
              .filter((s) => s.device === d)
              .map((r) => (
                <tr key={r.step}>
                  <td className="py-1.5 pr-3">{r.step}</td>
                  <td className={TD}>{r.runs}</td>
                  <td className={TD}>{r.avg} s</td>
                  <td className={TD}>{r.p90} s</td>
                  <td className={cn("py-1.5 text-right tabular-nums", r.timedOut > 0 && "text-poor")}>{r.timedOut}</td>
                </tr>
              ))}
          </tbody>
        </table>
      ))}
    </Section>
  );
}

function CheckRow({ c, urls }: { c: Check; urls: Props["urls"] }) {
  return (
    <li className="grid gap-2 py-3 first:pt-0 last:pb-0 md:grid-cols-[12rem_minmax(0,1fr)] md:items-start md:gap-x-4 xl:grid-cols-[13rem_minmax(0,1fr)_minmax(0,18rem)]">
      <div className="flex items-center gap-2 font-medium">
        <LevelMark level={c.level} />
        {c.label}
        <span className="sr-only">: {LEVEL_WORD[c.level]}</span>
      </div>
      <div className="min-w-0 text-sm">
        <div
          className={cn("break-words", c.level === "down" && "text-poor", c.level === "off" && "text-muted-foreground")}
        >
          {c.summary}
        </div>
        {c.help && <div className="mt-0.5 text-xs text-muted-foreground">{c.help}</div>}
        {c.spark && c.spark.length > 0 && <Spark data={c.spark} />}
      </div>
      {(c.actions?.length || c.link) && (
        <div className="flex flex-wrap gap-2 md:col-start-2 xl:col-start-3 xl:justify-end">
          {c.actions?.map((a) => (
            <PostButton key={a} url={urls[a]}>
              {ACTION_LABEL[a]}
            </PostButton>
          ))}
          {c.link && (
            <Button variant="ghost" size="sm" asChild>
              <AppLink href={c.link.href}>{c.link.label}</AppLink>
            </Button>
          )}
        </div>
      )}
    </li>
  );
}

/** Page views received per minute over the last hour: a flat line at zero is the thing to notice. */
function Spark({ data }: { data: { t: string; n: number }[] }) {
  const max = Math.max(1, ...data.map((d) => d.n));
  const total = data.reduce((s, d) => s + d.n, 0);
  const w = 4;
  const gap = 1;
  const h = 28;
  return (
    <div className="mt-2 flex items-end gap-2">
      <svg
        role="img"
        aria-label={`${total.toLocaleString()} page views received in the last hour`}
        width={data.length * (w + gap)}
        height={h}
        className="text-primary"
      >
        <line x1={0} x2={data.length * (w + gap)} y1={h - 0.5} y2={h - 0.5} className="stroke-border" />
        {data.map((d, i) => {
          const bh = d.n ? Math.max(2, (d.n / max) * (h - 2)) : 0;
          return (
            <rect key={d.t} x={i * (w + gap)} y={h - bh} width={w} height={bh} rx={1} fill="currentColor">
              <title>{`${d.t} UTC · ${d.n.toLocaleString()} page views`}</title>
            </rect>
          );
        })}
      </svg>
      <span className="text-xs text-muted-foreground tabular-nums">{total.toLocaleString()} in the last hour</span>
    </div>
  );
}
