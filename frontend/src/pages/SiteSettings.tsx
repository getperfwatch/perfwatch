import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useState, type ReactNode } from "react";
import { useForm, usePage } from "@inertiajs/react";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { AppShell } from "@/layouts/AppShell";
import { PlainShell } from "@/layouts/PlainShell";
import { AppLink } from "@/components/app-link";
import { ErrorBox } from "@/components/flash";
import {
  CheckField,
  Code,
  ConfirmAction,
  CopyBlock,
  Field,
  Hint,
  NativeSelect,
  PostButton,
  Section,
  JumpNav,
} from "@/components/kit";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ALL, LABELS, NAMES, value } from "@/lib/fmt";
import type { SharedProps, ShellProps } from "@/lib/types";

type Form = {
  name: string;
  origin: string;
  sample_rate: number;
  lab_urls: string;
  lab_interval_minutes: number;
  competitors: string;
  psi_enabled: boolean;
  lab_competitors: boolean;
  lab_competitors_desktop: boolean;
  query_params: string;
  conversions_enabled: boolean;
  capture_console: boolean;
  spa_enabled: boolean;
  heatmaps_enabled: boolean;
  heatmap_sample: number;
  heatmaps_in_report: boolean;
  uptime_enabled: boolean;
  uptime_path: string;
  uptime_interval: number;
  lab_auto: number;
  exclude: string;
  live_hosts: string;
};

type LabPick = { type: string; url: string; views: number };

type Common = {
  form: Form;
  exists: boolean;
  cruxOwn: string | null;
  cruxGlobal: boolean;
  defaultQueryParams: string;
  yourAddress: string;
  labPicks: LabPick[] | null;
  leftOutHosts: { host: string; views: number }[];
};
type Create = Common & { exists: false; storeUrl: string };
type Edit = Common &
  ShellProps & {
    exists: true;
    snippet: string;
    deployCmd: string;
    ci: { github: string; bitbucket: string };
    ciScript: string;
    pageTypes: string[];
    templates: {
      id: number;
      name: string;
      pattern: string;
      owner: string | null;
      destroyUrl: string;
    }[];
    targets: {
      type: string;
      metric: string;
      value: number;
      destroyUrl: string;
    }[];
    budgets: {
      path: string;
      device: string;
      metric: string;
      value: number;
      text: string;
      destroyUrl: string;
    }[];
    budgetMetrics: {
      key: string;
      label: string;
      unit: string;
      dir: "min" | "max";
    }[];
    labPaths: string[];
    shares: {
      id: number;
      label: string;
      created: string;
      expires: string | null;
      lastUsed: string;
      destroyUrl: string;
    }[];
    shareUrl: string | null;
    statusPage: {
      enabled: boolean;
      title: string;
      responseTimes: boolean;
      indexable: boolean;
      url: string | null;
      jsonUrl: string | null;
      updateUrl: string;
      regenerateUrl: string;
      uptimeOn: boolean;
    };
    urls: {
      update: string;
      destroy: string;
      template: string;
      target: string;
      budget: string;
      share: string;
      reportSchedule: string;
      reportSend: string;
      webhook: string;
      webhookTest: string;
    };
    webhook: { kind: string; masked: string; mode: "also" | "instead" } | null;
    globalWebhook: boolean;
    reportMail: {
      recipients: string;
      lastSent: string | null;
      pending: string | null;
      error: string | null;
      mailReady: boolean;
    };
  };

const INTERVALS: [number, string][] = [
  [60, "1 hour"],
  [180, "3 hours"],
  [360, "6 hours"],
  [720, "12 hours"],
  [1440, "day"],
];

