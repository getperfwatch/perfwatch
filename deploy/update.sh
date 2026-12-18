#!/usr/bin/env bash
# Deploy the committed code to a server that was installed with DEPLOY.md.
# Run it on your own machine, from the repository:
#
#   ./deploy/update.sh               # ship HEAD, build it, health check, roll back if it fails
#   ./deploy/update.sh --rollback    # put the previous release back
#
# The server is DEPLOY_HOST, or the first line of deploy/target (not in git),
# as user@host:/path, e.g. root@203.0.113.10:/opt/perfwatch
#
# Only committed files are shipped (git archive), so local edits, node_modules
# and your own .env never reach the server. The server keeps its .env and
# backups/ (and docker-compose.override.yml, if any). The previous release is kept in .release-prev/ for --rollback.
# Database migrations run on start-up and aren't reversed by a rollback.
set -euo pipefail
cd "$(dirname "$0")/.."

target="${DEPLOY_HOST:-}"
if [ -z "$target" ] && [ -f deploy/target ]; then
  target="$(head -1 deploy/target | tr -d '[:space:]')"
fi
if [[ "$target" != *:/* ]]; then
  echo "Set DEPLOY_HOST=user@host:/path, or put that in deploy/target." >&2
  exit 1
fi
host="${target%%:*}"
dir="${target#*:}"
ssh_cmd=(ssh -o BatchMode=yes -o ConnectTimeout=20 "$host")

rollback=0
[ "${1:-}" = "--rollback" ] && rollback=1

if [ "$rollback" = 0 ]; then
  if [ -n "$(git status --porcelain)" ]; then
    echo "You have uncommitted changes. Commit or stash them first; only committed code is deployed." >&2
    exit 1
  fi
  sha="$(git rev-parse --short HEAD)"
  if ! git branch -r --contains HEAD 2>/dev/null | grep -q .; then
    echo "Note: $sha isn't pushed to a remote yet."
  fi
  # The version the Upgrade page shows: 1.2.3, or 1.2.3-4-gabc1234 for commits after that release.
  version="$(git describe --tags --match 'v[0-9]*.[0-9]*.[0-9]*' --always | sed 's/^v//')"
  echo "Shipping $sha ($version) to $target..."
  git archive --format=tar HEAD | "${ssh_cmd[@]}" \
    "set -e; rm -rf '$dir/.release-new'; mkdir -p '$dir/.release-new'; tar -x -C '$dir/.release-new'; echo '$version' > '$dir/.release-new/src/VERSION'"
  label="$sha $(git log -1 --format=%s HEAD | cut -c1-60)"
else
  echo "Rolling back $target to the previous release..."
  label="rollback"
fi

# Everything below runs on the server.
# ssh joins its arguments into one command line, so quote them for the remote shell.
"${ssh_cmd[@]}" bash -s -- "$(printf %q "$dir")" "$rollback" "$(printf %q "$label")" <<'REMOTE'
set -euo pipefail
dir="$1"; rollback="$2"; label="$3"
cd "$dir"

# Server-only files that a sync must never touch.
protect=(--filter='P /.env' --filter='P /docker-compose.override.yml' --filter='P /backups/' --filter='P /REVISION' --filter='P /.deploy-history'
  --filter='P /.release-new/' --filter='P /.release-prev/' --filter='P /.release-failed/')

snapshot() { # copy the live code into $1
  mkdir -p "$1"
  rsync -a --delete --exclude=/.env --exclude=/docker-compose.override.yml --exclude=/backups/ --exclude=/.release-new/ --exclude=/.release-prev/ \
    --exclude=/.release-failed/ --exclude=/.deploy-history --exclude=/REVISION ./ "$1/"
}

# This ships code to build, so an install running the prebuilt images
# (docker-compose.images.yml) switches to building from it.
source_compose() {
  if grep -qE '^COMPOSE_FILE=.*docker-compose\.images\.yml' .env 2>/dev/null; then
    sed -i.bak '/^COMPOSE_FILE=/s/docker-compose\.images\.yml/docker-compose.yml/' .env && rm -f .env.bak
  fi
  source deploy/compose.sh
  local i
  for i in "${!compose[@]}"; do
    case "${compose[$i]}" in
      *docker-compose.images.yml) compose[$i]="${compose[$i]%docker-compose.images.yml}docker-compose.yml" ;;
    esac
  done
}

# The Upgrade page then shows "make deploy" first.
record_install() {
  [ -f .env ] || return 0
  if grep -qE '^PERFWATCH_INSTALL=' .env; then
    sed -i.bak 's/^PERFWATCH_INSTALL=.*/PERFWATCH_INSTALL=deploy/' .env && rm -f .env.bak
  else
    [ -z "$(tail -c1 .env)" ] || echo >> .env   # a last line with no line break
    echo "PERFWATCH_INSTALL=deploy" >> .env
  fi
}

up() {
  source_compose
  record_install
  # Not "up --build": app and scheduler share an image, and building it for both at once fails on a first build ("already exists").
  "${compose[@]}" build app lab-worker </dev/null && "${compose[@]}" up -d --remove-orphans </dev/null
}

healthy() {
  source_compose
  for _ in $(seq 1 30); do
    # This script arrives on stdin: without </dev/null, exec reads the rest of it and the rollback below never runs.
    if "${compose[@]}" exec -T app curl -fsS -o /dev/null http://localhost:8080/up </dev/null 2>/dev/null; then
      return 0
    fi
    sleep 4
  done
  return 1
}

if [ "$rollback" = 1 ]; then
  [ -d .release-prev ] || { echo "No previous release to roll back to." >&2; exit 1; }
  snapshot .release-failed
  rsync -a --delete "${protect[@]}" .release-prev/ ./
  echo "Restored $(cat REVISION.prev 2>/dev/null || echo 'the previous release')."
else
  [ -d .release-new ] || { echo "Nothing was uploaded." >&2; exit 1; }
  rm -rf .release-prev
  snapshot .release-prev
  cp REVISION .release-prev/REVISION.prev 2>/dev/null || true
  rsync -a --delete "${protect[@]}" .release-new/ ./
  rm -rf .release-new
fi
chown -R root:root . 2>/dev/null || true
chmod +x deploy/*.sh install.sh 2>/dev/null || true

echo "Building and starting..."
if up && healthy; then   # a failed build rolls back too
  if [ "$rollback" = 1 ]; then
    rev="$(cat REVISION.prev 2>/dev/null || echo unknown)"; rm -f REVISION.prev
  else
    rev="$label"; rm -f REVISION.prev
  fi
  echo "$rev" > REVISION
  echo "$(date -u +%FT%TZ) $rev" >> .deploy-history
  docker image prune -f >/dev/null
  echo "Healthy. Live: $rev"
  exit 0
fi

echo "The app didn't come up healthy." >&2
if [ "$rollback" = 0 ] && [ -d .release-prev ]; then
  echo "Rolling back to the previous release..." >&2
  rsync -a --delete "${protect[@]}" .release-prev/ ./
  rm -f REVISION.prev
  if up && healthy; then
    echo "$(date -u +%FT%TZ) FAILED $label (rolled back)" >> .deploy-history
    echo "Rolled back; the previous release is live again." >&2
  else
    echo "The previous release isn't healthy either. Check: docker compose logs app" >&2
  fi
fi
exit 1
REMOTE
