#!/usr/bin/env bash
# One-command setup: creates .env with generated secrets, downloads the
# prebuilt images, starts everything and prints how to log in.
#
#   ./install.sh                                  # on your own computer: http://localhost:8080
#   ./install.sh --demo                           # the same, plus a demo site with synthetic data
#   ./install.sh --url https://perf.example.com   # on a server behind your own proxy (docs/self-hosting.md)
#   ./install.sh --build                          # build the images from this folder's code instead
#
# With --url the app listens on 127.0.0.1 only, for your proxy to forward to.
# PERFWATCH_VERSION=1.2.0 pins a release of the prebuilt images (default:
# latest); it's saved in .env. Re-running it is how you update.
set -euo pipefail
cd "$(dirname "$0")"

demo=0
build=0
url=""
while [ $# -gt 0 ]; do
  case "$1" in
    --demo) demo=1 ;;
    --build) build=1 ;;
    --url) url="${2:-}"; shift ;;
    --url=*) url="${1#--url=}" ;;
    *) echo "Unknown option: $1 (use --demo, --build or --url https://your-domain)" >&2; exit 1 ;;
  esac
  shift
done
if [ -n "$url" ] && ! [[ "$url" =~ ^https?://[^/]+$ ]]; then
  echo "--url needs a full address with no path, like https://perf.example.com" >&2; exit 1
fi

command -v docker >/dev/null || { echo "Docker is required: https://docs.docker.com/get-docker/" >&2; exit 1; }
docker compose version >/dev/null 2>&1 || { echo "Docker Compose v2 is required (docker compose ...)." >&2; exit 1; }

rand_hex() { openssl rand -hex 16 2>/dev/null || LC_ALL=C tr -dc 'a-f0-9' </dev/urandom | head -c 32; }
rand_b64() { openssl rand -base64 32 2>/dev/null || head -c 32 /dev/urandom | base64; }
set_env() {
  if grep -qE "^$1=" .env; then sed -i.bak "s|^$1=.*|$1=$2|" .env && rm -f .env.bak; else echo "$1=$2" >> .env; fi
}
get_env() { grep -E "^$1=" .env | head -1 | cut -d= -f2-; }
port_taken() {
  (lsof -nP -iTCP:"$1" -sTCP:LISTEN >/dev/null 2>&1) \
    || ( (ss -ltn 2>/dev/null || true) | awk '{print $4}' | grep -qE "[:.]$1\$") \
    || (docker ps --format '{{.Ports}}' | grep -q ":$1->")
}

if [ ! -f .env ]; then
  cp .env.example .env
  set_env APP_KEY "base64:$(rand_b64)"
  set_env DB_PASSWORD "$(rand_hex)"
  set_env CLICKHOUSE_PASSWORD "$(rand_hex)"
  # Use the first free port from 8080 up (another app or container may hold 8080).
  port=8080
  while port_taken "$port"; do port=$((port + 1)); done
  if [ -n "$url" ]; then
    set_env APP_PORT "127.0.0.1:$port"
  else
    set_env APP_PORT "$port"
    set_env APP_URL "http://localhost:$port"
  fi
  echo "Created .env with generated secrets (port $port)."
elif [ -n "$url" ] && ! [[ "$(get_env APP_PORT)" =~ ^127\.0\.0\.1: ]]; then
  echo "Note: .env already exists and APP_PORT isn't bound to 127.0.0.1, so the port is open to the network." >&2
  echo "      Set APP_PORT=127.0.0.1:<port> in .env if a proxy on this machine fronts PerfWatch." >&2
fi
# The first-visit link's secret, so whoever finds this server first can't create the admin account.
get_env SETUP_TOKEN | grep -q . || set_env SETUP_TOKEN "$(rand_hex)"
if [ -n "$url" ]; then
  set_env APP_URL "$url"
  case "$url" in https://*) set_env SESSION_SECURE_COOKIE true ;; *) set_env SESSION_SECURE_COOKIE false ;; esac
fi

# Plain "docker compose ..." commands then use the same files as this script.
# A docker-compose.override.yml (proxy network, labels) still applies.
if [ "$build" = 1 ]; then files=docker-compose.yml; else files=docker-compose.images.yml; fi
if [ -f docker-compose.override.yml ]; then files="$files:docker-compose.override.yml"; fi
set_env COMPOSE_FILE "$files"
set_env PERFWATCH_INSTALL install   # the Upgrade page shows this way of updating first
export COMPOSE_FILE="$files"   # in case the shell has another one
# Backups in ./backups next to this script, whichever compose file runs.
get_env BACKUP_PATH | grep -q . || set_env BACKUP_PATH "./backups"
[ -z "${PERFWATCH_VERSION:-}" ] || set_env PERFWATCH_VERSION "$PERFWATCH_VERSION"

if [ "$build" = 1 ]; then
  echo "Building and starting PerfWatch from this folder's code (the first build takes 5 to 10 minutes)..."
  git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*' --always 2>/dev/null | sed 's/^v//' > src/VERSION || true  # for the Upgrade page
  # Not "up --build": app and scheduler share an image, and building it for both at once fails on a first build ("already exists").
  docker compose build app lab-worker
  docker compose up -d --remove-orphans
else
  version="${PERFWATCH_VERSION:-$(get_env PERFWATCH_VERSION || true)}"
  echo "Downloading PerfWatch ${version:-latest} and starting it..."
  docker compose pull
  docker compose up -d --remove-orphans
fi
# Prebuilt PerfWatch images no container uses any more, e.g. the previous version.
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/getperfwatch/perfwatch" >/dev/null 2>&1 || true
# Images from before the project moved to the getperfwatch organisation.
docker image prune -af --filter "label=org.opencontainers.image.source=https://github.com/benwake1/perfwatch" >/dev/null 2>&1 || true

bind="$(get_env APP_PORT)"; bind="${bind:-8080}"
port="${bind##*:}"   # APP_PORT may be "8080" or "127.0.0.1:8080"
printf "Waiting for the app"
ready=0
for _ in $(seq 1 60); do
  if curl -fsS "http://127.0.0.1:${port}/up" >/dev/null 2>&1; then echo " ready."; ready=1; break; fi
  printf "."; sleep 3
done
if [ "$ready" = 0 ]; then
  echo
  echo "The app didn't answer within 3 minutes. Check: docker compose logs app" >&2
  exit 1
fi

if [ "$demo" = 1 ]; then
  docker compose exec -T app php artisan perf:demo
fi
# While there's no account: the link that creates the admin (nothing once one exists).
setup_link="$(docker compose exec -T app php artisan perf:setup-link --quiet-if-done 2>/dev/null | tr -d '\r' | grep -E '^https?://' || true)"

if [ -n "$url" ]; then
  cat <<EOF

PerfWatch is running on 127.0.0.1:${port}.

Point your reverse proxy at http://127.0.0.1:${port} for $(get_env APP_URL)
(examples for nginx, Caddy and Traefik are in docs/self-hosting.md), then create
your admin account at:

  ${setup_link:-$(get_env APP_URL)}

EOF
else
  cat <<EOF

PerfWatch is running.

  Dashboard:  http://localhost:${port}

Next steps: create your admin account at the link below, then click
"Add site" and paste the snippet it gives you into your site.

  First visit: ${setup_link:-http://localhost:${port}}

  Try demo data:   docker compose exec app php artisan perf:demo
  CrUX data:       add a Google CrUX API key under Settings in the dashboard

EOF
fi