export default function SiteSettings(props: Create | Edit) {
  const { nav } = usePage<SharedProps>().props;
  if (!props.exists) {
    return (
      <PlainShell
        section="new"
        title="Add a site"
        back={{ href: nav?.sites ?? "/", label: "All sites" }}
        intro="Enter the site's address. You get a snippet to paste into its pages; data starts arriving with the first visit."
      >
        <SettingsForm {...props} action={props.storeUrl} />
      </PlainShell>
    );
  }
  const p = props;
  return (
    <AppShell
      shell={p}
      title="Site settings"
      intro={`Collection, lab tests, page templates, targets and sharing for ${p.site.name}.`}
    >
      <JumpNav
        items={[
          { id: "install", label: "Install" },
          { id: "collection", label: "Collection & tests" },
          { id: "status-page", label: "Status page" },
          { id: "templates", label: "Templates" },
          { id: "targets", label: "Targets" },
          { id: "budgets", label: "Lab budgets" },
          { id: "sharing", label: "Sharing" },
          { id: "report-email", label: "Monthly email" },
          { id: "site-webhook", label: "Alerts" },
          { id: "remove", label: "Delete" },
        ]}
      />
      <Section
        id="install"
        title="Install"
        description={
          <>
            Paste this just before <Code>&lt;/head&gt;</Code> on every page, or add it once to your site's layout
            template or tag manager.
          </>
        }
      >
        <div className="grid gap-3">
          <CopyBlock text={p.snippet} />
          <Hint>Optional: mark releases on the charts by calling this from your deploy pipeline.</Hint>
          <CopyBlock text={p.deployCmd} />
          <details className="group">
            <summary className="cursor-pointer text-sm text-primary hover:underline">
              Or use a ready-made CI config
            </summary>
            <div className="mt-2 grid gap-2">
              <Hint>
                A deploy pipeline with PerfWatch added. Keep your own deploy steps (the &ldquo;Deploy to&rdquo;
                placeholders) and add PerfWatch&rsquo;s step after each one. When a pull request is opened and on each
                push, after the staging deploy, it lab-tests what staging now serves, reports on the pull request and
                fails the run if a page misses your budgets. Staging is locked from deploy to check, so another pull
                request can&rsquo;t deploy over it mid-check. On <Code>main</Code>, after the live deploy, it marks the
                release.
                {p.ci.github.includes("staging.example.com") &&
                  " Add your staging host under Staging checks to fill in its address."}
              </Hint>
              <Tabs defaultValue="github" className="min-w-0 gap-3">
                <TabsList>
                  <TabsTrigger value="github">GitHub</TabsTrigger>
                  <TabsTrigger value="bitbucket">Bitbucket</TabsTrigger>
                  <TabsTrigger value="other">Other CI</TabsTrigger>
                </TabsList>
                <TabsContent value="github" className="grid gap-2">
                  <Hint>
                    Save the deploy token as a repository secret named <Code>PERFWATCH_TOKEN</Code>. The result is
                    commented on the pull request with the workflow's own token. One run waits while staging is in use,
                    and a newer one replaces it: that pull request&rsquo;s next push or a re-run checks it.
                  </Hint>
                  <CopyBlock text={p.ci.github} />
                </TabsContent>
                <TabsContent value="bitbucket" className="grid gap-2">
                  <Hint>
                    Add the deploy token as a secured repository variable named <Code>PERFWATCH_TOKEN</Code>. The result
                    shows in the pull request's Reports panel and Tests tab. Bitbucket doesn't queue deployments: if
                    staging is in use, any later pipeline halts, even the same pull request&rsquo;s next push, until
                    someone presses Resume (on the newest push). For a comment too, add{" "}
                    <Code>PERFWATCH_BITBUCKET_TOKEN</Code>: an access token with pull request write access, or an
                    Atlassian API token with <Code>PERFWATCH_BITBUCKET_USER</Code> set to its account's email.
                  </Hint>
                  <CopyBlock text={p.ci.bitbucket} />
                </TabsContent>
                <TabsContent value="other" className="grid gap-2">
                  <Hint>
                    Any CI system that can run a shell script: set <Code>PERFWATCH_URL</Code>,{" "}
                    <Code>PERFWATCH_TOKEN</Code> and, to check staging, <Code>PERFWATCH_BASE_URL</Code>, then run the
                    script. Or use the image <Code>ghcr.io/getperfwatch/perfwatch-ci:1</Code>, which has it as{" "}
                    <Code>perfwatch</Code>. It writes <Code>perfwatch-report/junit.xml</Code> for your CI's test report
                    and exits 1 when the check fails.
                  </Hint>
                  <CopyBlock
                    text={`curl -fsS ${p.ciScript} -o perfwatch.sh\nsh perfwatch.sh check   # or: sh perfwatch.sh deploy`}
                  />
                </TabsContent>
              </Tabs>
            </div>
          </details>
        </div>
      </Section>
      <SettingsForm {...p} action={p.urls.update} />
      {/* Straight after the form, whose last field is the uptime check it's built from. */}
      <StatusPage {...p} />
      <Templates {...p} />
      <Targets {...p} />
      <Budgets {...p} />
      <Sharing {...p} />
      <ReportEmails {...p} />
      <AlertWebhookSection {...p} />
      <Section
        id="remove"
        title="Delete site"
        description="Stops collecting, removes the site from the dashboard and deletes everything collected for it: page views, errors, lab tests, CrUX history, uptime checks and accessibility scans. The snippet on the site will be ignored."
      >
        <DeleteSite name={p.site.name} url={p.urls.destroy} />
      </Section>
    </AppShell>
  );
}

