import { router, useForm, usePage } from "@inertiajs/react";
import { CircleAlert, CircleCheck, CircleDashed, ExternalLink } from "lucide-react";
import { PlainShell } from "@/layouts/PlainShell";
import { AppLink } from "@/components/app-link";
import { ErrorBox } from "@/components/flash";
import {
  CheckField,
  Code,
  ConfirmAction,
  Field,
  Hint,
  JumpNav,
  NativeSelect,
  PostButton,
  Section,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SharedProps } from "@/lib/types";
import { cn } from "@/lib/utils";

type Backup = {
  dest: "" | "s3" | "drive";
  keep: number;
  provider: string;
  endpoint: string;
  bucket: string;
  path: string;
  region: string;
  key: string;
  drive_folder: string;
  hasSecret: boolean;
  hasDriveToken: boolean;
};
type PageViews = {
  on: boolean;
  days: number;
  requested: boolean;
  plan: { rows: number; first: string | null; last: string | null; cutoff: string } | null;
  planError: string | null;
  failing: { name: string; error: string }[];
};
type Mail = {
  host: string;
  port: number | string | null;
  encryption: string;
  username: string;
  from_address: string;
  from_name: string;
  hasPassword: boolean;
};

type Props = {
  cruxSource: "settings" | "env" | null;
  cruxMasked: string | null;
  sites: { id: number; name: string; source: string | null; masked: string | null; settingsUrl: string }[];
  backup: Backup;
  backupLast: { at: string; ago: string; ok: boolean; size: number; uploaded: string | null; error?: string } | null;
  backupLocal: { count: number; size: number };
  backupRequested: boolean;
  pageViews: PageViews;
  mail: Mail;
  mailEnv: boolean;
  webhook: { kind: string; masked: string } | null;
  security: { requireTwoFactor: boolean; mine: boolean };
  lab: { throttling: "simulate" | "devtools"; env: "simulate" | "devtools"; saved: boolean };
  urls: {
    crux: string;
    cruxPull: string;
    backup: string;
    backupRun: string;
    pageViews: string;
    mail: string;
    mailTest: string;
    webhook: string;
    webhookTest: string;
    lab: string;
    security: string;
  };
};

const kb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const ext = "inline-flex items-center gap-0.5 text-primary hover:underline";

export default function Settings(props: Props) {
  const { errors } = usePage<SharedProps>().props;
  return (
    <PlainShell section="settings" title="Settings" intro="Settings that apply to every site.">
      <JumpNav
        items={[
          { id: "crux", label: "Google CrUX" },
          { id: "backups", label: "Backups" },
          { id: "page-views", label: "Page views" },
          { id: "email", label: "Email" },
          { id: "chat", label: "Slack & Teams" },
          { id: "lab", label: "Lab throttling" },
          { id: "security", label: "Sign-in security" },
          ...(props.sites.length > 0 ? [{ id: "site-keys", label: "Keys per site" }] : []),
        ]}
      />
      <ErrorBox
        errors={[errors.mail, errors.backup, errors.pageViews, errors.crux, errors.webhook, errors.throttling]}
      />
      <CruxKey {...props} />
      <Backups {...props} />
      <PageViewClean {...props} />
      <Email {...props} />
      <Webhook {...props} />
      <LabThrottling {...props} />
      <SignInSecurity {...props} />
      {props.sites.length > 0 && <SiteKeys {...props} />}
    </PlainShell>
  );
}

