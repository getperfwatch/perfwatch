<?php

namespace App\Console\Commands;

use App\Models\Site;
use App\Support\BeaconRow;
use App\Support\ClickHouse;
use App\Support\DemoLab;
use App\Support\HeatDays;
use App\Support\HeatRow;
use Illuminate\Console\Command;
use Illuminate\Support\Carbon;
use Illuminate\Support\Str;

class Demo extends Command
{
    protected $signature = 'perf:demo {--views=20000 : Synthetic page views to generate over 28 days}
        {--seed= : Seed the random numbers, for the same data every time (the tests use this)}';

    protected $description = 'Create a "Demo shop" site filled with realistic synthetic data, to explore the dashboard';

    public function handle(): int
    {
        $seeded = $this->option('seed') !== null;
        if ($seeded) {
            mt_srand((int) $this->option('seed'));
        }
        $site = Site::firstOrCreate(['origin' => 'https://demo-shop.example'], [
            'name' => 'Demo shop',
            'lab_urls' => [],
            'competitors' => [],
            'conversions_enabled' => true,
            'capture_console' => true,
        ]);
        // Sites made by older versions of this command didn't track conversions, console messages, or clicks and scrolling.
        $site->update(['conversions_enabled' => true, 'capture_console' => true, 'heatmaps_enabled' => true, 'heatmaps_in_report' => true]);
        if ($site->templates()->doesntExist()) {
            $site->templates()->create(['name' => 'Checkout', 'pattern' => '/checkout/**', 'owner' => 'Team Payments', 'position' => 0]);
        }
        $site->deploys()->updateOrCreate(['release' => 'v2.2.4'], ['note' => 'Checkout copy tweaks', 'deployed_at' => now()->subDays(20)]);
        $site->deploys()->updateOrCreate(['release' => 'v2.3.0'], ['note' => 'New product gallery', 'deployed_at' => now()->subDays(13)]);
        $site->deploys()->updateOrCreate(['release' => 'v2.3.1'], ['note' => 'Lazy-load the gallery', 'deployed_at' => now()->subDays(5)]);

        $info = ['id' => $site->id, 'host' => 'demo-shop.example', 'templates' => $site->templates()->get(['name', 'pattern'])->toArray(),
            'keep_params' => $site->query_params ?? Site::DEFAULT_QUERY_PARAMS, 'conversions' => true];
        $base = 'https://demo-shop.example';
        $paths = ['/', '/products/runner-1', '/products/trail-2', '/products/sandal-9', '/c/men/shoes', '/c/women', '/checkout/basket', '/checkout/pay', '/about', '/blog/2026/speed'];
        $declared = ['/products/runner-1' => 'Product page', '/products/trail-2' => 'Product page', '/products/sandal-9' => 'Product page'];
        $scripts = ['', "$base/js/app.js", 'https://widget.chat-vendor.example/w.js', 'https://cdn.consent-vendor.example/cmp.js', 'https://tags.ab-test.example/t.js'];
        $elements = ['button.add-to-basket', 'a.nav-link', 'input#search', 'button#accept-cookies', 'div.size-picker > button'];
        $countries = ['GB', 'GB', 'GB', 'US', 'DE', 'NL', 'FR'];
        $navs = ['navigate', 'navigate', 'navigate', 'navigate', 'reload', 'back-forward', 'back-forward-cache', 'prerender'];
        $uas = [
            'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36',
            'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile/15E148 Safari/604.1',
            'Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/131.0 Safari/537.36',
            'Mozilla/5.0 (Macintosh; Intel Mac OS X 14.5; rv:133.0) Gecko/20100101 Firefox/133.0',
        ];
        $now = (int) (microtime(true) * 1000);

        $ch = ClickHouse::make();
        $rows = [];
        $errors = [];
        $made = 0;
        // Inserted in batches as they're made, to keep memory down.
        $save = function () use ($ch, &$rows, &$errors, &$made) {
            $ch->insert('pageviews', $rows);
            $ch->insert('errors', $errors);
            $made += count($rows);
            $rows = [];
            $errors = [];
        };
        $total = (int) $this->option('views');
        // Varnish caches most pages; checkout always goes to the server. The CDN passes HTML through.
        $hitRate = fn (string $path) => str_starts_with($path, '/checkout') ? 0 : (str_starts_with($path, '/products') ? 0.7 : 0.9);
        $i = 0;
        while ($made + count($rows) < $total) {
            if (count($rows) >= 2000) {
                $save();
            }
            // One visit: 1-5 page views a few seconds to minutes apart, in one tab session.
            $visitAge = mt_rand(0, 28 * 86_400_000);
            $mobile = mt_rand(1, 10) <= 6;
            $sid = "demo-$now-s".$i;
            // Most visitors shop in pounds; some switch the store to euros.
            $cur = mt_rand(1, 5) === 1 ? 'EUR' : 'GBP';
            $pages = mt_rand(1, 5);
            $landingLcp = null;
            for ($v = 0; $v < $pages; $v++) {
                $age = max(0, $visitAge - $v * mt_rand(10_000, 120_000));
                $path = $paths[array_rand($paths)];
                // v2.3.0 slowed product pages down (13 days ago); v2.3.1 fixed most of it (5 days ago).
                $slowGallery = $age < 13 * 86_400_000 && $age >= 5 * 86_400_000;
                $release = $age < 5 * 86_400_000 ? 'v2.3.1' : ($age < 13 * 86_400_000 ? 'v2.3.0' : 'v2.2.4');
                $nav = $v === 0 ? 'navigate' : $navs[array_rand($navs)];
                $instant = in_array($nav, ['back-forward-cache', 'prerender'], true);
                $isProduct = str_starts_with($path, '/products');
                $script = $scripts[array_rand($scripts)];
                $hit = ! $instant && mt_rand(0, 999) < $hitRate($path) * 1000;
                $ttfb = $instant ? mt_rand(0, 30) : ($hit ? mt_rand(40, $mobile ? 260 : 160) : mt_rand(350, $mobile ? 1600 : 1000));
                $timing = $instant ? [] : [
                    ['n' => 'cfCacheStatus', 'd' => 0, 's' => str_starts_with($path, '/blog') && mt_rand(0, 1) ? 'HIT' : 'DYNAMIC'],
                    ['n' => 'varnish', 'd' => 0, 's' => str_starts_with($path, '/checkout') ? 'BYPASS' : ($hit ? 'HIT' : 'MISS')],
                ];
                $query = ['', '', '', '?utm_source=newsletter&utm_medium=email', '?page=2', '?email=someone%40example.com&token=abc123'][mt_rand(0, 5)];

                $b = [
                    'key' => 'demo', 'pv' => "demo-$now-$i-$v", 'started' => $now - $age, 'url' => $base.$path.$query,
                    'device' => $mobile ? 'mobile' : 'desktop', 'conn' => ['4g', '4g', '4g', '3g'][mt_rand(0, 3)],
                    'release' => $release, 'nav' => $nav, 'pt' => $declared[$path] ?? '',
                    'pc' => str_starts_with($path, '/checkout') ? '0' : '1', 'server_timing' => $timing,
                    'sid' => $sid, 'land' => $v === 0 ? 1 : 0, 'cur' => $cur,
                    'ttfb' => $ttfb, 'fcp' => $ttfb + mt_rand(200, 1500),
                    // The gallery adds about 1.8 s, clear enough to call even in a small demo.
                    'lcp' => $instant ? mt_rand(50, 400) : $ttfb + mt_rand(500 + ($slowGallery && $isProduct ? 1200 : 0), ($mobile ? 3400 : 2000) + ($slowGallery && $isProduct ? 2400 : 0)),
                    'cls' => (mt_rand(0, 9) < 7 ? mt_rand(0, 60) : mt_rand(60, 400)) / 1000,
                    'lcp_el' => $isProduct ? 'img.product-hero' : ($path === '/' ? 'img.home-banner' : 'h1.page-title'),
                    'lcp_url' => $isProduct ? "$base/media/product-".mt_rand(1, 3).'.jpg?v=2' : ($path === '/' ? "$base/media/banner.webp" : ''),
                    'lcp_ttfb' => $ttfb, 'lcp_load_delay' => mt_rand(0, 900), 'lcp_load_time' => mt_rand(50, 800), 'lcp_render_delay' => mt_rand(10, 600),
                    'cls_el' => ['div.promo-bar', 'img.product-hero', 'div#reviews', ''][mt_rand(0, 3)],
                ];
                if ($v === 0) {
                    $landingLcp = $b['lcp'];
                }
                if (! $instant) {
                    $b['fonts'] = $this->fonts($base, $b['fcp'], $mobile);
                    $b['errs'] = $this->errors($base, $path, $release, $mobile, $b['pt'] ?: $path);
                }
                if (mt_rand(1, 3) > 1) {
                    $b += [
                        'inp' => mt_rand(40, $mobile ? 800 : 350), 'inp_el' => $elements[array_rand($elements)],
                        'inp_type' => mt_rand(0, 4) ? 'pointer' : 'keyboard', 'inp_load_state' => ['complete', 'dom-content-loaded', 'loading'][mt_rand(0, 2)],
                        'inp_input_delay' => mt_rand(0, 90), 'inp_processing' => mt_rand(10, 320), 'inp_presentation' => mt_rand(5, 60),
                        'inp_script_url' => $script, 'inp_script_dur' => $script ? mt_rand(20, 300) : null,
                        'inp_script_invoker' => $script ? 'BUTTON.onclick' : '',
                    ];
                }
                $row = BeaconRow::build($b, $info, $countries[array_rand($countries)], $uas[array_rand($uas)], $now - $age);
                if ($row) {
                    $rows[] = $row;
                    array_push($errors, ...BeaconRow::errors($b, $row, $info));
                }
            }
            // Faster first pages convert more often: about 6% good, 3.5% needs improvement, 1.8% poor.
            $p = $landingLcp <= 2500 ? 60 : ($landingLcp <= 4000 ? 35 : 18);
            if (mt_rand(0, 999) < $p) {
                $age = max(0, $visitAge - $pages * 60_000);
                $row = BeaconRow::build([
                    'key' => 'demo', 'pv' => "demo-$now-$i-done", 'started' => $now - $age, 'url' => "$base/checkout/success",
                    'device' => $mobile ? 'mobile' : 'desktop', 'nav' => 'navigate', 'sid' => $sid, 'land' => 0, 'cur' => $cur,
                    'ttfb' => mt_rand(300, 900), 'lcp' => mt_rand(900, 2400), 'cls' => 0.01,
                    'cv' => 'order', 'cvv' => mt_rand(2500, 15000) / 100, 'pc' => '0',
                    'server_timing' => [['n' => 'varnish', 'd' => 0, 's' => 'BYPASS']],
                ], $info, $countries[array_rand($countries)], $uas[array_rand($uas)], $now - $age);
                if ($row) {
                    $rows[] = $row;
                }
            }
            $i++;
        }

        $save();
        [$labRuns, $labDebug] = DemoLab::rows($site->id, $base, (int) ($now / 1000));
        $ch->insert('lab_runs', $labRuns);
        $ch->insert('lab_debug', $labDebug);
        $this->uptime($site, $ch, (int) ($now / 1000));
        // Last, so the random numbers above stay the same for a given seed.
        $this->heat($ch, $info, $base, $paths, $declared, (int) ceil($total / 4), $now);
        if ($seeded) {
            mt_srand(); // Back to unpredictable numbers for whatever runs next.
        }

        $this->info(sprintf('Demo shop (site #%d) now has %d page views over 28 days. Open the dashboard to explore.', $site->id, $made));

        return self::SUCCESS;
    }

