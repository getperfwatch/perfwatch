import type { ReactNode } from "react";
import { ChevronRight } from "lucide-react";
import { usePage } from "@inertiajs/react";
import { AppShell } from "@/layouts/AppShell";
import { AppLink } from "@/components/app-link";
import { Code, CopyBlock, Hint, Section } from "@/components/kit";
import { InstallStatus, SnippetSteps, useInstallStatus, type Status } from "@/components/install-setup";
import type { SharedProps, ShellProps } from "@/lib/types";

type Props = ShellProps & {
  status: Status;
  statusUrl: string;
  snippet: string;
  src: string;
  base: string;
  host: string;
  appHost: string;
  samplePct: number;
  deployToken: string | null;
};

const P = ({ children }: { children: ReactNode }) => <p className="text-sm leading-relaxed">{children}</p>;

export default function Install(props: Props) {
  const { snippet, src, base, host, appHost, samplePct, deployToken, routes } = props;
  const { auth } = usePage<SharedProps>().props;
  const status = useInstallStatus(props.status, props.statusUrl);

  const settingsLink = (text: string) =>
    auth?.admin ? (
      <AppLink className="text-primary hover:underline" href={routes.settings}>
        {text}
      </AppLink>
    ) : null;

  return (
    <AppShell
      shell={props}
      title="Install & status"
      intro={
        <>
          One line on every page is all PerfWatch needs. It loads asynchronously, is about 10 KB and never blocks
          rendering. It sets no cookies, and visitors’ IP addresses aren’t stored with the data.{" "}
          <AppLink className="text-primary underline" href={`${routes.help}#privacy`}>
            What it collects
          </AppLink>
        </>
      }
    >
      <InstallStatus status={status} host={host} />

      <Section
        title="1. Add the snippet"
        description={
          <>
            Paste it into the <Code>&lt;head&gt;</Code> of every page, as high as you can.
          </>
        }
      >
        <div className="grid gap-4">
          <SnippetSteps snippet={snippet} src={src} />
        </div>
      </Section>

      {/* Not needed to get going: folded away until data is arriving, so step 1 is the only thing a new site asks for. */}
      <details className="group grid gap-5" open={props.hasData !== false}>
        <summary className="flex cursor-pointer list-none items-center gap-2 rounded-xl border bg-card px-4 py-3 text-sm font-medium hover:bg-muted/50 [&::-webkit-details-marker]:hidden">
          <ChevronRight
            className="size-4 text-muted-foreground transition-transform group-open:rotate-90"
            aria-hidden
          />
          Optional: get more out of PerfWatch
          <span className="font-normal text-muted-foreground">· page types, releases, custom timings</span>
        </summary>
        <div className="mt-5 grid gap-5">
          <Section
            title="Page types"
            description={
              <>
                PerfWatch groups URLs automatically (for example <Code>/products/*</Code>). For exact names, tell it the
                page type in whichever way is easiest:
              </>
            }
          >
            <div className="grid gap-2">
              <CopyBlock text={'<meta name="page-type" content="Product page">'} />
              <Hint>
                Or set <Code>&lt;html data-page-type="Product page"&gt;</Code>, or{" "}
                <Code>window.PERFWATCH_PAGE_TYPE = 'Product page'</Code> before the snippet.
                {auth?.admin && (
                  <>
                    {" "}
                    You can also map URL patterns to page types in {settingsLink("settings")}; those rules win over
                    everything else.
                  </>
                )}
              </Hint>
            </div>
          </Section>

          <Section
            title="Mark releases"
            description="Releases appear as lines on every chart and as a filter, so you can see what a deploy did."
          >
            <div className="grid gap-2">
              <P>
                Add the version to the script URL, e.g. <Code>{src}&amp;release=v1.42.0</Code>.
                {deployToken && " Or call this from your deploy pipeline:"}
              </P>
              {deployToken && (
                <CopyBlock
                  masked={{ secret: deployToken }}
                  text={`curl -X POST ${base}/api/deploys -H "Authorization: Bearer ${deployToken}" -d release=$GIT_SHA`}
                />
              )}
            </div>
          </Section>

          <Section
            title="Custom timings and dimensions"
            description={
              <>
                Send your own measurements with the page view, and label page views so any dashboard can be filtered by
                them. They show on the{" "}
                <AppLink className="text-primary hover:underline" href={routes.custom}>
                  Custom timings
                </AppLink>{" "}
                page.
              </>
            }
          >
            <div className="grid gap-3">
              <CopyBlock
                text={`// A timing in milliseconds: any performance.measure() named "pw:..." is picked up
  performance.measure('pw:search', 'search-start');
  // ...or send the number yourself (0 to 120 s, at most 10 per page view)
  PerfWatch.timing('checkout.address', 412);

  // A label on the page view (at most 5, values up to 100 characters)
  PerfWatch.dimension('plan', 'pro');`}
              />
              <CopyBlock text={'<meta name="perfwatch:dim:experiment" content="new-header">'} />
              <Hint>
                Call these after the snippet has loaded and before the page is hidden: the page view is sent when the
                visitor leaves it. If it has already gone, the next send carries the update. In a single-page app,
                dimensions carry over to later page views and timings belong to the page view they were recorded on.
                Names are lower-cased to <Code>a-z 0-9 _ . -</Code>. Keep personal data out of values.
              </Hint>
            </div>
          </Section>
        </div>
      </details>

      <Section title="Good to know">
        <ul className="list-disc space-y-1.5 pl-5 text-sm leading-relaxed">
          <li>
            Only page views from <strong>{host}</strong> and its subdomains are counted. Staging copies on other domains
            are ignored.
          </li>
          <li>
            If your site has a Content Security Policy, allow <Code>{appHost}</Code> in <Code>script-src</Code> and{" "}
            <Code>connect-src</Code>.
          </li>
          <li>
            INP and script attribution come from Chromium browsers (Chrome, Edge, Samsung Internet). Safari and Firefox
            still report the metrics they support.
          </li>
          <li>
            Collecting from {samplePct}% of page views.{auth?.admin && <> Change this in {settingsLink("settings")}.</>}
          </li>
        </ul>
      </Section>
    </AppShell>
  );
}
