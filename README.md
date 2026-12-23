# PerfWatch

A self-hosted web-performance tool that combines real-user monitoring (RUM), scheduled Lighthouse lab tests and Google CrUX data in one dashboard. It is built for frontend teams: one script tag per site, results broken down by page template and owning team.

## What you need

PerfWatch runs on any Linux server with Docker. ClickHouse (the database for page views) and the Chromium browser behind lab tests and accessibility scans need the most memory. A quiet install uses about 1.5 GB of RAM. Each lab test or scan opens its own Chromium, which needs another 300 to 500 MB while it runs.

| Size | Good for | CPUs | RAM | Disk (SSD) |
| --- | --- | --- | --- | --- |
| Trying it out | Your own computer, with Docker Desktop | 2 | 4 GB given to Docker | 10 GB free |
| Small | A few sites, lab tests every few hours | 2 | 4 GB | 30 GB |
| **Recommended** | An agency or team with 10 to 30 sites, regular accessibility scans | 4 | 8 GB | 80 GB |
| Large | 50+ sites, or several million page views a month | 8 | 16 GB | 160 GB or more |

- **Disk:** PerfWatch's ready-made images and the databases' images take about 4 GB before any data. After that, data grows with traffic: page views are kept for 90 days (13 months until you turn on the clean-up in **Settings → Page views**), and the last 7 nightly backups are kept on the server. Expect a few GB per million page views (a rough guide). **System status** in the dashboard shows how full the disk is. Building the images yourself (`--build`, below) needs another 10 to 15 GB for Docker's build cache; `docker builder prune -f` frees it.
- **CPUs:** more CPUs make accessibility scans faster. Set `A11Y_CONCURRENCY` in `.env` to about one scan per CPU (the default is 2).
- **Operating system:** Ubuntu 22.04 or 24.04, or Debian 12, are simplest. Any Linux with Docker works.
- **A web address** such as `perf.yourcompany.com`, served over HTTPS. Your websites can only send data to an HTTPS address, so a bare IP address is fine for trying the dashboard but not for real sites.

These sizes come from a live install: PerfWatch's six containers used about 1.5 GB of RAM between jobs, ClickHouse about 1 GB of that.

A server of the recommended size costs from under £10 to about £50 a month, depending on the provider (Hetzner, OVH, DigitalOcean, Linode, Vultr and so on).

## Installation guide

This takes about 30 minutes, most of it waiting. Every step says what it's for, so you can follow it without having set up a server before.

**The big picture:** you rent a computer that's always on (a *server*), give it a web address, and run PerfWatch on it. Then you add one line to your website, so that every visitor's browser tells PerfWatch how fast the page felt.

### 1. Get a server

Sign up with a cloud provider and create a server ("droplet", "instance" or "VPS", depending on the provider):

