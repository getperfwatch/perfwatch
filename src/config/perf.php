<?php

return [

    // The built rum.js, served by RumScriptController with each site's settings in front of it.
    'rum_script' => env('RUM_SCRIPT', resource_path('rum/rum.js')),

    // The built heat.js, for sites with heatmaps on, and the lines in front of rum.js that fetch it.
    'heat_script' => env('HEAT_SCRIPT', resource_path('rum/heat.js')),
    'heat_loader_script' => env('HEAT_LOADER_SCRIPT', resource_path('rum/heat-loader.js')),

    // Who may tell us a visitor's IP (X-Forwarded-For): "cloudflare" and "private" (the
    // default), any IPs/CIDRs, or "*" for anyone, only if the server is unreachable except via the proxy.
    'trusted_proxies' => env('TRUSTED_PROXIES', 'cloudflare,private'),

    // Set MCP_LOG=true to log the shape of each /mcp request (never the token), to debug a connector.
    // Country per page view for sites not behind Cloudflare, from DB-IP's free database (perf:geoip). 0 turns it off.
    'geoip' => (bool) env('GEOIP', true),

    'mcp_log' => (bool) env('MCP_LOG', false),

    // This install's version: 1.2.3, or 1.2.3-4-gabc1234 for commits after that release. The build writes
    // it to VERSION (git describe); "dev" when built some other way. PERFWATCH_APP_VERSION overrides it.
    'version' => env('PERFWATCH_APP_VERSION') ?: (is_file(base_path('VERSION')) ? trim((string) file_get_contents(base_path('VERSION'))) : '') ?: 'dev',

    // Where the Upgrade page looks for new releases (GitHub's public API, no token). UPDATE_CHECK=false stops it.
    'release_repo' => env('PERFWATCH_RELEASE_REPO', 'getperfwatch/perfwatch'),
    'update_check' => (bool) env('UPDATE_CHECK', true),

    // How this was installed, for the Upgrade page (App\Support\InstallMethod). The scripts write
    // PERFWATCH_INSTALL and COMPOSE_FILE to .env; Coolify sets COOLIFY_* variables of its own.
    'install' => [
        'method' => env('PERFWATCH_INSTALL'),
        'compose_file' => env('COMPOSE_FILE'),
        'coolify' => (bool) (env('COOLIFY_RESOURCE_UUID') ?: env('COOLIFY_FQDN') ?: env('COOLIFY_URL')),
    ],

    'clickhouse' => [
        'url' => env('CLICKHOUSE_URL', 'http://clickhouse:8123'),
        'database' => env('CLICKHOUSE_DB', 'perf'),
        'user' => env('CLICKHOUSE_USER', 'perf'),
        'password' => env('CLICKHOUSE_PASSWORD', ''),
        // Most memory one dashboard query may use, in MB. 0 = no limit of its own.
        'query_memory_mb' => (int) env('CLICKHOUSE_QUERY_MEMORY_MB', 2048),
    ],

    // How long the audit log (Audit page) keeps entries, in days.
    'audit_retention_days' => (int) env('AUDIT_RETENTION_DAYS', 365),

    // Where backups are written inside the containers (./backups on the server).
    'backup_dir' => env('BACKUP_DIR', '/backups'),

    // Google CrUX API key (https://developer.chrome.com/docs/crux/guides/crux-api).
    'crux_key' => env('CRUX_API_KEY'),

    // Optional single sign-on. A provider shows on the login page once its
    // client id and secret are set. People whose email domain is listed in
    // SSO_ALLOWED_DOMAINS get a viewer account on first sign-in; anyone else
    // needs an admin to add them first.
    'sso' => [
        'google' => [
            'client_id' => env('GOOGLE_CLIENT_ID'),
            'client_secret' => env('GOOGLE_CLIENT_SECRET'),
        ],
        'github' => [
            'client_id' => env('GITHUB_CLIENT_ID'),
            'client_secret' => env('GITHUB_CLIENT_SECRET'),
        ],
        'domains' => array_values(array_filter(array_map(
            fn ($d) => strtolower(trim($d)),
            explode(',', (string) env('SSO_ALLOWED_DOMAINS', '')),
        ))),
    ],

    // Redis lists shared with the lab worker.
    'beacon_queue' => 'perf:beacons',
    'lab_queue' => 'perf:lab_jobs',
    // Accessibility scans: the lab worker takes these after lab tests and report PDFs.
    'a11y_queue' => 'perf:a11y_jobs',
    // Private hosts the lab may test (comma separated), set for the worker too. Without this, staging and
    // experiment URLs on localhost or a private IP are refused.
    'lab_allow_private_hosts' => env('LAB_ALLOW_PRIVATE_HOSTS', ''),
    // Lighthouse throttling for lab tests when none is chosen in Settings: simulate or devtools.
    'lab_throttling' => env('LAB_THROTTLING', 'simulate'),

    // How many beacons one flush moves into ClickHouse at most.
    'flush_batch' => (int) env('PERF_FLUSH_BATCH', 5000),

    // Heatmap sends wait in a list of their own. Once it's full, new ones are dropped: page views share this Redis.
    'heat_queue' => 'perf:heat',
    'heat_queue_max' => (int) env('HEAT_QUEUE_MAX', 20000),
    'heat_flush_batch' => 1000,

    // How long the status page's "Send a test page view" waits for it to reach ClickHouse.
    'test_beacon_wait' => 20,

    // Core Web Vitals thresholds: [good up to, poor above].
    'thresholds' => [
        'lcp' => [2500, 4000],
        'inp' => [200, 500],
        'cls' => [0.1, 0.25],
        'fcp' => [1800, 3000],
        'ttfb' => [800, 1800],
    ],

    // The alert webhook may only go to public addresses, so a URL can't reach
    // the database or other services on the server's network. Turn on for a
    // chat server on your own network.
    'webhook_allow_private' => (bool) env('WEBHOOK_ALLOW_PRIVATE', false),

    // When an alert goes out (Account → regression alerts, and the Slack/Teams
    // webhook in Settings). Change these in .env if alerts come too often or too late.
    'alerts' => [
        // Real visitors: the last 24 hours' p75 against the 7 days before.
        'min_change' => (float) env('ALERT_MIN_CHANGE', 0.2),            // 20% worse...
        'min_absolute' => [                                               // ...and at least this much
            'lcp' => (float) env('ALERT_MIN_LCP_MS', 250),
            'inp' => (float) env('ALERT_MIN_INP_MS', 40),
            'cls' => (float) env('ALERT_MIN_CLS', 0.03),
        ],
        'min_views_recent' => (int) env('ALERT_MIN_VIEWS_RECENT', 100),
        'min_views_baseline' => (int) env('ALERT_MIN_VIEWS_BASELINE', 300),
        // Worse by this much but not alerted shows on the status page as a near miss.
        'near_change' => (float) env('ALERT_NEAR_CHANGE', 0.1),

        // Lab tests: the median of the last few runs of a URL against the runs before.
        'lab' => [
            'recent_runs' => (int) env('ALERT_LAB_RECENT_RUNS', 3),
            'baseline_runs' => (int) env('ALERT_LAB_BASELINE_RUNS', 10),
            'score_drop' => (float) env('ALERT_LAB_SCORE_DROP', 10),      // points out of 100
            'min_absolute' => [
                'lcp' => (float) env('ALERT_LAB_MIN_LCP_MS', 500),
                'tbt' => (float) env('ALERT_LAB_MIN_TBT_MS', 200),
            ],
        ],
    ],

    // In-dashboard notices ("have a look at this"), checked hourly. No email or chat message.
    'notices' => [
        // A tested page's weight: the median of the last few lab runs against the runs before.
        'weight_change' => (float) env('NOTICE_WEIGHT_CHANGE', 0.25),          // 25% heavier...
        'weight_min_bytes' => (int) env('NOTICE_WEIGHT_MIN_BYTES', 256000),    // ...and at least 250 KB more
        // Real visitors per page: the busiest pages, the last 24 hours against the 7 days before.
        'pages' => (int) env('NOTICE_PAGES', 20),
        'page_change' => (float) env('NOTICE_PAGE_CHANGE', 0.25),
        'page_min_views_recent' => (int) env('NOTICE_PAGE_MIN_VIEWS_RECENT', 50),
        'page_min_views_baseline' => (int) env('NOTICE_PAGE_MIN_VIEWS_BASELINE', 150),
    ],

    // The first-visit link's secret: /setup needs it in production until the first user exists. The install
    // scripts write it to .env and print APP_URL/setup?token=… (php artisan perf:setup-link prints it again).
    'setup_token' => env('SETUP_TOKEN'),
];
