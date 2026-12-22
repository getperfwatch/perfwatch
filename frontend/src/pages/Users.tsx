import { Fragment, useState } from "react";
import { router, useForm, usePage } from "@inertiajs/react";
import { Check } from "lucide-react";
import { PlainShell } from "@/layouts/PlainShell";
import { ErrorBox } from "@/components/flash";
import { SitePicker } from "@/components/site-picker";
import { Code, ConfirmAction, Field, NativeSelect, Section, Tag } from "@/components/kit";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { SharedProps } from "@/lib/types";

type User = {
  id: number;
  name: string;
  email: string;
  role: string;
  me: boolean;
  lastLogin: string;
  url: string;
  allSites: boolean;
  siteIds: number[];
  twoFactor: boolean;
  twoFactorUrl: string;
};
type SiteRef = { id: number; name: string };

type Props = {
  users: User[];
  roles: Record<string, string>;
  sites: SiteRef[];
  providers: string[];
  domains: string[];
  callback: string;
  storeUrl: string;
};

const join = (xs: string[], last = " or ") =>
  xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")}${last}${xs[xs.length - 1]}`;

export default function Users({ users, roles, sites, providers, domains, callback, storeUrl }: Props) {
  const { errors } = usePage<SharedProps>().props;
  const form = useForm({
    name: "",
    email: "",
    role: "viewer",
    all_sites: true,
    sites: [] as number[],
  });
  const [open, setOpen] = useState<number | null>(null);

  return (
    <PlainShell
      section="users"
      title="Users"
      intro="Admins add sites, change settings and manage users, and see every site. Viewers see the dashboards of the sites they’re given (every site, unless you pick some) and can run tests. Accessibility testers are viewers who can also record accessibility results by hand. What each role can do is listed below the users."
    >
      <ErrorBox errors={[errors.role, errors.user]} />
      <Section>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Email</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Sites</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((u) => (
                <Fragment key={u.id}>
                  <TableRow>
                    <TableCell className="font-medium whitespace-nowrap">
                      {u.name} {u.me && <Tag>you</Tag>} {u.twoFactor && <Tag>2FA</Tag>}
                    </TableCell>
                    <TableCell>{u.email}</TableCell>
                    <TableCell>
                      <NativeSelect
                        className="h-8 w-36"
                        aria-label={`Role for ${u.name}`}
                        value={u.role}
                        onChange={(e) => router.put(u.url, { role: e.target.value }, { preserveScroll: true })}
                      >
                        {Object.entries(roles).map(([v, l]) => (
                          <option key={v} value={v}>
                            {l}
                          </option>
                        ))}
                      </NativeSelect>
                    </TableCell>
                    <TableCell className="whitespace-nowrap">
                      {u.role === "admin" ? (
                        <span className="text-muted-foreground">All (admin)</span>
                      ) : (
                        <Button
                          variant="outline"
                          size="sm"
                          aria-expanded={open === u.id}
                          onClick={() => setOpen(open === u.id ? null : u.id)}
                        >
                          {u.allSites ? "All sites" : `${u.siteIds.length} of ${sites.length}`}
                        </Button>
                      )}
                    </TableCell>
                    <TableCell className="text-muted-foreground">{u.lastLogin}</TableCell>
                    <TableCell className="text-right whitespace-nowrap">
                      {u.twoFactor && !u.me && (
                        <ConfirmAction
                          url={u.twoFactorUrl}
                          title={`Reset two-factor for ${u.name}?`}
                          description="Their authenticator app and recovery codes stop working, and they can sign in with just their password. They can set it up again on their account page."
                          confirm="Reset"
                        >
                          Reset 2FA
                        </ConfirmAction>
                      )}{" "}
                      {!u.me && (
                        <ConfirmAction
                          url={u.url}
                          title={`Remove ${u.name}?`}
                          description="They lose access straight away."
                        >
                          Remove
                        </ConfirmAction>
                      )}
                    </TableCell>
                  </TableRow>
                  {open === u.id && u.role !== "admin" && (
                    <TableRow>
                      <TableCell colSpan={6} className="bg-muted/30">
                        <SitePicker
                          idPrefix={`u${u.id}`}
                          sites={sites}
                          all={u.allSites}
                          picked={u.siteIds}
                          onChange={(all, picked) =>
                            router.put(u.url, { all_sites: all, sites: picked }, { preserveScroll: true })
                          }
                        />
                      </TableCell>
                    </TableRow>
                  )}
                </Fragment>
              ))}
            </TableBody>
          </Table>
        </div>
      </Section>

      <RoleGrid />

      <Section
        title="Add a person"
        description={
          <>
            They get a temporary password, shown once after you add them.
            {providers.length > 0 && ` They can also sign in with ${join(providers)} using this email.`}
          </>
        }
      >
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_10rem_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(storeUrl, {
              preserveScroll: true,
              onSuccess: () => form.reset(),
            });
          }}
        >
          <Field label="Name" htmlFor="u-name" error={form.errors.name}>
            <Input
              id="u-name"
              required
              maxLength={100}
              value={form.data.name}
              onChange={(e) => form.setData("name", e.target.value)}
            />
          </Field>
          <Field label="Email" htmlFor="u-email" error={form.errors.email}>
            <Input
              id="u-email"
              type="email"
              required
              value={form.data.email}
              onChange={(e) => form.setData("email", e.target.value)}
            />
          </Field>
          <Field label="Role" htmlFor="u-role" error={form.errors.role}>
            <NativeSelect id="u-role" value={form.data.role} onChange={(e) => form.setData("role", e.target.value)}>
              {Object.entries(roles).map(([v, l]) => (
                <option key={v} value={v}>
                  {l}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Button type="submit" disabled={form.processing}>
            Add person
          </Button>
          {form.data.role !== "admin" && sites.length > 0 && (
            <div className="sm:col-span-4">
              <SitePicker
                idPrefix="new"
                sites={sites}
                all={form.data.all_sites}
                picked={form.data.sites}
                onChange={(all, picked) => form.setData((d) => ({ ...d, all_sites: all, sites: picked }))}
              />
            </div>
          )}
        </form>
      </Section>

      <Section title="Single sign-on">
        {providers.length ? (
          <p className="text-sm leading-relaxed">
            Enabled: {providers.join(", ")}.{" "}
            {domains.length ? (
              `Anyone with an email at ${domains.join(", ")} gets a viewer account the first time they sign in.`
            ) : (
              <>
                Only people already added here can sign in with it. Set <Code>SSO_ALLOWED_DOMAINS</Code> in{" "}
                <Code>.env</Code> to let your whole company in.
              </>
            )}
          </p>
        ) : (
          <p className="text-sm leading-relaxed">
            Off. To let people sign in with Google or GitHub, set <Code>GOOGLE_CLIENT_ID</Code> and{" "}
            <Code>GOOGLE_CLIENT_SECRET</Code> (or the <Code>GITHUB_</Code> pair) in <Code>.env</Code> and run{" "}
            <Code>docker compose up -d</Code>. Use <Code>{callback}</Code> as the redirect URL.
          </p>
        )}
      </Section>
    </PlainShell>
  );
}

/** What each role can do. Keep in step with routes/web.php and the README's "Users and roles". */
const ROLE_GRID: [string, Cell, Cell, Cell][] = [
  [
    "See dashboards, real-visitor data, lab results, uptime, releases and reports",
    "Their sites",
    "Their sites",
    "All sites",
  ],
  ["Run lab tests, staging checks, experiments, user flows and accessibility scans", true, true, true],
  ["Download PDF reports and accessibility statements", true, true, true],
  ["Add release notes, review releases and dismiss notices", true, true, true],
  ["Delete release notes", "Their own", "Their own", "Any"],
  ["Own account: password, two-factor, weekly email, alerts, tokens for AI assistants", true, true, true],
  ["Record accessibility results by hand, add screenshot evidence, mark issues", false, true, true],
  ["Add, change or delete sites, page templates, targets, budgets, flows, staging and scan URLs", false, false, true],
  ["Share links, public status pages, webhooks and monthly report emails", false, false, true],
  ["API access for other systems (integration tokens)", false, false, true],
  ["Users and roles, install settings, email, backups, audit log and system status", false, false, true],
];

type Cell = boolean | string;

function GridCell({ value }: { value: Cell }) {
  if (value === true) {
    return (
      <>
        <Check className="size-4 text-primary" aria-hidden="true" />
        <span className="sr-only">Yes</span>
      </>
    );
  }
  if (value === false) {
    return (
      <>
        <span className="text-muted-foreground" aria-hidden="true">
          –
        </span>
        <span className="sr-only">No</span>
      </>
    );
  }
  return <>{value}</>;
}

function RoleGrid() {
  return (
    <Section
      title="What each role can do"
      description="“Their sites” is every site unless you pick some for that person. Anyone without an account can be given a read-only share link to one site instead (Site settings)."
    >
      <div className="overflow-x-auto">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Can…</TableHead>
              <TableHead>Viewer</TableHead>
              <TableHead>Accessibility tester</TableHead>
              <TableHead>Admin</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {ROLE_GRID.map(([what, ...cells]) => (
              <TableRow key={what}>
                <TableHead scope="row" className="whitespace-normal font-normal">
                  {what}
                </TableHead>
                {cells.map((c, i) => (
                  <TableCell key={i}>
                    <GridCell value={c} />
                  </TableCell>
                ))}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
    </Section>
  );
}
