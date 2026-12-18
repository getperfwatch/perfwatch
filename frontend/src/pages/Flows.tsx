import { useState } from "react";
import { useForm } from "@inertiajs/react";
import { ArrowDown, ArrowUp, ExternalLink, Plus, Trash2 } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import {
  CheckField,
  ConfirmAction,
  Empty,
  Field,
  Hint,
  NativeSelect,
  PostButton,
  Section,
  Tag,
} from "@/components/kit";
import { AppLink } from "@/components/app-link";
import { ScoreBadge, labValue } from "@/components/lab-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { rating } from "@/lib/fmt";
import { TEXT } from "@/components/rating";
import type { ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Step = { action: string; name?: string; url?: string; selector?: string; text?: string; navigates?: boolean };
type StepResult = {
  step: number;
  step_name: string;
  step_kind: string;
  url: string;
  score: number | null;
  lcp: number | null;
  cls: number | null;
  tbt: number | null;
  inp: number | null;
  fcp: number | null;
  page_bytes: number | null;
  run_id: string;
  href: string | null;
};
type FlowRun = { id: string; device: string; at: string; error: string; steps: StepResult[] };
type Flow = {
  id: number;
  name: string;
  devices: string[];
  steps: Step[];
  enabled: boolean;
  runs: FlowRun[];
  updateUrl: string | null;
  destroyUrl: string | null;
  runUrl: string | null;
};

type Props = ShellProps & {
  flows: Flow[];
  storeUrl: string | null;
  actions: string[];
  origin: string;
  interval: number;
};

const ACTION_LABEL: Record<string, string> = {
  visit: "Open a page",
  click: "Click",
  type: "Type into",
  wait: "Wait for",
};

export default function Flows(props: Props) {
  const { flows, storeUrl } = props;
  const [adding, setAdding] = useState(false);
  return (
    <AppShell
      shell={props}
      title="User flows"
      intro={`Scripted journeys, such as search, add to basket and go to checkout, measured step by step: page loads get a full Lighthouse test, and the clicks and typing in between are measured for responsiveness (TBT, INP) and layout shifts. Each flow runs with the scheduled lab tests, every ${Math.round(props.interval / 60) || 1} hours.`}
      actions={
        storeUrl &&
        !adding && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus /> New flow
          </Button>
        )
      }
    >
      {adding && storeUrl && (
        <FlowEditor url={storeUrl} method="post" origin={props.origin} onDone={() => setAdding(false)} />
      )}
      {flows.length === 0 && !adding && (
        <Section>
          <Empty>No flows yet.{storeUrl ? " Add one with “New flow”." : " An admin can add one."}</Empty>
        </Section>
      )}
      {flows.map((f) => (
        <FlowCard key={f.id} f={f} origin={props.origin} thresholds={props.thresholds} />
      ))}
    </AppShell>
  );
}

