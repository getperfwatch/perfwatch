import { ArrowLeft, ExternalLink } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { Empty, Hint, Section, Tag } from "@/components/kit";
import { AppLink } from "@/components/app-link";
import {
  BudgetChips,
  LAB_LABELS,
  ScoreBadge,
  type BudgetCheck,
  StatusPill,
  labValue,
  usePollWhile,
} from "@/components/lab-kit";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import type { ShellProps } from "@/lib/types";
import type { TaskRow } from "@/pages/Checks";
import { cn } from "@/lib/utils";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

type Compare = { staging: number | null; production: number | null; status: "ok" | "alert" | string | null };
type PageResult = {
  path: string;
  url: string;
  device: string;
  error: string;
  values: Record<string, number | null>;
  compare: Record<string, Compare>;
  budgets: BudgetCheck[];
  problems: string[];
  passed: boolean;
  href: string | null;
};

type GateIssue = {
  fingerprint: string;
  rule: string;
  help: string;
  help_url: string;
  criteria: string[];
  impact: string;
  pages: number;
  elements: number;
  path: string;
  devices: string[];
  selector: string;
  html: string;
};

type Gate =
  | { running: true; scanned: number; expected: number }
  | {
      running: false;
      summary: string;
      passed: boolean;
      compared: boolean;
      new: GateIssue[];
      new_count: number;
      fixed: { rule: string; help: string; impact: string }[];
      fixed_count: number;
      existing_count: number;
      errors: { path: string; device: string; side: string; error: string }[];
      scanned: number;
      expected: number;
    };

type Props = ShellProps & {
  check: TaskRow & { expected: number; paths: string[]; devices: string[] };
  pages: PageResult[];
  a11y: Gate | null;
  listUrl: string;
};

export default function Check(props: Props) {
  const { check, pages, listUrl } = props;
  const running = check.status === "running";
  usePollWhile(running);
  const failed = pages.filter((p) => !p.passed);

  return (
    <AppShell
      shell={props}
      title={check.name}
      intro={
        <>
          {check.spec.base} · {check.paths.length} page{check.paths.length === 1 ? "" : "s"} on{" "}
          {check.devices.join(" and ")} · started {check.at}
          {check.by && ` by ${check.by}`}
        </>
      }
      actions={
        <AppLink href={listUrl} className={buttonVariants({ variant: "outline", size: "sm" })}>
          <ArrowLeft /> All checks
        </AppLink>
      }
    >
      <Card className="flex flex-row flex-wrap items-center gap-4 px-6 py-5">
        <StatusPill status={check.status} verdict={check.verdict} className="px-3 py-1 text-sm" />
        <div className="text-lg font-semibold">
          {running ? `Testing… ${pages.length ? "" : "results arrive page by page"}` : check.summary}
        </div>
        {!running && failed.length > 0 && (
          <div className="text-sm text-muted-foreground">
            Fix these before releasing, or check whether production has changed too.
          </div>
        )}
      </Card>

      {running && pages.length === 0 && (
        <Section>
          <Empty>
            Queued with the lab worker. The first page usually finishes within two minutes; this page updates on its
            own.
          </Empty>
        </Section>
      )}

      {props.a11y && <GateCard g={props.a11y} />}

      {[...failed, ...pages.filter((p) => p.passed)].map((p) => (
        <PageCard key={`${p.path}|${p.device}`} p={p} />
      ))}

      <Hint>
        Production is the middle of its recent scheduled lab tests of the same page and device (last 14 days). A
        difference only fails when it’s past the lab alert rules, so normal run-to-run noise passes.
      </Hint>
    </AppShell>
  );
}