function CruxKey({ cruxSource, cruxMasked, urls }: Props) {
  const form = useForm({ crux_key: "", crux_remove: false });
  return (
    <Section
      id="crux"
      title="Google CrUX API key"
      description={
        <>
          CrUX is Google's field data from Chrome users, the data Search uses for Core Web Vitals. A key is free: create
          one in a Google Cloud project with the{" "}
          <a
            className={ext}
            href="https://developer.chrome.com/docs/crux/guides/crux-api"
            target="_blank"
            rel="noopener"
          >
            Chrome UX Report API <ExternalLink className="size-3" />
          </a>{" "}
          enabled. Data is pulled once a day. Sites with Google PageSpeed Insights turned on use the same key, so it
          also needs the PageSpeed Insights API allowed. This is the default for every site; to keep a client's usage in
          their own Google Cloud project, give that site its own key in its settings instead.
        </>
      }
    >
      <form
        className="grid max-w-lg gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(urls.crux, { preserveScroll: true, onSuccess: () => form.reset() });
        }}
      >
        <p className="text-sm">
          {cruxSource === "settings" ? (
            <>
              <strong>Saved key in use</strong> <Code>{cruxMasked}</Code>
            </>
          ) : cruxSource === "env" ? (
            <>
              <strong>
                Using <Code>CRUX_API_KEY</Code> from .env
              </strong>{" "}
              <Code>{cruxMasked}</Code>. Saving a key here replaces it.
            </>
          ) : (
            <>
              <strong>No default key.</strong> Only sites with their own key get CrUX data.
            </>
          )}
        </p>
        <Field
          label={cruxSource ? "Replace the key" : "API key"}
          htmlFor="crux-key"
          hint="It's checked with Google before it's saved, then stored encrypted."
          error={form.errors.crux_key}
        >
          <Input
            id="crux-key"
            type="password"
            autoComplete="off"
            spellCheck={false}
            maxLength={200}
            placeholder={cruxSource ? "Leave empty to keep the current key" : "AIza…"}
            value={form.data.crux_key}
            onChange={(e) => form.setData("crux_key", e.target.value)}
          />
        </Field>
        {cruxSource === "settings" && (
          <CheckField id="crux-remove" checked={form.data.crux_remove} onChange={(v) => form.setData("crux_remove", v)}>
            Remove the saved key
          </CheckField>
        )}
        <div>
          <Button type="submit" disabled={form.processing}>
            Save
          </Button>
        </div>
      </form>
    </Section>
  );
}

