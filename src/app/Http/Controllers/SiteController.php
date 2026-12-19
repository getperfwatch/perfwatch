<?php

namespace App\Http\Controllers;

use App\Support\Brand;
use App\Http\Controllers\Concerns\SiteShell;
use App\Support\Audit;
use App\Models\Site;
use App\Models\Template;
use App\Support\AlertWebhook;
use App\Support\Crux;
use App\Support\LabBudgets;
use App\Support\Exclude;
use App\Support\Hosts;
use App\Support\Metrics;
use App\Support\Psi;
use App\Support\ReportMail;
use App\Support\SiteDataDeletion;
use App\Support\SystemStatus;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Cache;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;

/** Add, edit and remove sites and their page templates from the dashboard. */
class SiteController extends Controller
{
    use SiteShell;

    public function create()
    {
        return Inertia::render('SiteSettings', $this->formProps(new Site(['sample_rate' => 1, 'lab_interval_minutes' => 360])) + [
            'storeUrl' => route('site.store', [], false),
        ]);
    }

    public function store(Request $request)
    {
        $data = $this->validated($request);
        $site = Site::create($data);
        Audit::record('site.created', $site, ['name' => $site->name, 'origin' => $site->origin]);
        $this->pullIfNewKey($site, $data);

        return redirect()->route('site.install', $site)
            ->with('status', "Added {$site->name}. Add the snippet below to the site; this page shows when data starts arriving.");
    }

    public function edit(Request $request, Site $site)
    {
        [$f, $m, $common] = $this->setup($request, $site, 'settings', options: false);
        try {
            $types = $m->knownPageTypes();
        } catch (\Throwable) {
            $types = [];
        }
        $base = rtrim(config('app.url'), '/');

        return Inertia::render('SiteSettings', $this->shell($f, $common) + $this->formProps($site) + [
            'snippet' => $site->snippet($base),
            'deployCmd' => "curl -X POST $base/api/deploys -H \"Authorization: Bearer {$site->deploy_token}\" -d release=\$GIT_SHA",
            'ci' => \App\Support\CiTemplates::all($site, $base), 'ciScript' => $base.'/ci/perfwatch.sh',
            'pageTypes' => $types,
            'templates' => $site->templates->map(fn ($t) => ['id' => $t->id, 'name' => $t->name, 'pattern' => $t->pattern, 'owner' => $t->owner,
                'destroyUrl' => route('template.destroy', [$site, $t], false)])->values(),
            'targets' => collect($site->targetList())->map(fn ($t, $i) => $t + ['destroyUrl' => route('target.destroy', [$site, $i], false)])->values(),
            'budgets' => collect(LabBudgets::list($site))->map(fn ($b, $i) => $b + ['text' => LabBudgets::fmt($b['metric'], (float) $b['value']),
                'destroyUrl' => route('budget.destroy', [$site, $i], false)])->values(),
            'budgetMetrics' => collect(LabBudgets::METRICS)->map(fn ($m, $k) => ['key' => $k, 'label' => $m[0], 'unit' => $m[1], 'dir' => $m[2]])->values(),
            'labPaths' => array_values(array_unique(array_map(fn ($u) => (string) (parse_url($u, PHP_URL_PATH) ?: '/'), $site->lab_urls ?? []))),
            'shares' => $site->shareLinks()->with('creator:id,name')->get()->map(fn ($l) => [
                'id' => $l->id, 'label' => $l->label,
                'created' => $l->created_at->format('j M Y').($l->creator ? ' by '.$l->creator->name : ''),
                'expires' => ! $l->expires_at ? 'Never' : ($l->isActive() ? $l->expires_at->format('j M Y') : null),
                'lastUsed' => $l->last_used_at ? $l->last_used_at->diffForHumans() : 'Not yet',
                'destroyUrl' => route('share.destroy', [$site, $l], false),
            ])->values(),
            'shareUrl' => session('share_url'),
            'statusPage' => [
                'enabled' => (bool) $site->status_page_enabled,
                'title' => $site->status_page_title ?? '',
                'responseTimes' => (bool) $site->status_page_response_times,
                'indexable' => (bool) $site->status_page_indexable,
                'url' => $site->status_page_slug ? route('statuspage', $site->status_page_slug) : null,
                'jsonUrl' => $site->status_page_slug ? route('statuspage.json', $site->status_page_slug) : null,
                'updateUrl' => route('statuspage.update', $site, false),
                'regenerateUrl' => route('statuspage.regenerate', $site, false),
                'uptimeOn' => (bool) $site->uptime_enabled,
            ],
            'urls' => [
                'update' => route('site.update', $site, false),
                'destroy' => route('site.destroy', $site, false),
                'template' => route('template.store', $site, false),
                'target' => route('target.store', $site, false),
                'budget' => route('budget.store', $site, false),
                'share' => route('share.store', $site, false),
                'reportSchedule' => route('report.schedule', $site, false),
                'reportSend' => route('report.send', $site, false),
                'webhook' => route('site.webhook', $site, false),
                'webhookTest' => route('site.webhook.test', $site, false),
            ],
            'webhook' => $site->alert_webhook ? ['kind' => AlertWebhook::label(AlertWebhook::kind($site->alert_webhook)),
                'masked' => AlertWebhook::mask($site->alert_webhook), 'mode' => $site->alert_webhook_mode] : null,
            'globalWebhook' => (bool) AlertWebhook::url(),
            'reportMail' => [
                'recipients' => implode("\n", $site->report_recipients ?? []),
                'lastSent' => $site->report_sent_month && $site->report_recipients
                    ? \Illuminate\Support\Carbon::createFromFormat('!Y-m', $site->report_sent_month)->format('F Y') : null,
                'pending' => ReportMail::pending($site)['month'] ?? null,
                'error' => ReportMail::lastError($site),
                'mailReady' => SystemStatus::mailReady(),
            ],
        ]);
    }

