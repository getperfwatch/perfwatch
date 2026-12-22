import { useEffect, useRef, useState } from "react";
import { useForm } from "@inertiajs/react";
import { ExternalLink } from "lucide-react";
import { PlainShell } from "@/layouts/PlainShell";
import { CheckField, Code, ConfirmAction, CopyBlock, Field, Hint, NativeSelect, Section, Tag } from "@/components/kit";
import { SitePicker } from "@/components/site-picker";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";

type Site = { id: number; name: string };
type Token = {
  id: number;
  name: string;
  hint: string;
  allSites: boolean;
  siteIds: number[];
  conversions: boolean;
  allowedIps: string[];
  rateLimit: number;
  created: string;
  createdBy: string | null;
  lastUsed: string | null;
  lastUsedIp: string | null;
  expires: string | null;
  expiry: "expired" | "soon" | null;
  url: string;
};
type Rates = { min: number; max: number };

type Props = {
  tokens: Token[];
  sites: Site[];
  newToken: { name: string; token: string } | null;
  apiUrl: string;
  expiryChoices: { days: string; label: string }[];
  defaults: { expires: string; rateLimit: number };
  rates: Rates;
  storeUrl: string;
};

type Fields = {
  name: string;
  all_sites: boolean;
  sites: number[];
  conversions: boolean;
  allowed_ips: string;
  rate_limit: number | string;
};

const GUIDE = "https://github.com/getperfwatch/perfwatch/blob/main/docs/api.md";

