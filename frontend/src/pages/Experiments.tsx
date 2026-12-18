import { useForm } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { Empty, Field, Hint, NativeSelect, Section } from "@/components/kit";
import { LinkRow, RowLink, trimUrl } from "@/components/tables";
import { StatusPill, usePollWhile } from "@/components/lab-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ShellProps } from "@/lib/types";
import type { TaskRow } from "@/pages/Checks";

type LabPage = { url: string; device: string; lcpImage: string | null };

type Props = ShellProps & {
  experiments: TaskRow[];
  running: boolean;
  pages: LabPage[];
  hosts: string[];
  storeUrl: string | null;
  prefill: { url?: string; device?: string; block?: string };
};

export default function Experiments(props: Props) {
  const { experiments, running, storeUrl } = props;
  usePollWhile(running);
  return (
    <AppShell
      shell={props}
      title="Experiments"
      intro="Try a change before anyone builds it. The lab tests a page as it is and with the change, taking turns for three runs each, so both see the same network and CPU. Block a script, preload an image, or edit the HTML, and see what it would save."
    >
      {storeUrl && <NewExperiment {...props} storeUrl={storeUrl} />}
      <Section title="Past experiments">
        {experiments.length === 0 ? (
          <Empty>No experiments yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Experiment</TableHead>
                  <TableHead>Page</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead className="text-right">Started</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {experiments.map((x) => (
                  <LinkRow key={x.id} href={x.href}>
                    <TableCell>
                      <RowLink href={x.href}>{x.name}</RowLink>
                      {x.by && <div className="text-xs text-muted-foreground">by {x.by}</div>}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {trimUrl(x.spec.url, 50)} · {x.spec.device}
                    </TableCell>
                    <TableCell>
                      {x.status === "running" ? (
                        <StatusPill status="running" />
                      ) : (
                        <span className="text-sm tabular-nums">{x.summary}</span>
                      )}
                    </TableCell>
                    <TableCell className="text-right text-sm whitespace-nowrap text-muted-foreground" title={x.at}>
                      {x.ago}
                    </TableCell>
                  </LinkRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>
    </AppShell>
  );
}

const PRESETS = [
  { key: "preload", label: "Preload the LCP image" },
  { key: "block", label: "Block a third party" },
  { key: "defer", label: "Defer a script" },
  { key: "font", label: "font-display: swap" },
] as const;

function NewExperiment({ pages, hosts, prefill, storeUrl }: Props & { storeUrl: string }) {
  const first = pages.find((p) => p.url === prefill.url) ?? pages[0];
  const form = useForm({
    name: "",
    url: prefill.url ?? first?.url ?? `https://${hosts[0]}/`,
    device: prefill.device ?? first?.device ?? "mobile",
    block: prefill.block ?? "",
    head: "",
    replace: [
      { find: "", replace: "" },
      { find: "", replace: "" },
    ],
  });
  const page =
    pages.find((p) => p.url === form.data.url && p.device === form.data.device) ??
    pages.find((p) => p.url === form.data.url);
  const urls = [...new Set(pages.map((p) => p.url))];

  const preset = (key: (typeof PRESETS)[number]["key"]) => {
    if (key === "preload") {
      const img = page?.lcpImage;
      form.setData({
        ...form.data,
        name: form.data.name || "Preload the LCP image",
        head: `${form.data.head}${form.data.head ? "\n" : ""}<link rel="preload" as="image" href="${img ?? "https://…/hero.jpg"}" fetchpriority="high">`,
      });
    } else if (key === "block") {
      form.setData({
        ...form.data,
        name: form.data.name || "Without a third party",
        block: form.data.block || "*.example-tag-manager.com",
      });
    } else if (key === "defer") {
      const r = [...form.data.replace];
      r[0] = { find: '<script src="/js/app.js">', replace: '<script defer src="/js/app.js">' };
      form.setData({ ...form.data, name: form.data.name || "Defer a script", replace: r });
    } else {
      form.setData({
        ...form.data,
        name: form.data.name || "Fonts with swap",
        head: `${form.data.head}${form.data.head ? "\n" : ""}<style>@font-face { font-display: swap !important; }</style>`,
      });
    }
  };

  return (
    <Section title="New experiment" description="Pick a page, then one or more changes. Results take 2 to 4 minutes.">
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.post(storeUrl);
        }}
      >
        <div className="grid gap-3 sm:grid-cols-[1fr_9rem]">
          <Field label="Page" htmlFor="x-url" error={form.errors.url} hint={`Any page on ${hosts.join(", ")}.`}>
            <Input
              id="x-url"
              list="x-urls"
              value={form.data.url}
              onChange={(e) => form.setData("url", e.target.value)}
            />
            <datalist id="x-urls">
              {urls.map((u) => (
                <option key={u} value={u} />
              ))}
            </datalist>
          </Field>
          <Field label="Device" htmlFor="x-device" error={form.errors.device}>
            <NativeSelect
              id="x-device"
              value={form.data.device}
              onChange={(e) => form.setData("device", e.target.value)}
            >
              <option value="mobile">Mobile</option>
              <option value="desktop">Desktop</option>
            </NativeSelect>
          </Field>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm text-muted-foreground">Start from:</span>
          {PRESETS.map((p) => (
            <Button key={p.key} type="button" variant="outline" size="sm" onClick={() => preset(p.key)}>
              {p.label}
            </Button>
          ))}
        </div>

        <Field label="Name" htmlFor="x-name" error={form.errors.name}>
          <Input
            id="x-name"
            value={form.data.name}
            placeholder="Without the chat widget"
            onChange={(e) => form.setData("name", e.target.value)}
          />
        </Field>

        <Field
          label="Block these URLs"
          htmlFor="x-block"
          error={form.errors.block}
          hint="One per line. * matches anything, so *.hotjar.com blocks every Hotjar file, and *tracking.js any file ending in tracking.js."
        >
          <Textarea
            id="x-block"
            rows={3}
            className="font-mono text-xs"
            value={form.data.block}
            onChange={(e) => form.setData("block", e.target.value)}
          />
        </Field>

        <Field
          label="Add to <head>"
          htmlFor="x-head"
          error={form.errors.head}
          hint={
            page?.lcpImage
              ? `The latest lab test’s LCP image here is ${trimUrl(page.lcpImage, 70)}.`
              : "Goes in right after the <head> tag, before anything else: preloads, preconnects, a style."
          }
        >
          <Textarea
            id="x-head"
            rows={3}
            className="font-mono text-xs"
            value={form.data.head}
            onChange={(e) => form.setData("head", e.target.value)}
          />
        </Field>

        <div className="grid gap-2">
          <div className="text-sm font-medium">Find and replace in the HTML</div>
          {form.data.replace.map((r, i) => (
            <div key={i} className="grid gap-2 sm:grid-cols-2">
              <Input
                aria-label={`Find ${i + 1}`}
                className="font-mono text-xs"
                placeholder="Find exactly"
                value={r.find}
                onChange={(e) =>
                  form.setData(
                    "replace",
                    form.data.replace.map((x, j) => (j === i ? { ...x, find: e.target.value } : x)),
                  )
                }
              />
              <Input
                aria-label={`Replace ${i + 1}`}
                className="font-mono text-xs"
                placeholder="Replace with (empty removes it)"
                value={r.replace}
                onChange={(e) =>
                  form.setData(
                    "replace",
                    form.data.replace.map((x, j) => (j === i ? { ...x, replace: e.target.value } : x)),
                  )
                }
              />
            </div>
          ))}
          <Hint>
            Only the page’s own HTML is changed, not its scripts or styles. Text must match exactly, including quotes.
          </Hint>
        </div>

        <div>
          <Button type="submit" disabled={form.processing}>
            Run experiment
          </Button>
        </div>
      </form>
    </Section>
  );
}