    /** The settings form's starting values. Keys are never sent back, only whether one is saved. */
    private function formProps(Site $site): array
    {
        return [
            'form' => [
                'name' => $site->name ?? '',
                'origin' => $site->origin ?? '',
                'sample_rate' => (int) round(($site->sample_rate ?? 1) * 100),
                'lab_urls' => implode("\n", $site->lab_urls ?? []),
                'lab_interval_minutes' => (int) ($site->lab_interval_minutes ?? 360),
                'competitors' => implode("\n", $site->competitors ?? []),
                'psi_enabled' => (bool) $site->psi_enabled,
                'lab_competitors' => (bool) $site->lab_competitors,
                'lab_competitors_desktop' => (bool) $site->lab_competitors_desktop,
                'query_params' => implode(', ', $site->query_params ?? Site::DEFAULT_QUERY_PARAMS),
                'conversions_enabled' => (bool) $site->conversions_enabled,
                'capture_console' => (bool) $site->capture_console,
                'spa_enabled' => (bool) $site->spa_enabled,
                'heatmaps_enabled' => (bool) $site->heatmaps_enabled,
                'heatmap_sample' => (int) round(($site->heatmap_sample ?? 1) * 100),
                'heatmaps_in_report' => (bool) $site->heatmaps_in_report,
                'uptime_enabled' => (bool) $site->uptime_enabled,
                'uptime_path' => $site->uptime_path ?? '/',
                'uptime_interval' => (int) ($site->uptime_interval ?? 5),
                'lab_auto' => (int) ($site->lab_auto ?? 0),
                'exclude' => implode("\n", $site->exclude ?? []),
                'live_hosts' => implode("\n", $site->live_hosts ?? []),
            ],
            // Staging-looking hosts whose page views were left out this week, to offer counting them.
            'leftOutHosts' => $site->exists ? Hosts::recentlyLeftOut($site->id, Site::lookup((string) $site->public_key) ?? []) : [],
            'yourAddress' => Exclude::suggest(Exclude::clientIp(request())),
            'defaultQueryParams' => implode(', ', Site::DEFAULT_QUERY_PARAMS),
            'exists' => $site->exists,
            'labPicks' => $site->exists && $site->lab_auto ? ($site->lab_auto_urls ?? []) : null,
            'cruxOwn' => $site->exists && $site->crux_key ? Crux::mask($site->crux_key) : null,
            'cruxGlobal' => (bool) Crux::globalSource(),
        ];
    }

    /** Add a performance target: a p75 a page type (or the whole site) should stay under. */
    public function storeTarget(Request $request, Site $site)
    {
        $data = $request->validate([
            'type' => ['required', 'string', 'max:100'],
            'metric' => ['required', Rule::in(Metrics::METRICS)],
            'value' => ['required', 'numeric', 'min:0', 'max:60000'],
        ]);
        // CLS has no unit; the others are entered in milliseconds.
        $value = $data['metric'] === 'cls' ? round((float) $data['value'], 3) : (int) round($data['value']);
        $targets = array_values(array_filter($site->targetList(), fn ($t) => ! ($t['type'] === $data['type'] && $t['metric'] === $data['metric'])));
        $targets[] = ['type' => $data['type'], 'metric' => $data['metric'], 'value' => $value];
        $site->update(['targets' => $targets]);
        Audit::record('target.saved', $site, ['target' => end($targets)]);

        return back()->with('status', 'Target saved.');
    }

