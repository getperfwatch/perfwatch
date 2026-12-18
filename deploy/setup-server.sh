#!/usr/bin/env bash
# Set up or update PerfWatch on a Linux server. Run from the project folder:
#
#   ./deploy/setup-server.sh perf.example.com   # HTTPS on a domain (recommended)
#   ./deploy/setup-server.sh                    # plain HTTP on the server's IP
#   ./deploy/setup-server.sh --build perf.example.com   # build the images here from this folder's code
#
# It runs the prebuilt images from ghcr.io (docker-compose.images.yml) unless
# you pass --build. PERFWATCH_VERSION=1.2.0 pins a release (default: latest);
# it's saved in .env, so later runs keep it.
#
# Safe to re-run: an existing .env is kept (only APP_DOMAIN / APP_URL are
# updated when you pass a domain), data volumes are kept, and the images are
# pulled again (or rebuilt with --build), which is how you update.
set -euo pipefail
cd "$(dirname "$0")/.."

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

domain=""
build=0
for arg in "$@"; do
  case "$arg" in
    --build) build=1 ;;
    -*) fail "Unknown option: $arg (use --build, or pass just your domain)" ;;
    *) [ -z "$domain" ] || fail "Pass one domain, e.g. ./deploy/setup-server.sh perf.example.com"; domain="$arg" ;;
  esac
done
if [ "$build" = 1 ]; then
  files=(docker-compose.yml docker-compose.prod.yml)
else
  files=(docker-compose.images.yml docker-compose.prod.yml)
fi
compose=(docker compose)
for f in "${files[@]}"; do compose+=(-f "$f"); done

# --- Checks ------------------------------------------------------------------
command -v docker >/dev/null || fail "Docker isn't installed. Install it first: curl -fsSL https://get.docker.com | sh"
docker compose version >/dev/null 2>&1 || fail "Docker Compose v2 is missing (the docker compose plugin)."
docker info >/dev/null 2>&1 || fail "Can't talk to Docker. Run as root, or add this user to the docker group."

mem_kb=$(awk '/MemTotal/ {print $2}' /proc/meminfo 2>/dev/null || echo 0)
if [ "$mem_kb" -gt 0 ] && [ "$mem_kb" -lt 3500000 ]; then
  echo "Warning: this server has less than 4 GB of RAM. ClickHouse and the Lighthouse worker may struggle."
fi

for port in 80 443; do
  if (ss -ltn 2>/dev/null || netstat -ltn 2>/dev/null) | awk '{print $4}' | grep -qE "[:.]$port\$"; then
    if ! docker ps --format '{{.Names}}' | grep -q '^perfwatch-app'; then
      fail "Port $port is already in use by something else on this server. Free it, or put PerfWatch behind your existing proxy (see DEPLOY.md)."
    fi
  fi
done

if [ -n "$domain" ]; then
  public_ip=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || true)
  domain_ip=$(getent hosts "$domain" 2>/dev/null | awk '{print $1}' | head -1 || true)
  if [ -n "$public_ip" ] && [ -n "$domain_ip" ] && [ "$public_ip" != "$domain_ip" ]; then
    echo "Warning: $domain points at $domain_ip but this server's public IP looks like $public_ip."
    echo "HTTPS certificates will fail until DNS points here."
  elif [ -z "$domain_ip" ]; then
    echo "Warning: $domain doesn't resolve yet. Create an A record pointing at this server first."
  fi
fi

# --- .env --------------------------------------------------------------------
rand_hex() { openssl rand -hex 16 2>/dev/null || head -c 16 /dev/urandom | od -An -tx1 | tr -d ' \n'; }
rand_b64() { openssl rand -base64 32 2>/dev/null || head -c 32 /dev/urandom | base64; }
set_env() {
  if grep -qE "^$1=" .env; then sed -i.bak "s|^$1=.*|$1=$2|" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}

if [ ! -f .env ]; then
  say "Creating .env with generated secrets"
  cp .env.example .env
  set_env APP_KEY "base64:$(rand_b64)"
  set_env DB_PASSWORD "$(rand_hex)"
  set_env CLICKHOUSE_PASSWORD "$(rand_hex)"