function SettingsForm({
  form: initial,
  exists,
  cruxOwn,
  cruxGlobal,
  defaultQueryParams,
  yourAddress,
  labPicks,
  leftOutHosts,
  action,
}: Common & { action: string }) {
  const { nav } = usePage<SharedProps>().props;
  const form = useForm({ ...initial, crux_key: "", crux_remove: false });
  const set =
    (
      k:
        | "name"
        | "origin"
        | "lab_urls"
        | "competitors"
        | "crux_key"
        | "query_params"
        | "exclude"
        | "live_hosts"
        | "uptime_path",
    ) =>
    (e: { target: { value: string } }) =>
      form.setData(k, e.target.value);
  const settings = (text: string): ReactNode =>
    nav ? (
      <AppLink className="text-primary hover:underline" href={`${nav.appSettings}#crux`}>
        {text}
      </AppLink>
    ) : (
      text
    );

  return (
    <Section id="collection" title={exists ? "Collection & lab tests" : "Site details"}>
      <form
        className="grid gap-8"
        onSubmit={(e) => {
          e.preventDefault();
          const opts = {
            preserveScroll: true,
            onSuccess: () => form.setData("crux_key", ""),
          };
          if (exists) form.put(action, opts);
          else form.post(action, opts);
        }}
      >
        <ErrorBox errors={Object.keys(form.errors).length > 1 ? ["Some fields need fixing, marked below."] : []} />
        <FormGroup title="The site">
          <div className="grid gap-5 sm:grid-cols-2">
            <Field label="Name" htmlFor="s-name" error={form.errors.name}>
              <Input
                id="s-name"
                required
                maxLength={100}
                placeholder="Main store"
                value={form.data.name}
                onChange={set("name")}
              />
            </Field>
            <Field
              label="Site address"
              htmlFor="s-origin"
              hint="Page views from other domains are ignored. Subdomains of this address count."
              error={form.errors.origin}
            >
              <Input
                id="s-origin"
                type="url"
                required
                placeholder="https://www.example.com"
                value={form.data.origin}
                onChange={set("origin")}
              />
            </Field>
          </div>
        </FormGroup>
        <MoreOptions open={exists}>
          <FormGroup
            title="What's collected"
            description="Privacy and what the snippet records. Changes here apply from now on."
          >
            <Field
              label="Collect from this share of page views"
              htmlFor="s-sample"
              hint="100% is fine for most sites. Lower it on very busy sites to save storage."
              error={form.errors.sample_rate}
            >
              <div className="flex items-center gap-2">
                <Input
                  id="s-sample"
                  type="number"
                  min={1}
                  max={100}
                  step={1}
                  required
                  className="w-24"
                  value={form.data.sample_rate}
                  onChange={(e) => form.setData("sample_rate", Number(e.target.value))}
                />
                <span className="text-sm text-muted-foreground">%</span>
              </div>
            </Field>
            <Field
              label="Query parameters to keep"
              htmlFor="s-params"
              error={form.errors.query_params}
              hint={
                <>
                  Every other parameter is removed from page URLs before they're stored, so things like email addresses,
                  reset tokens and order numbers in links never reach the database. Separate names with commas;{" "}
                  <Code>*</Code> is a wildcard, so <Code>utm_*</Code> keeps all campaign tags. Leave empty to keep none.
                  {form.data.query_params !== defaultQueryParams && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() => form.setData("query_params", defaultQueryParams)}
                      >
                        Use the default ({defaultQueryParams})
                      </button>
                    </>
                  )}
                </>
              }
            >
              <Input
                id="s-params"
                maxLength={1000}
                spellCheck={false}
                placeholder="utm_*, page"
                value={form.data.query_params}
                onChange={set("query_params")}
              />
            </Field>
            <Field
              label="Leave out traffic from"
              htmlFor="s-exclude"
              error={form.errors.exclude}
              hint={
                <>
                  One per line. An IP address or range (like <Code>203.0.113.0/24</Code>) leaves out visits from that
                  address; anything else leaves out browsers whose user agent contains that text, like{" "}
                  <Code>Pingdom</Code>. Use it for your own office or team and for monitoring tools, so testing doesn't
                  move the numbers. Lab tools such as Lighthouse are left out already. Applies from now on, not to data
                  already collected.
                  {yourAddress && !form.data.exclude.split(/\r?\n/).some((l) => l.trim() === yourAddress) && (
                    <>
                      {" "}
                      <button
                        type="button"
                        className="text-primary hover:underline"
                        onClick={() =>
                          form.setData("exclude", [form.data.exclude.trimEnd(), yourAddress].filter(Boolean).join("\n"))
                        }
                      >
                        Add your current address ({yourAddress})
                      </button>
                    </>
                  )}
                </>
              }
            >
              <Textarea
                id="s-exclude"
                rows={3}
                spellCheck={false}
                className="font-mono text-sm"
                placeholder={"203.0.113.7\nUptimeRobot"}
                value={form.data.exclude}
                onChange={set("exclude")}
              />
            </Field>
            <Field
              label="Count page views from"
              htmlFor="s-live-hosts"
              error={form.errors.live_hosts}
              hint={
                <>
                  Page views are counted from the site's own address and its subdomains, except subdomains named like a
                  staging copy (<Code>staging.</Code>, <Code>dev.</Code>, <Code>uat.</Code>, <Code>test.</Code>,{" "}
                  <Code>preview.</Code>, <Code>demo.</Code>) and the staging hosts set for staging checks, so a copy of
                  the live database doesn't add to the live numbers. List hosts here to count them anyway, one per line,
                  or <Code>*.example.com</Code> for all of a domain's subdomains. Another domain can go here too.
                  Applies within a minute, not to page views already left out.
                  {leftOutHosts
                    .filter((h) => !form.data.live_hosts.split(/[\s,]+/).includes(h.host))
                    .slice(0, 5)
                    .map((h) => (
                      <span key={h.host} className="block">
                        Left out this week: {h.host} ({h.views.toLocaleString()} page {h.views === 1 ? "view" : "views"}
                        ).{" "}
                        <button
                          type="button"
                          className="text-primary hover:underline"
                          onClick={() =>
                            form.setData(
                              "live_hosts",
                              [form.data.live_hosts.trimEnd(), h.host].filter(Boolean).join("\n"),
                            )
                          }
                        >
                          Count {h.host}
                        </button>
                      </span>
                    ))}
                </>
              }
            >
              <Textarea
                id="s-live-hosts"
                rows={2}
                spellCheck={false}
                className="font-mono text-sm"
                placeholder="demo.example.com"
                value={form.data.live_hosts}
                onChange={set("live_hosts")}
              />
            </Field>
            <CheckField
              id="s-conv"
              checked={form.data.conversions_enabled}
              onChange={(v) => form.setData("conversions_enabled", v)}
              hint="Links each visit's pages together so the Conversions page can compare how fast pages were for visitors who bought or signed up with those who didn't. It uses a random ID kept in the browser tab's session storage, deleted when the tab closes. No cookies, and nothing that identifies a person. It is off by default. Storing an ID on a visitor’s device can need their consent in some places, so turn this on only after checking that for your visitors. The snippet stays the same: sites pick this up within about five minutes."
            >
              Track conversions
            </CheckField>
            <CheckField
              id="s-console"
              checked={form.data.capture_console}
              onChange={(v) => form.setData("capture_console", v)}
              hint="Also records console.error and console.warn calls on the Errors page, not just uncaught errors. Messages are cleaned of emails, long numbers and tokens before they're stored, but check your own logging doesn't print personal data. The snippet stays the same: sites pick this up within about five minutes."
            >
              Capture console errors and warnings
            </CheckField>
            <CheckField
              id="s-spa"
              checked={form.data.spa_enabled}
              onChange={(v) => form.setData("spa_enabled", v)}
              hint="For sites that change pages without a full reload (Hyvä checkout, PWA Studio, Next.js, Vue or React storefronts). Each route change becomes a page view of its own, marked “soft-navigation” in the Navigation filter, with its own LCP, INP and CLS and no TTFB. Chrome 151 and later report these; other browsers keep counting only full page loads. The first page's CLS and INP stop at the first route change instead of when the tab closes. The snippet stays the same: sites pick this up within about five minutes."
            >
              Track single-page-app navigations
            </CheckField>
            <CheckField
              id="s-heat"
              checked={form.data.heatmaps_enabled}
              onChange={(v) => form.setData("heatmaps_enabled", v)}
              hint="Records which elements visitors click and how far down they scroll. It never records what they type, text on the page or their IP address, and it uses no cookies. Single page views are added up into daily totals and deleted once the next day is over; the totals are kept for 90 days. Recording starts as soon as this is on, so first tell visitors in your privacy notice and give them the opt-out checkbox (see What PerfWatch collects in the docs). Some countries also need their consent. Adds a small script after the page has loaded. The snippet stays the same: sites pick this up within about five minutes, and turning it off stops it at once."
            >
              Record clicks and scrolling (heatmaps)
            </CheckField>
            {form.data.heatmaps_enabled && (
              <Field
                label="Record clicks and scrolling on this share of page views"
                htmlFor="s-heat-sample"
                hint="Separate from the share above. Lower it on very busy sites to save storage."
                error={form.errors.heatmap_sample}
              >
                <div className="flex items-center gap-2">
                  <Input
                    id="s-heat-sample"
                    type="number"
                    min={1}
                    max={100}
                    step={1}
                    required
                    className="w-24"
                    value={form.data.heatmap_sample}
                    onChange={(e) => form.setData("heatmap_sample", Number(e.target.value))}
                  />
                  <span className="text-sm text-muted-foreground">%</span>
                </div>
              </Field>
            )}
            {form.data.heatmaps_enabled && (
              <CheckField
                id="s-heat-report"
                checked={form.data.heatmaps_in_report}
                onChange={(v) => form.setData("heatmaps_in_report", v)}
                hint="Adds a page of totals to the monthly client report: what people click most, where clicks go wrong and how far down they scroll. Left out when a month has fewer than 50 recorded page views. Share links still don’t show any of it."
              >
                Include clicks and scrolling in the client report
              </CheckField>
            )}
          </FormGroup>
          <FormGroup title="Lab tests" description="Scheduled Lighthouse runs in a test browser.">
            <Field
              label="Pages to lab-test"
              htmlFor="s-lab"
              hint="One full URL per line. Pick one page per important template. Leave empty to test the home page."
              error={form.errors.lab_urls}
            >
              <Textarea
                id="s-lab"
                rows={4}
                placeholder={"https://www.example.com/\nhttps://www.example.com/products/example"}
                value={form.data.lab_urls}
                onChange={set("lab_urls")}
              />
            </Field>
            <Field
              label="Also lab-test pages picked from real traffic"
              htmlFor="s-lab-auto"
              className="max-w-md"
              hint={
                <>
                  The most-visited URL of each of the busiest page types over the last 7 days, refreshed once a day,
                  tested along with the pages above.
                  {labPicks && labPicks.length > 0 && (
                    <span className="mt-1 block">
                      Picked now:{" "}
                      {labPicks.map((p, i) => (
                        <span key={p.url}>
                          {i > 0 && ", "}
                          <Code>{p.url.replace(/^https?:\/\/[^/]+/, "") || "/"}</Code> ({p.type})
                        </span>
                      ))}
                      .
                    </span>
                  )}
                  {labPicks && labPicks.length === 0 && form.data.lab_auto > 0 && (
                    <span className="mt-1 block">No pages picked yet: there are no page views in the last 7 days.</span>
                  )}
                </>
              }
              error={form.errors.lab_auto}
            >
              <NativeSelect
                id="s-lab-auto"
                value={form.data.lab_auto}
                onChange={(e) => form.setData("lab_auto", Number(e.target.value))}
              >
                <option value={0}>Off</option>
                {[3, 5, 10].map((n) => (
                  <option key={n} value={n}>
                    Top {n} page types
                  </option>
                ))}
              </NativeSelect>
            </Field>
            <Field
              label="Lab test every"
              htmlFor="s-interval"
              error={form.errors.lab_interval_minutes}
              className="max-w-48"
            >
              <NativeSelect
                id="s-interval"
                value={form.data.lab_interval_minutes}
                onChange={(e) => form.setData("lab_interval_minutes", Number(e.target.value))}
              >
                {INTERVALS.map(([m, l]) => (
                  <option key={m} value={m}>
                    {l}
                  </option>
                ))}
              </NativeSelect>
            </Field>
          </FormGroup>
          <FormGroup
            title="Google data and competitors"
            description="CrUX field data from Chrome users, PageSpeed Insights, and how you compare."
          >
            <Field
              label="Competitors to benchmark in CrUX"
              htmlFor="s-comp"
              hint="One address per line. Each one adds two CrUX requests a day (mobile and desktop)."
              error={form.errors.competitors}
            >
              <Textarea
                id="s-comp"
                rows={3}
                placeholder="https://www.competitor.com"
                value={form.data.competitors}
                onChange={set("competitors")}
              />
            </Field>
            <Field
              label="CrUX API key for this site"
              htmlFor="s-crux"
              error={form.errors.crux_key}
              hint={
                <>
                  {cruxOwn ? (
                    "This site uses its own key."
                  ) : cruxGlobal ? (
                    <>
                      Leave empty to use the default key from {settings("Settings")}. Add one to keep this site's CrUX
                      usage in its own Google Cloud project.
                    </>
                  ) : (
                    <>There's no default key in {settings("Settings")}, so this site gets no CrUX data without one.</>
                  )}{" "}
                  It's checked with Google before saving.
                </>
              }
            >
              <Input
                id="s-crux"
                type="password"
                autoComplete="off"
                spellCheck={false}
                maxLength={200}
                placeholder={
                  cruxOwn
                    ? `Saved (${cruxOwn}), leave empty to keep it`
                    : cruxGlobal
                      ? "Optional: leave empty to use the default key"
                      : "AIza…"
                }
                value={form.data.crux_key}
                onChange={set("crux_key")}
              />
            </Field>
            {cruxOwn && (
              <CheckField
                id="s-crux-remove"
                checked={form.data.crux_remove}
                onChange={(v) => form.setData("crux_remove", v)}
              >
                Remove this site's key{cruxGlobal ? " and use the default" : ""}
              </CheckField>
            )}
            <CheckField
              id="s-psi"
              checked={form.data.psi_enabled}
              onChange={(v) => form.setData("psi_enabled", v)}
              hint="Once a day, and with “Run tests now”. A second opinion from Google's own servers, shown next to the lab results. It uses the CrUX key above, which also needs the PageSpeed Insights API allowed in Google Cloud. Each page costs one request per device per day."
            >
              Also run Google PageSpeed Insights on the lab pages
            </CheckField>
            <CheckField
              id="s-lab-comp"
              checked={form.data.lab_competitors}
              onChange={(v) => form.setData("lab_competitors", v)}
              hint="Once a day at a quiet time, the homepage of each competitor above (the first 5) goes through the same lab test as yours, so the Lab page can set your results beside theirs. Each one adds three Lighthouse runs per device per day to the lab queue. Their results never affect your scores, alerts or reports."
            >
              Also lab-test the competitors
            </CheckField>
            {form.data.lab_competitors && (
              <div className="ml-6">
                <CheckField
                  id="s-lab-comp-desktop"
                  checked={form.data.lab_competitors_desktop}
                  onChange={(v) => form.setData("lab_competitors_desktop", v)}
                  hint="Mobile is always tested. Desktop doubles the runs."
                >
                  Test desktop as well
                </CheckField>
              </div>
            )}
          </FormGroup>
          <FormGroup title="Uptime">
            <CheckField
              id="s-uptime"
              checked={form.data.uptime_enabled}
              onChange={(v) => form.setData("uptime_enabled", v)}
              hint="PerfWatch requests a page on the site from this server and records whether it answered, the status and how long it took. Two failed checks in a row count as down: people with regression alerts on get an email, the chat webhook gets a message, and again when it's back."
            >
              Check the site is up
            </CheckField>
            {form.data.uptime_enabled && (
              <div className="ml-6 grid gap-3 sm:grid-cols-[1fr_12rem]">
                <Field
                  label="Page to check"
                  htmlFor="s-uptime-path"
                  error={form.errors.uptime_path}
                  hint={
                    <>
                      A path on {form.data.origin || "the site"}. A small page such as <Code>/</Code> or a health check
                      works best.
                    </>
                  }
                >
                  <Input
                    id="s-uptime-path"
                    maxLength={500}
                    spellCheck={false}
                    placeholder="/"
                    value={form.data.uptime_path}
                    onChange={set("uptime_path")}
                  />
                </Field>
                <Field label="Every" htmlFor="s-uptime-int" error={form.errors.uptime_interval}>
                  <NativeSelect
                    id="s-uptime-int"
                    value={form.data.uptime_interval}
                    onChange={(e) => form.setData("uptime_interval", Number(e.target.value))}
                  >
                    {[1, 5, 15].map((n) => (
                      <option key={n} value={n}>
                        {n === 1 ? "minute" : `${n} minutes`}
                      </option>
                    ))}
                  </NativeSelect>
                </Field>
              </div>
            )}
          </FormGroup>
        </MoreOptions>
        <div
          className={cn(
            "flex flex-wrap items-center gap-3",
            exists &&
              form.isDirty &&
              "sticky bottom-0 z-[4] -mx-4 border-t bg-card/95 px-4 py-3 backdrop-blur sm:-mx-6 sm:px-6",
          )}
        >
          <Button type="submit" disabled={form.processing}>
            {exists ? "Save settings" : "Add site and get snippet"}
          </Button>
          {exists && form.isDirty && <span className="text-sm text-muted-foreground">You have unsaved changes.</span>}
        </div>
      </form>
    </Section>
  );
}