function Backups({ backup, backupLast: last, backupLocal, backupRequested, urls }: Props) {
  const form = useForm({
    dest: backup.dest ?? "",
    provider: backup.provider || "Cloudflare",
    endpoint: backup.endpoint ?? "",
    bucket: backup.bucket ?? "",
    path: backup.path ?? "",
    region: backup.region ?? "",
    key: backup.key ?? "",
    secret: "",
    drive_token: "",
    drive_folder: backup.drive_folder ?? "",
    keep: String(backup.keep ?? 7),
  });
  const set = (k: keyof typeof form.data) => (e: { target: { value: string } }) => form.setData(k, e.target.value);
  const state = !last ? "none" : last.ok ? "ok" : "bad";
  const Icon = state === "ok" ? CircleCheck : state === "bad" ? CircleAlert : CircleDashed;

  return (
    <Section
      id="backups"
      title="Backups"
      description={`Every night PerfWatch saves the database (sites, users, settings) and all performance data on this server, keeping the last ${backup.keep}. A copy somewhere else means you can recover if the server itself is lost.`}
    >
      <div className="grid gap-5">
        <div
          className={cn(
            "flex flex-wrap items-start gap-3 rounded-lg border px-4 py-3 text-sm",
            state === "ok"
              ? "border-good/40 bg-good/10"
              : state === "bad"
                ? "border-poor/40 bg-poor/10"
                : "bg-muted/40",
          )}
        >
          <Icon
            className={cn(
              "mt-0.5 size-4 shrink-0",
              state === "ok" ? "text-good" : state === "bad" ? "text-poor" : "text-muted-foreground",
            )}
            aria-hidden
          />
          <div className="min-w-0 flex-1">
            {!last ? (
              <>
                <strong>No backup yet.</strong> The first one runs tonight, or now with the button.
              </>
            ) : last.ok ? (
              <>
                <strong>Last backup {last.ago}</strong>, {kb(last.size)},{" "}
                {last.uploaded ? `copied to ${last.uploaded}` : "on this server only"}.
              </>
            ) : (
              <>
                <strong>The last backup failed</strong> ({last.ago}): {last.error}
              </>
            )}
            {backupLocal.count > 0 && (
              <div className="text-xs text-muted-foreground">
                {backupLocal.count} on this server, {kb(backupLocal.size)} in all.
              </div>
            )}
          </div>
          <PostButton url={urls.backupRun} disabled={backupRequested}>
            {backupRequested ? "Backup running…" : "Back up now"}
          </PostButton>
        </div>

        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            form.put(urls.backup, {
              preserveScroll: true,
              onSuccess: () => form.setData((d) => ({ ...d, secret: "", drive_token: "" })),
            });
          }}
        >
          <fieldset className="grid gap-2">
            <legend className="mb-2 text-sm font-medium">Copy each backup to</legend>
            {(
              [
                ["", "Nowhere, keep them on this server"],
                ["s3", "S3-compatible storage (Cloudflare R2, Backblaze B2, Amazon S3…)"],
                ["drive", "Google Drive"],
              ] as const
            ).map(([v, l]) => (
              <label key={v} className="flex items-center gap-2 text-sm">
                <input
                  type="radio"
                  name="dest"
                  value={v}
                  checked={form.data.dest === v}
                  onChange={() => form.setData("dest", v)}
                  className="size-4 accent-primary"
                />
                {l}
              </label>
            ))}
            {form.errors.dest && <p className="text-xs text-destructive">{form.errors.dest}</p>}
          </fieldset>

          {form.data.dest === "s3" && (
            <div className="grid gap-4 rounded-lg border p-4">
              <Field label="Provider" htmlFor="b-provider" error={form.errors.provider} className="max-w-sm">
                <NativeSelect id="b-provider" value={form.data.provider} onChange={set("provider")}>
                  <option value="Cloudflare">Cloudflare R2</option>
                  <option value="AWS">Amazon S3</option>
                  <option value="Other">Other (Backblaze B2, Wasabi, MinIO…)</option>
                </NativeSelect>
              </Field>
              {form.data.provider !== "AWS" && (
                <Field
                  label="Endpoint"
                  htmlFor="b-endpoint"
                  hint="R2: on the bucket's Settings page in Cloudflare."
                  error={form.errors.endpoint}
                >
                  <Input
                    id="b-endpoint"
                    spellCheck={false}
                    placeholder="https://<account id>.r2.cloudflarestorage.com"
                    value={form.data.endpoint}
                    onChange={set("endpoint")}
                  />
                </Field>
              )}
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Bucket" htmlFor="b-bucket" error={form.errors.bucket}>
                  <Input
                    id="b-bucket"
                    spellCheck={false}
                    placeholder="perfwatch-backups"
                    value={form.data.bucket}
                    onChange={set("bucket")}
                  />
                </Field>
                <Field label="Folder in the bucket" htmlFor="b-path" error={form.errors.path}>
                  <Input
                    id="b-path"
                    spellCheck={false}
                    placeholder="optional"
                    value={form.data.path}
                    onChange={set("path")}
                  />
                </Field>
                <Field
                  label={form.data.provider === "AWS" ? "Region (required)" : "Region"}
                  htmlFor="b-region"
                  error={form.errors.region}
                >
                  <Input
                    id="b-region"
                    spellCheck={false}
                    placeholder={form.data.provider === "AWS" ? "eu-west-2" : "R2: auto"}
                    value={form.data.region}
                    onChange={set("region")}
                  />
                </Field>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Access key ID" htmlFor="b-key" error={form.errors.key}>
                  <Input id="b-key" autoComplete="off" spellCheck={false} value={form.data.key} onChange={set("key")} />
                </Field>
                <Field label="Secret access key" htmlFor="b-secret" error={form.errors.secret}>
                  <Input
                    id="b-secret"
                    type="password"
                    autoComplete="new-password"
                    placeholder={backup.hasSecret ? "Leave empty to keep the saved one" : ""}
                    value={form.data.secret}
                    onChange={set("secret")}
                  />
                </Field>
              </div>
              <Hint>
                {form.data.provider === "AWS" ? (
                  <>
                    Amazon S3: create the bucket first and use an IAM user whose policy covers just that bucket. The
                    region is where the bucket lives, e.g. eu-west-2. No endpoint is needed.
                  </>
                ) : (
                  <>
                    For R2: create the bucket, then <strong>Manage API tokens → Create API token</strong> with{" "}
                    <strong>Object Read &amp; Write</strong> on just that bucket.
                  </>
                )}
              </Hint>
            </div>
          )}

          {form.data.dest === "drive" && (
            <div className="grid gap-4 rounded-lg border p-4">
              <Field
                label="Google Drive token"
                htmlFor="b-drive"
                error={form.errors.drive_token}
                hint={
                  <>
                    On your own computer, install{" "}
                    <a className={ext} href="https://rclone.org/install/" target="_blank" rel="noopener">
                      rclone <ExternalLink className="size-3" />
                    </a>{" "}
                    (on a Mac: <Code>brew install rclone</Code>) and run <Code>rclone authorize drive</Code>. Sign in to
                    the Google account the backups should go to, then paste everything it prints between the lines. This
                    gives PerfWatch access to that Google Drive, so a separate account just for backups is safest.
                  </>
                }
              >
                <Textarea
                  id="b-drive"
                  rows={3}
                  spellCheck={false}
                  className="font-mono text-xs"
                  placeholder={
                    backup.hasDriveToken
                      ? "Saved. Paste a new one only to replace it."
                      : '{"access_token":"…","refresh_token":"…",…}'
                  }
                  value={form.data.drive_token}
                  onChange={set("drive_token")}
                />
              </Field>
              <Field label="Folder" htmlFor="b-folder" error={form.errors.drive_folder} className="max-w-sm">
                <Input
                  id="b-folder"
                  spellCheck={false}
                  placeholder="PerfWatch backups"
                  value={form.data.drive_folder}
                  onChange={set("drive_folder")}
                />
              </Field>
            </div>
          )}

          <Field
            label="Keep the last"
            htmlFor="b-keep"
            hint="backups (one a night)"
            error={form.errors.keep}
            className="max-w-40"
          >
            <Input id="b-keep" type="number" min={1} max={60} value={form.data.keep} onChange={set("keep")} />
          </Field>
          <div className="flex flex-wrap items-center gap-3">
            <Button type="submit" disabled={form.processing}>
              {form.processing ? "Checking…" : "Save and check"}
            </Button>
            <Hint>Saving writes a small test file to the destination first, so you know it works.</Hint>
          </div>
        </form>
      </div>
    </Section>
  );
}

