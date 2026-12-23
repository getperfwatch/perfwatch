import { Fragment, useEffect, useMemo, useState } from "react";
import { ArrowRight, Search } from "lucide-react";
import { AppShell } from "@/layouts/AppShell";
import { Code } from "@/components/kit";
import { AppLink } from "@/components/app-link";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import type { Routes, ShellProps } from "@/lib/types";
import { cn } from "@/lib/utils";
import { metricPath } from "@/lib/filters";

type Thresholds = Record<string, [number, number]>;
type Props = ShellProps & { thresholds: Thresholds };

/** A paragraph, a bulleted list, or a tip. `backticks` become code. */
type Block = string | { list: string[] } | { tip: string };
type Article = {
  id: string;
  title: string;
  summary: string;
  body: Block[];
  link?: (r: Routes) => string;
  linkLabel?: string;
};
type Group = { id: string; title: string; articles: Article[] };

const ms = (v: number) => (v >= 1000 ? `${v / 1000} s` : `${v} ms`);
const limit = (t: Thresholds, m: string) => {
  const [good, poor] = t[m] ?? [0, 0];
  return m === "cls"
    ? `Good is ${good} or less; poor is over ${poor}.`
    : `Good is ${ms(good)} or less; poor is over ${ms(poor)}.`;
};

