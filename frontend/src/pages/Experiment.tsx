import { ArrowLeft, ExternalLink, RotateCcw } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { Code, Empty, Hint, Section } from "@/components/kit";
import { AppLink } from "@/components/app-link";
import { LAB_LABELS, StatusPill, higherIsBetter, labDiff, labValue, usePollWhile } from "@/components/lab-kit";
import { buttonVariants } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ShellProps } from "@/lib/types";
import type { TaskRow } from "@/pages/Checks";
import { cn } from "@/lib/utils";

type Change = { before: number | null; after: number | null; diff: number | null; change: number | null };
type Side = { href: string | null; error: string; lcp_element: string } | null;

type Props = ShellProps & {
  experiment: TaskRow & { block: string[]; html: { head?: string; replace?: { find: string; replace: string }[] } };
  changes: Record<string, Change> | null;
  before: Side;
  after: Side;
  listUrl: string;
  againUrl: string;
};

/** Differences smaller than these are run-to-run noise. */
const NOISE: Record<string, number> = {
  score: 3,
  lcp: 100,
  fcp: 100,
  tbt: 50,
  cls: 0.01,
  speed_index: 150,
  page_bytes: 5 * 1024,
  requests: 1,
};

function verdict(m: string, c: Change): "better" | "worse" | "same" {
  if (
    c.diff === null ||
    Math.abs(c.diff) < (NOISE[m] ?? 0) ||
    (c.change !== null && Math.abs(c.change) < 0.03 && m !== "score")
  )
    return "same";
  const good = higherIsBetter(m) ? c.diff > 0 : c.diff < 0;
  return good ? "better" : "worse";
}

export default function Experiment(props: Props) {
  const { experiment: x, changes, before, after } = props;
  const running = x.status === "running";
  usePollWhile(running);
  const lcp = changes?.lcp;

  return (
    <AppShell
      shell={props}
      title={x.name}
      intro={
        <>
          {x.spec.url} · {x.spec.device} · started {x.at}
          {x.by && ` by ${x.by}`}
        </>
      }
      actions={
        <div className="flex gap-2">
          <AppLink href={props.againUrl} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <RotateCcw /> Try another change
          </AppLink>
          <AppLink href={props.listUrl} className={buttonVariants({ variant: "outline", size: "sm" })}>
            <ArrowLeft /> All experiments
          </AppLink>
        </div>
      }
    >
      {running ? (
        <Section>
          <Empty>
            <StatusPill status="running" className="mr-2" /> Testing both versions, taking turns. This page updates on
            its own.
          </Empty>
        </Section>
      ) : !changes || (before?.error && after?.error) ? (
        <Section>
          <Empty>No result: {before?.error || after?.error || "the tests didn’t finish."}</Empty>
        </Section>
      ) : (
        <>
          {lcp && lcp.diff !== null && (
            <Card className="grid gap-1 px-6 py-5">
              <div className="text-sm text-muted-foreground">With this change, LCP would be</div>
              <div
                className={cn(
                  "text-3xl font-semibold tabular-nums",
                  { better: "text-good", worse: "text-poor", same: "" }[verdict("lcp", lcp)],
                )}
              >
                {verdict("lcp", lcp) === "same"
                  ? "about the same"
                  : `${labValue("lcp", Math.abs(lcp.diff))} ${lcp.diff < 0 ? "faster" : "slower"}`}
                <span className="ml-3 text-base font-normal text-muted-foreground">
                  {labValue("lcp", lcp.before)} → {labValue("lcp", lcp.after)}
                </span>
              </div>
            </Card>
          )}
          <Section title="Before and after" description="The middle of three runs of each.">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Metric</TableHead>
                    <TableHead className="text-right">As it is</TableHead>
                    <TableHead className="text-right">With the change</TableHead>
                    <TableHead className="text-right">Difference</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {Object.entries(changes).map(([m, c]) => {
                    const v = verdict(m, c);
                    return (
                      <TableRow key={m}>
                        <TableCell className="font-medium">{LAB_LABELS[m] ?? m}</TableCell>
                        <TableCell className="text-right tabular-nums">{labValue(m, c.before)}</TableCell>
                        <TableCell className="text-right tabular-nums">{labValue(m, c.after)}</TableCell>
                        <TableCell
                          className={cn(
                            "text-right tabular-nums",
                            v === "better" && "text-good",
                            v === "worse" && "text-poor",
                            v === "same" && "text-muted-foreground",
                          )}
                        >
                          {labDiff(m, c.diff)}
                          {c.change !== null && m !== "score" && v !== "same" && (
                            <span className="ml-1 text-xs">({Math.round(c.change * 100)}%)</span>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              {before?.href && (
                <AppLink href={before.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Timeline as it is <ExternalLink />
                </AppLink>
              )}
              {after?.href && (
                <AppLink href={after.href} className={buttonVariants({ variant: "outline", size: "sm" })}>
                  Timeline with the change <ExternalLink />
                </AppLink>
              )}
            </div>
            {before?.lcp_element && after?.lcp_element && before.lcp_element !== after.lcp_element && (
              <Hint className="mt-3">
                The LCP element changed: it was {before.lcp_element.slice(0, 120)}, now{" "}
                {after.lcp_element.slice(0, 120)}.
              </Hint>
            )}
          </Section>
        </>
      )}

      <Section title="The change">
        <div className="grid gap-3 text-sm">
          {x.block.length > 0 && (
            <div>
              <div className="mb-1 font-medium">Blocked</div>
              <div className="flex flex-wrap gap-1">
                {x.block.map((b) => (
                  <Code key={b}>{b}</Code>
                ))}
              </div>
            </div>
          )}
          {x.html.head && (
            <div>
              <div className="mb-1 font-medium">Added to &lt;head&gt;</div>
              <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
                {x.html.head}
              </pre>
            </div>
          )}
          {(x.html.replace ?? []).map((r, i) => (
            <div key={i}>
              <div className="mb-1 font-medium">Replaced</div>
              <pre className="overflow-x-auto rounded-md bg-muted p-2 font-mono text-xs whitespace-pre-wrap">
                {r.find}
                {"\n→ "}
                {r.replace || "(removed)"}
              </pre>
            </div>
          ))}
        </div>
      </Section>
    </AppShell>
  );
}