    public function destroyTarget(Site $site, int $index)
    {
        $targets = $site->targetList();
        abort_unless(isset($targets[$index]), 404);
        Audit::record('target.deleted', $site, ['target' => $targets[$index]]);
        array_splice($targets, $index, 1);
        $site->update(['targets' => $targets]);

        return back()->with('status', 'Target removed.');
    }

    public function storeBudget(Request $request, Site $site)
    {
        $data = $request->validate([
            'path' => ['required', 'string', 'max:500'],
            'device' => ['required', Rule::in(['*', 'mobile', 'desktop'])],
            'metric' => ['required', Rule::in(array_keys(LabBudgets::METRICS))],
            'value' => ['required', 'numeric', 'min:0', 'max:10000000'],
        ]);
        $path = $data['path'] === '*' ? '*' : '/'.ltrim((string) parse_url($data['path'], PHP_URL_PATH), '/');
        $value = $data['metric'] === 'cls' ? round((float) $data['value'], 3) : round((float) $data['value']);
        $budgets = array_values(array_filter(LabBudgets::list($site), fn ($b) => ! ($b['path'] === $path && $b['device'] === $data['device'] && $b['metric'] === $data['metric'])));
        $budgets[] = ['path' => $path, 'device' => $data['device'], 'metric' => $data['metric'], 'value' => $value];
        $site->update(['lab_budgets' => $budgets]);
        Audit::record('budget.saved', $site, ['budget' => end($budgets)]);

        return back()->with('status', 'Budget saved. It’s checked against the next lab tests and every staging check.');
    }

    public function destroyBudget(Site $site, int $index)
    {
        $budgets = LabBudgets::list($site);
        abort_unless(isset($budgets[$index]), 404);
        Audit::record('budget.deleted', $site, ['budget' => $budgets[$index]]);
        array_splice($budgets, $index, 1);
        $site->update(['lab_budgets' => $budgets]);

        return back()->with('status', 'Budget removed.');
    }

    /** The site's own Slack/Teams webhook and whether it's used also or instead of the install-wide one. */
    public function updateWebhook(Request $request, Site $site)
    {
        if ($request->boolean('remove')) {
            $site->update(['alert_webhook' => null, 'alert_webhook_mode' => 'also']);
            Audit::record('site.webhook_removed', $site);

            return back()->with('status', 'Webhook removed. Alerts for this site follow the install-wide setting.');
        }
        $data = $request->validate([
            'url' => ['nullable', 'url:https', 'max:1000'],
            'mode' => ['required', Rule::in(['also', 'instead'])],
        ], ['url.url' => 'Paste the whole https:// webhook address.']);

        $url = trim((string) ($data['url'] ?? ''));
        if ($url === '' && ! $site->alert_webhook) {
            throw ValidationException::withMessages(['url' => 'Paste the webhook address.']);
        }
        if ($url !== '') {
            // Post a hello first, so a wrong URL is caught now rather than when something breaks.
            if ($error = AlertWebhook::send(Brand::name().' is connected', "Alerts about {$site->name} will be posted here. ".route('site', $site), $url)) {
                throw ValidationException::withMessages(['url' => "Couldn't post to that address: $error"]);
            }
            $site->alert_webhook = $url;
        }
        $site->alert_webhook_mode = $data['mode'];
        $site->save();
        Audit::record('site.webhook_saved', $site, ['url' => $url !== '' ? 'changed' : 'unchanged', 'mode' => $data['mode']]);

        return back()->with('status', $url !== '' ? 'Saved, and a test message was posted to '.AlertWebhook::label(AlertWebhook::kind($url)).'.' : 'Saved.');
    }

    public function testWebhook(Site $site)
    {
        abort_unless($site->alert_webhook, 404);
        if ($error = AlertWebhook::send(Brand::name().' test message', "If you can read this, alerts about {$site->name} reach this channel. ".route('site', $site), $site->alert_webhook)) {
            return back()->withErrors(['webhook' => "Posting failed: $error"]);
        }

        return back()->with('status', 'Test message posted.');
    }