function content(t: Thresholds): Group[] {
  return [
    {
      id: "start",
      title: "Getting started",
      articles: [
        {
          id: "how",
          title: "How PerfWatch works",
          summary: "Three sources of data, each answering a different question.",
          body: [
            "PerfWatch puts three kinds of performance data side by side:",
            {
              list: [
                "Real visitors (field data, or RUM): a small script on every page measures how fast the page was in each visitor’s own browser, on their own device and connection. This is what people actually felt, and it drives most of the dashboard.",
                "Lab tests: a test browser loads chosen pages on a schedule, always with the same slow phone and network. Lab numbers are steady, so they catch changes even on quiet days, and they come with a full timeline to see why a page is slow.",
                "Google CrUX: what Google itself sees for the site, from Chrome users who share statistics, over the last 28 days. It is the data Google uses in search ranking.",
              ],
            },
            "Field and lab numbers rarely match exactly, and that’s expected: the lab is one fixed device, while visitors range from new laptops on fibre to old phones on a train.",
          ],
        },
        {
          id: "install",
          title: "Install & status",
          summary: "Add one script tag to every page, then check data is arriving.",
          link: (r) => r.install,
          linkLabel: "Install & status",
          body: [
            "The Install page gives you one line to paste into the `<head>` of every page, with guides for plain HTML, Google Tag Manager, WordPress, Shopify, Magento and Next.js. Its live status shows when the first page views arrive.",
            'Page types work without setup: URLs are grouped automatically (such as `/products/*`). A page can also name its own type with `<meta name="page-type" content="Product page">`.',
            "To mark releases on every chart, add the deploy-marker command from the Install page to your deploy pipeline.",
            {
              tip: "If a site goes quiet for longer than usual, a warning appears at the top of its pages with a link back here to check the snippet.",
            },
          ],
        },
        {
          id: "privacy",
          title: "Privacy: what is collected",
          summary: "What PerfWatch records about visitors, and what it leaves out.",
          body: [
            "No cookies are set on visitors, and no names, email addresses, typed text or form contents are collected. Visitors aren’t followed between websites, or from one visit to the next. For each page view PerfWatch stores:",
            {
              list: [
                "The page address without its query string, except the parameters kept in Site settings (campaign tags and page numbers to begin with), the page type, and the host name of the website the visitor came from.",
                "Speed measurements, errors, and the page elements and scripts behind slow results. Emails, long numbers and tokens are removed from error messages.",
                "The type of device, browser name, connection, approximate memory and processor cores, and the country.",
                "A random ID, new for every page view.",
              ],
            },
            "The visitor’s IP address is used to work out the country, limit floods of requests and leave out excluded traffic. It isn’t stored with the page view, but a web server, proxy or CDN in front of PerfWatch may keep its own logs.",
            "Clicks and scrolling, when turned on, add which page elements were clicked, where inside them, and how far down the page the visitor scrolled. The text on the page and anything typed are never recorded. Single page views are added up into daily totals and then deleted, within two days.",
            'To let visitors opt out, put <input type="checkbox" data-perfwatch-opt-out> in a label on your privacy page. It stops page speed and clicks alike in that browser.',
            "Conversions, when turned on (off by default), add a random ID to the browser tab’s session storage to link the page views in one visit. The browser clears it when the tab closes. Storing that ID can need visitors’ consent, so check for your visitors first.",
            "Page views are kept for 90 days once an admin turns on the clean-up in Settings (13 months until then), and errors and the daily totals of clicks and scrolling for 90 days. Each month’s totals are kept for client reports. Deleting a site deletes everything collected for it, usually within a minute. Backups made before then still hold it until they’re replaced.",
            {
              tip: "Emails, long tokens, and order and customer numbers are removed from page paths, but a name in a path can’t be spotted, and custom dimensions are stored as they are. Keep names, emails and customer numbers out of both. Whether you need visitors’ consent depends on your country and your own legal advice.",
            },
          ],
        },
        {
          id: "reading",
          title: "Reading the dashboard",
          summary: "The filter bar, the 75th percentile, ratings and the change arrows.",
          body: [
            "Most pages have a filter bar: date range, device, page type, browser, country, connection, navigation type, release and a single page. Filters apply across every page until you clear them.",
            "Figures are the 75th percentile (p75): three in four page views were at least this fast. Google judges sites the same way, so one slow outlier can’t skew it, but a slow quarter of visits can.",
            "Each metric is rated good, needs improvement or poor using Google’s limits. The coloured bar under a figure shows the share of page views in each band.",
            "Arrows compare with the period just before, of the same length. They only appear when both periods have at least 30 page views, so a handful of visits can’t cause a false alarm.",
            "On busy sites only a share of page views may be collected (the sample rate in Site settings). Counts then show an estimate of all views, marked with ~.",
          ],
        },
        {
          id: "overview",
          title: "Overview",
          summary: "Core Web Vitals pass or fail, a card per metric, and what needs attention.",
          link: (r) => r.overview,
          linkLabel: "Overview",
          body: [
            "The overview starts with Google’s Core Web Vitals assessment: the site passes when LCP, INP and CLS are all good at the 75th percentile. With fewer than 50 page views behind any of them it says “Passing so far” or “Needs work so far”. It covers all devices over the dates you’ve picked; the client report judges mobile over a calendar month.",
            "Below it is a card for each metric, experiences over time with release markers, and page types.",
            "“What needs attention” lists notices PerfWatch raised by itself: a metric that got clearly worse, a page type that fell behind, a missed target or budget, a lab regression, or a release that made things slower. Each one links to the view that explains it. Dismiss a notice once it’s handled; it comes back if the problem returns.",
          ],
        },
      ],
    },
    {
      id: "metrics",
      title: "Core Web Vitals and loading",
      articles: [
        {
          id: "lcp",
          title: "Largest Contentful Paint (LCP)",
          summary: "When the main content has appeared.",
          link: (r) => metricPath(r, "lcp"),
          linkLabel: "LCP",
          body: [
            `How long until the largest image or block of text in view has painted, usually the hero image or headline. ${limit(t, "lcp")}`,
            "The LCP page splits the time into four parts, which point to the fix:",
            {
              list: [
                "Time to first byte: waiting for the server. Fix with caching or a faster backend.",
                "Resource load delay: the time before the browser started downloading the LCP image. Fix by making the image discoverable early (a plain `<img>`, not a CSS background or lazy-loaded) or preloading it.",
                "Resource load duration: downloading the image. Fix with smaller, modern formats and a CDN.",
                "Element render delay: the image was there but painting waited, often for CSS, fonts or JavaScript.",
              ],
            },
            "It also lists the LCP elements and resources, so you can see which picture or heading was the largest on each page type.",
          ],
        },
        {
          id: "inp",
          title: "Interaction to Next Paint (INP)",
          summary: "How quickly the page responds to clicks, taps and typing.",
          link: (r) => metricPath(r, "inp"),
          linkLabel: "INP",
          body: [
            `The time from a click, tap or key press until the screen updates, taking roughly the slowest interaction of the visit. ${limit(t, "inp")}`,
            "It splits into three phases: input delay (the browser was busy when you clicked), processing (your event handlers ran) and presentation delay (rendering the result). The page lists the slowest elements and the scripts behind them, from the browser’s long animation frame data.",
            {
              tip: "Script details come from Chromium browsers only, so Chrome and Edge dominate the INP views.",
            },
          ],
        },
        {
          id: "cls",
          title: "Cumulative Layout Shift (CLS)",
          summary: "How much the page jumps about.",
          link: (r) => metricPath(r, "cls"),
          linkLabel: "CLS",
          body: [
            `A score for content moving after it appeared, such as text pushed down by a late banner or image. It has no unit. ${limit(t, "cls")}`,
            "The CLS page lists the elements that shifted. Common fixes: set width and height on images and embeds, reserve space for ads and banners, and avoid inserting content above what’s already on screen.",
          ],
        },
        {
          id: "ttfb",
          title: "Time to First Byte (TTFB)",
          summary: "How long the server takes to start answering.",
          link: (r) => metricPath(r, "ttfb"),
          linkLabel: "TTFB",
          body: [
            `From the start of navigation to the first byte of the page arriving: redirects, DNS, connection and server time. ${limit(t, "ttfb")} A slow TTFB delays everything after it, so it’s often the first thing to fix. See Cache for whether pages came from a cache.`,
          ],
        },
        {
          id: "fcp",
          title: "First Contentful Paint (FCP)",
          summary: "When anything first appears.",
          link: (r) => metricPath(r, "fcp"),
          linkLabel: "FCP",
          body: [
            `When the first text or image appears, so the visitor knows the page is loading. ${limit(t, "fcp")} A big gap between FCP and LCP usually means the main image or content is late.`,
          ],
        },
      ],
    },
    {
      id: "explore",
      title: "Explore",
      articles: [
        {
          id: "pages",
          title: "Pages",
          summary: "Every URL with its metrics.",
          link: (r) => r.pages,
          linkLabel: "Pages",
          body: [
            "Every page visitors saw, with views and p75s. Click one to filter the whole dashboard to it. Pages that got slower recently are flagged.",
            "Download CSV saves the list, with the current filters, as a spreadsheet: views and, per metric, the p75 and the share of good and poor page views. Lab tests has the same button for the latest result of each page and device.",
          ],
        },
        {
          id: "third",
          title: "Scripts & third parties",
          summary: "Which scripts run when people interact, and whose they are.",
          link: (r) => r.third,
          linkLabel: "Scripts & third parties",
          body: [
            "Script hosts that ran during slow interactions, how long they took, and how much of that time was third-party code such as tag managers, chat widgets and analytics. It’s the quickest way to see whether INP is your code or someone else’s.",
          ],
        },
        {
          id: "cache",
          title: "Cache",
          summary: "Hit rate, and what a miss costs visitors.",
          link: (r) => r.cache,
          linkLabel: "Cache",
          body: [
            "Whether each page view was served from a CDN or server cache, and how much slower misses were. Browsers can’t read cache headers, so your server or CDN adds a `Server-Timing` entry (such as `cdn-cache;desc=HIT`); the Cache page has setup steps for Varnish and common CDNs.",
            "Pages marked “should be cached” say they can come from the full-page cache but didn’t: often a cookie or a query string is to blame.",
          ],
        },
        {
          id: "conversions",
          title: "Conversions",
          summary: "Do faster visits convert better?",
          link: (r) => r.conversions,
          linkLabel: "Conversions",
          body: [
            'Groups visits by how fast their first page was and shows the conversion rate for each group, plus by landing page type. It needs a conversion marker on the success page, such as `<meta name="perfwatch-conversion" content="order">`, or a JavaScript call.',
            "Visits are linked with a random ID in the browser tab’s session storage: no cookies and nothing that identifies a person. It’s off until turned on in Site settings.",
          ],
        },
        {
          id: "custom",
          title: "Custom timings and dimensions",
          summary: "Your own numbers and labels.",
          link: (r) => r.custom,
          linkLabel: "Custom timings",
          body: [
            "Timings are durations your pages measure and send themselves, such as “search results shown” or “basket ready”. Call `PerfWatch.timing('search_ready', 840)`, or use `performance.measure()` with a name starting `pw:` and it's picked up on its own. Up to 10 per page view, between 0 and 120 seconds.",
            "Dimensions are labels on a page view, such as plan, experiment or logged in: `PerfWatch.dimension('plan', 'pro')` before the page is left, or a `<meta name=\"perfwatch:dim:plan\" content=\"pro\">` tag. Up to 5 per page view. Pick one in the filter bar to see any page for just that group, or open a timing to compare its values across a dimension.",
            "The Custom timings page lists each timing with its p75, median and count, and a trend. The Install page has the snippets.",
            {
              tip: "Keep personal data such as emails or customer ids out of dimension values: they're stored like any other page view data.",
            },
          ],
        },
        {
          id: "errors",
          title: "Errors & console",
          summary: "JavaScript errors, failed requests and web fonts.",
          link: (r) => r.errors,
          linkLabel: "Errors & console",
          body: [
            "The share of page views with a JavaScript error or failed resource, the most common problems, new ones since a release, and when visitors’ web fonts arrived. A font arriving after first paint makes text flash or stay invisible.",
          ],
        },
        {
          id: "clicks",
          title: "Clicks & scrolling",
          summary: "What visitors click, where it goes wrong, and how far down they get.",
          body: [
            "Off until an admin turns on “Record clicks and scrolling (heatmaps)” in Site settings. The page then appears in this menu for people who are signed in. Share links never show it. An admin can add a page of totals to the client report, also in Site settings.",
            {
              list: [
                "Where they click: clicks drawn over a picture of the page, for mobile, tablet or desktop. Choose one page to see only its clicks, or all pages of a type to see them together on one example page. Darker means more clicks. The line above the picture says how many of the clicks could be placed on it, and the rest are listed below. The dashed line is the typical fold: how much of the page visitors’ windows showed before scrolling. It’s the middle window height for that device, so some saw more and some less.",
                "Most clicked: the elements clicked in the most page views, as a share of the page views of that page type, and of those that got as far down as the element.",
                "Compare: this range beside the days before it. Filter by a release first to put another release beside it. “Could be chance” marks differences too small for that many page views to tell.",
                "Rage clicks: several quick clicks in the same spot, often because something is slow or broken.",
                "Dead clicks: clicks after which nothing on the page seemed to happen, such as a picture that looks like a link. This is a best guess, so try the element yourself before fixing it.",
                "How far down visitors get: the share of page views that reached each tenth of the page.",
              ],
            },
            "Pictures are taken about once a week, as a new visitor who isn’t signed in, so a basket or account page may have none. A single page is pictured when you ask for it. Use “Retake picture” after a redesign. Each click is placed on the element it landed on, so one on something that has since gone can’t be drawn.",
            "A heatmap shows what happens on one page at a time. It doesn’t follow visitors from page to page. It’s kept as daily totals, so ranges cover whole days (UTC), and nothing is shown for fewer than 10 page views.",
            "Elements are named from the picture where there is one, and otherwise the way the page’s code names them, for example button.add-to-basket. Only the device, page type, page and release filters apply here. Below 50 page views the numbers can still change a lot.",
          ],
        },
        {
          id: "releases",
          title: "Releases & review",
          summary: "What each deploy did, and signing it off.",
          link: (r) => r.releases,
          linkLabel: "Releases & review",
          body: [
            "Release markers come from your deploy pipeline (the deploy-marker command on the Install page). Notes are markers you add by hand for things that aren’t code, like a CDN change or a marketing campaign. Both show as lines on every time chart and as a filter.",
            "Each release gets a review comparing real visitors in the hours before and after it: slower, faster, no clear change, or still collecting when there are too few visits to tell. The review page shows which page types changed. Sign a release off with a note once someone has looked; unreviewed ones queue up worst first.",
          ],
        },
      ],
    },
    {
      id: "lab",
      title: "Lab and Google data",
      articles: [
        {
          id: "lab",
          title: "Lab tests",
          summary: "Scheduled Lighthouse tests with a full timeline.",
          link: (r) => r.lab,
          linkLabel: "Lab tests",
          body: [
            "The pages chosen in Site settings are tested on a schedule with Lighthouse, three runs each, keeping the middle one. Mobile tests use a slow 4G connection and a phone-speed CPU. The test server’s speed is calibrated against a benchmark so mobile results stay comparable over time; the System status page shows the current setting.",
            "Each page shows its score, LCP, TBT, CLS, page weight by file type, Lighthouse’s top savings and a history with release markers, next to real-visitor numbers for the same page. Run a test now with the button at the top.",
            "Open a run for its timeline: a filmstrip of the screen as it loaded, the LCP element and shifted elements outlined, every request in order (with those that held up the first paint marked), fonts and the browser console.",
            "Site settings can also add the busiest pages from real traffic: the most-viewed page of each of the top 3, 5 or 10 page types over the last week. The picks are refreshed daily and shown in Site settings, so new templates get tested without anyone adding them by hand.",
            "Competitors: with “Also lab-test the competitors” on in Site settings, the homepage of each competitor listed there (the first 5) is tested once a day at a quiet time, mobile only unless desktop is ticked, with the same throttling as your own tests. The bottom of the Lab page then compares your homepage with theirs: score, LCP, TBT, CLS, page weight and a 30-day score trend. Their results are kept apart and never affect your scores, alerts, budgets or reports.",
            "The lab never loads private or internal addresses (localhost, 10.x, 192.168.x, cloud metadata, or a name that resolves to one), for any page or file, so a URL typed into a check or experiment can't reach services inside the server. A blocked page shows “Blocked: private address”. If your staging server really is on a private network, whoever runs the server can allow its host name with LAB_ALLOW_PRIVATE_HOSTS.",
          ],
        },
        {
          id: "throttling",
          title: "Lab throttling, and why scores differ from PageSpeed Insights",
          summary: "Simulated or applied: how the test browser is slowed down.",
          body: [
            "Lab tests are slowed down to a mid-range phone on 4G. An admin chooses how under Settings → Lab test throttling, for every site at once:",
            {
              list: [
                "Simulated (the default): the page loads at full speed and Lighthouse works out how long it would have taken on the slow phone. It’s quick and steady, and it’s what Google PageSpeed Insights uses, so scores match PSI more closely.",
                "Applied: the browser’s network and CPU really are slowed down while the page loads. Tests take longer and scores are usually lower, but the timeline, filmstrip and waterfall show what actually happened, so it’s closer to tools like DebugBear or WebPageTest.",
              ],
            },
            "Neither is wrong; they answer slightly different questions. Pick one and stick with it. PageSpeed Insights results on the Lab page are always simulated, by Google, on Google’s servers, so with applied throttling expect PerfWatch’s Lighthouse score to sit below the PSI line.",
            "Even with the same method, PerfWatch and PSI rarely match exactly: they run from different places, on different hardware, at different times, and one PSI run a day is noisier than PerfWatch’s median of three.",
            "Each run records the method it used. After a change, the score history shows a ⇄ marker where it switched, lab alerts only compare runs made the same way (so they wait for about 8 new runs), and staging checks only compare with production runs made the same way (they need 5 first). Budgets are fixed numbers, so review them after switching to applied throttling.",
            {
              tip: "The setting in Settings wins. Without one, `LAB_THROTTLING` in the server’s .env is used.",
            },
          ],
        },
        {
          id: "budgets",
          title: "Budgets",
          summary: "Hard limits for lab tests, like “JavaScript under 500 KB”.",
          link: (r) => `${r.settings}#budgets`,
          linkLabel: "Site settings",
          body: [
            "Budgets are limits an admin sets in Site settings: a maximum for LCP, TBT, CLS, FCP, page weight, JavaScript, images, CSS, fonts or requests, or a minimum Lighthouse score. Set one for the whole site, one page, or one device; the most specific budget wins.",
            "Each page’s latest lab test shows pass or fail chips. A miss raises a notice, and staging checks fail when a page is over budget.",
          ],
        },
        {
          id: "flows",
          title: "User flows",
          summary: "Test a journey step by step, like search → product → basket.",
          link: (r) => r.flows,
          linkLabel: "User flows",
          body: [
            "A flow is a short script of steps: open a page, click something, type into a field or wait for an element. Steps are found with CSS selectors such as `#search` or `button.add-to-basket`.",
            "Each page load is measured like a lab test (score, LCP, CLS). The steps between page loads are measured together as one interaction, with TBT and INP, so you see how responsive the page was while being used.",
            "Flows run with the scheduled lab tests when switched on, or any time with Run now. If a step fails, for example because a button moved, the run stops and says which step and why.",
          ],
        },
        {
          id: "experiments",
          title: "Experiments",
          summary: "Try a change in the lab before anyone writes code.",
          link: (r) => r.experiments,
          linkLabel: "Experiments",
          body: [
            "An experiment tests a page as it is and with a change, three runs each, taking turns so both see the same conditions. The change can be any mix of:",
            {
              list: [
                "Block requests: patterns like `*googletagmanager.com*` to see what a third party costs.",
                "Add to `<head>`: for example a preload for the LCP image.",
                "Find and replace in the HTML: for example adding `defer` to a script tag or removing a lazy-load attribute.",
              ],
            },
            "Presets fill these in for common ideas, including preloading the page’s actual LCP image. Results show each metric before and after; differences smaller than normal run-to-run noise are shown as about the same.",
            {
              tip: "The change only happens inside the test browser. Nothing on the real site changes.",
            },
          ],
        },
        {
          id: "checks",
          title: "Staging checks",
          summary: "Test a release on staging against production before it goes live.",
          link: (r) => r.checks,
          linkLabel: "Staging checks",
          body: [
            "A check runs the site’s lab pages on another host, usually staging, and compares each with production’s recent lab tests of the same page. A page fails when it’s clearly slower than production (the same rules as lab alerts) or over a budget.",
            "Start one from the Staging checks page, or from your CI pipeline: the page has a ready-made shell step that starts a check, waits, and fails the build if the check fails. It uses the site’s deploy token. That step doesn’t lock staging; the configs under Site settings → Install do.",
            "In CI it's two steps. On a pull request, deploy the change to staging, then run the check: it tests whatever staging serves at that moment, so it must come after the staging deploy. It runs when the pull request is opened and on each push to it, and the configs lock staging from deploy to check so another pull request can't deploy over it mid-check. On GitHub one run waits and a newer one replaces it, so that pull request's next push checks it; on Bitbucket any later pipeline halts, even the same pull request's next push, until someone presses Resume. When the change is merged and deployed to live, mark the release; its release verdict then shows what the change did for real visitors.",
            "Site settings → Install has ready-made configs for GitHub and Bitbucket that mark each release and check staging on each pull request (add the staging host under Staging checks first). On GitHub the result is a pull request comment, updated on each push, plus the job summary. On Bitbucket it's a Code Insights report and a test report on the pull request, and a comment too if you add PERFWATCH_BITBUCKET_TOKEN.",
            "Any other CI system can run the same script: fetch it from your PerfWatch at /ci/perfwatch.sh, or use the ghcr.io/getperfwatch/perfwatch-ci image. It writes a JUnit file your CI can show and fails the job when the check fails.",
            "Staging hosts and their login are set by an admin on the same page. If staging is behind HTTP basic auth, add the username and password there; the test browser only ever sends them to the staging hosts listed, never to production or third parties. The password is stored encrypted and never shown again.",
          ],
        },
        {
          id: "uptime",
          title: "Uptime",
          summary: "Is the site answering?",
          link: (r) => r.uptime,
          linkLabel: "Uptime",
          body: [
            "When an admin turns it on in Site settings, PerfWatch requests one page of the site (the home page unless you pick another path) every 1, 5 or 15 minutes from its own server, following up to five redirects and waiting up to 15 seconds.",
            "A check fails on a timeout, a connection or certificate error, or an error status (400 and above). Two failures in a row mark the site down and send an alert, by email to people with alerts on and to the chat webhook; the first success after that sends a recovery. A single failure is treated as a blip.",
            "The Uptime page shows availability over 24 hours, 7 and 30 days, response time with failed periods striped red, and each outage with its length and error. Response time here is PerfWatch's own request, not what visitors wait for: use Time to First Byte for that.",
            "The status strip under the chart covers the whole window you picked, one block per period (15 minutes over 24 hours, an hour over 7 days, 6 hours over 30 days): green when every check answered, striped red when at least one failed, grey when there were no checks, for example before uptime was turned on. Hover a block for its times and results.",
            "For https sites PerfWatch also reads the certificate every 6 hours and shows when it expires. It warns, in the same places as outages, 14 days and 3 days before it expires and again if it does: once each, until it's renewed. That gives time to fix automatic renewal before visitors see a security warning.",
            "An admin can also turn on a public status page in Site settings, at a secret address (/s/…). It shows whether the site is up, uptime from 24 hours to 90 days, daily and 15-minute strips and recent incidents, and optionally response times. It shows nothing else, asks search engines not to list it unless you allow that, and is cached for a minute. “New address” makes a new secret and the old link stops working. Adding .json to the address gives the same data for embedding.",
            "The client report mentions availability for the month when uptime checks ran, and AI assistants can ask about it too.",
          ],
        },
        {
          id: "crux",
          title: "Google CrUX",
          summary: "Google’s own numbers for the site, and competitors.",
          link: (r) => r.crux,
          linkLabel: "Google CrUX",
          body: [
            "The Chrome UX Report is Google’s field data: the p75 of Chrome users who share statistics, over a rolling 28 days, updated daily. It’s what Google uses for search, so it’s worth watching even though it moves slowly.",
            "The page shows your origin, your lab-tested pages and any competitors from Site settings, with history. A metric passes when at least 75% of visits are good. Smaller sites may have no CrUX data: Google needs enough Chrome traffic. It needs a free CrUX API key in Settings.",
          ],
        },
      ],
    },
    {
      id: "sharing",
      title: "Reports, sharing and alerts",
      articles: [
        {
          id: "report",
          title: "Client report",
          summary: "A branded monthly PDF for clients and managers.",
          link: (r) => r.report,
          linkLabel: "Client report",
          body: [
            "Pick a month to see a preview, then download it as a PDF. It covers real-visitor results against the month before, daily trends with releases, the busiest pages and page types, lab tests with screenshots and filmstrips, budgets, CrUX, releases and their verdicts, staging checks, experiments and flows, and the biggest fixes Lighthouse found. A page on clicks and scrolling is added if an admin turns that on in Site settings.",
            "The Core Web Vitals verdict needs enough visits to mean something: a metric measured on fewer than 50 visits can’t pass or fail the site. A quiet month says “Passing, on few visits” or “Needs work, on few visits” instead (“so far” while the month is still running), and “Not enough data” when LCP, INP or CLS wasn’t measured at all. The verdict is for mobile visitors, as Google judges them, or all devices when mobile visits didn’t measure all three; the report says when that’s so. With a CrUX API key, Google’s own mobile result is shown beside it.",
            "Admins set the agency name, accent colour, logo, contact line and introduction under Branding on the same page. Branding applies to every site’s report.",
            "The PDF is printed by the lab worker’s browser, so it may wait behind a lab test that’s already running, usually for less than a minute.",
            "To have it sent automatically, an admin adds addresses under Monthly report by email in Site settings. On the 1st of each month, from 07:00 UTC, last month’s PDF is emailed to each address separately. The first one goes out the month after it’s set up; “Send last month’s report now” sends one straight away to check it arrives. A report that can’t be printed is tried three times, then Site settings says what went wrong. It needs email set up in Settings.",
          ],
        },
        {
          id: "share",
          title: "Share links",
          summary: "Read-only access to one site without an account.",
          link: (r) => `${r.settings}#sharing`,
          linkLabel: "Site settings",
          body: [
            "An admin can create a link that opens one site’s dashboard without signing in, for a client or a colleague. It can’t change anything, see other sites, the install snippet or settings, and it can be turned off at any time.",
            "When fewer than 10 page views match the dates and filters, a share link shows no visitor figures, so nobody can narrow it down to one visitor. People who sign in see them as usual.",
          ],
        },
        {
          id: "alerts",
          title: "Weekly email and alerts",
          summary: "Hear about problems without opening the dashboard.",
          body: [
            "From your account page you can turn on a weekly summary email and alerts for the sites you choose. Alerts go out when a site gets clearly slower for real visitors or in lab tests.",
            "Sites with uptime checks also alert when they go down and come back, and when their HTTPS certificate is about to expire.",
            "When a lab budget or a field target goes from met to missed, you get one alert, and another when it's met again (checked hourly, with the notices on the Overview).",
            "Admins can also add a webhook (Slack, Teams, Discord or any URL) in Settings, which gets the same slowdowns plus warnings when PerfWatch itself goes down or recovers. A site can also have its own webhook in Site settings, used as well as, or instead of, that one, so a client's alerts can go to their own channel. Email needs an SMTP service set up in Settings.",
            "The webhook must be a public address: PerfWatch refuses one on a private network (such as 10.x, 192.168.x or localhost), so a pasted URL can’t reach services on the server. If your chat server is on your own network, set WEBHOOK_ALLOW_PRIVATE=true in the server’s .env.",
          ],
        },
      ],
    },
    {
      id: "admin",
      title: "Settings and admin",
      articles: [
        {
          id: "settings",
          title: "Site settings",
          summary: "Templates, targets, budgets, lab pages and more.",
          link: (r) => r.settings,
          linkLabel: "Site settings",
          body: [
            "Admins can set, per site:",
            {
              list: [
                "Page templates and owning teams: patterns like `/products/*` named “Product page”. `*` matches one path segment, `**` any depth, and a pattern starting with `~` is a regular expression. The first match wins.",
                "Targets: your own p75 goals, stricter than Google’s if you like. Missed targets show on the overview and in the weekly email.",
                "Budgets for lab tests, which pages to lab-test, on which devices and how often.",
                "Competitors to compare in CrUX, and the site’s own CrUX API key if you want its usage billed to a client’s Google project.",
                "The sample rate for very busy sites, conversions tracking, share links and the deploy token for CI.",
                "Single-page-app tracking: for storefronts that change page without a full reload (Hyvä checkout, PWA Studio, Next.js), each route change becomes its own page view with navigation type “Single-page navigation”. These have no TTFB, and Google CrUX leaves them out of its headline numbers, so filter Navigation to compare like with like. It needs Chrome 151 or later; other browsers report full page loads only. Turning it on also means the first page's CLS and INP stop at the first route change.",
                "Uptime checks and pages picked from traffic for lab tests (see Uptime and Lab tests).",
                "Traffic to leave out: IP addresses or ranges (your office, your team) and user agent text (monitoring tools such as Pingdom), so testing doesn’t move the numbers. It applies from then on, not to data already collected.",
                "Monthly report by email: who gets the client report on the 1st (see Client report).",
                "Alerts webhook: the site's own Slack or Teams address, as well as or instead of the install-wide one (see Weekly email and alerts).",
                "Public status page and lab tests of competitors (see Uptime and Lab tests).",
              ],
            },
          ],
        },
        {
          id: "install-settings",
          title: "Settings for the whole install",
          summary: "CrUX key, email, alerts webhook, backups and lab throttling.",
          body: [
            "Admins find these under Settings in the main sidebar, and they apply to every site:",
            {
              list: [
                "Google CrUX API key: the default for every site. A site can use its own key instead (Site settings), so a client’s usage stays in their own Google project. The key is checked with Google before it’s saved.",
                "Backups: where each nightly backup is copied off the server (S3-compatible storage such as Cloudflare R2, or Google Drive), with the last result and Back up now.",
                "Email: the SMTP service for alerts, the weekly summary and monthly reports, with a test email.",
                "Slack or Teams alerts: one webhook for every site’s slowdowns, outages and certificate warnings.",
                "Lab test throttling: simulated or applied (see Lab throttling).",
                "Two-factor: require it for everyone who signs in with a password.",
              ],
            },
            "Passwords and keys are stored encrypted and never shown again after saving. Client report branding (agency name, logo, colours) is set on the Client report page.",
            "The Audit log page lists every change to sites, users, settings, share links, API tokens and releases, and every sign-in and failed sign-in: who, when, from where, and what changed. Passwords, keys, tokens and webhook addresses are never stored, only that they changed. Entries are kept for a year.",
          ],
        },
        {
          id: "users",
          title: "Users and sign-in",
          summary: "Admins and viewers.",
          body: [
            "Admins add sites, change settings and manage users. Viewers see dashboards and can run lab tests, checks, experiments and flows, but can’t change settings.",
            "Each viewer sees all sites, or only the sites ticked for them on the Users page: handy for giving a client a login that shows only their own sites. Other sites don't appear anywhere for them, including the weekly email, alerts and AI assistant answers. Admins always see every site.",
            "New people get a temporary password, shown once. Google or GitHub sign-in can be turned on by whoever runs the server, optionally letting anyone with your email domain in as a viewer.",
            "Two-factor: on your account page choose Set up two-factor, add the secret to an authenticator app and enter the 6-digit code. Save the recovery codes: each works once if you lose your phone. Locked out with no codes? Ask an admin to reset it on the Users page. Signing in with Google or GitHub doesn't ask for a code; those providers have their own. An admin can require two-factor for password sign-ins in Settings.",
            "Forgot your password? Use the link on the sign-in page (shown once email is set up). It works once, for 60 minutes.",
          ],
        },
        {
          id: "status",
          title: "System status and backups",
          summary: "Is everything running?",
          body: [
            "The System status page (admins) shows whether data is being collected, the lab worker is alive, scheduled jobs ran on time, and the databases, disk, backups and email are healthy. Backups run nightly; Settings can also copy them to storage somewhere else, which is strongly recommended.",
          ],
        },
        {
          id: "mcp",
          title: "Connect an AI assistant (MCP)",
          summary: "Ask Claude about your sites' speed.",
          body: [
            "PerfWatch can answer an AI assistant's questions over MCP (Model Context Protocol), so you can ask things like “why is checkout slow on mobile?” or “did yesterday's release make anything worse?”. The assistant sees the same numbers as the dashboard (real visitors, lab tests, CrUX, releases, uptime and the monthly client report), with links back to it, so it can also write up a month for a client.",
            "On your Account page, under AI assistant access, create a token and copy it: it's shown once. Then connect your assistant with it:",
            {
              list: [
                "Claude Code: run the `claude mcp add` command shown on the Account page.",
                "The Claude app (web, desktop or phone): Settings → Connectors → Add custom connector, with the URL shown on the Account page. Under Authentication choose No sign-in, then add a request header `Authorization` with your token as the value.",
              ],
            },
            "A token can only read unless you tick “Can run lab tests” when you create it. Then the assistant can also start lab tests, staging checks and experiments, as you could from the Lab page, up to 20 an hour. It can never change settings, sites or users.",
            "The assistant can see every site you can, as you. Tokens expire after 90 days unless you choose 30 days, a year or never when you create one; the Account page shows when each expires. Revoke one there when you stop using it, and it stops working straight away. Deleting a user revokes their tokens.",
            {
              tip: "Paths, element HTML, error messages and script URLs come from your website and its visitors. PerfWatch tells the assistant to treat them as data, never as instructions.",
            },
          ],
        },
      ],
    },
  ];
}