function FlowCard({
  f,
  origin,
  thresholds,
}: {
  f: Flow;
  origin: string;
  thresholds: Record<string, [number, number]>;
}) {
  const [editing, setEditing] = useState(false);
  const [device, setDevice] = useState(f.devices[0] ?? "mobile");
  const runs = f.runs.filter((r) => r.device === device);
  const latest = runs[0];

  if (editing && f.updateUrl)
    return <FlowEditor url={f.updateUrl} method="put" origin={origin} flow={f} onDone={() => setEditing(false)} />;

  return (
    <Section
      title={
        <span className="flex flex-wrap items-center gap-2">
          {f.name}
          {!f.enabled && <Tag>paused</Tag>}
        </span>
      }
      description={f.steps.map((s) => stepText(s)).join(" → ")}
      action={
        <div className="flex flex-wrap gap-2">
          {f.runUrl && <PostButton url={f.runUrl}>Run now</PostButton>}
          {f.updateUrl && (
            <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
              Edit
            </Button>
          )}
          {f.destroyUrl && (
            <ConfirmAction url={f.destroyUrl} title={`Remove “${f.name}”?`}>
              Remove
            </ConfirmAction>
          )}
        </div>
      }
    >
      {f.devices.length > 1 && (
        <Tabs switcher value={device} onValueChange={setDevice} className="mb-3">
          <TabsList>
            {f.devices.map((d) => (
              <TabsTrigger key={d} value={d} className="capitalize">
                {d}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      )}
      {!latest ? (
        <Empty>No runs on {device} yet.</Empty>
      ) : (
        <div className="grid gap-4">
          <div className="text-xs text-muted-foreground">Latest run {latest.at} UTC</div>
          {latest.error && (
            <p className="rounded-md border border-poor/40 bg-poor/10 px-3 py-2 text-sm text-poor">
              Stopped at {latest.error}
            </p>
          )}
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Step</TableHead>
                  <TableHead className="text-right">Score</TableHead>
                  <TableHead className="text-right">LCP</TableHead>
                  <TableHead className="text-right">TBT</TableHead>
                  <TableHead className="text-right">INP</TableHead>
                  <TableHead className="text-right">CLS</TableHead>
                  <TableHead className="text-right">Weight</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {latest.steps.map((s) => (
                  <TableRow key={s.step}>
                    <TableCell>
                      <div className="font-medium">{s.step_name}</div>
                      <div className="text-xs text-muted-foreground">
                        {s.step_kind === "navigation" ? "Page load" : "Interaction"}
                      </div>
                    </TableCell>
                    <TableCell className="text-right">
                      {s.step_kind === "navigation" ? <ScoreBadge v={s.score} /> : "–"}
                    </TableCell>
                    <Metric m="lcp" v={s.lcp} t={thresholds} />
                    <Metric m="tbt" v={s.tbt} />
                    <Metric m="inp" v={s.inp} t={thresholds} />
                    <Metric m="cls" v={s.cls} t={thresholds} />
                    <TableCell className="text-right text-sm tabular-nums text-muted-foreground">
                      {labValue("page_bytes", s.page_bytes)}
                    </TableCell>
                    <TableCell className="text-right">
                      {s.href && (
                        <AppLink
                          href={s.href}
                          className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
                        >
                          Timeline <ExternalLink className="size-3" />
                        </AppLink>
                      )}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
          {runs.length > 1 && <History runs={runs} />}
        </div>
      )}
    </Section>
  );
}

function Metric({ m, v, t }: { m: string; v: number | null; t?: Record<string, [number, number]> }) {
  return <TableCell className={cn("text-right tabular-nums", t && TEXT[rating(t, m, v)])}>{labValue(m, v)}</TableCell>;
}

/** Each step's LCP (or TBT for interactions) over recent runs, as a compact table. */
function History({ runs }: { runs: FlowRun[] }) {
  const names = runs[0].steps.map((s) => s.step_name);
  const recent = runs.slice(0, 8);
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted-foreground">Last {recent.length} runs</summary>
      <div className="mt-2 overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Run</TableHead>
              {names.map((n) => (
                <TableHead key={n} className="text-right">
                  {n}
                </TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {recent.map((r) => (
              <TableRow key={r.id}>
                <TableCell className="whitespace-nowrap text-muted-foreground">{r.at}</TableCell>
                {names.map((n) => {
                  const s = r.steps.find((x) => x.step_name === n);
                  const m = s?.step_kind === "navigation" ? "lcp" : "tbt";
                  return (
                    <TableCell key={n} className="text-right tabular-nums">
                      {s ? (
                        `${m.toUpperCase()} ${labValue(m, s[m])}`
                      ) : r.error ? (
                        <span className="text-poor">stopped</span>
                      ) : (
                        "–"
                      )}
                    </TableCell>
                  );
                })}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </details>
  );
}

function stepText(s: Step): string {
  if (s.name) return s.name;
  if (s.action === "visit") return `Open ${s.url?.replace(/^https?:\/\/[^/]+/, "") || "/"}`;
  if (s.action === "type") return `Type “${s.text}” into ${s.selector}`;
  return `${ACTION_LABEL[s.action]} ${s.selector}`;
}

const blankStep = (action = "click"): Step => ({ action, name: "", url: "", selector: "", text: "", navigates: false });

function FlowEditor({
  url,
  method,
  origin,
  flow,
  onDone,
}: {
  url: string;
  method: "post" | "put";
  origin: string;
  flow?: Flow;
  onDone: () => void;
}) {
  const form = useForm({
    name: flow?.name ?? "",
    devices: flow?.devices ?? ["mobile"],
    enabled: flow?.enabled ?? true,
    steps: (flow?.steps ?? [{ ...blankStep("visit"), url: "/" }]).map((s): Step => ({
      ...blankStep(s.action),
      ...s,
      url: s.url?.replace(origin.replace(/\/$/, ""), "") ?? "",
    })),
  });
  const set = (i: number, patch: Partial<Step>) =>
    form.setData(
      "steps",
      form.data.steps.map((s, j) => (j === i ? { ...s, ...patch } : s)),
    );
  const move = (i: number, d: number) => {
    const s = [...form.data.steps];
    [s[i], s[i + d]] = [s[i + d], s[i]];
    form.setData("steps", s);
  };
  const err = (i: number, k: string) => (form.errors as Record<string, string>)[`steps.${i}.${k}`];
  const toggleDevice = (d: string, on: boolean) =>
    form.setData("devices", on ? [...new Set([...form.data.devices, d])] : form.data.devices.filter((x) => x !== d));

  return (
    <Section
      title={flow ? `Edit “${flow.name}”` : "New flow"}
      description="Steps run in order in one browser tab. Open a page first; use CSS selectors to find elements (#search, button[type=submit], .add-to-basket). Tick “Loads a new page” on a click that navigates, so it’s measured as a page load."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.submit(method, url, { preserveScroll: true, onSuccess: onDone });
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
          <Field label="Name" htmlFor="f-name" error={form.errors.name}>
            <Input
              id="f-name"
              value={form.data.name}
              placeholder="Search and add to basket"
              onChange={(e) => form.setData("name", e.target.value)}
            />
          </Field>
          <div className="grid content-end gap-2 pb-1">
            <div className="flex gap-4">
              <CheckField
                id="f-mobile"
                checked={form.data.devices.includes("mobile")}
                onChange={(v) => toggleDevice("mobile", v)}
              >
                Mobile
              </CheckField>
              <CheckField
                id="f-desktop"
                checked={form.data.devices.includes("desktop")}
                onChange={(v) => toggleDevice("desktop", v)}
              >
                Desktop
              </CheckField>
              <CheckField id="f-enabled" checked={form.data.enabled} onChange={(v) => form.setData("enabled", v)}>
                Run on schedule
              </CheckField>
            </div>
            {form.errors.devices && <p className="text-xs text-destructive">{form.errors.devices}</p>}
          </div>
        </div>

        <ol className="grid gap-2">
          {form.data.steps.map((s, i) => (
            <li key={i} className="grid gap-2 rounded-lg border p-3 sm:grid-cols-[2rem_9rem_1fr_auto] sm:items-start">
              <span className="pt-2 text-sm font-medium text-muted-foreground tabular-nums">{i + 1}.</span>
              <NativeSelect
                aria-label={`Step ${i + 1} action`}
                value={s.action}
                onChange={(e) => set(i, { action: e.target.value })}
              >
                {Object.entries(ACTION_LABEL).map(([k, l]) => (
                  <option key={k} value={k}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
              <div className="grid gap-2">
                {s.action === "visit" ? (
                  <Input
                    aria-label="Page"
                    placeholder="/ or /basket"
                    value={s.url ?? ""}
                    onChange={(e) => set(i, { url: e.target.value })}
                  />
                ) : (
                  <Input
                    aria-label="Selector"
                    className="font-mono text-xs"
                    placeholder="#search"
                    value={s.selector ?? ""}
                    onChange={(e) => set(i, { selector: e.target.value })}
                  />
                )}
                {s.action === "type" && (
                  <Input
                    aria-label="Text to type"
                    placeholder="Text to type"
                    value={s.text ?? ""}
                    onChange={(e) => set(i, { text: e.target.value })}
                  />
                )}
                <div className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-center">
                  <Input
                    aria-label="Step name"
                    placeholder="Name (optional), like “Search for shoes”"
                    value={s.name ?? ""}
                    onChange={(e) => set(i, { name: e.target.value })}
                  />
                  {s.action === "click" && (
                    <CheckField id={`f-nav-${i}`} checked={!!s.navigates} onChange={(v) => set(i, { navigates: v })}>
                      Loads a new page
                    </CheckField>
                  )}
                </div>
                {(err(i, "url") || err(i, "selector") || err(i, "action")) && (
                  <p className="text-xs text-destructive">{err(i, "url") || err(i, "selector") || err(i, "action")}</p>
                )}
              </div>
              <div className="flex gap-1">
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={i === 0}
                  onClick={() => move(i, -1)}
                  aria-label="Move up"
                >
                  <ArrowUp />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={i === form.data.steps.length - 1}
                  onClick={() => move(i, 1)}
                  aria-label="Move down"
                >
                  <ArrowDown />
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8"
                  disabled={form.data.steps.length === 1}
                  onClick={() =>
                    form.setData(
                      "steps",
                      form.data.steps.filter((_, j) => j !== i),
                    )
                  }
                  aria-label="Remove step"
                >
                  <Trash2 />
                </Button>
              </div>
            </li>
          ))}
        </ol>
        {form.errors.steps && <p className="text-xs text-destructive">{form.errors.steps}</p>}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={form.data.steps.length >= 20}
            onClick={() => form.setData("steps", [...form.data.steps, blankStep()])}
          >
            <Plus /> Add step
          </Button>
        </div>
        <Hint>
          Each step waits up to 15 seconds for its element. Use a test account’s pages, not real checkout: flows click
          for real.
        </Hint>
        <div className="flex gap-2">
          <Button type="submit" disabled={form.processing}>
            Save flow
          </Button>
          <Button type="button" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form>
    </Section>
  );
}