    public function update(Request $request, Site $site)
    {
        $data = $this->validated($request, $site);
        $site->fill($data);
        $pickPages = $site->isDirty('lab_auto');
        if (! $site->uptime_enabled) {
            $site->uptime_state = null; // turned off: start fresh when it's turned back on
            $site->uptime_fails = 0;
        }
        $changes = Audit::dirty($site);
        $site->save();
        $changes && Audit::record('site.updated', $site, $changes);
        $this->forgetCache($site);
        if ($pickPages) {
            \App\Support\LabPages::refresh($site);
        }
        $this->pullIfNewKey($site, $data);

        return redirect()->route('site.settings', $site)->with('status', 'Settings saved.');
    }

    public function destroy(Request $request, Site $site)
    {
        // The site's name, typed to confirm: its data goes for good.
        $request->validate(['confirm_name' => ['required', 'string']]);
        if (trim((string) $request->input('confirm_name')) !== trim($site->name)) {
            throw ValidationException::withMessages(['confirm_name' => "Type the site's name, {$site->name}, to delete it."]);
        }

        $this->forgetCache($site);
        $name = $site->name;
        Audit::record('site.deleted', $site, ['name' => $name, 'origin' => $site->origin]);
        SiteDataDeletion::queue($site);
        $site->delete();

        return redirect()->route('sites')->with('status', "Deleted $name. Its collected data is being deleted too, which takes a minute or so.");
    }