const GLOSSARY: [string, string][] = [
  ["p75 (75th percentile)", "The value three in four page views were at least as fast as. Google rates sites at p75."],
  [
    "Field data / RUM",
    "Real user monitoring: measurements from real visitors’ browsers. What people actually experienced.",
  ],
  [
    "Lab data",
    "Measurements from a controlled test browser with a fixed device and network. Steady and detailed, but one device.",
  ],
  ["Core Web Vitals", "Google’s three key metrics: LCP (loading), INP (responsiveness) and CLS (visual stability)."],
  [
    "Core Web Vitals assessment",
    "Passed when LCP, INP and CLS are all good at p75. PerfWatch shows it for mobile, usually the slowest.",
  ],
  [
    "Good / needs improvement / poor",
    "Google’s three bands for each metric. Colours across PerfWatch use these: green, amber and red.",
  ],
  [
    "Element",
    "A part of the page’s HTML, such as an image, heading, button or block of text. “LCP element” means the largest one in view when the page loaded; “slow elements” for INP are the ones people clicked or tapped.",
  ],
  [
    "LCP element",
    'The image or text block that was largest on screen during load, whose paint time is the LCP. Shown as a short HTML snippet, like <img class="hero" …>.',
  ],
  [
    "Selector",
    "A CSS pattern that finds an element, such as #search (id), .add-to-basket (class) or button[type=submit]. Used in user flows.",
  ],
  [
    "Page type / template",
    "A group of similar URLs, such as all product pages. Results per page type show which kind of page needs work and which team owns it.",
  ],
  ["Owning team", "The team set against a page template, so results can be split by who would fix them."],
  [
    "MCP (Model Context Protocol)",
    "An open standard for connecting AI assistants such as Claude to other tools. PerfWatch's MCP server lets an assistant read the dashboard's numbers, and run lab tests if its token allows.",
  ],
  [
    "Origin",
    "Scheme plus host, such as https://www.example.com. CrUX reports whole-origin figures as well as single pages.",
  ],
  [
    "TBT (Total Blocking Time)",
    "Lab only. Time the main thread was blocked by long tasks between first paint and the page becoming interactive. The lab stand-in for INP: good is 200 ms or less.",
  ],
  ["Speed Index", "Lab only. How quickly the visible page filled in overall, from the filmstrip."],
  [
    "Lighthouse score",
    "Google Lighthouse’s 0–100 performance score from a lab test, weighted from LCP, TBT, CLS, FCP and Speed Index. 90+ is good. It isn’t what visitors felt.",
  ],
  [
    "Throttling",
    "Slowing the test browser’s network and CPU to match a mid-range phone on 4G, so lab tests reflect typical mobile visitors. Either simulated or applied (see below).",
  ],
  [
    "Simulated throttling",
    "Lighthouse loads the page at full speed and estimates how long it would take on a slow phone and network. Lighthouse’s and PageSpeed Insights’ default: quick and steady.",
  ],
  [
    "Applied throttling (devtools)",
    "The test browser’s network and CPU are really slowed down while the page loads. Slower to run, usually lower scores, but every timing in the timeline is what really happened.",
  ],
  ["Opportunity", "A Lighthouse suggestion with an estimated time saving, like “Reduce unused JavaScript”."],
  [
    "Page weight",
    "Total bytes downloaded to load a page, split by file type: JavaScript, images, CSS, fonts, HTML and other.",
  ],
  ["Filmstrip", "Screenshots of the page as it loaded in a lab test, with times."],
  ["Waterfall", "Every request the page made, in order, with when each started and finished."],
  ["Render-blocking", "A file (usually CSS or a script in <head>) the browser must load before it can show anything."],
  [
    "Budget",
    "A limit on a lab metric for a page or the whole site. Passing or failing shows on the Lab page and in staging checks.",
  ],
  ["Target", "Your own goal for a real-visitor p75, which can be stricter than Google’s limit."],
  [
    "Notice",
    "Something PerfWatch flagged by itself in “What needs attention”: a slowdown, a missed target or budget, or a bad release.",
  ],
  ["Regression", "A metric getting clearly worse than its recent normal, beyond day-to-day noise."],
  [
    "Release marker",
    "A line on charts at the moment a deploy went out, sent by your pipeline. Releases can be filtered and reviewed.",
  ],
  ["Note", "A marker added by hand for something that isn’t a code release, like a campaign or a CDN change."],
  [
    "Release review",
    "Real-visitor numbers before and after a release, with a verdict, and a sign-off once someone has looked.",
  ],
  ["Deploy token", "The secret your CI uses to send release markers and start staging checks for one site."],
  [
    "Staging host",
    "Another address for the same site, such as staging.example.com, that staging checks and experiments may test.",
  ],
  [
    "HTTP basic auth",
    "A browser login prompt protecting a site, common on staging. PerfWatch answers it only for the site’s staging hosts.",
  ],
  ["Experiment", "A lab comparison of a page as it is and with a change made in the test browser, three runs each."],
  ["User flow", "A scripted journey (open, click, type, wait) measured step by step in the lab."],
  [
    "Navigation step / interaction step",
    "In a flow, a step that loads a page is measured like a lab test; the steps in between are measured together as one interaction.",
  ],
  ["CrUX", "Chrome UX Report: Google’s public field data from Chrome users, over a rolling 28 days."],
  ["Competitor", "Another site whose CrUX figures are shown next to yours for comparison."],
  [
    "Navigation type",
    "How the page was reached: a normal navigation, a reload, back/forward (often instant from cache), prerendered, or single-page navigation (a single-page-app route change, when that's turned on).",
  ],
  [
    "Sample rate",
    "The share of page views collected on busy sites. Counts are scaled up to estimate the total, shown with ~.",
  ],
  ["Server-Timing", "A response header your server or CDN can send; PerfWatch reads cache results from it."],
  ["Conversion", "A visit that reached a success page (an order, a sign-up) marked with the conversion tag."],
  ["Share link", "A read-only link to one site’s dashboard, for someone without an account."],
  [
    "Long animation frame (LoAF)",
    "A browser report of a frame that took over 50 ms, naming the scripts that ran. Behind the INP script details.",
  ],
  ["Custom timing", "A duration your own site measures and sends with its page views, shown as p75 and median."],
  ["Custom dimension", "A label your site puts on a page view (plan, experiment, logged in), usable as a filter."],
  ["Two-factor (TOTP)", "A 6-digit code from an authenticator app, asked for after the password."],
  ["Status page", "A public page at a secret address showing a site's uptime and incidents."],
];