    /**
     * Clicks and scrolling: the element people use most, a promo picture that looks
     * like a link but isn't (dead clicks), and a slow payment button (rage clicks).
     */
    private function heat(ClickHouse $ch, array $info, string $base, array $paths, array $declared, int $total, int $now): void
    {
        // Path prefix => [selector, % of views that click it, % of those that are dead, % that are rage].
        $elements = [
            '/products/' => [['button.add-to-basket', 34, 2, 3], ['div.size-picker > button', 41, 0, 1], ['div.gallery > img', 22, 70, 4], ['a.nav-link', 12, 0, 0]],
            '/checkout/' => [['button#pay-now', 38, 6, 22], ['input#voucher', 14, 0, 0], ['a.back-to-basket', 9, 0, 0]],
            '/c/' => [['div.product-card > a', 52, 0, 0], ['button.filter-toggle', 24, 8, 5], ['a.nav-link', 15, 0, 0]],
            '/' => [['a.nav-link', 38, 0, 0], ['div.hero > img', 17, 85, 6], ['input#search', 21, 0, 0], ['button#accept-cookies', 45, 0, 1]],
        ];
        $views = [];
        $clicks = [];
        for ($i = 0; $i < $total; $i++) {
            $path = $paths[array_rand($paths)];
            $mobile = mt_rand(1, 100) <= 62;
            $height = $mobile ? mt_rand(3200, 6400) : mt_rand(2200, 4200);
            $screens = $mobile ? [664, 740, 780, 844, 915] : [720, 800, 900, 950, 1080];
            $screen = $screens[array_rand($screens)];
            $age = mt_rand(0, 28 * 86400) * 1000;
            $made = [];
            foreach ($elements as $prefix => $list) {
                if (! str_starts_with($path, $prefix)) {
                    continue;
                }
                foreach ($list as [$selector, $chance, $dead, $rage]) {
                    if (mt_rand(1, 100) > $chance) {
                        continue;
                    }
                    $isRage = mt_rand(1, 100) <= $rage;
                    $isDead = mt_rand(1, 100) <= $dead;
                    $at = mt_rand(1500, 40000);
                    for ($n = $isRage ? mt_rand(3, 6) : 1; $n > 0; $n--) {
                        $made[] = ['n' => count($made), 's' => $selector, 'x' => mt_rand(150, 850) / 1000, 'y' => mt_rand(200, 800) / 1000,
                            't' => $at += 180, 'r' => (int) $isRage, 'd' => (int) $isDead];
                    }
                }
                break;
            }
            $row = HeatRow::build([
                'pv' => 'demo-'.bin2hex(random_bytes(12)), 'url' => $base.$path, 'pt' => $declared[$path] ?? '',
                'release' => $age > 13 * 86400_000 ? 'v2.2.4' : ($age > 5 * 86400_000 ? 'v2.3.0' : 'v2.3.1'),
                'device' => $mobile ? 'mobile' : 'desktop', 'started' => $now - $age, 'sample' => 1,
                'vw' => $mobile ? 390 : 1440, 'vh' => $screen, 'ph' => $height,
                // Most people stop early; about one in eight reaches the end.
                'sd' => mt_rand(1, 8) === 1 ? $height : $screen + (int) (($height - $screen) * (mt_rand(0, 1000) / 1000) ** 1.8),
                'clicks' => $made,
            ], $info, $now - $age);
            if ($row) {
                // Received now, or the older ones would expire before they're added up below.
                $received = ['received_at' => BeaconRow::ts($now)];
                $views[] = $received + $row['view'];
                array_push($clicks, ...array_map(fn ($c) => $received + $c, $row['clicks']));
            }
            if (count($views) >= 2000) {
                $ch->insert('heat_views', $views);
                $ch->insert('heat_clicks', $clicks);
                $views = $clicks = [];
            }
        }
        $ch->insert('heat_views', $views);
        $ch->insert('heat_clicks', $clicks);
        // Running the demo again only adds to today and yesterday: earlier days already have their totals.
        HeatDays::rollUp($ch);

        // The shop isn't real, so its product page comes with a picture the lab worker took of an invented one.
        foreach (['mobile', 'desktop'] as $device) {
            $shot = json_decode((string) file_get_contents(resource_path("demo/product-$device.json")), true);
            $ch->insert('heat_shots', [[
                'site_id' => $info['id'], 'shot_id' => (string) Str::uuid(), 'taken_at' => gmdate('Y-m-d H:i:s', intdiv($now, 1000)),
                'template' => 'Product page', 'device' => $device, 'path' => '/products/runner-1', 'chosen' => 0,
                'width' => $shot['width'], 'height' => $shot['height'], 'page_height' => $shot['pageHeight'],
                'image' => base64_encode((string) file_get_contents(resource_path("demo/product-$device.webp"))),
                'elements' => json_encode($shot['elements']), 'error' => '',
            ]]);
        }
    }