    public function storeTemplate(Request $request, Site $site)
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'pattern' => ['required', 'string', 'max:255'],
            'owner' => ['nullable', 'string', 'max:100'],
        ]);

        if (str_starts_with($data['pattern'], '~') && @preg_match('~'.substr($data['pattern'], 1).'~', '') === false) {
            throw ValidationException::withMessages(['pattern' => 'That regular expression is not valid.']);
        }

        $template = $site->templates()->create($data + ['position' => (int) $site->templates()->max('position') + 1]);
        Audit::record('template.created', $template, ['name' => $data['name'], 'pattern' => $data['pattern'], 'owner' => $data['owner'] ?? null]);
        $this->forgetCache($site);

        return redirect()->route('site.settings', $site)->with('status', "Template \"{$data['name']}\" added. New page views use it from now on.");
    }

    public function destroyTemplate(Site $site, Template $template)
    {
        abort_unless($template->site_id === $site->id, 404);
        Audit::record('template.deleted', $template, ['name' => $template->name, 'pattern' => $template->pattern]);
        $template->delete();
        $this->forgetCache($site);

        return redirect()->route('site.settings', $site)->with('status', 'Template removed.');
    }

    private function validated(Request $request, ?Site $site = null): array
    {
        $data = $request->validate([
            'name' => ['required', 'string', 'max:100'],
            'origin' => ['required', 'url:http,https', 'max:255'],
            'sample_rate' => ['required', 'numeric', 'min:1', 'max:100'],
            'lab_urls' => ['nullable', 'string', 'max:5000'],
            'competitors' => ['nullable', 'string', 'max:2000'],
            'lab_interval_minutes' => ['required', 'integer', 'min:15', 'max:10080'],
            'crux_key' => ['nullable', 'string', 'max:200'],
            'crux_remove' => ['nullable', 'boolean'],
            'psi_enabled' => ['nullable', 'boolean'],
            'lab_competitors' => ['nullable', 'boolean'],
            'lab_competitors_desktop' => ['nullable', 'boolean'],
            'query_params' => ['nullable', 'string', 'max:1000'],
            'conversions_enabled' => ['nullable', 'boolean'],
            'capture_console' => ['nullable', 'boolean'],
            'spa_enabled' => ['nullable', 'boolean'],
            'heatmaps_enabled' => ['nullable', 'boolean'],
            'heatmap_sample' => ['nullable', 'numeric', 'min:1', 'max:100'],
            'heatmaps_in_report' => ['nullable', 'boolean'],
            'uptime_enabled' => ['nullable', 'boolean'],
            // A path on the site's own address, so checks can't be pointed at other hosts.
            'uptime_path' => ['nullable', 'string', 'max:500', 'regex:/^\/[^\s\x5c]*$/'],
            'uptime_interval' => ['nullable', 'integer', Rule::in(\App\Support\Uptime::INTERVALS)],
            'lab_auto' => ['nullable', 'integer', Rule::in(\App\Support\LabPages::CHOICES)],
            'exclude' => ['nullable', 'string', 'max:10000'],
            'live_hosts' => ['nullable', 'string', 'max:5000'],
        ], ['uptime_path.regex' => 'Use a path on the site, starting with /, such as / or /health.']);

        // Parameter names to keep, separated by commas, spaces or new lines. * is a wildcard.
        $params = array_values(array_unique(array_filter(preg_split('/[\s,]+/', strtolower((string) ($data['query_params'] ?? ''))))));
        foreach ($params as $p) {
            if (! preg_match('/^[a-z0-9_.*\[\]-]{1,60}$/', $p)) {
                throw ValidationException::withMessages(['query_params' => "\"$p\" isn't a parameter name. Use names like utm_source, or utm_* for all that start with utm_."]);
            }
        }

        $lines = fn ($text) => array_values(array_filter(array_map('trim', preg_split('/\r?\n/', (string) $text))));

        $labUrls = $lines($data['lab_urls'] ?? '');
        $competitors = array_map(fn ($o) => rtrim($o, '/'), $lines($data['competitors'] ?? ''));
        foreach (array_merge($labUrls, $competitors) as $url) {
            if (! filter_var($url, FILTER_VALIDATE_URL)) {
                throw ValidationException::withMessages(['lab_urls' => "\"$url\" is not a full URL (it should start with https://)."]);
            }
        }

        $out = [
            'name' => $data['name'],
            'origin' => rtrim($data['origin'], '/'),
            'sample_rate' => $data['sample_rate'] / 100, // form uses percent
            'lab_urls' => $labUrls ?: [rtrim($data['origin'], '/').'/'],
            'competitors' => $competitors,
            'lab_interval_minutes' => (int) $data['lab_interval_minutes'],
            'psi_enabled' => $request->boolean('psi_enabled'),
            'lab_competitors' => $request->boolean('lab_competitors'),
            'lab_competitors_desktop' => $request->boolean('lab_competitors_desktop'),
            'query_params' => $params,
            'conversions_enabled' => $request->boolean('conversions_enabled'),
            'capture_console' => $request->boolean('capture_console'),
            'spa_enabled' => $request->boolean('spa_enabled'),
            'heatmaps_enabled' => $request->boolean('heatmaps_enabled'),
            'heatmap_sample' => ($data['heatmap_sample'] ?? 100) / 100,
            'heatmaps_in_report' => $request->boolean('heatmaps_in_report'),
            'uptime_enabled' => $request->boolean('uptime_enabled'),
            'uptime_path' => $data['uptime_path'] ?? '/',
            'uptime_interval' => (int) ($data['uptime_interval'] ?? 5),
            'lab_auto' => (int) ($data['lab_auto'] ?? 0),
            'exclude' => Exclude::parse((string) ($data['exclude'] ?? '')),
            'live_hosts' => Hosts::parse((string) ($data['live_hosts'] ?? '')) ?: null,
        ];

        // CrUX key: an empty field keeps the current one; only a new key is checked and saved.
        $cruxKey = trim((string) ($data['crux_key'] ?? ''));
        if ($request->boolean('crux_remove')) {
            $out['crux_key'] = null;
        } elseif ($cruxKey !== '') {
            if ($error = Crux::check($cruxKey)) {
                throw ValidationException::withMessages(['crux_key' => "Google rejected that CrUX key: $error"]);
            }
            $out['crux_key'] = $cruxKey;
        }

        // PSI uses the same key, so check that key can call PSI too when it's being turned on or the key changes.
        if ($out['psi_enabled'] && (! $site?->psi_enabled || $cruxKey !== '' || $request->boolean('crux_remove'))) {
            $key = $cruxKey !== '' ? $cruxKey : ($request->boolean('crux_remove') || ! $site ? Crux::globalKey() : Crux::keyFor($site));
            if (! $key) {
                throw ValidationException::withMessages(['psi_enabled' => 'PageSpeed Insights needs a Google API key. Add one above or in Settings.']);
            }
            if ($error = Psi::check($key)) {
                throw ValidationException::withMessages(['psi_enabled' => "That key can't run PageSpeed Insights: $error"]);
            }
        }

        return $out;
    }

    /** After a new key is saved, pull CrUX for the site straight away rather than at the next daily run. */
    private function pullIfNewKey(Site $site, array $data): void
    {
        if (! empty($data['crux_key'])) {
            Crux::requestPull($site->id);
        }
    }

    private function forgetCache(Site $site): void
    {
        Cache::forget("perf:site:{$site->public_key}");
    }
}