function PageCard({ p }: { p: PageResult }) {
  return (
    <Section
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("text-base", p.passed ? "text-good" : "text-poor")} aria-hidden>
            {p.passed ? "✓" : "✕"}
          </span>
          <span className="font-mono text-sm">{p.path}</span>
          <Tag>{p.device}</Tag>
        </span>
      }
      action={
        p.href && (
          <AppLink href={p.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
            Timeline and requests <ExternalLink />
          </AppLink>
        )
      }
    >
      {p.problems.length > 0 && (
        <ul className="mb-4 grid gap-1 text-sm">
          {p.problems.map((x, i) => (
            <li key={i} className="flex gap-2 text-poor">
              <span aria-hidden>▲</span> {x}
            </li>
          ))}
        </ul>
      )}
      {!p.error && (
        <div className="grid gap-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            {(["score", "lcp", "tbt"] as const).map((m) => {
              const c = p.compare[m];
              return (
                <div key={m} className="rounded-lg border p-3">
                  <div className="text-xs text-muted-foreground">{LAB_LABELS[m]}</div>
                  <div className={cn("text-2xl font-semibold tabular-nums", c?.status === "alert" && "text-poor")}>
                    {m === "score" ? <ScoreBadge v={p.values.score} /> : labValue(m, p.values[m])}
                  </div>
                  <div className="text-xs text-muted-foreground tabular-nums">
                    {c?.production != null
                      ? `Production ${labValue(m, c.production)}`
                      : "No production tests to compare"}
                  </div>
                </div>
              );
            })}
            <div className="rounded-lg border p-3">
              <div className="text-xs text-muted-foreground">Page weight</div>
              <div className="text-2xl font-semibold tabular-nums">{labValue("page_bytes", p.values.page_bytes)}</div>
              <div className="text-xs text-muted-foreground tabular-nums">
                {labValue("requests", p.values.requests)} requests · CLS {labValue("cls", p.values.cls)}
              </div>
            </div>
          </div>
          <BudgetChips checks={p.budgets} />
        </div>
      )}
    </Section>
  );
}

function GateCard({ g }: { g: Gate }) {
  if (g.running) {
    return (
      <Section
        title="Accessibility"
        description="Scanning the same pages on staging and production, after any lab tests already waiting."
      >
        <p className="text-sm text-muted-foreground tabular-nums">
          {g.scanned} of {g.expected} page scans done.
        </p>
      </Section>
    );
  }
  const stagingErrors = g.errors.filter((e) => e.side === "staging");
  return (
    <Section
      title={
        <span className="flex flex-wrap items-center gap-2">
          <span className={cn("text-base", g.passed ? "text-good" : "text-poor")} aria-hidden>
            {g.passed ? "✓" : "✕"}
          </span>
          Accessibility
        </span>
      }
      description={g.summary + "."}
    >
      {g.new.length > 0 && (
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>New on staging</TableHead>
                <TableHead>Impact</TableHead>
                <TableHead>WCAG</TableHead>
                <TableHead>Example</TableHead>
                <TableHead className="text-right">Elements</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {g.new.map((i) => (
                <TableRow key={i.fingerprint}>
                  <TableCell className="max-w-80 whitespace-normal">
                    {/^https:\/\//.test(i.help_url) ? (
                      <a
                        href={i.help_url}
                        target="_blank"
                        rel="noreferrer"
                        className="font-medium underline-offset-2 hover:underline"
                      >
                        {i.help}
                      </a>
                    ) : (
                      <span className="font-medium">{i.help}</span>
                    )}
                    <div className="font-mono text-xs text-muted-foreground">{i.rule}</div>
                  </TableCell>
                  <TableCell>
                    <Tag className="capitalize">{i.impact}</Tag>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{i.criteria.join(", ")}</TableCell>
                  <TableCell className="max-w-96 whitespace-normal">
                    <div className="font-mono text-xs">{i.path}</div>
                    <code className="block truncate font-mono text-xs text-muted-foreground" title={i.html}>
                      {i.selector}
                    </code>
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{i.elements}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
      {g.new_count > g.new.length && <Hint className="mt-2">And {g.new_count - g.new.length} more.</Hint>}
      {stagingErrors.length > 0 && (
        <ul className="mt-3 grid gap-1 text-sm">
          {stagingErrors.map((e, k) => (
            <li key={k} className="flex gap-2 text-poor">
              <span aria-hidden>▲</span> {e.path} ({e.device}): the scan failed. {e.error}
            </li>
          ))}
        </ul>
      )}
      {g.fixed.length > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          Fixed on staging: {g.fixed.map((f) => f.help).join("; ")}
          {g.fixed_count > g.fixed.length && ` and ${g.fixed_count - g.fixed.length} more`}.
        </p>
      )}
      <Hint className="mt-3">
        Only serious or critical failures that production doesn’t have fail the check, so problems already live don’t
        block a release. Automated checks find only some problems; this is guidance, not legal advice.
      </Hint>
    </Section>
  );
}
