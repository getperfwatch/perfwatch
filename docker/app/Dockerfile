# PerfWatch app image: Laravel on FrankenPHP, plus the bundled rum.js.
# Build context is the repository root.

# 1. Build the RUM loader script.
FROM node:22-bookworm-slim AS rum
WORKDIR /rum
COPY rum/package.json rum/package-lock.json ./
# Without the browser-test tools (devDependencies).
RUN npm ci --omit=dev
COPY rum/src ./src
RUN npm run build

# 2. Build the dashboard frontend (React, shadcn/ui, Evil Charts).
FROM node:22-bookworm-slim AS frontend
WORKDIR /frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# 3. Laravel skeleton + our code on top.
FROM dunglas/frankenphp:1-php8.3-bookworm AS app

# pg_dump matching the Postgres 17 server (from the PostgreSQL apt repository), for backups.
# redis is pinned: install-php-extensions can't build 6.4.0, which asks a question it doesn't know.
RUN apt-get update \
    && apt-get install -y --no-install-recommends git unzip postgresql-common ca-certificates \
    && /usr/share/postgresql-common/pgdg/apt.postgresql.org.sh -y \
    && apt-get install -y --no-install-recommends postgresql-client-17 \
    && rm -rf /var/lib/apt/lists/* \
    && install-php-extensions pdo_pgsql redis-6.3.0 pcntl intl zip opcache
# Don't announce the PHP version in every response (X-Powered-By). Let uploads
# reach the app's own limit: sitemap files may be up to 20 MB, and PHP's
# defaults (2 MB a file, 8 MB a request) turned bigger ones away first.
RUN printf 'expose_php = Off\nupload_max_filesize = 20M\npost_max_size = 25M\n' > "$PHP_INI_DIR/conf.d/zz-perfwatch.ini"
COPY --from=composer:2 /usr/bin/composer /usr/bin/composer
# rclone copies backups to S3-compatible storage or Google Drive.
COPY --from=rclone/rclone:1.68.2 /usr/local/bin/rclone /usr/local/bin/rclone
ENV COMPOSER_ALLOW_SUPERUSER=1

# The FrankenPHP base image ships a placeholder /app/public/index.php, and
# composer create-project refuses a non-empty folder, so build the skeleton
# elsewhere and swap it in.
ARG LARAVEL_VERSION=12.*
RUN composer create-project "laravel/laravel:${LARAVEL_VERSION}" /tmp/laravel \
        --no-interaction --prefer-dist --no-scripts --no-dev --no-progress \
    && rm -rf /app \
    && mv /tmp/laravel /app \
    && rm -rf /app/tests /app/database/database.sqlite /app/resources/views/welcome.blade.php
WORKDIR /app

# Google / GitHub sign-in; Sanctum tokens; the MCP server for AI assistants; the IP-to-country reader;
# Octane, which runs Laravel in FrankenPHP's worker mode (see docker/app/Caddyfile).
RUN composer require "laravel/socialite:^5.0" "inertiajs/inertia-laravel:^3.0" "laravel/sanctum:^4.5" "laravel/mcp:^1.2" "maxmind-db/reader:^1.15" "laravel/octane:^2.26" --update-no-dev --no-scripts --no-interaction --no-progress

# Our application code overlays the skeleton (routes, bootstrap, app/, views, migrations).
COPY src/ /app/
# Not in public/: /rum.js is a route that puts the site's settings in front of it.
COPY --from=rum /rum/dist/rum.js /rum/dist/heat.js /rum/dist/heat-loader.js /app/resources/rum/
# The CI script, served at /ci/perfwatch.sh.
COPY integrations/ci/perfwatch.sh /app/resources/ci/perfwatch.sh
COPY --from=frontend /frontend/dist /app/public/build
# The ClickHouse tables, created by "php artisan perf:schema" when the app starts.
COPY docker/clickhouse/init.sql /app/database/clickhouse/schema.sql
# Shown on the admin Upgrade page. src/VERSION (git describe, written by the build) says which release this is.
COPY CHANGELOG.md /app/CHANGELOG.md

RUN composer dump-autoload --optimize --no-dev \
    && mkdir -p storage/framework/cache storage/framework/sessions storage/framework/views storage/logs bootstrap/cache \
    && chmod -R ug+rw storage bootstrap/cache

COPY docker/app/entrypoint.sh /usr/local/bin/perfwatch-entrypoint
RUN chmod +x /usr/local/bin/perfwatch-entrypoint
# Worker mode: Laravel boots once per worker instead of once per request.
COPY docker/app/Caddyfile /etc/frankenphp/Caddyfile

EXPOSE 8080
ENTRYPOINT ["perfwatch-entrypoint"]
CMD ["frankenphp", "run", "--config", "/etc/frankenphp/Caddyfile"]

# 3. Test image: the app plus PHPUnit. Run with "make test"; never deployed.
FROM app AS test
RUN composer install --no-scripts --no-interaction --no-progress
COPY docker/clickhouse/init.sql /app/tests/clickhouse-schema.sql
# The API's guide must cover every address: ApiV1SecurityTest checks.
COPY docs/api.md /app/tests/api-guide.md
ENTRYPOINT []
CMD ["vendor/bin/phpunit"]

# The default build target stays the app image.
FROM app
