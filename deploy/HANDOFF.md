# Brief: deploy PerfWatch to the demo server

You're in a local Claude Code session on Ben's Mac, in `~/Sites/perfwatch`, with SSH access to a demo server. Your job is to get PerfWatch running there and prove it works end to end. `DEPLOY.md` has the full detail; this brief is the order of work and the rules.

## Details to get from Ben before starting

- SSH target, e.g. `user@1.2.3.4`, and whether `sudo` is available.
- The domain to use, e.g. `perf.example.com`, or "none" for HTTP on the IP.
- Whether anything else runs on the server that must not be touched.

## Rules

- Check before changing anything: OS, free RAM and disk, what's listening on 80 and 443, and existing Docker containers. If 80 or 443 are already taken, stop and ask Ben. Follow the "Already running a web server" section of `DEPLOY.md` only with Ben's OK.
- Ask before installing Docker, changing the firewall, or editing anything outside `/opt/perfwatch`.
- Never copy Ben's local `.env` to the server. The setup script makes a fresh one with new secrets.
- Don't print secrets (`.env` values, `APP_KEY`, passwords) in your replies.
- If a step fails, read the logs and fix the cause. Don't keep retrying the same command. If the fix needs a code change, make it in `~/Sites/perfwatch` first, then copy it across again.

## Steps

1. **Check the server:** `uname -a`, `cat /etc/os-release`, `free -h`, `df -h /`, `ss -ltnp | grep -E ':(80|443) '`, `docker --version`, `docker compose version`.
   - Under 4 GB of RAM or 20 GB of free disk: stop and ask Ben. ClickHouse and Chromium struggle on 2 GB.
   - Docker Compose must be v2.24.4 or newer (`docker-compose.prod.yml` uses `!override`). If it's older, ask Ben before upgrading.
2. **Docker:** if it's missing, ask Ben, then install it with `curl -fsSL https://get.docker.com | sh` and add the SSH user to the `docker` group (`sudo usermod -aG docker $(whoami)`, run on the server). Group membership only applies to new logins, so open a fresh SSH connection and check `docker info` works without `sudo`.
3. **DNS:** if there's a domain, confirm it resolves to the server: `dig +short A <domain>` should give the server's IP, and `dig +short AAAA <domain>` should be empty or the server's IPv6 address. A stale AAAA record pointing elsewhere breaks the Let's Encrypt certificate. If DNS isn't right yet, tell Ben what record to create or remove, and wait.
4. **Firewall:** make sure 80 and 443 (TCP, plus 443 UDP) are open in any cloud firewall Ben mentions. Docker's published ports bypass `ufw`, so `ufw` rules aren't needed for them. If you do change `ufw` (with Ben's OK), never run `ufw enable` without `ufw allow OpenSSH` first, or you'll lock yourself out.
5. **Copy the project:**
   `rsync -az --exclude node_modules --exclude .env --exclude backups ./ <ssh>:/opt/perfwatch/`
   If the folder doesn't exist or isn't writable, create it first. Use single quotes so `whoami` runs on the server, not the Mac:
   `ssh <ssh> 'sudo mkdir -p /opt/perfwatch && sudo chown $(whoami) /opt/perfwatch'`
6. **Install:** `ssh <ssh> 'cd /opt/perfwatch && ./deploy/setup-server.sh <domain>'` (leave out `<domain>` if there isn't one). It downloads the prebuilt images, which takes a few minutes; `--build` builds from the copied code instead, 5 to 10 minutes. Run it so you can see the output, or with nohup and then follow the logs.
7. **Verify.** On the server, `cd /opt/perfwatch && docker compose ps` shows all six services running (app, scheduler, lab-worker, postgres, redis, clickhouse). Then, from the Mac:
   - With a domain:
     - `curl -sI https://<domain>/up` gives 200, and the certificate is valid (no `-k` needed).
     - `curl -s https://<domain>/rum.js | head -c 100` returns JavaScript.
   - Without a domain: the same two checks against `http://<server-ip>`. Tell Ben that real HTTPS sites can't load `rum.js` from an HTTP address, so step 9's RUM check only works on a plain-HTTP test page.
8. **Hand over:** give Ben the first-visit link the script printed (`…/setup?token=…`) to create the admin account themselves. Don't create it for them: it's their password.
9. **End-to-end check, after Ben has signed in:** Ben adds a real site and puts its snippet on a test page. Open that page in a browser, then switch tabs. Within about 20 seconds that site's Install page should show "Receiving data". Then click "Run tests now" on the Lab page and confirm a result appears within a few minutes.
   Don't use `perf:demo` for this check. Its synthetic data covers the last 28 days, so the demo site shows "Receiving data" even if real beacons never arrive. It's fine to run it separately for something to look at.
10. **Backups:** offer to add the nightly cron line from `DEPLOY.md`.

## Report back

Give Ben a short summary:
- the URL,
- what was installed or changed on the server (Docker, firewall rules, folders),
- the results of each check in step 7,
- anything that needs Ben's action (DNS, admin account, CrUX API key),
- anything that went wrong and how you fixed it.

Add a line to `DEPLOY.md` if you hit a problem other people would hit too.

Note: the `rsync` in step 5 has no `--delete`, so files removed locally stay on the server after an update. That's fine for a demo.
