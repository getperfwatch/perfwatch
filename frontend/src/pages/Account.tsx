import { useState } from "react";
import { router, useForm, usePage } from "@inertiajs/react";
import { ExternalLink } from "lucide-react";
import { PlainShell } from "@/layouts/PlainShell";
import { AppLink } from "@/components/app-link";
import { CheckField, Code, ConfirmAction, CopyBlock, Field, Hint, NativeSelect, Section, Tag } from "@/components/kit";
import { ErrorBox } from "@/components/flash";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { SharedProps } from "@/lib/types";

type Props = {
  user: { name: string; email: string; role: string; digest: boolean; alerts: boolean; alertSites: number[] | null };
  sites: { id: number; name: string }[];
  mailReady: boolean;
  mcp: Mcp;
  twoFactor: TwoFactorState;
  urls: {
    digest: string;
    alerts: string;
    preview: string;
    password: string;
    twoFactor: string;
    twoFactorConfirm: string;
    twoFactorDisable: string;
    recoveryCodes: string;
  };
};

type TwoFactorState = {
  on: boolean;
  required: boolean;
  setup: { secret: string; uri: string } | null;
  recoveryCodes: string[] | null;
  recoveryLeft: number;
};

type Mcp = {
  url: string;
  canRun: boolean;
  newToken: { name: string; token: string } | null;
  tokens: {
    id: number;
    name: string;
    canRun: boolean;
    created: string | null;
    lastUsed: string | null;
    expires: string | null;
    expiry: "expired" | "soon" | null;
    revoke: string;
  }[];
  store: string;
  expiryChoices: Record<string, string>;
};

export default function Account({ user, sites, mailReady, mcp, twoFactor, urls }: Props) {
  const { auth, nav } = usePage<SharedProps>().props;
  const pw = useForm({ current_password: "", password: "", password_confirmation: "" });

  return (
    <PlainShell section="account" title="Your account" intro={`${user.name} · ${user.email} · ${user.role}`}>
      <Section
        title="Email"
        description={
          <>
            The weekly summary arrives every Monday: Core Web Vitals for each site over the last 7 days, targets, and
            what needs attention.{" "}
            <a
              href={urls.preview}
              target="_blank"
              rel="noopener"
              className="inline-flex items-center gap-0.5 text-primary hover:underline"
            >
              Preview it <ExternalLink className="size-3" />
            </a>
          </>
        }
      >
        <div className="grid gap-3">
          {!mailReady && (
            <Hint>
              Email isn't set up on this server yet, so nothing is sent until an admin adds the SMTP details
              {auth?.admin && nav ? (
                <>
                  {" "}
                  in{" "}
                  <AppLink className="text-primary hover:underline" href={`${nav.appSettings}#email`}>
                    Settings
                  </AppLink>
                </>
              ) : (
                " in Settings"
              )}
              .
            </Hint>
          )}
          <CheckField
            id="digest"
            checked={user.digest}
            onChange={(v) => router.put(urls.digest, { digest: v ? 1 : 0 }, { preserveScroll: true })}
          >
            Email me the weekly summary at {user.email}
          </CheckField>
          <CheckField
            id="alerts"
            checked={user.alerts}
            onChange={(v) => router.put(urls.alerts, { alerts: v ? 1 : 0 }, { preserveScroll: true })}
            hint="Checked every hour. Real visitors: the last 24 hours against the 7 days before. Lab tests: the last 3 runs of each page against the ones before. Only clear changes count (for example at least 20% worse, with enough data, and no longer rated good), and each one is emailed once."
          >
            Email me when a site gets clearly slower, for real visitors or in lab tests
          </CheckField>
          {user.alerts && sites.length > 1 && <AlertSites sites={sites} picked={user.alertSites} url={urls.alerts} />}
        </div>
      </Section>

      <TwoFactor state={twoFactor} urls={urls} />

      <AiAccess mcp={mcp} />

      <Section title="Change password">
        <form
          className="grid max-w-sm gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            pw.put(urls.password, { preserveScroll: true, onSuccess: () => pw.reset() });
          }}
        >
          <Field label="Current password" htmlFor="cur" error={pw.errors.current_password}>
            <Input
              id="cur"
              type="password"
              required
              autoComplete="current-password"
              value={pw.data.current_password}
              onChange={(e) => pw.setData("current_password", e.target.value)}
            />
          </Field>
          <Field label="New password" htmlFor="new" hint="At least 10 characters." error={pw.errors.password}>
            <Input
              id="new"
              type="password"
              required
              minLength={10}
              autoComplete="new-password"
              value={pw.data.password}
              onChange={(e) => pw.setData("password", e.target.value)}
            />
          </Field>
          <Field label="Confirm new password" htmlFor="conf" error={pw.errors.password_confirmation}>
            <Input
              id="conf"
              type="password"
              required
              minLength={10}
              autoComplete="new-password"
              value={pw.data.password_confirmation}
              onChange={(e) => pw.setData("password_confirmation", e.target.value)}
            />
          </Field>
          <div>
            <Button type="submit" disabled={pw.processing}>
              Change password
            </Button>
          </div>
        </form>
      </Section>
    </PlainShell>
  );
}

