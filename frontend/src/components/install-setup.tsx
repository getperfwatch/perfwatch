import { useEffect, useState, type ReactNode } from "react";
import { Code, CopyBlock, Hint } from "@/components/kit";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { int, num, pageViews } from "@/lib/fmt";
import { cn } from "@/lib/utils";

/** Shared by the install page and a new site's Overview: live status, the snippet and per-platform steps. */

export type Status = {
  views_24h: number | string;
  last_seen?: string | null;
  pages_24h?: number | string;
  ago?: string | null;
};

const ago = (s: string) => {
  const d = Math.round((Date.now() - Date.parse(`${s.replace(" ", "T")}Z`)) / 1000);
  return d < 60 ? "just now" : d < 3600 ? `${Math.round(d / 60)} min ago` : `${Math.round(d / 3600)} h ago`;
};

const P = ({ children }: { children: ReactNode }) => <p className="text-sm leading-relaxed">{children}</p>;
const Steps = ({ children }: { children: ReactNode }) => (
  <ol className="list-decimal space-y-1 pl-5 text-sm leading-relaxed">{children}</ol>
);

export const isReceiving = (s: Status) => num(s.views_24h) > 0;

/** Until the first page view arrives, check every 5 seconds so the page flips by itself. */
export function useInstallStatus(initial: Status, url: string): Status {
  const [status, setStatus] = useState<Status>(initial);
  const receiving = isReceiving(status);
  useEffect(() => {
    if (receiving) return;
    const id = setInterval(async () => {
      try {
        const r = await fetch(url, { headers: { Accept: "application/json" } });
        if (r.ok) setStatus(await r.json());
      } catch {
        /* try again next tick */
      }
    }, 5000);
    return () => clearInterval(id);
  }, [receiving, url]);
  return status;
}

export function InstallStatus({ status, host, className }: { status: Status; host: string; className?: string }) {
  const receiving = isReceiving(status);
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "flex items-start gap-3 rounded-xl border px-4 py-3 text-sm",
        receiving ? "border-good/40 bg-good/10" : "border-ni/40 bg-ni/10",
        className,
      )}
    >
      <span className="relative mt-1.5 flex size-2.5 shrink-0">
        {!receiving && <span className="absolute inline-flex size-full animate-ping rounded-full bg-ni opacity-60" />}
        <span className={cn("relative inline-flex size-2.5 rounded-full", receiving ? "bg-good" : "bg-ni")} />
      </span>
      <div>
        {receiving ? (
          <>
            <strong>Receiving data.</strong> {pageViews(num(status.views_24h))} from {int(num(status.pages_24h))}{" "}
            {num(status.pages_24h) === 1 ? "page" : "pages"} in the last 24 hours.
            {status.last_seen && ` Last one ${status.ago ?? ago(status.last_seen)}.`}
          </>
        ) : (
          <>
            <strong>Waiting for the first page view.</strong> Add the snippet, then open any page on {host}. This
            updates by itself.
          </>
        )}
      </div>
    </div>
  );
}

export function SnippetSteps({ snippet, src }: { snippet: string; src: string }) {
  return (
    <>
      <CopyBlock text={snippet} />
      {/* min-w-0: otherwise the tab bar's width stretches the card past a phone screen. */}
      <Tabs defaultValue="html" className="min-w-0 gap-3">
        <div className="overflow-x-auto">
          <TabsList>
            <TabsTrigger value="html">Any website</TabsTrigger>
            <TabsTrigger value="gtm">Google Tag Manager</TabsTrigger>
            <TabsTrigger value="wordpress">WordPress</TabsTrigger>
            <TabsTrigger value="shopify">Shopify</TabsTrigger>
            <TabsTrigger value="magento">Magento</TabsTrigger>
            <TabsTrigger value="next">Next.js / React</TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="html">
          <P>
            Add the line to your shared layout or header template, just before <Code>&lt;/head&gt;</Code>. One template
            usually covers the whole site.
          </P>
        </TabsContent>
        <TabsContent value="gtm" className="grid gap-2">
          <Steps>
            <li>
              In Google Tag Manager, open the site's container and choose <strong>Tags → New → Custom HTML</strong>.
            </li>
            <li>Paste the snippet above as the HTML.</li>
            <li>
              Set the trigger to <strong>Initialization – All Pages</strong> (or All Pages), so it loads as early as
              possible.
            </li>
            <li>
              Save, then <strong>Submit</strong> to publish the container.
            </li>
          </Steps>
          <Hint>The site key is part of the script URL, so it works even though GTM re-creates the script tag.</Hint>
        </TabsContent>
        <TabsContent value="wordpress" className="grid gap-2">
          <P>
            Easiest: install a header-scripts plugin such as <strong>WPCode</strong>, add a new{" "}
            <strong>Site-wide header</strong> snippet, and paste the line above. Or add this to your theme's{" "}
            <Code>functions.php</Code>:
          </P>
          <CopyBlock text={`add_action('wp_head', function () {\n    echo '${snippet}';\n}, 1);`} />
        </TabsContent>
        <TabsContent value="shopify" className="grid gap-2">
          <Steps>
            <li>
              Go to <strong>Online Store → Themes → … → Edit code</strong>.
            </li>
            <li>
              Open <Code>layout/theme.liquid</Code> and paste the snippet just before <Code>&lt;/head&gt;</Code>.
            </li>
            <li>For page types, add this line too. Shopify fills in product, collection, cart and so on:</li>
          </Steps>
          <CopyBlock text={'<meta name="page-type" content="{{ template.name }}">'} />
        </TabsContent>
        <TabsContent value="magento" className="grid gap-2">
          <P>
            Recommended: install the <strong>PerfWatch_Meta</strong> module (<Code>perfwatch/module-meta</Code>). In the
            admin, go to <strong>Stores → Configuration → PerfWatch → Tracking</strong>, paste the snippet into{" "}
            <strong>Tracking Snippet</strong>, set <strong>Add the Snippet</strong> to Yes and flush the cache. It also
            lets PerfWatch through the Content Security Policy that Magento 2.4.7+ enforces on checkout, and tags every
            page with its type, currency and whether it can be served from the full-page cache, plus the order on the
            success page for <strong>Conversions</strong>.
          </P>
          <P>
            The same page shows whether page views are arriving. To mark releases, save the deploy token under{" "}
            <strong>Releases</strong> and run <Code>bin/magento perfwatch:release</Code> at the end of each deploy.
          </P>
          <P>
            Without the module: go to <strong>Content → Design → Configuration</strong>, edit your store view, open{" "}
            <strong>HTML Head → Scripts and Style Sheets</strong>, paste the snippet and save, then flush the cache. On
            Magento 2.4.7+ also add this server to <Code>script-src</Code> and <Code>connect-src</Code> in a{" "}
            <Code>csp_whitelist.xml</Code>, or checkout page views are blocked.
          </P>
        </TabsContent>
        <TabsContent value="next" className="grid gap-2">
          <P>
            Add it once in your root layout (<Code>app/layout.tsx</Code>) with Next.js's <Code>Script</Code> component:
          </P>
          <CopyBlock
            text={`import Script from 'next/script';\n\n// inside <html>…<body>\n<Script src="${src}" strategy="afterInteractive" />`}
          />
          <Hint>
            For other single-page apps, put the snippet in <Code>index.html</Code>. PerfWatch measures each full page
            load. Route changes inside the app aren't measured separately yet.
          </Hint>
        </TabsContent>
      </Tabs>
    </>
  );
}