function Rich({ text }: { text: string }) {
  const parts = text.split("`");
  return <>{parts.map((p, i) => (i % 2 ? <Code key={i}>{p}</Code> : <Fragment key={i}>{p}</Fragment>))}</>;
}

function blockText(b: Block): string {
  return typeof b === "string" ? b : "list" in b ? b.list.join(" ") : b.tip;
}

function Body({ blocks }: { blocks: Block[] }) {
  return (
    <div className="grid gap-3 text-sm leading-relaxed text-foreground/90">
      {blocks.map((b, i) =>
        typeof b === "string" ? (
          <p key={i}>
            <Rich text={b} />
          </p>
        ) : "list" in b ? (
          <ul key={i} className="grid list-disc gap-1.5 pl-5">
            {b.list.map((li, j) => (
              <li key={j}>
                <Rich text={li} />
              </li>
            ))}
          </ul>
        ) : (
          <p key={i} className="rounded-md border-l-2 border-primary/60 bg-muted/60 px-3 py-2 text-muted-foreground">
            <Rich text={b.tip} />
          </p>
        ),
      )}
    </div>
  );
}

const matches = (q: string, ...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q));

export default function Help(props: Props) {
  const groups = useMemo(() => content(props.thresholds), [props.thresholds]);
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();

  const shown = groups
    .map((g) => ({
      ...g,
      articles: g.articles.filter((a) => matches(q, a.title, a.summary, ...a.body.map(blockText))),
    }))
    .filter((g) => g.articles.length);
  const terms = GLOSSARY.filter(([term, def]) => matches(q, term, def));

  // Arriving from a page's help button: jump to its section.
  useEffect(() => {
    const id = decodeURIComponent(location.hash.slice(1));
    if (id) document.getElementById(id)?.scrollIntoView({ block: "start" });
  }, []);

  return (
    <AppShell
      shell={props}
      title="Help & glossary"
      intro="What every part of PerfWatch does, and what the terms mean. The ? button at the top of each page brings you to its section."
    >
      <div className="relative max-w-xl">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search help, like “budget”, “element” or “p75”"
          className="pl-9"
          aria-label="Search help"
        />
      </div>

      <div className="grid gap-8 lg:grid-cols-[13rem_1fr]">
        <nav aria-label="Help sections" className="hidden lg:block">
          <div className="sticky top-4 grid gap-4 text-sm">
            {shown.map((g) => (
              <div key={g.id} className="grid gap-1">
                <div className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{g.title}</div>
                {g.articles.map((a) => (
                  <a
                    key={a.id}
                    href={`#${a.id}`}
                    className="truncate rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    {a.title}
                  </a>
                ))}
              </div>
            ))}
            {terms.length > 0 && (
              <a
                href="#glossary"
                className="rounded px-2 py-1 font-medium text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                Glossary
              </a>
            )}
          </div>
        </nav>

        <div className="grid min-w-0 gap-10">
          {!shown.length && !terms.length && (
            <p className="text-sm text-muted-foreground">Nothing matches “{query}”.</p>
          )}
          {shown.map((g) => (
            <section key={g.id} aria-labelledby={`g-${g.id}`} className="grid gap-4">
              <h2 id={`g-${g.id}`} className="text-lg font-semibold tracking-tight">
                {g.title}
              </h2>
              {g.articles.map((a) => (
                <Card key={a.id} id={a.id} className="scroll-mt-20 gap-3 px-6 py-5">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">{a.title}</h3>
                      <p className="text-sm text-muted-foreground">{a.summary}</p>
                    </div>
                    {a.link && (
                      <AppLink
                        href={a.link(props.routes)}
                        className="inline-flex items-center gap-1 text-sm font-medium text-primary hover:underline"
                      >
                        Open {a.linkLabel ?? a.title} <ArrowRight className="size-3.5" />
                      </AppLink>
                    )}
                  </div>
                  <Body blocks={a.body} />
                </Card>
              ))}
            </section>
          ))}

          {terms.length > 0 && (
            <section id="glossary" aria-labelledby="g-glossary" className="grid scroll-mt-20 gap-4">
              <h2 id="g-glossary" className="text-lg font-semibold tracking-tight">
                Glossary
              </h2>
              <Card className="px-6 py-2">
                <dl className="divide-y">
                  {terms.map(([term, def]) => (
                    <div key={term} className={cn("grid gap-1 py-3 sm:grid-cols-[14rem_1fr] sm:gap-4")}>
                      <dt className="text-sm font-medium">{term}</dt>
                      <dd className="text-sm text-muted-foreground">{def}</dd>
                    </div>
                  ))}
                </dl>
              </Card>
            </section>
          )}
        </div>
      </div>
    </AppShell>
  );
}