    /**
     * 30 days of uptime checks with two outages and one blip. Running the command again only adds
     * what's new since the last check. The checks stay turned off: the address isn't real, so
     * checking it would report the shop as down.
     */
    private function uptime(Site $site, ClickHouse $ch, int $now): void
    {
        if ($site->uptime_enabled) {
            return;
        }
        $step = 300;
        // Failed checks, counted back from now: 20 minutes two days ago, one blip, and 45 minutes just after v2.3.0.
        $failed = fn (int $ago) => match (true) {
            $ago >= 576 && $ago < 580 => [503, 'HTTP 503 Service Unavailable'],
            $ago === 1200 => [0, 'Timed out after 15 seconds'],
            $ago >= 3700 && $ago < 3709 => [502, 'HTTP 502 Bad Gateway'],
            default => null,
        };
        $last = $site->uptime_checked_at?->getTimestamp() ?? 0;
        $upSince = $site->uptime_changed_at?->getTimestamp();
        $rows = [];
        for ($ago = intdiv(30 * 86400, $step) - 1; $ago >= 0; $ago--) {
            $t = $now - $ago * $step;
            if ($t < $last + $step) {
                continue;
            }
            $fail = $failed($ago);
            $upSince ??= $t;
            if (! $fail && $failed($ago + 1) && $failed($ago + 2)) {
                $upSince = $t;
            }
            // Slower in the evening, when the shop is busiest, with the odd slow answer.
            $ms = 220 + (int) (90 * sin(($t % 86400) / 86400 * 2 * M_PI - M_PI * 5 / 6)) + mt_rand(-40, 60) + (mt_rand(1, 60) === 1 ? mt_rand(300, 1200) : 0);
            $rows[] = ['site_id' => $site->id, 'checked_at' => gmdate('Y-m-d H:i:s', $t), 'ok' => $fail ? 0 : 1,
                'status' => $fail[0] ?? 200, 'ms' => $fail ? null : $ms, 'error' => $fail[1] ?? ''];
        }
        if (! $rows) {
            return;
        }
        $ch->insert('uptime_checks', $rows);
        $site->forceFill(['uptime_interval' => 5, 'uptime_state' => 'up', 'uptime_fails' => 0, 'uptime_error' => null,
            'uptime_checked_at' => Carbon::createFromTimestampUTC($now), 'uptime_changed_at' => Carbon::createFromTimestampUTC($upSince)])->save();
    }

