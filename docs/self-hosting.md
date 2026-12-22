# Running PerfWatch on a server that already runs Docker

This guide is for a server that already runs other containers, usually behind nginx, Caddy or Traefik, which already holds ports 80 and 443. PerfWatch runs as one more Compose project next to them. Your existing proxy handles HTTPS and forwards one hostname, such as `perf.example.com`, to PerfWatch.

For a fresh server with nothing on ports 80 and 443, [DEPLOY.md](../DEPLOY.md) is quicker: `deploy/setup-server.sh` gets the certificate itself. On [Portainer](#portainer) or [Coolify](#coolify), skip to their sections.

## What gets installed

Six containers in a Compose project called `perfwatch`:

| Container | What it does | Published port |
| --- | --- | --- |
| `app` | Dashboard, `rum.js`, the beacon API, the MCP server | `APP_PORT`, the only one |
| `scheduler` | Scheduled jobs: CrUX pulls, lab test queue, uptime, alerts, emails, backups | none |
| `lab-worker` | Lighthouse and Chromium for lab tests, accessibility scans and PDFs | none |
| `postgres` | Sites, users and settings | none |
| `redis` | Beacon buffer, job queues, sessions | none |
| `clickhouse` | Page views, lab runs, uptime and CrUX history | none |

Postgres, Redis and ClickHouse are reachable only inside the project's own Docker network. They never clash with databases your other containers use, even on the same default ports.

## Before you start

- **Resources:** at least 2 CPUs and 4 GB of RAM free for PerfWatch, on top of what your other containers use. ClickHouse and Chromium are the heavy parts. The lab worker gives Chromium 1 GB of shared memory, and runs 2 accessibility scans at once (`A11Y_CONCURRENCY`, below).
- **Disk:** about 4 GB for the images, plus data, which grows with traffic. Page views are kept for 90 days once the clean-up is on (**Settings → Page views**); until then, 13 months. Start with 30 GB free (10 to 15 GB more if you build the images yourself with `--build`); the README's [What you need](../README.md#what-you-need) has sizes by number of sites. Nightly backups go in `backups/`, the last 7 of them.
- **Docker Compose 2.24 or later**: check with `docker compose version`. The older `docker-compose` v1 won't work.
- **A hostname** pointing at the server, e.g. `perf.example.com`, with HTTPS on your proxy. This matters: sites served over HTTPS can only load `rum.js` and send data to an HTTPS address.
- **Outbound internet** from the containers, for lab tests, CrUX, email, webhooks and the monthly IP-to-country database.
- **No other Compose project called `perfwatch`** on the server. The project name is fixed in `docker-compose.yml`, so one server runs one PerfWatch.

## 1. Get the code

```bash
sudo mkdir -p /opt/perfwatch && sudo chown "$USER" /opt/perfwatch
git clone https://github.com/getperfwatch/perfwatch.git /opt/perfwatch
cd /opt/perfwatch
```

If you have a copy rather than a Git checkout, copy the folder over without `node_modules`, `.env` or `backups`:

```bash
rsync -az --exclude node_modules --exclude .env --exclude backups ./ you@server:/opt/perfwatch/
```

## 2. Install

Run the installer with the public address PerfWatch will have:

```bash
./install.sh --url https://perf.example.com
```

It:

1. creates `.env` with generated secrets (the app key and the database passwords),
2. picks the first free port from 8080 up and binds it to **127.0.0.1 only**, e.g. `APP_PORT=127.0.0.1:8081`,
3. sets `APP_URL` to your address and turns on secure cookies,
4. writes `COMPOSE_FILE` to `.env`, so plain `docker compose ...` commands use the prebuilt images (and your `docker-compose.override.yml`, if there is one when you run it),
5. downloads the prebuilt images from `ghcr.io/getperfwatch` and starts everything,
6. waits for the app to answer, and prints the port for your proxy.

Note the port it prints. The rest of this guide uses `8081`.

It runs `latest`. To pin a release, run it as `PERFWATCH_VERSION=1.0.0 ./install.sh --url https://perf.example.com`; the version is saved in `.env`. To build the images on the server from your checkout instead, add `--build` (5 to 10 minutes the first time).

Binding to `127.0.0.1` matters. A bare `APP_PORT=8081` publishes the port on every interface. Docker's published ports go around `ufw` and most host firewalls, so anyone could reach PerfWatch without your proxy's HTTPS.

<details>
<summary>Setting up <code>.env</code> by hand instead</summary>

```bash
cp .env.example .env
```

Then set these lines in `.env`:

```ini
APP_KEY=base64:<output of: openssl rand -base64 32>
DB_PASSWORD=<output of: openssl rand -hex 16>
CLICKHOUSE_PASSWORD=<output of: openssl rand -hex 16>
APP_URL=https://perf.example.com
APP_PORT=127.0.0.1:8081
SESSION_SECURE_COOKIE=true
COMPOSE_FILE=docker-compose.images.yml
BACKUP_PATH=./backups
```

`COMPOSE_FILE` makes plain `docker compose` commands use the prebuilt images; use `docker-compose.yml` there to build them yourself (and `up -d --build` below).

Leave `APP_DOMAIN` empty. It's only for the production override, which gets its own certificate. Then start it:

```bash
docker compose pull
docker compose up -d
curl -fsS http://127.0.0.1:8081/up && echo ok
```

Don't change `DB_PASSWORD` or `CLICKHOUSE_PASSWORD` after the first start. The databases keep the password they were created with.

</details>

## 3. Point your proxy at it

The proxy forwards everything for `perf.example.com` to `http://127.0.0.1:8081`, and passes on the usual forwarded headers. PerfWatch trusts `X-Forwarded-For` and `X-Forwarded-Proto` from private addresses and Cloudflare by default, which covers a proxy on the same machine or in a Docker network. If your proxy is somewhere else, see [Visitor IPs and countries](#visitor-ips-and-countries).

### nginx on the host

```nginx
server {
    listen 443 ssl;
    http2 on;
    server_name perf.example.com;

    ssl_certificate     /etc/letsencrypt/live/perf.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/perf.example.com/privkey.pem;

    location / {
        proxy_pass http://127.0.0.1:8081;
        proxy_set_header Host              $host;
        proxy_set_header X-Real-IP         $remote_addr;
        proxy_set_header X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_set_header X-Forwarded-Host  $host;
        proxy_read_timeout 120s;          # PDF reports and the MCP server can take a while
        client_max_body_size 10m;
    }
}

server {
    listen 80;
    server_name perf.example.com;
    return 301 https://$host$request_uri;
}
```

With certbot: create the file with only the port 80 block, run `sudo certbot --nginx -d perf.example.com`, and let it add the HTTPS parts. Then `sudo nginx -t && sudo systemctl reload nginx`.

### Caddy on the host

```caddy
perf.example.com {
    reverse_proxy 127.0.0.1:8081
}
```

Caddy gets the certificate itself and sends the forwarded headers by default. Run `sudo systemctl reload caddy`.

### Traefik, or Caddy or nginx running in a container

A proxy inside a container can't reach the host's `127.0.0.1`. Instead, put the PerfWatch app on the proxy's Docker network. Create `docker-compose.override.yml` next to `docker-compose.yml`. Git ignores it, and `make deploy` leaves it alone on the server.

```yaml
# docker-compose.override.yml
services:
  app:
    networks:
      default: {}
      proxy:
        aliases: [perfwatch]   # your proxy reaches the app as perfwatch:8080
    labels:                    # Traefik only; leave these out for Caddy or nginx
      - traefik.enable=true
      - traefik.docker.network=proxy
      - traefik.http.routers.perfwatch.rule=Host(`perf.example.com`)
      - traefik.http.routers.perfwatch.entrypoints=websecure
      - traefik.http.routers.perfwatch.tls.certresolver=letsencrypt
      - traefik.http.services.perfwatch.loadbalancer.server.port=8080

networks:
  proxy:
    external: true             # the name of your proxy's existing network
```

Change `proxy`, `websecure` and `letsencrypt` to the network, entry point and certificate resolver names your Traefik uses: `docker network ls` lists the networks. The app stays on `default` too, which is how it reaches its own databases.

For Caddy in a container, use `reverse_proxy perfwatch:8080`. For nginx in a container, use `proxy_pass http://perfwatch:8080;` with the headers shown above.

Apply it by running the installer again. It adds the file to `COMPOSE_FILE` in `.env` and restarts the app on the proxy's network:

```bash
./install.sh --url https://perf.example.com
```

(Set up `.env` by hand? Add it yourself: `COMPOSE_FILE=docker-compose.images.yml:docker-compose.override.yml`, then `docker compose up -d`.)

`APP_PORT` still publishes on `127.0.0.1`, which is handy for health checks from the host and does no harm.

### Cloudflare in front

Cloudflare is trusted by default, so countries come from its `CF-IPCountry` header. Use SSL mode **Full (strict)** with a real certificate on your proxy, so the last hop is HTTPS too.

## 4. Check it works

```bash
curl -fsS https://perf.example.com/up && echo ok             # the app answers through the proxy
curl -fsSI https://perf.example.com/rum.js | head -1         # the RUM script loads
docker compose ps                                            # every service is "running" or "healthy"
```

Then in a browser:

1. Open the first-visit link that `./install.sh` printed, `https://perf.example.com/setup?token=…`, and create the **admin account**. `docker compose exec app php artisan perf:setup-link` prints it again.
2. Click **Add site**, enter its name and address, and copy the one-line snippet from the Install page into the site's `<head>`. Guides cover HTML, Google Tag Manager, WordPress, Shopify, Magento and Next.js.
3. Open a page of that site, then switch tabs. Within about 20 seconds, the Install page says **Receiving data**.
4. On the site's **Lab tests** page, click **Run tests now**. A result shows within a few minutes.
5. Look at **System status** in the sidebar (admins only). It shows ingest, the lab worker, scheduled jobs, databases, disk, backups and email at a glance.

If the snippet shows `http://localhost:...` instead of your address, `APP_URL` is wrong: fix it in `.env` and run `docker compose up -d`.

## 5. Settings worth doing on day one

All of these are in the dashboard, under the admin **Settings** page, unless stated otherwise.

- **Email**: an SMTP server (Postmark, Mailgun, SES, Microsoft 365 and so on), with a test send. Alerts, weekly summaries, monthly reports and **Forgot password** all need it.
- **CrUX API key**: a free Google key for field data from Chrome users. Create one at [developer.chrome.com/docs/crux/api](https://developer.chrome.com/docs/crux/api).
- **Off-server backups**: S3-compatible storage (R2, B2, S3, Wasabi) or Google Drive. A backup on the same disk doesn't survive losing the server. See [DEPLOY.md, Backups](../DEPLOY.md#backups).
- **Two-factor**: require it for everyone, under Settings.
- **Alert webhook**: Slack, Teams, Discord or anything that takes a webhook.
- **Users**: add people on the **Users** page. Viewers can be limited to some sites, which is useful for client logins.
- **Google or GitHub sign-in** (optional): set the client ID and secret in `.env`. See the README.
- **Accessibility scans at once** (in `.env`): `A11Y_CONCURRENCY=2` by default. Each scan is its own Chrome, about 300 to 500 MB of RAM. A server with spare CPUs can take about one per CPU, which makes a scan of hundreds of pages that many times quicker. Lab tests and report PDFs still run on their own: no scan starts while one is waiting, so their timings aren't affected. Restart the lab worker after changing it.
- **External uptime monitor**: point UptimeRobot or Better Stack at `https://perf.example.com/health`. It's the only warning you get if the scheduler itself stops.

## Your own name, logo and colours

PerfWatch can carry your name instead of its own, for example when clients sign in to it.

**From the dashboard:** open any site's **Client report** page. Under **Branding**, as an admin:

1. Enter your name, pick an accent colour, and upload a wide logo for the PDF report.
2. Upload a **square icon** (PNG, WebP or SVG, up to 100 KB). It's used in the sidebar, on the sign-in page and as the browser tab's icon.
3. Tick **Use this branding for the dashboard too**, then save.

Your name then replaces "PerfWatch" in the sidebar, on the sign-in page, in page titles, and in emails, alerts and the authenticator app entry for two-factor. The accent colour replaces the blue in the mark and in the sidebar's current page. Where your colour would be hard to see against the light or the dark theme, PerfWatch makes it a little darker or lighter, so it always reaches 3:1 contrast. Untick the box to go back to PerfWatch's own look; the report keeps your branding either way.

**Just the name, from `.env`:** `APP_NAME="Acme Performance"`, then `docker compose up -d`. This renames the app without touching the report or the colours. A name set in the dashboard wins over it.

**Deeper changes:** PerfWatch is MIT-licensed, so you can change anything. The theme lives in [`frontend/src/styles.css`](../frontend/src/styles.css): the `:root` block is the light theme and `.dark` is the dark one, as [shadcn/ui](https://ui.shadcn.com/docs/theming) colour tokens. `--brand` is the accent. The rating colours (`--good`, `--ni`, `--poor`) and metric colours (`--s-lcp` and so on) are chosen to stay apart for colour-blind people and to reach 3:1 against the cards, so check contrast if you change them. The default mark is in [`frontend/src/components/brand.tsx`](../frontend/src/components/brand.tsx). Rebuild with `docker compose up -d --build` after editing. Keep your changes on a Git branch, so `git pull` can merge updates into them.

The Help page and some explanations still say "PerfWatch" by name, as do a few things that aren't branding: the `PerfWatch.timing()` and `PerfWatch.dimension()` calls in the RUM script, the lab browser's user agent, and the MCP server's name.

## Portainer, Coolify and other platforms

PerfWatch doesn't need `.env` or the installer. Every setting can come from the platform's environment variables instead, and anything left out falls back to the same defaults as `.env.example`. The app creates its own ClickHouse tables when it starts, so nothing has to be mounted from the repository.

Four variables are required. Generate them once and keep a copy: the databases keep the passwords they were first started with.

| Variable | Value |
| --- | --- |
| `APP_KEY` | `base64:` followed by the output of `openssl rand -base64 32` |
| `DB_PASSWORD` | `openssl rand -hex 24` |
| `CLICKHOUSE_PASSWORD` | `openssl rand -hex 24` |
| `APP_URL` | The public address, e.g. `https://perf.example.com`. With `https://`, secure cookies turn on by themselves. |
| `SETUP_TOKEN` | `openssl rand -hex 16`. Creating the first account needs it: open `APP_URL/setup?token=<it>`. Without it, create the admin with `php artisan perf:user you@example.com --admin` in the app container. |

If one is missing, the app's log says which, and the container stops.

Useful extras:

| Variable | What it does |
| --- | --- |
| `APP_PORT` | The published port, default `8080`. Use `127.0.0.1:8081` when a proxy on the same server forwards to it. |
| `CLICKHOUSE_QUERY_MEMORY_MB` | The most memory one dashboard query may use, default `2048`. A query that needs more fails instead of slowing the server down. |
| `BACKUP_PATH` | Where nightly backups go. An absolute folder on the server, e.g. `/srv/perfwatch-backups`. |
| `APP_NAME` | Renames the app (see [Your own name, logo and colours](#your-own-name-logo-and-colours)). |
| `PERFWATCH_VERSION` | Prebuilt images only: the release to run, e.g. `1.2.0`. Default `latest`. |

Any other setting in `.env.example` (`TRUSTED_PROXIES`, `CRUX_API_KEY`, SSO, alerts...) works the same way as a variable. Mail is set up in the dashboard, under **Settings**.

### Portainer

Portainer can't build images from a Git stack, and it doesn't get the repository's files for relative mounts. So use [`docker-compose.images.yml`](../docker-compose.images.yml): the same stack, from prebuilt public images on GitHub's container registry (no registry login needed), with no files from the repository.

1. **Stacks → Add stack**, name it `perfwatch`, and either:
   - **Repository**: the repository URL, reference `refs/heads/main`, compose path `docker-compose.images.yml`, or
   - **Web editor**: paste in `docker-compose.images.yml`.
2. Under **Environment variables**, add the four required ones, plus `APP_PORT` and `BACKUP_PATH` if you want them. Without `BACKUP_PATH`, backups go in a volume called `perfwatch_backups`.
3. **Deploy the stack.** The first start takes a minute or two while the databases are created. Then open `APP_URL/setup?token=<your SETUP_TOKEN>` and create the first admin account.

Add `PERFWATCH_INSTALL=portainer` too if you want the dashboard's **Upgrade** page to show the Portainer steps first.

To update, open the stack and use **Pull and redeploy** with **Re-pull image** turned on. A Repository stack can also do it by itself with **GitOps updates**, but that only follows the compose file; the images change under `latest` without a commit, so Re-pull is still what picks up a new release. Pin a version with `PERFWATCH_VERSION` to update only when you choose.

For commands such as `php artisan perf:user you@example.com --admin`, open the `app` container's **Console** in Portainer, with `/bin/sh`.

### Coolify

Coolify builds from the repository, using the normal `docker-compose.yml`.

1. **New resource → Private repository** (with Coolify's GitHub App) or **Public repository**, branch `main`, build pack **Docker Compose**, compose file `/docker-compose.yml`.
2. Coolify lists the variables it found in the compose file. Fill in the four required ones. Add `APP_PORT=127.0.0.1:18080`, or any free port: Coolify's proxy reaches the app over its own network, and its dashboard may already be using 8080. Set `BACKUP_PATH` to an absolute folder, or backups end up inside Coolify's copy of the repository and are lost on the next deploy.
3. On the **app** service, set the domain to `https://perf.example.com:8080`. The `:8080` is the container's port, so the proxy knows where to send requests; the public address has no port. Leave the other services without a domain.
4. **Deploy.** The first build takes 5 to 10 minutes.

Coolify's proxy runs in Docker, on a private network, so PerfWatch already trusts its `X-Forwarded-For` and visitor countries work. Coolify redeploys on every push to the branch, or with **Redeploy**; migrations run when the app starts.

Coolify writes the variables you add to a `.env` file next to the compose file, which the stack reads, so settings the compose file doesn't name still reach the app. To check one did: `docker exec <app container> printenv TRUSTED_PROXIES`.

### Prebuilt images without a platform

`docker-compose.images.yml` also works on its own, with no checkout and no build. Put it in a folder with a `.env` holding the same variables, then:

```bash
docker compose -f docker-compose.images.yml up -d
```

## Updating

From the server, in `/opt/perfwatch`:

```bash
git pull
./install.sh --url https://perf.example.com     # add --build if you build from source
```

It keeps `.env` and the data, pulls the newest images (or the pinned `PERFWATCH_VERSION`), restarts, and removes the prebuilt images nothing uses any more. The same by hand: `docker compose pull && docker compose up -d`.

Migrations run when the app starts, and data in the Docker volumes is kept. `.env`, `backups/` and `docker-compose.override.yml` aren't in Git, so a pull never touches them.

ClickHouse's own diagnostic logs (`system.trace_log`, `system.text_log` and others) are limited by the compose file: most are off, and the rest are kept for 7 days. The first start after upgrading from 1.8.1 or earlier deletes the old ones, which can free several GB. PerfWatch's own data isn't touched. If you keep your own copy of the compose file, as on Portainer, replace it with the new one: updating only the images doesn't add the limits.

From a development machine with the repository, `make deploy` ships your own committed code over SSH and builds it there (so an install on the prebuilt images switches to building). It checks `/up`, and puts the previous release back by itself if the new one isn't healthy. See [DEPLOY.md, Update](../DEPLOY.md#update).

## Day to day

```bash
docker compose logs -f --tail=100 app lab-worker    # follow logs
docker compose exec app php artisan perf:demo       # add a demo site with synthetic data
docker compose exec app php artisan perf:user you@example.com --admin   # locked out: prints a temporary password
./deploy/backup.sh                                  # back up now (it also runs nightly)
docker compose down                                 # stop; data stays in the volumes
```

The volumes are `perfwatch_postgres`, `perfwatch_redis`, `perfwatch_clickhouse` and `perfwatch_geo`. `docker compose down -v` deletes them and **all data** with them.

Restoring a backup is described in [DEPLOY.md, Backups](../DEPLOY.md#backups). Run it in `/opt/perfwatch`, where `COMPOSE_FILE` in `.env` picks the right files.

## Visitor IPs and countries

PerfWatch uses the visitor's IP to work out the country of each page view, to limit floods of requests, and to leave out traffic you've excluded. Only the country is stored with the page view, never the IP. [What PerfWatch collects](privacy.md) has the full list. Sign-ins to PerfWatch itself are different: they have their own rate limits, and the audit log keeps their IP.

It believes `X-Forwarded-For` only from trusted proxies: Cloudflare and private networks by default. That covers a proxy on the same machine or in a Docker network. If your proxy or load balancer has a public address, add it in `.env`:

```ini
TRUSTED_PROXIES=cloudflare,private,203.0.113.7
```

Use `TRUSTED_PROXIES=*` only if PerfWatch can't be reached at all except through the proxy.

## What visitors' page views and heatmaps record

Two kinds of visitor data are stored on your server:

| | Page views | Clicks and scrolling (heatmaps) |
| --- | --- | --- |
| Turned on | Always | Per site, in Site settings. Off to begin with |
| Holds | The page, its speed, errors, the type of device and the country | Which elements were clicked, where inside them, and how far down the page the visitor scrolled |
| Never holds | IP addresses, names, form contents | Text on the page, anything typed, the country, IP addresses |
| Kept for | 90 days once the clean-up is on (until then 13 months); monthly totals for client reports are kept while the site exists (errors 90 days) | 90 days |
| Share links | Can see it, when at least 10 page views match | Can't see it |
| Client report | In it | Totals only, if you turn that on in Site settings |

With heatmaps on, the lab worker also takes a picture of the ten busiest page types about once a week, on mobile, tablet and desktop, and again after a release. A picture of any other single page is taken only when somebody asks for it. They wait behind lab tests, are kept for 90 days and aren't in backups, as they can be taken again. The lab worker has to be able to open your site: a firewall that blocks it leaves you with the tables and no pictures.

Clicks and scrolling are recorded one page view at a time only until their day is over. `perf:heat-days` runs every hour, adds up the days that are finished (UTC) and deletes the single records. Nothing is shown for fewer than 10 page views.

Upgrading doesn't delete any page views. The 90-day clean-up starts only when an admin presses **Settings → Page views older than 90 days**, after showing how many rows would go; a new install has it on from the start. Once it's on, a nightly job saves each month's figures and then deletes older page views, and a site whose figures can't be saved keeps its page views and shows why in **System status**.

Neither sets cookies on your visitors. Add the [opt-out checkbox](privacy.md#letting-visitors-opt-out) to your privacy page and mention what you record. In some countries you may need consent as well: [What PerfWatch collects](privacy.md#do-i-need-consent) has the details.

## Lab tests on a private network

The lab refuses private and internal addresses, such as `10.x`, `192.168.x`, `localhost`, Docker service names and cloud metadata, for every page and file it loads. This stops a lab test being used to probe your network. If a staging site really lives on your private network, list its hostnames:

```ini
LAB_ALLOW_PRIVATE_HOSTS=staging.internal.example.com
```

## Troubleshooting

| What you see | Likely cause and fix |
| --- | --- |
| `502 Bad Gateway` from the proxy | The app isn't up yet, or the proxy points at the wrong port. Check `curl http://127.0.0.1:8081/up` on the server and `docker compose logs app`. |
| The dashboard loads without styles, or redirects go to `http://` | The proxy doesn't send `X-Forwarded-Proto: https`, so PerfWatch thinks the request is plain HTTP. Send the header (see the nginx example), and check [`TRUSTED_PROXIES`](#visitor-ips-and-countries) if the proxy has a public address. |
| The snippet or links use `http://` or the wrong host | `APP_URL` in `.env`. Change it, then run `docker compose up -d`. |
| **Receiving data** never turns on | Open the site's page with the browser's dev tools. A blocked `rum.js` usually means mixed content (PerfWatch on `http://`) or an ad blocker. A failed `POST /api/beacon` means the proxy or Cloudflare is blocking or caching it. |
| Every page view's country is the same | The proxy isn't trusted, so PerfWatch sees the proxy's IP. See [Visitor IPs and countries](#visitor-ips-and-countries). |
| Lab tests stay queued | `docker compose logs lab-worker`. Chromium needs the 1 GB of shared memory and about 1 GB of RAM per test. **System status** shows the worker's last heartbeat. |
| Lab test says the address is private | See [Lab tests on a private network](#lab-tests-on-a-private-network). |
| `port is already allocated` | Another container holds that port. Pick another in `APP_PORT`, keeping the `127.0.0.1:` part, and change the proxy to match. |
| ClickHouse restarts with `too many open files` | The compose file already raises the limit for ClickHouse. If your Docker daemon caps it lower, raise `LimitNOFILE` for the Docker service. |
| Now and then a page fails with a 500, and the app log says `MEMORY_LIMIT_EXCEEDED` | In 1.8.1 and earlier, ClickHouse's own logs could use up its memory. Update PerfWatch and its compose file: see [Updating](#updating). |
| Disk filling up | `docker system df`. Old images pile up after updates: `docker image prune -f`. `backups/` keeps 7 nights. |