- **Image / operating system:** Ubuntu 24.04.
- **Size:** see [What you need](#what-you-need). 4 CPUs and 8 GB is a good default.
- **Login:** add your SSH key if the provider offers it. Otherwise it gives you a root password.

When it's ready, the provider shows the server's **IP address**, four numbers like `203.0.113.10`. Write it down.

### 2. Give it a web address

Where you manage your domain's DNS (your registrar, Cloudflare and so on), add a record:

| Type | Name | Value |
| --- | --- | --- |
| `A` | `perf` | your server's IP address |

That makes `perf.yourcompany.com` point at your server. Use any name you like. It usually works within a few minutes. To check, run `ping perf.yourcompany.com` on your computer: it should show your server's IP.

On Cloudflare, leave the cloud icon **grey** (DNS only) for now, so PerfWatch can get its HTTPS certificate. You can turn it orange afterwards.

### 3. Open the doors

In your provider's firewall settings, allow incoming **22** (SSH, so you can log in), **80** and **443** (the web). Many providers allow everything by default, in which case there's nothing to do.

### 4. Log in to the server and install Docker

On your computer, open a terminal (Terminal on a Mac, PowerShell on Windows) and connect to the server. Use your own IP:

```bash
ssh root@203.0.113.10
```

Type `yes` if it asks whether to trust the server. Everything from now on runs **on the server**.

Install Docker, the tool that runs PerfWatch's parts in neat boxes called *containers*:

```bash
curl -fsSL https://get.docker.com | sh
```

### 5. Download PerfWatch

```bash
git clone https://github.com/getperfwatch/perfwatch.git /opt/perfwatch
cd /opt/perfwatch
```

If it says `git: command not found`, run `apt update && apt install -y git` and try again.

### 6. Start it

Use your own address:

```bash
./deploy/setup-server.sh perf.yourcompany.com
```

It checks that everything is ready and creates passwords for the databases. Then it downloads PerfWatch's ready-made images from GitHub's container registry, and the databases' (about 4 GB in all), gets an HTTPS certificate and starts everything. The first time takes a few minutes. When it's finished, it prints your address.

It runs `latest`, the newest version. To stay on one version until you choose to move, put it in front of the command, e.g. `PERFWATCH_VERSION=1.0.0 ./deploy/setup-server.sh perf.yourcompany.com`; the script saves it in `.env`. The versions are on the [Releases page](https://github.com/getperfwatch/perfwatch/releases).

> Changed the code, or want to build PerfWatch yourself? Add `--build`: `./deploy/setup-server.sh --build perf.yourcompany.com` builds the images on the server from the folder you cloned. That takes 5 to 10 minutes and more disk.

> Already running a website on this server, behind nginx, Caddy or Traefik? The script stops rather than take over ports 80 and 443. Follow [docs/self-hosting.md](docs/self-hosting.md) instead. It also covers Portainer and Coolify.

### 7. Create your admin account

The script ends by printing a **first-visit link**, `https://perf.yourcompany.com/setup?token=…`. Open it in your browser and create the **admin account**. That's you. The link only works until that account exists, so nobody who finds your server first can claim it. Lost it? `docker compose exec app php artisan perf:setup-link` prints it again.

### 8. Give it your own name (optional)

PerfWatch can carry your company's name instead of its own, which is handy when clients sign in.

**Just the name.** On the server, open the settings file:

```bash
nano .env
```

Find the line `APP_NAME=PerfWatch` and change it, using quotes if the name has spaces:

```ini
APP_NAME="Acme Performance"
```

Save with **Ctrl+O**, then **Enter**, and leave with **Ctrl+X**. Restart to pick up the change:

```bash
docker compose up -d
```

**Name, logo and colour.** Once you've added a site (next step), open its **Client report** page. Under **Branding**, enter your name, choose an accent colour, upload a logo and a square icon, then tick **Use this branding for the dashboard too**. This replaces PerfWatch's name and colours in the sidebar, on the sign-in page, in the browser tab and in emails, and it wins over `APP_NAME`. [docs/self-hosting.md](docs/self-hosting.md#your-own-name-logo-and-colours) has the details, including changing the theme itself.

### 9. Add your first website

1. In the dashboard, click **Add site** and enter the site's name and address.
2. The **Install** page gives you one line of code. Paste it into your website's `<head>`, on every page. There are guides for plain HTML, Google Tag Manager, WordPress, Shopify, Magento and Next.js. On Magento you can install the [module](#magento) instead.
3. Visit a page of your website, then switch to another tab. Within about 20 seconds, the Install page says **Receiving data**.

### 10. Things worth doing on day one

All of these are on the admin **Settings** page:

- **Email**, so alerts, weekly summaries, monthly reports and "forgot password" work. Use any SMTP service (Postmark, Mailgun, Amazon SES, Microsoft 365 and so on) and send yourself the test email.
- **Off-server backups.** PerfWatch backs itself up every night, but a backup on the same server doesn't help if the server is lost. Add S3-compatible storage (Cloudflare R2 has 10 GB free) or Google Drive. See [DEPLOY.md, Backups](DEPLOY.md#backups).
- **A CrUX API key**, free from Google, for the Chrome UX Report data that Google Search uses. Create one at [developer.chrome.com/docs/crux/api](https://developer.chrome.com/docs/crux/api).
- **Users:** add your colleagues and clients on the **Users** page.

[DEPLOY.md](DEPLOY.md#checklist-after-installing) has a full checklist.

### Keeping it up to date

New versions are listed on the [Releases page](https://github.com/getperfwatch/perfwatch/releases). To update, log in to the server and run:

```bash
cd /opt/perfwatch
git pull
./deploy/setup-server.sh perf.yourcompany.com
```

The setup script is safe to run again: it keeps your settings, passwords and data, downloads the newest images and restarts PerfWatch with them. Old images are removed, so they don't fill the disk.

If you pinned a version with `PERFWATCH_VERSION`, change it in `.env` (or put the new one in front of the command, as in step 6) to move to that release. If you installed with `--build`, add `--build` again, then run `docker builder prune -f` to clear the build leftovers.

### Trying it on your own computer first

With [Docker Desktop](https://www.docker.com/products/docker-desktop/) installed and running:

```bash
git clone https://github.com/getperfwatch/perfwatch.git
cd perfwatch
./install.sh --demo
```

This creates `.env` with generated secrets and picks a free port. It then downloads the ready-made images, starts everything, loads a demo site with made-up data, and prints the address, usually `http://localhost:8080`. Leave out `--demo` for an empty install. Your computer can't collect data from real websites, because they need an HTTPS address they can reach, but it's a good way to look around.

### Other ways to install

- **A server that already runs other websites** behind nginx, Caddy or Traefik: [docs/self-hosting.md](docs/self-hosting.md).
- **Portainer or Coolify:** [docs/self-hosting.md, Portainer, Coolify and other platforms](docs/self-hosting.md#portainer-coolify-and-other-platforms). The images the install scripts use are `ghcr.io/getperfwatch/perfwatch-app` and `ghcr.io/getperfwatch/perfwatch-lab-worker`, built from every release; pin one with `PERFWATCH_VERSION=1.0.0`.
- **More about the server setup**, including updating from your own machine with `make deploy`, backups and restoring: [DEPLOY.md](DEPLOY.md).

## Users and sign-in

There are three roles. Only an admin can add people or change anyone's role, and there is always at least one admin. Viewers and accessibility testers see every site, or only the sites ticked for them on the **Users** page (useful for client logins). The Users page shows the same grid.

| Can… | Viewer | Accessibility tester | Admin |
| --- | :-: | :-: | :-: |
| See dashboards, real-visitor data, lab results, uptime, releases and reports | Their sites | Their sites | All sites |
| Run lab tests, staging checks, experiments, user flows and accessibility scans | ✓ | ✓ | ✓ |
| Download PDF reports and accessibility statements | ✓ | ✓ | ✓ |
| Add release notes, review releases and dismiss notices | ✓ | ✓ | ✓ |
| Delete release notes | Their own | Their own | Any |
| Own account: password, two-factor, weekly email, alerts, tokens for AI assistants | ✓ | ✓ | ✓ |
| Record accessibility results by hand, add screenshot evidence, mark issues | – | ✓ | ✓ |
| Add, change or delete sites, page templates, targets, budgets, flows, staging and scan URLs | – | – | ✓ |
| Share links, public status pages, webhooks and monthly report emails | – | – | ✓ |
| API access for other systems (integration tokens) | – | – | ✓ |
| Users and roles, install settings, email, backups, audit log and system status | – | – | ✓ |

For someone who should only look, such as a client, a read-only **share link** to one site (Site settings) needs no account at all.

- Add people on the **Users** page. Each new person gets a temporary password, shown once, and can change it on their account page.
- **Google or GitHub sign-in (optional):** set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (or the `GITHUB_` pair) in `.env`. Use `APP_URL/auth/google/callback` as the redirect URL. Set `SSO_ALLOWED_DOMAINS=yourcompany.com` to give anyone with that email domain a viewer account on their first sign-in. Then run `docker compose up -d`.
- **Two-factor:** password sign-ins can add an authenticator app (with one-time recovery codes) on the Account page, and an admin can require it under **Settings**. Google and GitHub sign-ins don't ask for a code; those providers have their own. An admin can reset someone's two-factor on the Users page.
- **Forgot password:** the sign-in page offers a reset link by email once outgoing email is set up. The link works once, for 60 minutes.
- If you're locked out, run `docker compose exec app php artisan perf:user you@example.com --admin`. It creates the user, or resets their password (and turns off their two-factor), and prints a temporary one.

## Add a site

Open the dashboard, click **Add site**, and enter the site's name and address. The Install page then gives you one line to add to every page, with step-by-step guides for plain HTML, Google Tag Manager, WordPress, Shopify, Magento and Next.js. It also shows a live "receiving data" status:

```html
<script async src="https://perf.yourcompany.com/rum.js?key=..."></script>
```

Page types work without setup: URLs are grouped automatically (`/products/*`), or a page can name itself with `<meta name="page-type" content="Product page">`. On Shopify, `{{ template.name }}` does this for every template.

In the site's **Settings** you can also:

- Add page templates and owning teams, such as `/products/*` for "Product page". `*` matches one path segment and `**` matches any depth. A pattern starting with `~` is a regex.
- Set performance targets (your own p75 goals) and lab budgets (limits like "JavaScript under 500 KB").
- Choose which pages to lab-test, on which devices and how often, or let PerfWatch add the busiest page of each top page type from real traffic.
- Turn on uptime checks (every 1, 5 or 15 minutes) and HTTPS certificate warnings.
- Track single-page-app route changes, and leave out traffic by IP range or user agent.
- List competitors to benchmark in CrUX.
- Lower the share of page views collected on very busy sites.
- Email the monthly client report on the 1st, and create read-only share links.
- Copy the deploy-marker command for your CI pipeline.

For CrUX field data, add a free Google CrUX API key under **Settings**. It's the default for every site. To keep a client's CrUX usage in their own Google Cloud project, give that site its own key in its settings. Keys are checked with Google before they're saved and stored encrypted. CrUX then updates daily, or straight away with **Pull now**. (`CRUX_API_KEY` in `.env` still works as a fallback.)

Each site makes `(1 + lab-test URLs + competitors) × 2` CrUX requests a day: the origin, each lab URL and each competitor, on mobile and desktop. The API is free, with a per-project rate limit. CrUX data only feeds the Google CrUX page. The rest of the dashboard uses your own real-user data from `rum.js`.

Everything is also available from the command line (`perf:site`, `perf:template`) if you'd rather script it.

## What you get

Each site has its own sidebar, and a filter bar runs across every page: date range, device, page type, browser, country, connection, navigation type, release and a single page. Countries come from Cloudflare's header or, without Cloudflare, [IP geolocation by DB-IP](https://db-ip.com) (CC BY 4.0); only the country is stored, never the IP address.

| Page | What it shows |
| --- | --- |
| Overview | Core Web Vitals pass or fail, a card per metric with p75, its good/needs-improvement/poor split and the change since the previous period, experiences over time with release markers, "what needs attention", and page types |
| LCP / INP / CLS / TTFB / FCP | Trend, distribution, and splits by page type, device, browser, country, connection and navigation. LCP adds its four sub-parts, the LCP elements and resources. INP adds its phases, the slow elements and the scripts behind them. CLS adds the elements that shift |
| Pages | Every URL with its metrics. Click one to filter the whole dashboard to it |
| Scripts & third parties | Which script hosts run during interactions, and how much of that time is third-party |
| Cache | CDN or server cache hit rate (from a `Server-Timing` header) and how much slower misses were, with pages that should have been cached |
| Conversions | Conversion rate by how fast the first page was, for sites that mark the page that converts |
| Errors & console | JavaScript errors and failed requests from real visitors, new ones since a release, and when web fonts arrived |
| Clicks & scrolling | What visitors click, drawn over a picture of the page, rage and dead clicks, and how far down the page they get. Compares two periods or releases. Off until you turn it on for a site |
| Releases & review | Each release and note, with a before/after verdict from real visitors and a sign-off |
| Lab tests | Lighthouse (median of 3 runs) next to field data for the same page, with top opportunities, budgets, a filmstrip, waterfall and console for each run, and score history with release markers. Optionally also the busiest page of the top page types from real traffic, and a daily comparison with competitors' homepages |
| User flows | Scripted journeys (click, type, wait) measured step by step, such as search → product → basket |
| Experiments | Try a change in the lab (block requests, add to `<head>`, find and replace in the HTML) and compare before and after, without touching the site |
| Staging checks | Test the lab pages on a staging host (with an optional basic-auth login) and compare them with production, from the dashboard or CI |
| Custom timings | Your own numbers: durations your pages send (`PerfWatch.timing()` or `performance.measure('pw:…')`), with p75, median, trend and a split by any custom dimension |
| Google CrUX | Your origin, test pages and competitors, with history |
| Uptime | Optional checks every 1, 5 or 15 minutes: availability, response time, a status strip and outages, with alerts. HTTPS certificate expiry, with warnings 14 and 3 days ahead. An optional public status page at `/s/<secret>` (and `.json`) |
| Accessibility | Automated WCAG 2.2 checks (axe-core and PerfWatch's own) on your pages, graded A to F, with what needs checking by hand, results recorded by hand, and an accessibility statement. Guidance, not legal advice. [See what the scanner finds on real public sites each week](https://github.com/getperfwatch/perfwatch/tree/a11y-calibration) |
| Client report | A branded month summary to preview, download as a PDF, or email on the 1st |
| Install & status | The snippet, platform guides, page types, releases and live data status |
| Help & glossary | What every page and term means, searchable |

Install-wide pages for admins: **Users**, **Settings** (CrUX key, email, Slack/Teams webhook, off-server backups, lab test throttling, required two-factor), **Audit log** (every change to sites, users, settings, share links, tokens and releases, plus sign-ins; secrets are only ever shown as "changed"; kept 365 days, `AUDIT_RETENTION_DAYS`) and **System status** (ingest, lab worker, scheduled jobs, databases, disk, backups and email).

Alerts: a weekly summary email and regression alerts per person (Account page), plus a Slack, Teams, Discord or other webhook for the whole install, and optionally one per site (Site settings) used as well as or instead of it. Alerts cover real-visitor slowdowns, lab regressions, outages, expiring certificates, and lab budgets or field targets that go from met to missed (once, then again when they're met). Missed targets and budgets also show as notices on the Overview, and missed targets in the weekly email.

Pages and Lab tests download as CSV with the current filters. Single-page-app route changes (soft navigations, Chrome 151+) can be tracked per site. For CI, `integrations/ci/perfwatch.sh` marks releases or runs a staging check, fails the job when it fails, and reports on the pull request; see [integrations/ci](integrations/ci/README.md) for GitHub, Bitbucket and other CI systems. The monthly client report can be emailed as a PDF on the 1st of each month (Site settings → Monthly report by email). Alert webhooks may only post to public addresses unless `WEBHOOK_ALLOW_PRIVATE=true`. Likewise the lab refuses private and internal addresses (localhost, 10.x, 192.168.x, cloud metadata, Docker services, and names that resolve to them) for every page and file it loads; list a staging host on a private network in `LAB_ALLOW_PRIVATE_HOSTS`.

Custom dimensions label page views (`PerfWatch.dimension('plan', 'pro')` or `<meta name="perfwatch:dim:plan" content="pro">`, up to 5) and work as a filter on every dashboard. Keep personal data out of them. The Install page has the snippets.

## AI assistants (MCP)

PerfWatch is an MCP server at `APP_URL/mcp`, so Claude and other assistants can answer questions like "why is checkout slow on mobile?" or write up a month for a client. Create a personal token on the **Account** page (it expires after 90 days unless you pick 30, 365 or never) and add it to the assistant as an `Authorization` header (the Help page has the steps for the Claude app and Claude Code). Tokens only read by default. Tick **Can run lab tests** to also let the assistant start lab tests, staging checks and experiments, up to 20 an hour. An assistant sees only the sites its user can see, and never changes settings, sites or users.

Tools: `list-sites`, `site-overview`, `metric-breakdown`, `diagnose-metric`, `releases`, `release-review`, `lab-results`, `crux`, `uptime`, `monthly-report`, and for tokens allowed to run lab work `run-lab-test`, `start-staging-check`, `start-experiment` and `get-task-result`.

## API for other systems

Other systems, such as an agency's own dashboard, can read the figures as JSON from `APP_URL/api/v1`. An admin creates a token for each system under **API access**, and picks the sites it can read. Tokens can only read, expire after a year unless you pick another time, and can be limited to certain IP addresses. See the [API documentation](https://getperfwatch.github.io/perfwatch/), or the [guide on its own](docs/api.md).

### Laravel package

If the other system is a Laravel app, install [PerfWatch for Laravel](https://github.com/getperfwatch/perfwatch-laravel) in it instead of writing your own code against the API:

```bash
composer require getperfwatch/laravel
```

It adds ready-made pages for Blade, Livewire, Inertia (React or Vue) or Filament, and a PHP client for your own. Nobody sees any figures until you say who can. It needs PHP 8.2 or newer, Laravel 11.35, 12 or 13, and PerfWatch 1.9.0 or later. [Its README](https://github.com/getperfwatch/perfwatch-laravel#install) has the setup steps.

## How it fits together

```
site pages ── rum.js ──► app /api/beacon ──► Redis list ──(every 10 s)──► ClickHouse perf.pageviews
CI ──► app /api/deploys ──► Postgres
scheduler ──► perf:crux (daily) ──► CrUX History API ──► ClickHouse perf.crux
scheduler ──► perf:lab (per site interval) ──► Redis ──► lab-worker (Lighthouse + Chromium) ──► ClickHouse perf.lab_runs
staging checks, experiments, flows, report PDFs ──► Redis ──► lab-worker ──► ClickHouse perf.lab_task_runs / Redis
scheduler ──► uptime checks, regression alerts, weekly and monthly emails, backups
dashboard (Laravel + Inertia React) ◄── Postgres (sites, users, settings, deploys) + ClickHouse (events)
assistants ──► app /mcp (personal tokens)
```

| Container | Role |
| --- | --- |
| `app` | Laravel 12 on FrankenPHP: dashboard (Inertia + React), beacon ingest, deploy and check API, MCP server, serves `rum.js`, runs migrations |
| `scheduler` | Same image, runs `schedule:work`: beacon flush, CrUX pull, lab queue, uptime checks, alerts, emails and backups |
| `lab-worker` | Node 22, Lighthouse 13 and Chromium: lab tests, staging checks, experiments, user flows and report PDFs |
| `postgres` | App data: sites, users, settings, templates, deploys, checks |
| `redis` | Beacon buffer, lab job queue, cache, sessions |
| `clickhouse` | Page views, errors, lab runs, staging check and experiment runs, uptime checks, CrUX history (schema in `docker/clickhouse/init.sql`) |

## Repository layout

```
docker-compose.yml, install.sh, Makefile, .env.example
docker/app/          Dockerfile (Laravel skeleton + our code overlaid) and entrypoint
docker/clickhouse/   ClickHouse schema
src/                 Laravel code copied over a fresh laravel/laravel 12 skeleton at build time
frontend/            Dashboard pages (React, Inertia, shadcn/ui, Recharts)
rum/                 rum.js source (web-vitals 6 attribution build + LoAF), bundled with esbuild
lab-worker/          Lighthouse worker
deploy/              Server setup, update and backup scripts
integrations/        CI script, image and GitHub Action for release markers and staging checks
```

## Useful commands

```bash
make logs                                   # follow all logs
make lab                                    # queue lab tests for every site now
make flush                                  # move buffered beacons into ClickHouse now
make artisan cmd="perf:crux 1 --periods=40" # any artisan command
docker compose exec app php artisan perf:demo   # add a demo site with synthetic data
```

## Notes

- Long Animation Frames script attribution is Chromium-only, and browser support for INP, LCP and CLS varies. Other browsers report whichever metrics they support, so expect Chromium to dominate the INP views.
- `APP_URL` must be the public URL that sites load `rum.js` from. Put the app behind your usual TLS proxy or load balancer in production.
- Lab tests use Lighthouse's simulated throttling unless an admin picks **Applied** under **Settings → Lab test throttling**. Applied (devtools) throttling really slows the browser down: tests take longer and scores are usually lower, but closer to DebugBear's numbers. `LAB_THROTTLING` in `.env` (`simulate` or `devtools`) is only the default until a choice is saved. Each run records its method; lab alerts, staging checks and the score history compare like with like, and the chart marks where the method changed. Review lab budgets after switching.
- Page views are kept for 90 days once an admin turns on the clean-up in **Settings → Page views** (a button, with a count first; upgrading never deletes by itself). Until then they're kept for 13 months (a ClickHouse TTL). Each month's totals are saved for client reports before the page views go.
- [Privacy: what PerfWatch collects](docs/privacy.md) lists what is stored about visitors, what isn't, and for how long.

## Magento

For Magento stores, install the companion module, [PerfWatch_Meta](https://github.com/getperfwatch/magento2-perfwatch-meta), from the Magento root:

```bash
composer require perfwatch/module-meta
bin/magento module:enable PerfWatch_Meta && bin/magento setup:upgrade && bin/magento cache:flush
```

It can add the snippet from the admin (Stores > Configuration > PerfWatch > Tracking, with a switch per store view) and lets PerfWatch through the Content Security Policy that Magento 2.4.7+ enforces on checkout. It also adds the `page-type`, `page-cacheable` and `perfwatch-currency` meta tags on every page, and a `perfwatch-conversion` tag on the order success page. With Magento's built-in full-page cache it adds `Server-Timing: fpc;desc=HIT|MISS`, `bin/magento perfwatch:release` marks a deploy, and the admin shows whether page views are arriving (from `GET /api/rum-status?key=`, which answers only yes or no and the minute of the last page view).

The snippet is just the site key. Sample rate, conversions, console capture and single-page app tracking come with `rum.js` itself (served by the app, cached for five minutes), so changing them in Site settings never means updating the snippet.

## Licence

Copyright (c) 2026 Ben Wake. Open source under the [MIT licence](LICENSE.md): use, change, share or sell it, as long as the copyright notice comes with it.

Parts that come with their own licences:

- [axe-core](https://github.com/dequelabs/axe-core) (MPL-2.0), used unchanged by the accessibility scanner.
- [Lighthouse](https://github.com/GoogleChrome/lighthouse) and [web-vitals](https://github.com/GoogleChrome/web-vitals) (Apache-2.0).
- The IP-to-country data from [DB-IP](https://db-ip.com) (CC BY 4.0), which needs the credit the dashboard already shows.

