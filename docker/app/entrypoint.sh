#!/bin/sh
set -e
cd /app

missing() {
  echo "$1 is empty. Run ./install.sh, or set it in .env or in your platform's environment variables (Portainer, Coolify...). $2" >&2
  exit 1
}
[ -n "$APP_KEY" ] || missing APP_KEY "Make one with: echo \"base64:\$(openssl rand -base64 32)\""
[ -n "$DB_PASSWORD" ] || missing DB_PASSWORD "Any long random string, e.g. openssl rand -hex 24."
[ -n "$CLICKHOUSE_PASSWORD" ] || missing CLICKHOUSE_PASSWORD "Any long random string, e.g. openssl rand -hex 24."

# Behind a platform's HTTPS proxy: an https APP_URL means secure cookies, unless set otherwise.
if [ -z "$SESSION_SECURE_COOKIE" ]; then
  case "$APP_URL" in https://*) export SESSION_SECURE_COOKIE=true ;; esac
fi

# Only the web container runs migrations; it retries while Postgres starts.
if [ "${RUN_MIGRATIONS:-0}" = "1" ]; then
  i=0
  # The ClickHouse tables first (the migrations add columns to them), then Postgres.
  until php artisan perf:schema && php artisan migrate --force --no-interaction; do
    i=$((i + 1))
    if [ "$i" -ge 30 ]; then echo "The databases never became ready" >&2; exit 1; fi
    echo "Waiting for the databases..."
    sleep 2
  done
  # Frees the space held by ClickHouse's old logs about itself. Never a reason not to start.
  php artisan perf:clean-clickhouse-logs || true
fi

php artisan config:cache >/dev/null
php artisan view:cache >/dev/null

exec "$@"