    /** Two brand fonts; the bold one has no preload so it often lands after the first paint. */
    private function fonts(string $base, int $fcp, bool $mobile): array
    {
        $slow = $mobile ? 2 : 1;
        $s = mt_rand(150, 400) * $slow;
        $regular = ['u' => "$base/static/fonts/brand-regular.woff2", 's' => $s, 'e' => $s + mt_rand(60, 250) * $slow, 'z' => 24_100];
        $s2 = $fcp - mt_rand(-200, 300);
        $bold = ['u' => "$base/static/fonts/brand-bold.woff2", 's' => max(100, $s2), 'e' => max(100, $s2) + mt_rand(80, 500) * $slow, 'z' => mt_rand(0, 3) ? 26_300 : 0];

        return [$regular, $bold];
    }

    /** A mix of errors a real shop sees: some ongoing, one brought in by v2.3.0, one by v2.3.1. */
    private function errors(string $base, string $path, string $release, bool $mobile, string $type): array
    {
        $out = [];
        $roll = fn (int $perMille) => mt_rand(0, 999) < $perMille;
        $isProduct = str_starts_with($path, '/products');
        $hash = $release === 'v2.2.4' ? '1d0e7a42' : ($release === 'v2.3.0' ? '3f9a2b1c' : '8c41de07');
        if ($isProduct && $release !== 'v2.2.4' && $roll($release === 'v2.3.0' ? 140 : 25)) {
            $out[] = ['k' => 'error', 'm' => "TypeError: Cannot read properties of undefined (reading 'width')", 'f' => "$base/static/js/gallery.$hash.js", 'l' => 212, 'c' => 18,
                's' => "TypeError: Cannot read properties of undefined (reading 'width')\n    at Gallery.measure ($base/static/js/gallery.$hash.js:212:18)\n    at Gallery.init ($base/static/js/gallery.$hash.js:88:10)\n    at HTMLDocument.<anonymous> ($base/static/js/app.$hash.js:14:3)"];
        }
        if ($release === 'v2.3.1' && $isProduct && $roll(60)) {
            $out[] = ['k' => 'error', 'm' => 'ReferenceError: lazySizes is not defined', 'f' => "$base/static/js/gallery.$hash.js", 'l' => 40, 'c' => 5,
                's' => "ReferenceError: lazySizes is not defined\n    at loadNext ($base/static/js/gallery.$hash.js:40:5)\n    at IntersectionObserver.<anonymous> ($base/static/js/gallery.$hash.js:31:9)"];
        }
        if ($roll(str_starts_with($path, '/checkout') ? 90 : 15)) {
            $out[] = ['k' => 'rejection', 'm' => 'TypeError: Failed to fetch', 'f' => "$base/static/js/app.$hash.js", 'l' => 301, 'c' => 12,
                's' => "TypeError: Failed to fetch\n    at refreshBasket ($base/static/js/app.$hash.js:301:12)"];
        }
        if ($roll(40)) {
            $out[] = ['k' => 'error', 'm' => 'Script error.', 'f' => '', 'l' => 0, 'c' => 0];
        }
        if ($path === '/' && $roll(500)) {
            $out[] = ['k' => 'http', 'm' => "HTTP 404 $base/media/banner-old.webp", 'f' => "$base/media/banner-old.webp"];
        }
        if ($roll(20)) {
            $out[] = ['k' => 'resource', 'm' => 'Failed to load script https://tags.ab-test.example/t.js', 'f' => 'https://tags.ab-test.example/t.js'];
        }
        if ($roll(30)) {
            $out[] = ['k' => 'csp', 'm' => 'Blocked script-src widget.chat-vendor.example', 'f' => "$base$path"];
        }
        if (! $mobile && $roll(250)) {
            $out[] = ['k' => 'deprecation', 'm' => 'Unload event listeners are deprecated and will be removed.', 'f' => 'https://cdn.consent-vendor.example/cmp.js', 'l' => 1, 'c' => 9020];
        }
        if (str_starts_with($path, '/checkout') && $roll(70)) {
            $out[] = ['k' => 'console', 'm' => 'Payment form error for jane.doe@example.com order 100004417: card declined', 'f' => "$base/static/js/checkout.$hash.js", 'l' => 77, 'c' => 3, 'n' => mt_rand(1, 3)];
        }
        if ($isProduct && $roll(80)) {
            $out[] = ['k' => 'warning', 'm' => "Image $type is missing width and height attributes", 'f' => "$base/static/js/app.$hash.js", 'l' => 120, 'c' => 7];
        }

        return $out;
    }
}
