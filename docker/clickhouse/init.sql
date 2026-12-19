-- PerfWatch event warehouse. Runs once, on the first start of an empty ClickHouse volume.
CREATE DATABASE IF NOT EXISTS perf;

-- One row per page view. A page view can be re-sent (the user hides and comes
-- back), so ReplacingMergeTree keeps the copy with the newest received_at.
CREATE TABLE IF NOT EXISTS perf.pageviews
(
    site_id           UInt32,
    pv_id             String,
    started_at        DateTime64(3),
    received_at       DateTime64(3),
    url               String,
    path              String,
    template          LowCardinality(String),
    referrer_host     String,
    release           LowCardinality(String),
    device            LowCardinality(String),
    connection        LowCardinality(String),
    rtt               Nullable(UInt16),
    device_memory     Nullable(Float32),
    cpu_cores         Nullable(UInt16),
    country           LowCardinality(String),
    currency          LowCardinality(String) DEFAULT '',  -- ISO code the visitor is shopping in, from the page
    browser           LowCardinality(String),
    nav_type          LowCardinality(String),
    cacheable         LowCardinality(String) DEFAULT '',  -- 'cacheable' / 'not cacheable' from <meta name="page-cacheable">, '' when not sent
    cdn_cache         LowCardinality(String) DEFAULT '',  -- hit / stale / miss / bypass from a CDN Server-Timing entry, '' when not sent
    server_cache      LowCardinality(String) DEFAULT '',  -- the same from Varnish or the app's full-page cache
    sample_rate       Float32,
    js_errors         UInt16,

    ttfb              Nullable(Float32),
    fcp               Nullable(Float32),
    lcp               Nullable(Float32),
    cls               Nullable(Float32),
    inp               Nullable(Float32),

    lcp_element       String,
    lcp_resource      String,
    lcp_ttfb          Nullable(Float32),
    lcp_load_delay    Nullable(Float32),
    lcp_load_time     Nullable(Float32),
    lcp_render_delay  Nullable(Float32),

    cls_element       String,

    inp_element       String,
    inp_type          LowCardinality(String),
    inp_time          Nullable(Float32),
    inp_load_state    LowCardinality(String),
    inp_input_delay   Nullable(Float32),
    inp_processing    Nullable(Float32),
    inp_presentation  Nullable(Float32),
    inp_script_total  Nullable(Float32),
    inp_script_url    String,
    inp_script_host   String,
    inp_script_fn     String,
    inp_script_invoker String,
    inp_script_dur    Nullable(Float32),
    inp_script_subpart LowCardinality(String),
    inp_third_party   UInt8,

    server_timing     String,

    session_id        String DEFAULT '',                  -- random per browser tab, only when the site tracks conversions
    landing           UInt8 DEFAULT 0,                    -- first page view of that session
    conversion        LowCardinality(String) DEFAULT '',  -- 'order', 'signup'... when this page view converted
    conversion_value  Nullable(Float64),
    conversion_currency LowCardinality(String) DEFAULT '', -- ISO code of conversion_value

    -- Web fonts the page loaded, in parallel arrays: URL without query, start and end (ms from navigation), bytes (0 = cached or not reported).
    font_urls         Array(String) DEFAULT [],
    font_start        Array(Float32) DEFAULT [],
    font_end          Array(Float32) DEFAULT [],
    font_bytes        Array(UInt32) DEFAULT [],

    -- What the site sends itself: timings in ms from performance.measure('pw:name') or PerfWatch.timing(), and labels from PerfWatch.dimension() or perfwatch:dim meta tags.
    custom_timings    Map(LowCardinality(String), UInt32),
    custom_dims       Map(LowCardinality(String), String)
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(started_at)
ORDER BY (site_id, toDate(started_at), pv_id)
TTL toDateTime(started_at) + INTERVAL 13 MONTH;

-- One row per lab test (median of N Lighthouse runs).
CREATE TABLE IF NOT EXISTS perf.lab_runs
(
    site_id       UInt32,
    run_at        DateTime,
    url           String,
    path          String,
    device        LowCardinality(String),
    runs          UInt8,
    score         Nullable(Float32),
    a11y_score    Nullable(Float32),  -- Lighthouse accessibility score, 0-100
    fcp           Nullable(Float32),
    lcp           Nullable(Float32),
    cls           Nullable(Float32),
    tbt           Nullable(Float32),
    ttfb          Nullable(Float32),
    speed_index   Nullable(Float32),
    page_bytes    Nullable(UInt64),
    requests      Nullable(UInt32),
    weight_by_type String DEFAULT '',  -- JSON: transferred bytes per resource type {html, js, css, img, font, media, other}
    lcp_element   String,
    opportunities String,
    a11y_issues   String DEFAULT '',  -- JSON: failing accessibility checks [{id, title, count}]
    error         String,
    source        LowCardinality(String) DEFAULT 'local',  -- 'local' (lab worker) or 'psi' (PageSpeed Insights)
    throttling    LowCardinality(String) DEFAULT 'simulate',  -- Lighthouse throttling: 'simulate' or 'devtools' (applied), PSI is always simulate
    run_id        String DEFAULT ''  -- links to lab_debug, empty when there's no timeline (PSI, older runs)
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, url, device, run_at);

-- Results of one-off lab tasks: staging checks, experiments (a 'before' and
-- 'after' variant) and user flows (one row per measured step). Kept apart from
-- lab_runs so they never mix into the scheduled tests' history and alerts.
CREATE TABLE IF NOT EXISTS perf.lab_task_runs
(
    site_id       UInt32,
    task_id       String,
    task_kind     LowCardinality(String),  -- check | experiment | flow
    variant       String,
    step          UInt8 DEFAULT 0,
    step_name     String DEFAULT '',
    step_kind     LowCardinality(String) DEFAULT 'navigation',  -- navigation | timespan | snapshot | error
    run_at        DateTime,
    url           String,
    path          String,
    device        LowCardinality(String),
    runs          UInt8,
    score         Nullable(Float32),
    a11y_score    Nullable(Float32),
    fcp           Nullable(Float32),
    lcp           Nullable(Float32),
    cls           Nullable(Float32),
    tbt           Nullable(Float32),
    ttfb          Nullable(Float32),
    inp           Nullable(Float32),
    speed_index   Nullable(Float32),
    page_bytes    Nullable(UInt64),
    requests      Nullable(UInt32),
    weight_by_type String DEFAULT '',
    lcp_element   String DEFAULT '',
    opportunities String DEFAULT '',
    error         String DEFAULT '',
    throttling    LowCardinality(String) DEFAULT 'simulate',
    run_id        String DEFAULT ''
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, task_id, run_at)
TTL run_at + INTERVAL 400 DAY;

-- The timeline behind a lab run: filmstrip, final screenshot, LCP element,
-- every request, fonts and console messages (data, JSON), plus the Lighthouse
-- report without its images (report, JSON) for opening in Lighthouse's viewer.
CREATE TABLE IF NOT EXISTS perf.lab_debug
(
    site_id   UInt32,
    run_id    String,
    run_at    DateTime,
    data      String CODEC(ZSTD(3)),
    report    String CODEC(ZSTD(6))
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, run_id)
TTL run_at + INTERVAL 30 DAY;

-- JavaScript errors, failed requests and browser reports from real visitors:
-- one row per page view and distinct problem (fingerprint). Re-sent page views
-- replace their rows. Messages are scrubbed of emails, numbers and tokens.
CREATE TABLE IF NOT EXISTS perf.errors
(
    site_id      UInt32,
    pv_id        String,
    at           DateTime64(3),
    received_at  DateTime64(3),
    fingerprint  String,
    kind         LowCardinality(String),  -- error / rejection / console / warning / resource / http / csp / deprecation / intervention
    message      String,
    source       String,                  -- script or resource URL without query string
    line         UInt32,
    col          UInt32,
    stack        String,
    third_party  UInt8,
    count        UInt16,
    path         String,
    template     LowCardinality(String),
    release      LowCardinality(String),
    device       LowCardinality(String),
    browser      LowCardinality(String)
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(at)
ORDER BY (site_id, toDate(at), fingerprint, pv_id)
TTL toDateTime(at) + INTERVAL 90 DAY;

-- CrUX history: one row per site, target (your origin or a competitor), form
-- factor, metric and 28-day collection window. Re-pulling the same window
-- replaces the row.
CREATE TABLE IF NOT EXISTS perf.crux
(
    site_id         UInt32,
    target          String,
    is_competitor   UInt8,
    form_factor     LowCardinality(String),
    metric          LowCardinality(String),
    period_end      Date,
    p75             Nullable(Float64),
    good            Nullable(Float64),
    needs_improvement Nullable(Float64),
    poor            Nullable(Float64),
    pulled_at       DateTime
)
ENGINE = ReplacingMergeTree(pulled_at)
ORDER BY (site_id, target, form_factor, metric, period_end);

-- Uptime checks: one row per check of a site's page (see app/Support/Uptime.php).
CREATE TABLE IF NOT EXISTS perf.uptime_checks
(
    site_id     UInt32,
    checked_at  DateTime,
    ok          UInt8,
    status      UInt16,              -- HTTP status, 0 when there was no answer
    ms          Nullable(UInt32),    -- total time including redirects
    error       String DEFAULT ''
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(checked_at)
ORDER BY (site_id, checked_at)
TTL checked_at + INTERVAL 400 DAY;

-- Accessibility scans: one row per page and viewport, with every axe rule's
-- outcome (for coverage). task_id is the lab_tasks row the scan belongs to.
CREATE TABLE IF NOT EXISTS perf.a11y_scans
(
    site_id       UInt32,
    task_id       String,
    run_at        DateTime,
    url           String,
    path          String,
    page_type     LowCardinality(String),
    device        LowCardinality(String),
    axe_version   LowCardinality(String),
    rules         String,  -- JSON: [{id, outcome: fail|review|pass|na, impact, criteria: ["1.4.3"]}]
    violations    UInt32,
    incomplete    UInt32,
    error         String DEFAULT '',
    ms            UInt32 DEFAULT 0,
    signals       String DEFAULT ''  -- JSON: what the page scan noted for the cross-page checks (navigation, names, help, search, breadcrumbs) and each step's time
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, task_id, url, device)
TTL run_at + INTERVAL 400 DAY;

-- Each element that failed an axe rule (kind 'fail') or needs a person to look (kind 'review').
-- fingerprint groups the same component bug across pages and scans.
CREATE TABLE IF NOT EXISTS perf.a11y_instances
(
    site_id       UInt32,
    task_id       String,
    run_at        DateTime,
    url           String,
    path          String,
    page_type     LowCardinality(String),
    device        LowCardinality(String),
    fingerprint   String,
    component     String DEFAULT '',  -- the same bug in the same component on any page type: issues group by this
    state         LowCardinality(String) DEFAULT '',  -- '' as loaded, or 'menu open', 'cookie banner answered'
    rule          LowCardinality(String),
    kind          LowCardinality(String),
    impact        LowCardinality(String),
    criteria      Array(LowCardinality(String)),
    selector      String,
    html          String,   -- truncated, emails/phones/card numbers removed
    summary       String,
    help          String,
    help_url      String
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, task_id, fingerprint)
TTL run_at + INTERVAL 400 DAY;

-- Cropped pictures of failing elements, outlined (JPEG data URIs), a few per page.
CREATE TABLE IF NOT EXISTS perf.a11y_shots
(
    site_id       UInt32,
    task_id       String,
    run_at        DateTime,
    url           String,
    device        LowCardinality(String),
    fingerprint   String,
    component     String,
    image         String CODEC(ZSTD(3))
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, task_id, component)
TTL run_at + INTERVAL 90 DAY;

-- What a screen reader would say on each page, in reading order (Guidepup's
-- Virtual Screen Reader), one row per page and device.
CREATE TABLE IF NOT EXISTS perf.a11y_readouts
(
    site_id       UInt32,
    task_id       String,
    run_at        DateTime,
    url           String,
    device        LowCardinality(String),
    lines         Array(String) CODEC(ZSTD(3))
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(run_at)
ORDER BY (site_id, task_id, url, device)
TTL run_at + INTERVAL 90 DAY;

-- Heatmaps, only for sites that turned them on (Site settings): one row per
-- page view with how far down it was scrolled. heat.js sends a view in parts
-- and each part replaces the last. pv_id is the heatmap's own random id; it
-- isn't the page view's id in pageviews, and nothing links the two.
CREATE TABLE IF NOT EXISTS perf.heat_views
(
    site_id          UInt32,
    pv_id            String,
    at               DateTime64(3),
    received_at      DateTime64(3),
    path             String,
    template         LowCardinality(String),
    release          LowCardinality(String),
    device           LowCardinality(String),
    viewport_width   UInt16,
    viewport_height  UInt16,
    page_height      UInt32,
    scroll_px        UInt32,   -- deepest pixel seen, from the top of the page
    sample_rate      Float32
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(at)
ORDER BY (site_id, toDate(at), pv_id)
TTL toDateTime(received_at) + INTERVAL 3 DAY;

-- One row per click: which element, where inside it and when. Never text.
CREATE TABLE IF NOT EXISTS perf.heat_clicks
(
    site_id      UInt32,
    pv_id        String,
    n            UInt8,     -- the click's number within its page view
    at           DateTime64(3),   -- when the page view started
    received_at  DateTime64(3),
    path         String,
    template     LowCardinality(String),
    release      LowCardinality(String),
    device       LowCardinality(String),
    selector     String,
    x            Float32,   -- position inside the element, 0 to 1
    y            Float32,
    offset_ms    UInt32,    -- time since the page view started
    rage         UInt8,
    dead         UInt8
)
ENGINE = ReplacingMergeTree(received_at)
PARTITION BY toYYYYMM(at)
ORDER BY (site_id, toDate(at), pv_id, n)
TTL toDateTime(received_at) + INTERVAL 3 DAY;

-- Clicks and scrolling as daily totals, which is all that's kept once a day is over.
-- perf:heat-days adds up each day before yesterday and deletes its rows from the two
-- tables above (the TTL there is only a backstop). Maps are value => page views.
CREATE TABLE IF NOT EXISTS perf.heat_view_days
(
    site_id   UInt32,
    day       Date,      -- UTC
    path      String,
    template  LowCardinality(String),
    release   LowCardinality(String),
    device    LowCardinality(String),
    views     UInt64,
    clicked   UInt64,    -- page views with a click, a rage click, a dead click
    rage      UInt64,
    dead      UInt64,
    sized     UInt64,    -- page views whose page height is known
    depths    Map(UInt8, UInt64),   -- how far down the page they got, in percent
    folds     Map(UInt8, UInt64),   -- how much of the page the window showed, in percent
    screens   Map(UInt16, UInt64)   -- window height, to the nearest 10 pixels
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (site_id, day, template, path, device, release)
TTL day + INTERVAL 90 DAY;

CREATE TABLE IF NOT EXISTS perf.heat_click_days
(
    site_id     UInt32,
    day         Date,
    path        String,
    template    LowCardinality(String),
    release     LowCardinality(String),
    device      LowCardinality(String),
    selector    String,
    clicks      UInt64,
    clicked     UInt64,  -- page views, as are rage_views and dead_views
    rage        UInt64,
    rage_views  UInt64,
    dead        UInt64,
    dead_views  UInt64,
    points      Map(UInt16, UInt64)   -- clicks by place in the element: column + 100 * row, each 1% of its size
)
ENGINE = ReplacingMergeTree
PARTITION BY toYYYYMM(day)
ORDER BY (site_id, day, template, path, device, release, selector)
TTL day + INTERVAL 90 DAY;

-- Pictures for the heatmaps, taken by the lab worker: one page per page type,
-- for mobile and desktop, with where each clicked element is on it. A try that
-- failed is a row with no picture and the reason. Not backed up: they're retaken weekly.
CREATE TABLE IF NOT EXISTS perf.heat_shots
(
    site_id      UInt32,
    shot_id      String,
    taken_at     DateTime,
    template     LowCardinality(String),
    device       LowCardinality(String),
    path         String,
    chosen       UInt8,     -- 0 the type's most viewed page, 1 an example somebody picked, 2 a page pictured for its own clicks
    width        UInt16,    -- CSS pixels, as are the boxes in elements
    height       UInt32,
    page_height  UInt32,    -- taller than height when the picture stops short
    image        String CODEC(ZSTD(3)),   -- base64 WebP
    elements     String CODEC(ZSTD(3)),   -- JSON: [{s: selector, name, box: [x, y, w, h]} or {s, name, why}]
    error        String
)
ENGINE = MergeTree
PARTITION BY toYYYYMM(taken_at)
ORDER BY (site_id, template, device, taken_at)
TTL taken_at + INTERVAL 90 DAY;
