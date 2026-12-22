<?php

use App\Support\Heartbeat;
use Illuminate\Support\Facades\Schedule;

// Move buffered beacons from Redis into ClickHouse.
// The lock expires after a minute, so a flush killed mid-run (e.g. by a deploy) can't block ingest for the 24-hour default.
Schedule::command('perf:flush')->everyTenSeconds()->withoutOverlapping(1);

// Heatmap data has its own queue and job, in the background, so a slow or failing run never holds up page views.
Schedule::command('perf:flush-heat')->everyMinute()->withoutOverlapping(5)->runInBackground();

// Finished days of clicks and scrolling become totals, and the single visits are deleted. Hourly, so a missed run is soon made up.
Schedule::command('perf:heat-days')->hourlyAt(7)->withoutOverlapping(30)->runInBackground();

// Monthly report figures are saved before their single page views are deleted. Once the 90-day clean-up is on
// (Settings), page views older than 90 days go here too. Nightly, and within a minute of pressing the button.
Schedule::command('perf:trim-pageviews')->dailyAt('03:37')->withoutOverlapping(120)->runInBackground();
Schedule::command('perf:trim-pageviews --if-requested')->everyMinute()->withoutOverlapping(30)->runInBackground();

// Pull CrUX history for every site and its competitors once a day.
Schedule::command('perf:crux')->dailyAt('04:17')->withoutOverlapping()->onSuccess(fn () => Heartbeat::beat('crux'));

// "Pull CrUX now" from the dashboard: picked up within a minute.
Schedule::command('perf:crux --if-requested')->everyMinute()->withoutOverlapping();

// Queue scheduled lab tests; each site sets its own interval.
Schedule::command('perf:lab')->everyFifteenMinutes()->withoutOverlapping()->onSuccess(fn () => Heartbeat::beat('lab'));

// Competitor homepages for sites that turned that on: once a day at a quiet time, behind the site's own tests.
Schedule::command('perf:lab-competitors')->dailyAt('03:17')->withoutOverlapping();

// Weekly accessibility scans for sites that turned them on. Checked hourly so each site keeps roughly its own day and time.
Schedule::command('perf:a11y')->hourlyAt(41)->withoutOverlapping();

// Page pictures for the heatmaps: weekly for each page type. Checked hourly, like the scans above.
Schedule::command('perf:heat-shots')->hourlyAt(47)->withoutOverlapping(30)->runInBackground();

// Google PageSpeed Insights for sites that turned it on: daily, plus "Run tests now".
// In the background, so slow PSI calls never hold up the beacon flush.
Schedule::command('perf:psi')->dailyAt('05:07')->withoutOverlapping()->runInBackground()->onSuccess(fn () => Heartbeat::beat('psi'));
Schedule::command('perf:psi --if-requested')->everyMinute()->withoutOverlapping()->runInBackground();

// Weekly summary email for people who turned it on (Monday morning, UTC).
Schedule::command('perf:digest')->weeklyOn(1, '07:30')->withoutOverlapping()->onSuccess(fn () => Heartbeat::beat('digest'));

// Email people who turned on alerts when a site's Core Web Vitals get clearly worse.
Schedule::command('perf:regressions')->hourlyAt(23)->withoutOverlapping()->runInBackground()->onSuccess(fn () => Heartbeat::beat('regressions'));

// In-app notices: pages that got heavier in lab tests, or slower for real visitors.
Schedule::command('perf:notices')->hourlyAt(37)->withoutOverlapping()->runInBackground()->onSuccess(fn () => Heartbeat::beat('notices'));

// Nightly backup (skipped if the server's own cron already made one), plus "Back up now".
Schedule::command('perf:backup --if-stale')->dailyAt('03:47')->withoutOverlapping()->runInBackground();
Schedule::command('perf:backup --if-requested')->everyMinute()->withoutOverlapping()->runInBackground();

// Email admins when something on the status page goes down, and again when it's back.
Schedule::command('perf:health-alert')->everyMinute()->withoutOverlapping(5);

// Lab pages picked from real traffic (a site setting): once a day, before the morning lab runs.
Schedule::command('perf:lab-pages')->dailyAt('02:53')->withoutOverlapping()->runInBackground();

// Uptime checks: every minute, each site on its own interval.
Schedule::command('perf:uptime')->everyMinute()->withoutOverlapping(2)->runInBackground();

// The monthly client report by email: queued on the 1st from 07:00 UTC, sent once printed.
Schedule::command('perf:send-reports')->everyFiveMinutes()->withoutOverlapping(10);

// The audit log keeps a year by default (AUDIT_RETENTION_DAYS).
// DB-IP's country database: fetched on first run, then refreshed monthly.
Schedule::command('perf:geoip --if-stale')->hourlyAt(41)->withoutOverlapping()->runInBackground();

Schedule::command('perf:prune-audit')->dailyAt('03:11')->withoutOverlapping();

// Deleted sites: their ClickHouse data goes within a minute, retried while ClickHouse is down.
// Once a day the sweep also removes rows for any site that no longer exists (late arrivals, older deletions).
Schedule::command('perf:delete-site-data')->everyMinute()->withoutOverlapping(30)->runInBackground();
Schedule::command('perf:delete-site-data --sweep')->dailyAt('03:29')->withoutOverlapping(120)->runInBackground();

// ClickHouse's old logs about itself: normally gone when the app starts, tried again here in case that failed.
Schedule::command('perf:clean-clickhouse-logs')->dailyAt('02:41')->withoutOverlapping(60)->runInBackground();

// Ask GitHub once a day whether a newer PerfWatch is out, for the admin Upgrade page. UPDATE_CHECK=false turns it off.
if (config('perf.update_check')) {
    Schedule::command('perf:check-release')->dailyAt('06:23')->withoutOverlapping()->runInBackground();
}

// What the jobs print goes to the container's log (docker compose logs scheduler); Laravel throws it away by default.
// Keep this last, so it covers every job above. Skipped where the log can't be written to: the job itself would then not start.
// Asked of the shell, which is what opens it: PHP's is_writable() always says no here, as the log is a pipe.
$log = '/proc/1/fd/1';
exec("[ -w $log ]", result_code: $denied);
if ($denied === 0) {
    foreach (Schedule::events() as $event) {
        $event->appendOutputTo($log);
    }
}