function PageViewClean({ pageViews: pv, urls }: Props) {
  const rows = pv.plan ? pv.plan.rows.toLocaleString("en-GB") : null;
  const span = pv.plan?.first && pv.plan?.last ? `${pv.plan.first} to ${pv.plan.last}` : null;
  return (
    <Section
      id="page-views"
      title={`Page views older than ${pv.days} days`}
      description={`Each visit's page views are kept for ${pv.days} days, which is all the dashboard and alerts use. Past months are kept as monthly figures for the client report, so their reports read the same.`}
    >
      <div className="grid gap-4">
        {pv.failing.length > 0 && (
          <div className="rounded-lg border border-poor/40 bg-poor/10 px-4 py-3 text-sm">
            <strong>
              {pv.failing.length === 1 ? "One site keeps" : `${pv.failing.length} sites keep`} page views past {pv.days}{" "}
              days, because the clean-up couldn’t finish for {pv.failing.length === 1 ? "it" : "them"} yet. It tries
              again each night.
            </strong>
            <ul className="mt-1 list-disc pl-5 text-xs">
              {pv.failing.map((f) => (
                <li key={f.name}>
                  <strong>{f.name}</strong>: {f.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        {pv.on ? (
          <div className="rounded-lg border border-good/40 bg-good/10 px-4 py-3 text-sm">
            <strong>The 90-day clean-up is on.</strong> Each night, each month’s figures are saved and page views older
            than {pv.days} days are deleted.
            {pv.requested && " A run has been asked for: it takes a minute or two, then refresh to see the result."}
          </div>
        ) : (
          <div className="flex flex-wrap items-start gap-3 rounded-lg border bg-muted/40 px-4 py-3 text-sm">
            <div className="min-w-0 flex-1">
              <strong>Not turned on yet.</strong> Page views are kept for 13 months until this is on.
              {pv.plan && (
                <div className="mt-1">
                  Turning it on now would delete{" "}
                  <strong>
                    {rows} {pv.plan.rows === 1 ? "page view row" : "page view rows"}
                  </strong>
                  {span && <> from {span}</>}, all started before {pv.plan.cutoff}.
                </div>
              )}
              {pv.planError && <div className="mt-1 text-xs text-destructive">Couldn’t count them: {pv.planError}</div>}
            </div>
            {pv.plan && (
              <ConfirmAction
                url={urls.pageViews}
                method="post"
                data={{ confirm: 1 }}
                title={`Delete page views older than ${pv.days} days?`}
                confirm="Delete and turn on"
                description={
                  <>
                    {pv.plan.rows > 0
                      ? `${rows} page view rows${span ? `, from ${span},` : ""} will be deleted. `
                      : "No page views older than " + pv.days + " days are stored. "}
                    Each month’s figures are saved first, and client reports for those months are read from them. The
                    saved figures leave out pages with fewer than 10 page views, so a past month’s report can list fewer
                    pages than it did before. Page views older than {pv.days} days can’t be recovered from PerfWatch
                    after this; backups made before it still hold them until they’re replaced. From now on the clean-up
                    runs every night.
                  </>
                }
              >
                Delete page views older than {pv.days} days…
              </ConfirmAction>
            )}
          </div>
        )}
      </div>
    </Section>
  );
}

function Email({ mail, mailEnv, urls }: Props) {
  const { auth } = usePage<SharedProps>().props;
  const form = useForm({
    host: mail.host ?? "",
    port: mail.port == null ? "" : String(mail.port),
    encryption: mail.encryption || "tls",
    username: mail.username ?? "",
    password: "",
    from_address: mail.from_address ?? "",
    from_name: mail.from_name ?? "",
  });
  const set = (k: keyof typeof form.data) => (e: { target: { value: string } }) => form.setData(k, e.target.value);
  const configured = mail.host !== "" && mail.host != null;

  return (
    <Section
      id="email"
      title="Email"
      description="Used for outage alerts to admins and the weekly summary people can turn on from their account page. Any SMTP service works, e.g. Resend, Postmark, Mailgun, Amazon SES, or your Microsoft 365 or Google Workspace account."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(urls.mail, { preserveScroll: true, onSuccess: () => form.setData("password", "") });
        }}
      >
        {mailEnv ? (
          <p className="text-sm">
            <strong>Using the MAIL_ settings from .env.</strong> Saving here replaces them.
          </p>
        ) : (
          !configured && (
            <p className="text-sm">
              <strong>Email isn't set up</strong>, so nothing is sent.
            </p>
          )
        )}
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <span className="text-muted-foreground">Fill in for:</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() =>
              form.setData((d) => ({
                ...d,
                host: "smtp.resend.com",
                port: "465",
                encryption: "ssl",
                username: "resend",
              }))
            }
          >
            Resend
          </Button>
        </div>
        {form.data.host.trim() === "smtp.resend.com" && (
          <p className="rounded-md border bg-muted/40 px-3 py-2 text-sm">
            <strong>Resend:</strong> paste an API key from resend.com → API Keys as the password (sending access is
            enough). The From address must be on a domain you’ve verified in Resend → Domains, or Resend rejects the
            email.
          </p>
        )}
        <div className="grid gap-4 sm:grid-cols-[1fr_7rem_11rem]">
          <Field label="SMTP server" htmlFor="m-host" error={form.errors.host}>
            <Input
              id="m-host"
              spellCheck={false}
              placeholder="smtp.postmarkapp.com"
              value={form.data.host}
              onChange={set("host")}
            />
          </Field>
          <Field label="Port" htmlFor="m-port" error={form.errors.port}>
            <Input id="m-port" type="number" placeholder="587" value={form.data.port} onChange={set("port")} />
          </Field>
          <Field label="Security" htmlFor="m-enc" error={form.errors.encryption}>
            <NativeSelect id="m-enc" value={form.data.encryption} onChange={set("encryption")}>
              <option value="tls">STARTTLS (587)</option>
              <option value="ssl">SSL/TLS (465)</option>
              <option value="none">None</option>
            </NativeSelect>
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Username" htmlFor="m-user" error={form.errors.username}>
            <Input
              id="m-user"
              autoComplete="off"
              spellCheck={false}
              value={form.data.username}
              onChange={set("username")}
            />
          </Field>
          <Field label="Password" htmlFor="m-pass" error={form.errors.password}>
            <Input
              id="m-pass"
              type="password"
              autoComplete="new-password"
              placeholder={mail.hasPassword ? "Leave empty to keep the saved one" : ""}
              value={form.data.password}
              onChange={set("password")}
            />
          </Field>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="From address" htmlFor="m-from" error={form.errors.from_address}>
            <Input
              id="m-from"
              type="email"
              placeholder="perfwatch@yourcompany.com"
              value={form.data.from_address}
              onChange={set("from_address")}
            />
          </Field>
          <Field label="From name" htmlFor="m-name" error={form.errors.from_name}>
            <Input id="m-name" placeholder="PerfWatch" value={form.data.from_name} onChange={set("from_name")} />
          </Field>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={form.processing}>
            Save
          </Button>
          {configured && (
            <ConfirmAction
              url={urls.mail}
              method="put"
              data={{ remove: 1 }}
              title="Remove the email settings?"
              description="The weekly email stops until email is set up again."
              size="default"
            >
              Remove
            </ConfirmAction>
          )}
          {(configured || mailEnv) && auth && (
            <PostButton url={urls.mailTest} size="default">
              Send a test to {auth.email}
            </PostButton>
          )}
        </div>
      </form>
    </Section>
  );
}

function Webhook({ webhook, urls }: Props) {
  const form = useForm({ url: "" });

  return (
    <Section
      id="chat"
      title="Slack or Teams alerts"
      description="Posts to a channel when a site gets clearly slower (any site, for real visitors or in lab tests) and when PerfWatch itself goes down or recovers. Emails still go to the people who turned them on."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(urls.webhook, { preserveScroll: true, onSuccess: () => form.reset() });
        }}
      >
        <p className="text-sm">
          {webhook ? (
            <>
              <strong>Posting to {webhook.kind}</strong> at <Code>{webhook.masked}</Code>.
            </>
          ) : (
            <>
              <strong>Not set up</strong>, so alerts go by email only.
            </>
          )}
        </p>
        <Field
          label={webhook ? "Replace with a new webhook address" : "Webhook address"}
          htmlFor="w-url"
          error={form.errors.url}
          hint={
            <>
              Slack: create an app with an incoming webhook for the channel (api.slack.com/apps → Incoming Webhooks).
              Teams: in the channel, ⋯ → Workflows → “Post to a channel when a webhook request is received”, then copy
              the URL it gives. Discord’s channel webhooks work too. PerfWatch posts a hello when you save, to check it.
            </>
          }
        >
          <Input
            id="w-url"
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://hooks.slack.com/services/…"
            value={form.data.url}
            onChange={(e) => form.setData("url", e.target.value)}
          />
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={form.processing || form.data.url.trim() === ""}>
            {form.processing ? "Checking…" : "Save"}
          </Button>
          {webhook && (
            <>
              <PostButton url={urls.webhookTest} size="default">
                Send a test message
              </PostButton>
              <ConfirmAction
                url={urls.webhook}
                method="put"
                data={{ remove: 1 }}
                title="Remove the webhook?"
                description="Alerts stop going to the channel. Emails carry on."
                size="default"
              >
                Remove
              </ConfirmAction>
            </>
          )}
        </div>
      </form>
    </Section>
  );
}

const THROTTLING_OPTIONS = [
  {
    value: "simulate",
    title: "Simulated",
    text: "Loads the page at full speed and works out the slow-phone timings from a model. Quick, steady, and the same method as Google PageSpeed Insights. The filmstrip and waterfall show the fast load, so they finish sooner than the scored LCP.",
  },
  {
    value: "devtools",
    title: "Applied",
    text: "Really slows the network and CPU while the page loads. Each mobile test takes two to four times longer and varies a little more, but the filmstrip and waterfall match the numbers, and pages that load things late are measured as they behave. Scores usually come out lower than PageSpeed Insights.",
  },
] as const;

function LabThrottling({ lab, urls }: Props) {
  const form = useForm({ throttling: lab.throttling });
  return (
    <Section
      id="lab"
      title="Lab test throttling"
      description="How Lighthouse slows the test browser down to a mid-range phone on a slow 4G connection, for every site's lab tests, staging checks, experiments and flows. A change applies from the next test."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(urls.lab, { preserveScroll: true });
        }}
      >
        <fieldset className="grid gap-3">
          <legend className="sr-only">Throttling</legend>
          {THROTTLING_OPTIONS.map((o) => (
            <label
              key={o.value}
              className={cn(
                "flex cursor-pointer gap-3 rounded-lg border p-3 text-sm",
                form.data.throttling === o.value ? "border-primary bg-primary/5" : "border-border",
              )}
            >
              <input
                type="radio"
                name="throttling"
                value={o.value}
                className="mt-1 accent-primary"
                checked={form.data.throttling === o.value}
                onChange={() => form.setData("throttling", o.value)}
              />
              <span className="grid gap-1">
                <span className="font-medium">{o.title}</span>
                <span className="text-muted-foreground">{o.text}</span>
              </span>
            </label>
          ))}
        </fieldset>
        <Hint>
          Each lab run records how it was throttled. Lab alerts and staging checks only compare runs made the same way,
          so after a change they wait until a few new runs are in, and the lab score charts mark where it changed.
          Budgets are fixed limits, so you may want to review them.
          {!lab.saved && (
            <>
              {" "}
              Until this is saved, <Code>LAB_THROTTLING</Code> in the server's .env decides (
              {lab.env === "devtools" ? "applied" : "simulated"}).
            </>
          )}
        </Hint>
        <div>
          <Button type="submit" disabled={form.processing || (lab.saved && form.data.throttling === lab.throttling)}>
            Save
          </Button>
        </div>
      </form>
    </Section>
  );
}

