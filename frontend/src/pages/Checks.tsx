import { useForm } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { CheckField, Code, CopyBlock, Empty, Field, Hint, Section } from "@/components/kit";
import { LinkRow, RowLink } from "@/components/tables";
import { AppLink } from "@/components/app-link";
import { StatusPill, usePollWhile } from "@/components/lab-kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ShellProps } from "@/lib/types";

export type TaskRow = {
  id: string;
  name: string;
  release: string | null;
  status: string;
  verdict: string | null;
  summary: string;
  at: string;
  ago: string;
  by: string | null;
  spec: { base?: string; url?: string; device?: string };
  href: string;
};

type Staging = { hosts: string; username: string; hasPassword: boolean; url: string; ci: string; budgetsUrl: string };

type Props = ShellProps & {
  checks: TaskRow[];
  running: boolean;
  hosts: string[];
  paths: number;
  devices: string[];
  budgetCount: number;
  runUrl: string | null;
  staging: Staging | null;
};

export default function Checks(props: Props) {
  const { checks, running, hosts, staging, runUrl } = props;
  usePollWhile(running);
  const tests = props.paths * props.devices.length;

  return (
    <AppShell
      shell={props}
      title="Staging checks"
      intro={
        <>
          Before a release, test staging the way the lab tests production:{" "}
          {props.paths === 0
            ? "the same pages (none are set up for lab tests yet)"
            : props.paths === 1
              ? "the same page"
              : `the same ${props.paths} pages`}{" "}
          on {props.devices.join(" and ")}
          {tests > 0 && ` (${tests === 1 ? "1 test" : `${tests} tests`}, three runs each)`}. A page fails if it’s
          clearly slower than production’s recent lab tests (the same rules as lab alerts)
          {props.budgetCount === 0
            ? ""
            : props.budgetCount === 1
              ? " or misses the lab budget"
              : ` or misses one of the ${props.budgetCount} lab budgets`}
          . Start one from CI to stop a slow release, or by hand below.
        </>
      }
    >
      {runUrl && <RunForm url={runUrl} hosts={hosts} />}

      <Section title="Recent checks">
        {checks.length === 0 ? (
          <Empty>No checks yet.</Empty>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Check</TableHead>
                  <TableHead>Result</TableHead>
                  <TableHead>Host</TableHead>
                  <TableHead className="text-right">Started</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {checks.map((c) => (
                  <LinkRow key={c.id} href={c.href}>
                    <TableCell>
                      <RowLink href={c.href}>{c.name}</RowLink>
                      {c.by && <div className="text-xs text-muted-foreground">by {c.by}</div>}
                    </TableCell>
                    <TableCell>
                      <div className="flex flex-wrap items-center gap-2">
                        <StatusPill status={c.status} verdict={c.verdict} />
                        {c.status !== "running" && <span className="text-xs text-muted-foreground">{c.summary}</span>}
                      </div>
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {c.spec.base?.replace(/^https?:\/\//, "")}
                    </TableCell>
                    <TableCell className="text-right text-sm whitespace-nowrap text-muted-foreground" title={c.at}>
                      {c.ago}
                    </TableCell>
                  </LinkRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </Section>

      {staging && <StagingSettings s={staging} />}
      {staging && (
        <Section
          title="Run it from CI"
          description="Add this step after deploying to staging and before releasing. It waits for the result (usually 3 to 8 minutes), prints a line per page, and fails the build if any page fails. Store the token as a secret named PERFWATCH_TOKEN; it’s the same one the deploy marker uses. It doesn’t stop another deploy to staging mid-check: lock that in your CI, as the configs under Site settings → Install do."
        >
          <CopyBlock text={staging.ci} />
          <Hint className="mt-3">
            The API: <Code>POST /api/checks</Code> with <Code>base_url</Code>, and optionally <Code>release</Code>,{" "}
            <Code>paths[]</Code>, <Code>devices[]</Code> and <Code>a11y=1</Code> for the accessibility step. Then{" "}
            <Code>GET /api/checks/&#123;id&#125;</Code> for JSON, with <Code>?wait=1</Code> to hold up to 25 seconds for
            the result, and <Code>DELETE /api/checks/&#123;id&#125;</Code> to stop waiting and finish it with
            what&rsquo;s in.
          </Hint>
        </Section>
      )}
    </AppShell>
  );
}

function RunForm({ url, hosts }: { url: string; hosts: string[] }) {
  const staging = hosts.slice(1);
  const form = useForm({ base_url: staging[0] ? `https://${staging[0]}` : "", release: "", a11y: false });
  return (
    <Section
      title="Check now"
      description={
        staging.length
          ? undefined
          : "No staging host is set up yet, so only production can be checked. An admin can add one below."
      }
    >
      <form
        className="grid items-start gap-3 sm:grid-cols-[1fr_14rem_auto]"
        onSubmit={(e) => {
          e.preventDefault();
          form.post(url);
        }}
      >
        <Field
          label="Site address to test"
          htmlFor="c-base"
          error={form.errors.base_url}
          hint={`Allowed: ${hosts.join(", ")}`}
        >
          <Input
            id="c-base"
            value={form.data.base_url}
            placeholder={`https://${hosts[0]}`}
            onChange={(e) => form.setData("base_url", e.target.value)}
          />
        </Field>
        <Field label="Release (optional)" htmlFor="c-release" error={form.errors.release}>
          <Input
            id="c-release"
            value={form.data.release}
            placeholder="v2.14 or a commit"
            onChange={(e) => form.setData("release", e.target.value)}
          />
        </Field>
        {/* An empty label row, so the button lines up with the inputs whatever hint or error is under them. */}
        <div className="grid gap-1.5">
          <Label aria-hidden className="invisible max-sm:hidden">
            &nbsp;
          </Label>
          <Button type="submit" disabled={form.processing}>
            Run check
          </Button>
        </div>
        <div className="sm:col-span-3">
          <CheckField
            id="c-a11y"
            checked={form.data.a11y}
            onChange={(v) => form.setData("a11y", v)}
            hint="Scans the same pages on staging and production, and fails the check on serious or critical accessibility issues that production doesn’t have. Guidance only, not legal advice."
          >
            Check accessibility too
          </CheckField>
        </div>
      </form>
    </Section>
  );
}

function StagingSettings({ s }: { s: Staging }) {
  const form = useForm({ hosts: s.hosts, username: s.username, password: "", remove_auth: false });
  return (
    <Section
      title="Staging hosts and login"
      description="The hosts checks may test besides the live site. If staging is behind a login prompt (HTTP basic or digest auth), add it here: the lab worker answers only those hosts’ login prompts, so the password is never sent to a third party on the page. It’s stored encrypted and never shown again."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(s.url, {
            preserveScroll: true,
            onSuccess: () => form.setData({ ...form.data, password: "", remove_auth: false }),
          });
        }}
      >
        <Field
          label="Staging hosts"
          htmlFor="s-hosts"
          error={form.errors.hosts}
          hint="One per line, like staging.example.com. A pasted URL is fine."
        >
          <Textarea
            id="s-hosts"
            rows={3}
            value={form.data.hosts}
            onChange={(e) => form.setData("hosts", e.target.value)}
            placeholder="staging.example.com"
          />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field
            label="Login username"
            htmlFor="s-user"
            error={form.errors.username}
            hint="Leave empty if staging is open."
          >
            <Input
              id="s-user"
              autoComplete="off"
              value={form.data.username}
              onChange={(e) => form.setData("username", e.target.value)}
            />
          </Field>
          <Field
            label="Login password"
            htmlFor="s-pass"
            error={form.errors.password}
            hint={s.hasPassword ? "A password is saved. Type a new one to replace it." : "Not saved yet."}
          >
            <Input
              id="s-pass"
              type="password"
              autoComplete="new-password"
              value={form.data.password}
              placeholder={s.hasPassword ? "••••••••" : ""}
              onChange={(e) => form.setData("password", e.target.value)}
            />
          </Field>
        </div>
        {(s.username || s.hasPassword) && (
          <CheckField id="s-remove" checked={form.data.remove_auth} onChange={(v) => form.setData("remove_auth", v)}>
            Remove the saved login
          </CheckField>
        )}
        <div className="flex flex-wrap items-center gap-3">
          <Button type="submit" disabled={form.processing}>
            Save staging settings
          </Button>
          <Hint>
            Pass and fail limits come from the{" "}
            <AppLink className="text-primary hover:underline" href={s.budgetsUrl}>
              lab budgets
            </AppLink>{" "}
            and the lab alert rules.
          </Hint>
        </div>
      </form>
    </Section>
  );
}