export default function ApiTokens({
  tokens,
  sites,
  newToken,
  apiUrl,
  expiryChoices,
  defaults,
  rates,
  storeUrl,
}: Props) {
  const [open, setOpen] = useState<number | null>(null);
  // The new token is shown once, above a long form, so bring it into view.
  const fresh = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!newToken) return;
    const id = requestAnimationFrame(() => {
      fresh.current?.focus({ preventScroll: true });
      fresh.current?.scrollIntoView({ block: "start" });
    });
    return () => cancelAnimationFrame(id);
  }, [newToken]);
  const form = useForm({
    name: "",
    all_sites: false,
    sites: [] as number[],
    conversions: false,
    allowed_ips: "",
    rate_limit: defaults.rateLimit as number | string,
    expires: defaults.expires,
  });

  return (
    <PlainShell
      section="api"
      title="API access"
      intro={
        <>
          Let another system, such as your company's own dashboard, read figures from here. Each system gets its own
          token, which can only read, and only the sites you pick.{" "}
          <a
            href={GUIDE}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-0.5 text-primary hover:underline"
          >
            API guide <ExternalLink className="size-3" />
          </a>
        </>
      }
    >
      {newToken && (
        <div ref={fresh} tabIndex={-1} className="scroll-mt-20 outline-none">
          <Section title={`Your new token: ${newToken.name}`}>
            <div className="grid gap-3 text-sm">
              <p>
                Copy it now: it won't be shown again. Keep it in the other system's server settings, never in a web page
                or app.
              </p>
              <CopyBlock text={newToken.token} />
              <p className="text-muted-foreground">To check that it works, run this in a terminal on that server:</p>
              <CopyBlock
                text={`curl -H "Authorization: Bearer ${newToken.token}" ${apiUrl}`}
                masked={{ secret: newToken.token }}
              />
            </div>
          </Section>
        </div>
      )}

      <Section
        title="Tokens"
        description={
          <>
            The API is at <Code>{apiUrl}</Code>.
          </>
        }
      >
        {tokens.length === 0 ? (
          <p className="text-sm text-muted-foreground">No tokens yet, so nothing can read the API.</p>
        ) : (
          <ul className="divide-y rounded-lg border text-sm">
            {tokens.map((t) => (
              <li key={t.id} className="grid gap-3 px-3 py-3">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                  <div className="min-w-0 flex-1 basis-64">
                    <p className="flex flex-wrap items-center gap-2 font-medium break-words">
                      {t.name}
                      {t.expiry === "expired" && <Tag className="border-destructive/40 text-destructive">Expired</Tag>}
                      {t.expiry === "soon" && (
                        <Tag className="border-amber-500/50 text-amber-700 dark:text-amber-400">Expires soon</Tag>
                      )}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      <Code>{t.hint}</Code> · {siteText(t, sites)}
                      {t.conversions && " · conversions"} · {t.rateLimit} requests a minute ·{" "}
                      {t.allowedIps.length ? `from ${t.allowedIps.join(", ")}` : "from any address"}
                    </p>
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      Created {t.created}
                      {t.createdBy && ` by ${t.createdBy}`} ·{" "}
                      {t.lastUsed
                        ? `last used ${t.lastUsed}${t.lastUsedIp ? ` from ${t.lastUsedIp}` : ""}`
                        : "never used"}{" "}
                      · {t.expires ? `${t.expiry === "expired" ? "expired" : "expires"} ${t.expires}` : "never expires"}
                    </p>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    aria-expanded={open === t.id}
                    aria-label={`Change ${t.name}`}
                    onClick={() => setOpen(open === t.id ? null : t.id)}
                  >
                    Change
                  </Button>
                  <ConfirmAction
                    url={t.url}
                    title={`Revoke ${t.name}?`}
                    description="Anything using this token stops working straight away. This can't be undone."
                    confirm="Revoke"
                  >
                    Revoke
                  </ConfirmAction>
                </div>
                {open === t.id && <EditToken token={t} sites={sites} rates={rates} onDone={() => setOpen(null)} />}
              </li>
            ))}
          </ul>
        )}
      </Section>

      <Section
        title="Create a token"
        description="Give each system its own token, so you can revoke one without breaking the others."
      >
        <form
          className="grid max-w-3xl gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(storeUrl, { onSuccess: () => form.reset() });
          }}
        >
          <TokenFields
            idPrefix="new"
            data={form.data}
            errors={form.errors}
            sites={sites}
            rates={rates}
            onChange={(next) => form.setData((d) => ({ ...d, ...next }))}
          />
          <Field
            label="Expires"
            htmlFor="new-expires"
            hint="After this it stops working and you create a new one."
            error={form.errors.expires}
          >
            <NativeSelect
              id="new-expires"
              className="w-40"
              value={form.data.expires}
              onChange={(e) => form.setData("expires", e.target.value)}
            >
              {expiryChoices.map((c) => (
                <option key={c.days} value={c.days}>
                  {c.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <div>
            <Button type="submit" disabled={form.processing}>
              Create token
            </Button>
          </div>
        </form>
      </Section>
    </PlainShell>
  );
}

function siteText(t: Token, sites: Site[]): string {
  if (t.allSites) return "all sites";
  const names = sites.filter((s) => t.siteIds.includes(s.id)).map((s) => s.name);
  if (!names.length) return "no sites";
  return names.length > 3 ? `${names.length} sites` : names.join(", ");
}

function EditToken({ token, sites, rates, onDone }: { token: Token; sites: Site[]; rates: Rates; onDone: () => void }) {
  const form = useForm<Fields>({
    name: token.name,
    all_sites: token.allSites,
    sites: token.siteIds,
    conversions: token.conversions,
    allowed_ips: token.allowedIps.join("\n"),
    rate_limit: token.rateLimit,
  });
  return (
    <form
      className="grid max-w-3xl gap-5 rounded-lg bg-muted/30 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        form.put(token.url, { preserveScroll: true, onSuccess: onDone });
      }}
    >
      <TokenFields
        idPrefix={`t${token.id}`}
        data={form.data}
        errors={form.errors}
        sites={sites}
        rates={rates}
        onChange={(next) => form.setData((d) => ({ ...d, ...next }))}
      />
      <Hint>The expiry date can't be changed. Create a new token instead.</Hint>
      <div className="flex gap-2">
        <Button type="submit" size="sm" disabled={form.processing}>
          Save
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

function TokenFields({
  idPrefix,
  data,
  errors,
  sites,
  rates,
  onChange,
}: {
  idPrefix: string;
  data: Fields;
  errors: Partial<Record<string, string>>;
  sites: Site[];
  rates: Rates;
  onChange: (next: Partial<Fields>) => void;
}) {
  // An error on one of the picked sites comes back as "sites.0".
  const siteError = Object.entries(errors).find(([k]) => k === "sites" || k.startsWith("sites."))?.[1];
  return (
    <>
      <Field
        label="Name"
        htmlFor={`${idPrefix}-name`}
        hint="The system that will use it, such as Agency dashboard."
        error={errors.name}
      >
        <Input
          id={`${idPrefix}-name`}
          className="max-w-md"
          required
          maxLength={100}
          value={data.name}
          onChange={(e) => onChange({ name: e.target.value })}
        />
      </Field>
      <div className="grid gap-1.5">
        <SitePicker
          idPrefix={idPrefix}
          sites={sites}
          all={data.all_sites}
          picked={data.sites}
          onChange={(all_sites, picked) => onChange({ all_sites, sites: picked })}
          legend="Sites it can read"
          hint="Only the sites ticked below. To this token, the others don't exist."
        />
        {siteError && (
          <p role="alert" className="text-xs text-destructive">
            {siteError}
          </p>
        )}
      </div>
      <CheckField
        id={`${idPrefix}-conversions`}
        checked={data.conversions}
        onChange={(conversions) => onChange({ conversions })}
        hint="Conversion rates and order values. Leave off unless the other system needs them."
      >
        Can read conversions
      </CheckField>
      <Field
        label="Allowed addresses (optional)"
        htmlFor={`${idPrefix}-ips`}
        hint="The IP addresses of the servers that will use it, one per line. Ranges such as 203.0.113.0/24 work too. If the token leaks, it's no use from anywhere else. Leave empty to allow any address."
        error={errors.allowed_ips}
      >
        <Textarea
          id={`${idPrefix}-ips`}
          className="max-w-md font-mono text-xs"
          rows={3}
          value={data.allowed_ips}
          onChange={(e) => onChange({ allowed_ips: e.target.value })}
        />
      </Field>
      <Field label="Requests a minute" htmlFor={`${idPrefix}-rate`} error={errors.rate_limit}>
        <Input
          id={`${idPrefix}-rate`}
          type="number"
          className="w-28"
          required
          min={rates.min}
          max={rates.max}
          value={data.rate_limit}
          onChange={(e) => onChange({ rate_limit: e.target.value })}
        />
      </Field>
    </>
  );
}