function Templates({ templates, urls }: Edit) {
  const form = useForm({ name: "", pattern: "", owner: "" });
  return (
    <Section
      id="templates"
      title="Page templates"
      description="Group URLs into templates (product page, category, checkout) so results show per template and owning team. The first match wins; anything unmatched is “Other”."
    >
      <div className="grid gap-4">
        {templates.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Template</TableHead>
                  <TableHead>Pattern</TableHead>
                  <TableHead>Owner</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {templates.map((t) => (
                  <TableRow key={t.id}>
                    <TableCell className="font-medium">{t.name}</TableCell>
                    <TableCell>
                      <Code>{t.pattern}</Code>
                    </TableCell>
                    <TableCell>{t.owner || "–"}</TableCell>
                    <TableCell className="text-right">
                      <ConfirmAction
                        url={t.destroyUrl}
                        title={`Remove the ${t.name} template?`}
                        description="Its pages fall back to the next matching template, or “Other”."
                      >
                        Remove
                      </ConfirmAction>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_1fr_1fr_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(urls.template, {
              preserveScroll: true,
              onSuccess: () => form.reset(),
            });
          }}
        >
          <Field label="Name" htmlFor="t-name" error={form.errors.name}>
            <Input
              id="t-name"
              required
              maxLength={100}
              placeholder="Product page"
              value={form.data.name}
              onChange={(e) => form.setData("name", e.target.value)}
            />
          </Field>
          <Field label="Path pattern" htmlFor="t-pattern" error={form.errors.pattern}>
            <Input
              id="t-pattern"
              required
              maxLength={255}
              placeholder="/products/*"
              value={form.data.pattern}
              onChange={(e) => form.setData("pattern", e.target.value)}
            />
          </Field>
          <Field label="Owner" htmlFor="t-owner" error={form.errors.owner}>
            <Input
              id="t-owner"
              maxLength={100}
              placeholder="Team Catalog"
              value={form.data.owner}
              onChange={(e) => form.setData("owner", e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={form.processing}>
            Add template
          </Button>
        </form>
        <Hint>
          <Code>*</Code> matches one path segment, <Code>**</Code> matches any depth, and a pattern starting with{" "}
          <Code>~</Code> is a regular expression.
        </Hint>
      </div>
    </Section>
  );
}

function Targets({ targets, pageTypes, urls }: Edit) {
  const form = useForm({ type: "*", metric: "lcp", value: "" });
  return (
    <Section
      id="targets"
      title="Performance targets"
      description="Your own goals for the 75th percentile, stricter than Google's if you like. They show on the overview, in “What needs attention” when missed, and in the weekly email."
    >
      <div className="grid gap-4">
        {targets.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page type</TableHead>
                  <TableHead>Metric</TableHead>
                  <TableHead className="text-right">Target p75</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {targets.map((t, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">{t.type === "*" ? "Whole site" : t.type}</TableCell>
                    <TableCell>{NAMES[t.metric as "lcp"] ?? t.metric}</TableCell>
                    <TableCell className="text-right tabular-nums">{value(t.metric, t.value)}</TableCell>
                    <TableCell className="text-right">
                      <ConfirmAction url={t.destroyUrl} title="Remove this target?">
                        Remove
                      </ConfirmAction>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_10rem_8rem_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(urls.target, {
              preserveScroll: true,
              onSuccess: () => form.setData("value", ""),
            });
          }}
        >
          <Field label="Page type" htmlFor="g-type" error={form.errors.type}>
            <NativeSelect id="g-type" value={form.data.type} onChange={(e) => form.setData("type", e.target.value)}>
              <option value="*">Whole site</option>
              {pageTypes.map((t) => (
                <option key={t} value={t}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Metric" htmlFor="g-metric" error={form.errors.metric}>
            <NativeSelect
              id="g-metric"
              value={form.data.metric}
              onChange={(e) => form.setData("metric", e.target.value)}
            >
              {ALL.map((m) => (
                <option key={m} value={m}>
                  {LABELS[m]}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Target p75" htmlFor="g-value" error={form.errors.value}>
            <Input
              id="g-value"
              type="number"
              required
              min={0}
              step="any"
              placeholder={form.data.metric === "cls" ? "0.05" : "2000"}
              value={form.data.value}
              onChange={(e) => form.setData("value", e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={form.processing}>
            Save target
          </Button>
        </form>
        <Hint>
          Milliseconds for LCP, INP, FCP and TTFB (2000 = 2 s); a plain number for CLS (0.05). Google's “good” limits
          are LCP 2500, INP 200, CLS 0.1, FCP 1800 and TTFB 800. Saving a target for the same page type and metric
          replaces it.
        </Hint>
      </div>
    </Section>
  );
}

function Budgets({ budgets, budgetMetrics, labPaths, urls }: Edit) {
  const form = useForm({ path: "*", device: "*", metric: "js", value: "" });
  const metric = budgetMetrics.find((m) => m.key === form.data.metric);
  const label = (key: string) => budgetMetrics.find((m) => m.key === key)?.label ?? key;
  return (
    <Section
      id="budgets"
      title="Lab budgets"
      description="Hard limits for lab tests, such as “JavaScript under 500 KB” or “score at least 70”. Each page’s latest test shows pass or fail on the Lab page, a miss shows in “What needs attention”, and staging checks fail when they break one."
    >
      <div className="grid gap-4">
        {budgets.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Page</TableHead>
                  <TableHead>Device</TableHead>
                  <TableHead>Budget</TableHead>
                  <TableHead className="text-right">Limit</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {budgets.map((b, i) => (
                  <TableRow key={i}>
                    <TableCell className="font-medium">
                      {b.path === "*" ? "Every tested page" : <Code>{b.path}</Code>}
                    </TableCell>
                    <TableCell>{b.device === "*" ? "Both" : b.device}</TableCell>
                    <TableCell>{label(b.metric)}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {b.metric === "score" ? "at least " : "under "}
                      {b.text}
                    </TableCell>
                    <TableCell className="text-right">
                      <ConfirmAction url={b.destroyUrl} title="Remove this budget?">
                        Remove
                      </ConfirmAction>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_8rem_10rem_8rem_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(urls.budget, {
              preserveScroll: true,
              onSuccess: () => form.setData("value", ""),
            });
          }}
        >
          <Field label="Page" htmlFor="b-path" error={form.errors.path}>
            <NativeSelect id="b-path" value={form.data.path} onChange={(e) => form.setData("path", e.target.value)}>
              <option value="*">Every tested page</option>
              {labPaths.map((p) => (
                <option key={p} value={p}>
                  {p}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field label="Device" htmlFor="b-device" error={form.errors.device}>
            <NativeSelect
              id="b-device"
              value={form.data.device}
              onChange={(e) => form.setData("device", e.target.value)}
            >
              <option value="*">Both</option>
              <option value="mobile">Mobile</option>
              <option value="desktop">Desktop</option>
            </NativeSelect>
          </Field>
          <Field label="Budget" htmlFor="b-metric" error={form.errors.metric}>
            <NativeSelect
              id="b-metric"
              value={form.data.metric}
              onChange={(e) => form.setData("metric", e.target.value)}
            >
              {budgetMetrics.map((m) => (
                <option key={m.key} value={m.key}>
                  {m.label}
                </option>
              ))}
            </NativeSelect>
          </Field>
          <Field
            label={metric?.dir === "min" ? "At least" : `Limit${metric?.unit ? ` (${metric.unit})` : ""}`}
            htmlFor="b-value"
            error={form.errors.value}
          >
            <Input
              id="b-value"
              type="number"
              required
              min={0}
              step="any"
              placeholder={
                {
                  score: "70",
                  cls: "0.1",
                  requests: "80",
                  lcp: "2500",
                  tbt: "300",
                  fcp: "1800",
                }[form.data.metric] ?? "500"
              }
              value={form.data.value}
              onChange={(e) => form.setData("value", e.target.value)}
            />
          </Field>
          <Button type="submit" variant="outline" disabled={form.processing}>
            Save budget
          </Button>
        </form>
        <Hint>
          Sizes are in KB of transfer (500 = 500 KB, 1024 = 1 MB); times in milliseconds. A budget for one page beats
          one for every page, and saving the same page, device and budget again replaces it.
        </Hint>
      </div>
    </Section>
  );
}

function ReportEmails({ reportMail, urls }: Edit) {
  const form = useForm({ recipients: reportMail.recipients });
  const send = useForm({});
  const on = reportMail.recipients.trim() !== "";
  return (
    <Section
      id="report-email"
      title="Monthly report by email"
      description="On the 1st of each month, last month's client report is emailed as a PDF to these addresses, each separately. Leave empty to turn it off."
    >
      <div className="grid gap-4">
        {!reportMail.mailReady && (
          <Hint>Email isn't set up yet, so nothing will be sent. Set it up under Settings, Email.</Hint>
        )}
        <ErrorBox errors={[reportMail.error ?? undefined]} />
        <form
          className="grid gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            form.put(urls.reportSchedule, { preserveScroll: true });
          }}
        >
          <Field label="Send to" htmlFor="rm-recipients" error={form.errors.recipients ?? firstError(form.errors)}>
            <Textarea
              id="rm-recipients"
              rows={3}
              placeholder={"marketing@client.example\nowner@client.example"}
              value={form.data.recipients}
              onChange={(e) => form.setData("recipients", e.target.value)}
            />
          </Field>
          <Hint>
            One address per line, up to 10.
            {on &&
              (reportMail.pending
                ? ` The ${reportMail.pending} report is being prepared now.`
                : reportMail.lastSent
                  ? ` Last sent: the ${reportMail.lastSent} report.`
                  : "")}
          </Hint>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.processing}>
              Save
            </Button>
            {on && (
              <Button
                type="button"
                variant="outline"
                disabled={send.processing || !reportMail.mailReady}
                onClick={() => send.post(urls.reportSend, { preserveScroll: true })}
              >
                Send last month's report now
              </Button>
            )}
          </div>
          <ErrorBox errors={Object.values(send.errors)} />
        </form>
      </div>
    </Section>
  );
}

function AlertWebhookSection({ webhook, globalWebhook, urls }: Edit) {
  const form = useForm({ url: "", mode: webhook?.mode ?? "also" });
  return (
    <Section
      id="site-webhook"
      title="Slack or Teams for this site"
      description="A channel of its own for this site: slowdowns, outages, certificates, and missed budgets and targets. Emails still go to the people who turned them on."
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(urls.webhook, {
            preserveScroll: true,
            onSuccess: () => form.setData("url", ""),
          });
        }}
      >
        <p className="text-sm">
          {webhook ? (
            <>
              <strong>Posting to {webhook.kind}</strong> at <Code>{webhook.masked}</Code>.
            </>
          ) : (
            <>
              <strong>Not set up</strong>.{" "}
              {globalWebhook
                ? "Alerts for this site go to the install-wide channel."
                : "Alerts for this site go by email only."}
            </>
          )}
        </p>
        <Field
          label={webhook ? "Replace with a new webhook address" : "Webhook address"}
          htmlFor="sw-url"
          error={form.errors.url}
          hint="A Slack incoming webhook, a Teams Workflows webhook or a Discord channel webhook. PerfWatch posts a hello when you save, to check it."
        >
          <Input
            id="sw-url"
            type="url"
            autoComplete="off"
            spellCheck={false}
            placeholder="https://hooks.slack.com/services/…"
            value={form.data.url}
            onChange={(e) => form.setData("url", e.target.value)}
          />
        </Field>
        <Field label="Install-wide channel" htmlFor="sw-mode">
          <NativeSelect
            id="sw-mode"
            value={form.data.mode}
            onChange={(e) => form.setData("mode", e.target.value as "also" | "instead")}
          >
            <option value="also">Post here as well as the install-wide channel</option>
            <option value="instead">Post here instead of the install-wide channel</option>
          </NativeSelect>
        </Field>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={form.processing || (!webhook && form.data.url.trim() === "")}>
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
                title="Remove this site's webhook?"
                description="Alerts for this site go back to the install-wide channel."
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

function firstError(errors: Record<string, string>): string | undefined {
  return Object.values(errors)[0];
}

function StatusPage({ statusPage: sp }: Edit) {
  const form = useForm({
    enabled: sp.enabled,
    title: sp.title,
    response_times: sp.responseTimes,
    indexable: sp.indexable,
  });
  return (
    <Section
      id="status-page"
      title="Public status page"
      description="An optional page anyone can open without an account, built from this site's uptime checks: current state, 90 days of history, uptime percentages and recent incidents. It shows nothing else about the site or your other sites."
    >
      <form
        className="grid max-w-2xl gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          form.put(sp.updateUrl, { preserveScroll: true });
        }}
      >
        <CheckField
          id="sp-enabled"
          checked={form.data.enabled}
          onChange={(v) => form.setData("enabled", v)}
          hint={
            sp.uptimeOn
              ? "Anyone with the address can view it. The address can't be guessed."
              : "Uptime checks are off for this site, so the page will say there are no recent checks. Turn them on above."
          }
        >
          Turn on the public status page
        </CheckField>
        <Field label="Title" htmlFor="sp-title" hint="Leave empty to use the site name.">
          <Input
            id="sp-title"
            maxLength={100}
            value={form.data.title}
            onChange={(e) => form.setData("title", e.target.value)}
          />
        </Field>
        <CheckField id="sp-ms" checked={form.data.response_times} onChange={(v) => form.setData("response_times", v)}>
          Show response times
        </CheckField>
        <CheckField
          id="sp-index"
          checked={form.data.indexable}
          onChange={(v) => form.setData("indexable", v)}
          hint="Off by default: the page asks search engines not to list it."
        >
          Let search engines list the page
        </CheckField>
        <div>
          <Button type="submit" disabled={form.processing}>
            Save status page
          </Button>
        </div>
        {sp.enabled && sp.url && (
          <div className="grid gap-3">
            <div className="grid gap-1.5">
              <p className="text-sm font-medium">Page address</p>
              <CopyBlock text={sp.url} />
            </div>
            <div className="grid gap-1.5">
              <p className="text-sm font-medium">JSON, for embedding</p>
              <CopyBlock text={sp.jsonUrl ?? ""} />
            </div>
          </div>
        )}
      </form>
      {sp.url && (
        <div className="mt-4">
          <ConfirmAction
            url={sp.regenerateUrl}
            method="post"
            confirm="Make new address"
            title="Make a new address?"
            description="The current address stops working straight away. Anyone who has it, or has embedded it, will see “not found”."
          >
            New address
          </ConfirmAction>
        </div>
      )}
    </Section>
  );
}

function Sharing({ shares, shareUrl, urls }: Edit) {
  const form = useForm({ label: "", days: "30" });
  return (
    <Section
      id="sharing"
      title="Share a read-only view"
      description="A link anyone can open to see this site's dashboard without an account, for a client or a colleague. It can't change anything, see other sites, the install snippet or settings. Turn a link off at any time."
    >
      <div className="grid gap-4">
        {shareUrl && (
          <div className="grid gap-1.5">
            <p className="text-sm font-medium">Your new link. Copy it now: it won't be shown again.</p>
            <CopyBlock text={shareUrl} />
          </div>
        )}
        {shares.length > 0 && (
          <div className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>For</TableHead>
                  <TableHead>Created</TableHead>
                  <TableHead>Expires</TableHead>
                  <TableHead>Last opened</TableHead>
                  <TableHead />
                </TableRow>
              </TableHeader>
              <TableBody>
                {shares.map((l) => (
                  <TableRow key={l.id}>
                    <TableCell className="font-medium">{l.label}</TableCell>
                    <TableCell>{l.created}</TableCell>
                    <TableCell>{l.expires ?? <span className="text-muted-foreground">Expired</span>}</TableCell>
                    <TableCell>{l.lastUsed}</TableCell>
                    <TableCell className="text-right">
                      <ConfirmAction
                        url={l.destroyUrl}
                        title={`Turn off the link for ${l.label}?`}
                        description="Anyone using it loses access."
                        confirm="Turn off"
                      >
                        Turn off
                      </ConfirmAction>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
        <form
          className="grid items-end gap-3 sm:grid-cols-[1fr_10rem_auto]"
          onSubmit={(e) => {
            e.preventDefault();
            form.post(urls.share, {
              preserveScroll: true,
              onSuccess: () => form.reset(),
            });
          }}
        >
          <Field label="Who it's for" htmlFor="sh-label" error={form.errors.label}>
            <Input
              id="sh-label"
              required
              maxLength={100}
              placeholder="Acme marketing team"
              value={form.data.label}
              onChange={(e) => form.setData("label", e.target.value)}
            />
          </Field>
          <Field label="Expires" htmlFor="sh-days" error={form.errors.days}>
            <NativeSelect id="sh-days" value={form.data.days} onChange={(e) => form.setData("days", e.target.value)}>
              <option value="30">In 30 days</option>
              <option value="7">In 7 days</option>
              <option value="90">In 90 days</option>
              <option value="365">In a year</option>
              <option value="0">Never</option>
            </NativeSelect>
          </Field>
          <Button type="submit" variant="outline" disabled={form.processing}>
            Create link
          </Button>
        </form>
        <Hint>
          The link is shown once, when it's created. PerfWatch keeps only a fingerprint of it, so a lost link can't be
          shown again: turn it off and make a new one.
        </Hint>
      </div>
    </Section>
  );
}

/** A titled part of a long form: heading on the left on wide screens, fields on the right. */
function FormGroup({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <section className="grid gap-x-10 gap-y-4 border-t pt-6 first:border-t-0 first:pt-0 lg:grid-cols-[14rem_minmax(0,42rem)]">
      <div>
        <h3 className="text-sm font-semibold">{title}</h3>
        {description && <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{description}</p>}
      </div>
      <div className="grid min-w-0 gap-5">{children}</div>
    </section>
  );
}

/** Adding a site needs only a name and address; everything else can wait, folded away. */
function MoreOptions({ open, children }: { open: boolean; children: ReactNode }) {
  if (open) return <>{children}</>;
  return (
    <details className="group grid gap-8 border-t pt-6">
      <summary className="cursor-pointer text-sm font-medium text-primary select-none hover:underline">
        More options{" "}
        <span className="font-normal text-muted-foreground">(you can change these later in Site settings)</span>
      </summary>
      <div className="mt-6 grid gap-8">{children}</div>
    </details>
  );
}

/** Deleting a site deletes its data for good, so the dialog asks for the site's name. */
function DeleteSite({ name, url }: { name: string; url: string }) {
  const [open, setOpen] = useState(false);
  const form = useForm({ confirm_name: "" });
  const matches = form.data.confirm_name.trim() === name.trim();
  return (
    <AlertDialog
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        if (!o) form.reset();
        form.clearErrors();
      }}
    >
      <AlertDialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          className="text-destructive hover:bg-destructive/10 hover:text-destructive"
        >
          Delete {name}
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (matches) form.delete(url, { preserveScroll: true });
          }}
        >
          <AlertDialogHeader>
            <AlertDialogTitle>Delete {name} and its data?</AlertDialogTitle>
            <AlertDialogDescription>
              Everything collected for this site is deleted for good and can't be brought back, except by restoring a
              backup made before now. The audit log keeps a note of who deleted it and when.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <Field
            label={
              <span>
                Type <strong className="font-semibold">{name}</strong> to confirm
              </span>
            }
            htmlFor="confirm_name"
            error={form.errors.confirm_name}
          >
            <Input
              id="confirm_name"
              autoComplete="off"
              spellCheck={false}
              value={form.data.confirm_name}
              onChange={(e) => form.setData("confirm_name", e.target.value)}
              aria-invalid={!!form.errors.confirm_name}
            />
          </Field>
          <AlertDialogFooter>
            <AlertDialogCancel type="button">Cancel</AlertDialogCancel>
            <Button type="submit" variant="destructive" disabled={!matches || form.processing}>
              Delete {name}
            </Button>
          </AlertDialogFooter>
        </form>
      </AlertDialogContent>
    </AlertDialog>
  );
}