function SignInSecurity({ security, urls }: Props) {
  return (
    <Section
      id="security"
      title="Sign-in security"
      description="Everyone can turn on two-factor (an authenticator app) from their account page. Single sign-on with Google or GitHub is never asked for it: those providers have their own."
    >
      <div className="grid gap-2">
        <CheckField
          id="require-2fa"
          checked={security.requireTwoFactor}
          onChange={(v) => router.put(urls.security, { require_two_factor: v ? 1 : 0 }, { preserveScroll: true })}
          hint={
            <>
              People who sign in with a password and haven't set it up are sent to their account page to do so before
              they can use PerfWatch. AI assistant tokens aren't affected.
              {!security.requireTwoFactor &&
                !security.mine &&
                " You'd be asked too: set yours up first on your account page so you don't have to do it in a hurry."}
            </>
          }
        >
          Require two-factor for password sign-ins
        </CheckField>
      </div>
    </Section>
  );
}

function SiteKeys({ sites, urls }: Props) {
  return (
    <Section id="site-keys" title="Which key each site uses">
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Site</TableHead>
              <TableHead>CrUX key</TableHead>
              <TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {sites.map((s) => (
              <TableRow key={s.id}>
                <TableCell className="font-medium">{s.name}</TableCell>
                <TableCell>
                  {s.source === "site" ? (
                    <>
                      Its own key <Code>{s.masked}</Code>
                    </>
                  ) : s.source ? (
                    "Default"
                  ) : (
                    <span className="text-muted-foreground">None, so no CrUX data</span>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex items-center justify-end gap-1">
                    {s.source && (
                      <PostButton url={urls.cruxPull} data={{ site: s.id }} variant="ghost">
                        Pull now
                      </PostButton>
                    )}
                    <Button variant="ghost" size="sm" asChild>
                      <AppLink href={s.settingsUrl}>Change</AppLink>
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}