/** Which sites the alert emails cover: every site (the default, including new ones) or a chosen few. */
function AlertSites({ sites, picked, url }: { sites: Props["sites"]; picked: number[] | null; url: string }) {
  const put = (next: number[] | null) => router.put(url, { sites: next }, { preserveScroll: true });
  return (
    <fieldset className="ml-6 grid gap-2 rounded-lg border p-3">
      <legend className="px-1 text-xs font-medium text-muted-foreground">Sites to alert me about</legend>
      <CheckField id="alert-all" checked={picked === null} onChange={(v) => put(v ? null : sites.map((s) => s.id))}>
        All sites, including ones added later
      </CheckField>
      {picked !== null && (
        <div className="grid gap-2 pl-6 sm:grid-cols-2">
          {sites.map((s) => (
            <CheckField
              key={s.id}
              id={`alert-site-${s.id}`}
              checked={picked.includes(s.id)}
              onChange={(v) => put(v ? [...picked, s.id] : picked.filter((id) => id !== s.id))}
            >
              {s.name}
            </CheckField>
          ))}
        </div>
      )}
    </fieldset>
  );
}

/** Personal tokens for AI assistants (MCP), and how to connect one. */
function AiAccess({ mcp }: { mcp: Mcp }) {
  const form = useForm({ name: "", run: false, expires: "90" });
  const token = mcp.newToken?.token ?? "TOKEN";
  const command = `claude mcp add --scope user --transport http perfwatch ${mcp.url} --header "Authorization: Bearer ${token}"`;

  return (
    <Section
      id="ai"
      title="AI assistant access"
      description="Let an AI assistant such as Claude read this dashboard's numbers for you over MCP, with your access. Each token is yours: revoke it here when you stop using it."
    >
      <div className="grid gap-5">
        <form
          className="grid max-w-md gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(mcp.store, { preserveScroll: true, onSuccess: () => form.reset() });
          }}
        >
          <Field
            label="Token name"
            htmlFor="token-name"
            hint="So you can tell tokens apart, e.g. Claude Code on my laptop."
            error={form.errors.name}
          >
            <Input
              id="token-name"
              required
              maxLength={100}
              value={form.data.name}
              onChange={(e) => form.setData("name", e.target.value)}
            />
          </Field>
          <Field
            label="Expires"
            htmlFor="token-expires"
            hint="After this the token stops working and you create a new one. Shorter is safer if it's ever leaked."
            error={form.errors.expires}
          >
            <NativeSelect
              id="token-expires"
              className="w-40"
              value={form.data.expires}
              onChange={(e) => form.setData("expires", e.target.value)}
            >
              {Object.entries(mcp.expiryChoices).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          {mcp.canRun && (
            <CheckField
              id="token-run"
              checked={form.data.run}
              onChange={(v) => form.setData("run", v)}
              hint="Lets the assistant start lab tests, staging checks and experiments. Without it, the token can only read."
            >
              Can run lab tests
            </CheckField>
          )}
          <div>
            <Button type="submit" disabled={form.processing}>
              Create token
            </Button>
          </div>
        </form>

        {mcp.newToken && (
          <div className="grid gap-2">
            <Hint>
              Your new token <strong>{mcp.newToken.name}</strong>. Copy it now: it won't be shown again.
            </Hint>
            <CopyBlock text={mcp.newToken.token} />
          </div>
        )}

        <div className="grid gap-2 text-sm">
          <h3 className="font-medium">Connect Claude Code</h3>
          <p className="text-muted-foreground">
            Run this in a terminal{mcp.newToken ? "" : ", with your token in place of TOKEN"}. It works in every
            project, in the terminal and the desktop app's Code tab:
          </p>
          <CopyBlock text={command} />
        </div>

        <div className="grid gap-2 text-sm">
          <h3 className="font-medium">Connect the Claude app (web, desktop and phone)</h3>
          <ol className="ml-5 list-decimal space-y-1 text-muted-foreground">
            <li>Open Settings → Connectors and choose Add custom connector.</li>
            <li>
              Name it PerfWatch and enter the URL <Code>{mcp.url}</Code>.
            </li>
            <li>
              Under Authentication, choose <strong>No sign-in</strong>. PerfWatch uses the token, not OAuth.
            </li>
            <li>
              Under Request headers, add <Code>Authorization</Code> with your token as the value: <Code>{token}</Code>.
            </li>
            <li>
              Turn PerfWatch on in a chat from the tools menu. A connector added on the website also appears in the
              desktop and phone apps.
            </li>
          </ol>
        </div>

        {mcp.tokens.length > 0 && (
          <div className="grid gap-2 text-sm">
            <h3 className="font-medium">Your tokens</h3>
            <ul className="divide-y rounded-lg border">
              {mcp.tokens.map((t) => (
                <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2">
                  <span className="min-w-0 flex-1 font-medium break-words">{t.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {t.canRun ? "Read and run lab tests" : "Read only"}
                  </span>
                  <span className="text-xs text-muted-foreground">
                    Created {t.created ?? "–"} · {t.lastUsed ? `last used ${t.lastUsed}` : "never used"} ·{" "}
                    {t.expires ? `${t.expiry === "expired" ? "expired" : "expires"} ${t.expires}` : "never expires"}
                  </span>
                  {t.expiry === "expired" && <Tag className="border-destructive/40 text-destructive">Expired</Tag>}
                  {t.expiry === "soon" && (
                    <Tag className="border-amber-500/50 text-amber-700 dark:text-amber-400">Expires soon</Tag>
                  )}
                  <ConfirmAction
                    url={t.revoke}
                    title={`Revoke ${t.name}?`}
                    description="Anything using this token stops working straight away."
                    confirm="Revoke"
                  >
                    Revoke
                  </ConfirmAction>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </Section>
  );
}

/** Two-factor sign-in with an authenticator app (TOTP). Password sign-ins only: SSO has its own. */
function TwoFactor({ state, urls }: { state: TwoFactorState; urls: Props["urls"] }) {
  const { errors } = usePage<SharedProps>().props;
  const confirm = useForm({ code: "" });
  const proof = useForm({ password: "", code: "" });
  const [mode, setMode] = useState<null | "disable" | "codes">(null);

  const proofFields = (
    <div className="grid max-w-sm gap-3">
      <Field label="Your password" htmlFor="tf-password" error={proof.errors.password}>
        <Input
          id="tf-password"
          type="password"
          autoComplete="current-password"
          value={proof.data.password}
          onChange={(e) => proof.setData("password", e.target.value)}
        />
      </Field>
      <Field label="Or a code from your app" htmlFor="tf-proof-code" hint="A recovery code works too.">
        <Input
          id="tf-proof-code"
          autoComplete="off"
          value={proof.data.code}
          onChange={(e) => proof.setData("code", e.target.value)}
        />
      </Field>
    </div>
  );
  const send = (method: "delete" | "post", url: string) =>
    proof.submit(method, url, {
      preserveScroll: true,
      onSuccess: () => {
        proof.reset();
        setMode(null);
      },
    });

  return (
    <Section
      id="two-factor"
      title="Two-factor sign-in"
      description="Ask for a 6-digit code from an authenticator app (Google Authenticator, 1Password, Authy and so on) after your password. It doesn't apply when you sign in with Google or GitHub: they do their own."
    >
      <div className="grid gap-4">
        {state.required && !state.on && (
          <Hint>An admin requires two-factor for password sign-ins. Set it up here to carry on.</Hint>
        )}
        <ErrorBox errors={[errors.two_factor]} />

        {state.recoveryCodes && (
          <div className="grid gap-2 text-sm">
            <p>
              <strong>Recovery codes.</strong> Keep these somewhere safe, such as a password manager. Each works once if
              you lose your phone. They won't be shown again.
            </p>
            <CopyBlock text={state.recoveryCodes.join("\n")} />
          </div>
        )}

        {state.on ? (
          <div className="grid gap-3 text-sm">
            <p className="flex items-center gap-2">
              <Tag>On</Tag>
              <span className="text-muted-foreground">
                {state.recoveryLeft} recovery {state.recoveryLeft === 1 ? "code" : "codes"} left.
              </span>
            </p>
            {mode && (
              <form
                className="grid gap-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (mode === "disable") send("delete", urls.twoFactorDisable);
                  else send("post", urls.recoveryCodes);
                }}
              >
                {proofFields}
                <div className="flex gap-2">
                  <Button
                    type="submit"
                    variant={mode === "disable" ? "destructive" : "default"}
                    disabled={proof.processing}
                  >
                    {mode === "disable" ? "Turn off two-factor" : "Make new recovery codes"}
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    onClick={() => {
                      setMode(null);
                      proof.reset();
                      proof.clearErrors();
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </form>
            )}
            {!mode && (
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" onClick={() => setMode("codes")}>
                  New recovery codes
                </Button>
                <Button variant="outline" size="sm" onClick={() => setMode("disable")}>
                  Turn off
                </Button>
              </div>
            )}
          </div>
        ) : state.setup ? (
          <div className="grid max-w-md gap-3 text-sm">
            <p>
              In your authenticator app, add an account with this secret (choose "enter a setup key", time-based), or{" "}
              <a className="text-primary hover:underline" href={state.setup.uri}>
                open it in an app on this device
              </a>
              .
            </p>
            <CopyBlock text={state.setup.secret} />
            <form
              className="grid gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                confirm.post(urls.twoFactorConfirm, { preserveScroll: true, onSuccess: () => confirm.reset() });
              }}
            >
              <Field label="Then enter the 6-digit code it shows" htmlFor="tf-code" error={confirm.errors.code}>
                <Input
                  id="tf-code"
                  required
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={7}
                  value={confirm.data.code}
                  onChange={(e) => confirm.setData("code", e.target.value)}
                />
              </Field>
              <div className="flex gap-2">
                <Button type="submit" disabled={confirm.processing}>
                  Turn on
                </Button>
                <ConfirmAction
                  url={urls.twoFactorDisable}
                  title="Cancel setup?"
                  description="The secret is discarded. You can start again any time."
                  confirm="Cancel setup"
                  size="sm"
                >
                  Cancel
                </ConfirmAction>
              </div>
            </form>
          </div>
        ) : (
          <div>
            <Button variant="outline" onClick={() => router.post(urls.twoFactor, {}, { preserveScroll: true })}>
              Set up two-factor
            </Button>
          </div>
        )}
      </div>
    </Section>
  );
}