fi

if [ -n "$domain" ]; then
  set_env APP_DOMAIN "$domain"
  set_env APP_URL "https://$domain"
  set_env SESSION_SECURE_COOKIE "true"
else
  ip=$(curl -fsS --max-time 5 https://api.ipify.org 2>/dev/null || hostname -I | awk '{print $1}')
  set_env APP_DOMAIN ""
  set_env APP_URL "http://$ip"
  set_env SESSION_SECURE_COOKIE "false"
fi
# The first-visit link's secret, so whoever finds this server first can't create the admin account.
grep -qE '^SETUP_TOKEN=.+' .env || set_env SETUP_TOKEN "$(rand_hex)"
set_env APP_ENV "production"
set_env APP_DEBUG "false"
# Plain "docker compose ..." commands then use the same files as this script.
set_env COMPOSE_FILE "$(IFS=:; echo "${files[*]}")"
set_env PERFWATCH_INSTALL setup-server   # the Upgrade page shows this way of updating first
# Backups in ./backups on the server's disk, whichever compose file runs.
grep -qE '^BACKUP_PATH=.+' .env || set_env BACKUP_PATH "./backups"
[ -z "${PERFWATCH_VERSION:-}" ] || set_env PERFWATCH_VERSION "$PERFWATCH_VERSION"
url=$(grep -E '^APP_URL=' .env | cut -d= -f2-)

# --- Pull (or build) and start -------------------------------------------------
if [ "$build" = 1 ]; then
  say "Building and starting PerfWatch from this folder's code (the first build takes 5 to 10 minutes)"
  git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*' --always 2>/dev/null | sed 's/^v//' > src/VERSION || true  # for the Upgrade page
  # Not "up --build": app and scheduler share an image, and building it for both at once fails on a first build ("already exists").
  "${compose[@]}" build app lab-worker
  "${compose[@]}" up -d --remove-orphans
else
  version="${PERFWATCH_VERSION:-$(grep -E '^PERFWATCH_VERSION=' .env | cut -d= -f2- || true)}"
  say "Downloading PerfWatch ${version:-latest} and starting it"
  "${compose[@]}" pull
  "${compose[@]}" up -d --remove-orphans
fi
# Prebuilt PerfWatch images no container uses any more, e.g. the previous version.
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/getperfwatch/perfwatch" >/dev/null 2>&1 || true
# Images from before the project moved to the getperfwatch organisation.
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/benwake1/perfwatch" >/dev/null 2>&1 || true

say "Waiting for the app to answer"
ok=""
for _ in $(seq 1 60); do
  if "${compose[@]}" exec -T app php -r 'exit(@file_get_contents("http://127.0.0.1/up") !== false || @file_get_contents("https://".getenv("APP_DOMAIN")."/up") !== false ? 0 : 1);' >/dev/null 2>&1 \
     || curl -fsS --max-time 5 "$url/up" >/dev/null 2>&1; then
    ok=1; break
  fi
  sleep 5
done
[ -n "$ok" ] || { "${compose[@]}" logs --tail=60 app; fail "The app didn't come up. The log above shows why."; }

"${compose[@]}" ps
# While there's no account: the link that creates the admin (nothing once one exists).
setup_link="$("${compose[@]}" exec -T app php artisan perf:setup-link --quiet-if-done 2>/dev/null | tr -d '\r' | grep -E '^https?://' || true)"

rerun=""
[ "$build" = 0 ] || rerun+=" --build"
[ -z "$domain" ] || rerun+=" $domain"
cat <<EOF

PerfWatch is running at $url

  - First visit: ${setup_link:-sign in}${setup_link:+  (creates the admin account; works once)}
  - Add a site, then follow its Install page.
  - Logs:    docker compose logs -f   (run in this folder)
  - Backup:  ./deploy/backup.sh
  - Update:  git pull && ./deploy/setup-server.sh$rerun
EOF
