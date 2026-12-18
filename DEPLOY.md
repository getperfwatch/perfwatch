# Deploying PerfWatch to a server

PerfWatch runs as one Docker Compose stack, from the prebuilt images on GitHub's container registry (`docker-compose.images.yml`). On a server, `docker-compose.prod.yml` is layered on top. It:

- serves the app on ports 80 and 443,
- gets an HTTPS certificate automatically through FrankenPHP's built-in Caddy, and
- caps log sizes.

No other ports are opened. Postgres, Redis and ClickHouse are reachable only inside Docker.

## What you need

- A Linux server (Ubuntu 22.04+ or Debian 12+ are simplest) with **at least 2 CPUs and 4 GB RAM**, and 30 GB of disk. 4 CPUs and 8 GB suit most teams; the README's [What you need](README.md#what-you-need) has sizes by number of sites.
- Docker with the Compose plugin, **Compose v2.24.4 or newer** (the production override uses `!override`). Install it with `curl -fsSL https://get.docker.com | sh`.
- Ports **80 and 443** open to the internet in the cloud firewall. Docker's published ports bypass `ufw`, so the cloud firewall is the one that matters. If you turn `ufw` on, run `ufw allow OpenSSH` first or you'll lock yourself out.
- **A domain or subdomain** with an A record pointing at the server, e.g. `perf.yourcompany.com`.

Sites served over HTTPS can only load `rum.js` from HTTPS. Without a domain the dashboard works on `http://<server-ip>`, but real sites can't send it data.

## Install

On the server, download PerfWatch:

```bash
git clone https://github.com/getperfwatch/perfwatch.git /opt/perfwatch
```

Or, from your own machine, copy a checkout to the server, leaving out `node_modules` and your local `.env`:

```bash
rsync -az --exclude node_modules --exclude .env --exclude backups \
  ./ user@server:/opt/perfwatch/
```

On the server:

```bash
cd /opt/perfwatch
./deploy/setup-server.sh perf.yourcompany.com     # or with no argument for http://<ip>
```

The script checks Docker, free ports, memory and that the domain points at the server. It then:

1. creates `.env` with generated secrets,
2. sets `APP_URL`, downloads the images and starts everything,
3. waits until the app answers, and prints the URL and a first-visit link, `…/setup?token=…`.

Open the first-visit link and create the admin account. Without the token, `/setup` won't create one, so nobody who finds the server first can claim it; once the account exists the link stops working. `docker compose exec app php artisan perf:setup-link` prints it again. To try it with sample data:

```bash
docker compose exec app php artisan perf:demo
```

The script writes `COMPOSE_FILE` to `.env`, so plain `docker compose ...` commands in `/opt/perfwatch` use the same files it did.

**Which version.** It runs `latest`, the newest build of `main`. To pin a release, run it as `PERFWATCH_VERSION=1.0.0 ./deploy/setup-server.sh perf.yourcompany.com`; the version is saved in `.env` as `PERFWATCH_VERSION`, so later runs keep it.

**Building from source.** `./deploy/setup-server.sh --build perf.yourcompany.com` builds the images on the server from the checkout instead (`docker-compose.yml` with the same production override). It takes 5 to 10 minutes and about 10 to 15 GB more disk for Docker's build cache; `docker builder prune -f` clears it afterwards.

## Update

On the server:

```bash
cd /opt/perfwatch
git pull
./deploy/setup-server.sh perf.yourcompany.com     # add --build if you build from source
```

It keeps `.env`, `backups/` and the data, pulls the newest images (or the pinned `PERFWATCH_VERSION`), restarts, and removes the prebuilt images nothing uses any more. Change `PERFWATCH_VERSION` in `.env` to move a pinned install to another release.

### Deploying your own changes

From your own machine, in the repository, with your changes committed:

```bash
echo 'root@your-server:/opt/perfwatch' > deploy/target   # once; this file isn't in git
make deploy
```

`deploy/update.sh` ships the committed code only (`git archive`, so your local `.env` and edits never reach the server), keeps the server's `.env` and `backups/`, builds it, and checks `/up`. If the app doesn't come up healthy, it puts the previous release back by itself. `make rollback` does the same on demand. `REVISION` on the server shows what's live and `.deploy-history` lists past deploys. Migrations run on start-up and a rollback doesn't undo them, so keep migrations additive.

It works for every setup: it reuses the compose files the running app was started with. Because it ships code to build, a server on the prebuilt images switches to `docker-compose.yml` on its first `make deploy` (and `COMPOSE_FILE` in `.env` follows); run `./deploy/setup-server.sh` without `--build` on the server to go back to the images.

Data lives in Docker volumes and is kept.

## Backups

The scheduler container backs up Postgres (sites, users, settings) and ClickHouse (all performance data) every night into `backups/<timestamp>/` on the server, keeping the last 7. No cron needed. **Settings → Backups** shows the last result and has a **Back up now** button. From the command line:

```bash
./deploy/backup.sh     # same thing, now
```

**Off-server copy.** A backup on the same disk doesn't survive losing the server. Under **Settings → Backups**, pick where each backup is copied:

- **S3-compatible storage**: Cloudflare R2, Backblaze B2, Amazon S3, Wasabi and so on. Create a bucket and an access key limited to it, then enter the endpoint, bucket and key. Amazon S3 needs the bucket's region and no endpoint. R2 has 10 GB free.

  For Amazon S3: keep **Block all public access** on, and turn on **Versioning** with a lifecycle rule that expires old versions after about 30 days. The copy mirrors the server's last 7 backups, so a pruned backup is deleted remotely too, and versioning is the safety net. Give the access key only this (replace `BUCKET` and `PREFIX`, the "Folder in the bucket"):

  ```json
  {
    "Version": "2012-10-17",
    "Statement": [
      { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET",
        "Condition": { "StringLike": { "s3:prefix": ["PREFIX", "PREFIX/*"] } } },
      { "Effect": "Allow", "Action": ["s3:GetObject", "s3:PutObject", "s3:DeleteObject"],
        "Resource": "arn:aws:s3:::BUCKET/PREFIX/*" }
    ]
  }
  ```
- **Google Drive**: run `rclone authorize drive` on your own computer, sign in, and paste the token it prints.

Saving writes a test file first, so a typo shows straight away. A failed copy shows on the Settings page.

**Restore**, with the stack running:

```bash
c="docker compose"   # in /opt/perfwatch; COMPOSE_FILE in .env picks the files
env_get() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }
gunzip -c backups/<ts>/postgres.sql.gz | $c exec -T postgres psql -U "$(env_get DB_USERNAME)" -d "$(env_get DB_DATABASE)"
for f in backups/<ts>/clickhouse-*.native.gz; do
  t=$(basename "$f" .native.gz); t=${t#clickhouse-}
  gunzip -c "$f" | $c exec -T clickhouse \
    clickhouse-client --user "$(env_get CLICKHOUSE_USER)" --password "$(env_get CLICKHOUSE_PASSWORD)" \
    --database perf --query "INSERT INTO $t FORMAT Native"
done
```

Backups hold every ClickHouse table except `lab_debug` (run details, kept 30 days anyway). Older backups simply have fewer files.

## Weekly email

People can turn on a Monday summary email from their **Account** page. Set up the SMTP server under **Settings → Email** (Postmark, Mailgun, Amazon SES, Microsoft 365 and so on) and send yourself a test from there. `MAIL_*` values in `.env` work too; the Settings page wins when both are set. Email also turns on **Forgot password** on the sign-in page.

Locked out of the only admin account, with two-factor on and no recovery codes? `docker compose exec app php artisan perf:user you@example.com --admin` prints a temporary password and turns two-factor off for that account.

## Already running a web server on 80/443?

If nginx, Caddy, Traefik or another proxy already owns ports 80 and 443, `setup-server.sh` refuses to run. Use `./install.sh --url https://your-domain` instead, and point your proxy at the port it prints. [docs/self-hosting.md](docs/self-hosting.md) has the whole walkthrough, with proxy configs for nginx, Caddy and Traefik.

## Checklist after installing

- [ ] `https://your-domain/up` returns 200.
- [ ] You can create the admin account from the first-visit link and sign in.
- [ ] `https://your-domain/rum.js` loads.
- [ ] Add a site, put the snippet on one of its pages, open that page in a browser, then switch tabs. Within about 20 seconds the site's Install page says **Receiving data**.
- [ ] Lab tests: click **Run tests now** on the Lab page. A result appears within a few minutes.
- [ ] Optional: add a CrUX API key under **Settings** (or per site in its settings), then check the site's Google CrUX page a few minutes later. Small sites often have no CrUX data; the page says so after a pull.
- [ ] Set up an off-server backup copy under **Settings → Backups**. A backup on the same disk doesn't survive losing the server.
- [ ] Point an external uptime monitor (UptimeRobot, Better Stack and so on) at `https://your-domain/health`. It returns 503 when page views stop reaching ClickHouse, and it's the only warning if the scheduler itself stops, since PerfWatch's own outage emails come from the scheduler.
- [ ] Set up email under **Settings → Email** and send the test email, so alerts and reports can go out.
- [ ] Optional: tick **Also run Google PageSpeed Insights** in a site's settings. It uses the same key, which must also allow the PageSpeed Insights API. Results show on the Lab page next to your own lab tests.
