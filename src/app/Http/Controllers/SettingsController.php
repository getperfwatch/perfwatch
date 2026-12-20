<?php

namespace App\Http\Controllers;

use App\Support\Brand;
use App\Support\Audit;
use App\Models\Setting;
use App\Models\Site;
use App\Support\AlertWebhook;
use App\Support\Backup;
use App\Support\Crux;
use App\Support\LabThrottling;
use App\Support\MailSettings;
use App\Support\PageViewTrim;
use App\Support\Psi;
use App\Support\TwoFactor;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Mail;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Illuminate\Support\Carbon;
use Inertia\Inertia;

/** App-wide settings (admins only): the default CrUX API key, backups and outgoing email. */
class SettingsController extends Controller
{
    public function show(Request $request)
    {
        $key = Crux::globalKey();

        $backup = Backup::settings();
        $mail = MailSettings::all();
        $last = Backup::last();
        $local = Backup::local();
        $hook = AlertWebhook::url();

        return Inertia::render('Settings', [
            'cruxSource' => Crux::globalSource(),
            'cruxMasked' => Crux::mask($key),
            'sites' => Site::orderBy('name')->get()->map(fn ($s) => [
                'id' => $s->id, 'name' => $s->name, 'source' => Crux::sourceFor($s),
                'masked' => $s->crux_key ? Crux::mask($s->crux_key) : null,
                'settingsUrl' => route('site.settings', $s, false),
            ])->values(),
            // Secrets stay on the server: the form only learns whether one is saved.
            'backup' => array_diff_key($backup, ['secret' => 1, 'drive_token' => 1]) + [
                'hasSecret' => ($backup['secret'] ?? '') !== '', 'hasDriveToken' => ($backup['drive_token'] ?? '') !== '',
            ],
            'backupLast' => $last ? $last + ['ago' => Carbon::parse($last['at'])->diffForHumans()] : null,
            'backupLocal' => ['count' => count($local), 'size' => array_sum(array_column($local, 'size'))],
            'backupRequested' => Backup::isRequested(),
            'pageViews' => PageViewTrim::status(),
            'mail' => array_diff_key($mail, ['password' => 1]) + ['hasPassword' => ($mail['password'] ?? '') !== ''],
            // The URL is a secret: anyone with it can post to the channel.
            'webhook' => $hook ? ['kind' => AlertWebhook::label(AlertWebhook::kind($hook)), 'masked' => AlertWebhook::mask($hook)] : null,
            'lab' => ['throttling' => LabThrottling::current(), 'env' => LabThrottling::fromEnv(), 'saved' => LabThrottling::saved()],
            'security' => ['requireTwoFactor' => TwoFactor::required(), 'mine' => $request->user()->hasTwoFactor()],
            'mailEnv' => ! MailSettings::saved() && ! in_array(config('mail.default'), ['log', 'array', null], true),
            'urls' => [
                'crux' => route('settings.update', [], false),
                'cruxPull' => route('settings.crux.pull', [], false),
                'backup' => route('settings.backup', [], false),
                'backupRun' => route('settings.backup.run', [], false),
                'pageViews' => route('settings.pageviews.trim', [], false),
                'mail' => route('settings.mail', [], false),
                'mailTest' => route('settings.mail.test', [], false),
                'webhook' => route('settings.webhook', [], false),
                'webhookTest' => route('settings.webhook.test', [], false),
                'lab' => route('settings.lab', [], false),
                'security' => route('settings.security', [], false),
            ],
        ]);
    }

    /** Whether password sign-ins must have two-factor. SSO sign-ins are never asked: the provider handles it. */
    public function updateSecurity(Request $request)
    {
        $data = $request->validate(['require_two_factor' => ['required', 'boolean']]);
        Setting::put(TwoFactor::SETTING, $data['require_two_factor'] ? '1' : null);

        return back()->with('status', $data['require_two_factor']
            ? 'Two-factor is now required for password sign-ins. People without it are sent to set it up the next time they open a page.'
            : 'Two-factor is optional again.');
    }

    /** How lab tests throttle the test browser. Applies from the next test; runs are only compared with runs made the same way. */
    public function updateLab(Request $request)
    {
        $data = $request->validate(['throttling' => ['required', Rule::in(LabThrottling::METHODS)]]);
        $before = LabThrottling::current();
        Setting::put(LabThrottling::SETTING, $data['throttling']);
        $before === $data['throttling'] || Audit::record('settings.lab_updated', null, ['throttling' => Audit::change($before, $data['throttling'])]);
        if ($before === $data['throttling']) {
            return back()->with('status', 'Saved.');
        }

        return back()->with('status', LabThrottling::label($data['throttling']).' throttling from the next lab test. Lab alerts and staging checks wait for a few runs made this way before comparing.');
    }

    public function update(Request $request)
    {
        $data = $request->validate([
            'crux_key' => ['nullable', 'string', 'max:200'],
            'crux_remove' => ['nullable', 'boolean'],
        ]);

        if ($request->boolean('crux_remove')) {
            Setting::put(Crux::SETTING, null);
            Audit::record('settings.crux_updated', null, ['crux_key' => 'removed']);

            return back()->with('status', config('perf.crux_key')
                ? 'Removed the saved key. Sites without their own key now use CRUX_API_KEY from .env.'
                : 'Removed the saved key. Sites without their own key won\'t get CrUX data.');
        }

        $key = trim((string) ($data['crux_key'] ?? ''));
        if ($key === '') {
            return back()->with('status', 'Nothing changed.');
        }

        if ($error = Crux::check($key)) {
            throw ValidationException::withMessages(['crux_key' => "Google rejected that key: $error"]);
        }

        Setting::put(Crux::SETTING, $key);
        Audit::record('settings.crux_updated', null, ['crux_key' => Audit::REDACTED]);
        Crux::requestPull();

        $status = 'Key saved and checked. CrUX data for every site using it is being pulled now; it shows within a few minutes.';

        // Sites running PageSpeed Insights on this key need it to allow PSI too. Warn rather than refuse: CrUX still works.
        $psiSites = Site::where('psi_enabled', true)->get()->filter(fn ($s) => ! $s->crux_key);
        if ($psiSites->isNotEmpty() && ($psiError = Psi::check($key))) {
            return back()->with('status', $status)->withErrors(['crux_key' => 'This key can\'t run PageSpeed Insights for '
                .$psiSites->pluck('name')->join(', ', ' and ').": $psiError"]);
        }

        return back()->with('status', $status);
    }

    public function pullCrux(Request $request)
    {
        $siteId = $request->integer('site') ?: null;
        Crux::requestPull($siteId);

        return back()->with('status', 'CrUX pull queued. Results show on the Google CrUX page within a few minutes.');
    }

    public function updateBackup(Request $request)
    {
        $data = $request->validate([
            'dest' => ['nullable', Rule::in(['', 's3', 'drive'])],
            'keep' => ['required', 'integer', 'min:1', 'max:60'],
            'provider' => ['nullable', Rule::in(['Cloudflare', 'AWS', 'Other'])],
            'endpoint' => ['nullable', 'url:https', 'max:255'],
            'region' => ['nullable', 'string', 'max:50', 'regex:/^[a-z0-9\-]*$/'],
            'bucket' => ['nullable', 'required_if:dest,s3', 'string', 'max:100', 'regex:/^[a-z0-9][a-z0-9.\-]+$/'],
            'path' => ['nullable', 'string', 'max:200', 'regex:/^[\w\-\/. ]*$/'],
            'key' => ['nullable', 'required_if:dest,s3', 'string', 'max:200'],
            'secret' => ['nullable', 'string', 'max:200'],
            'drive_token' => ['nullable', 'string', 'max:5000'],
            'drive_folder' => ['nullable', 'string', 'max:200', 'regex:/^[\w\-\/. ]*$/'],
        ], [
            'bucket.regex' => 'Bucket names use lower-case letters, numbers, dots and dashes.',
            'region.regex' => 'Regions look like eu-west-2 (lower-case letters, numbers and dashes).',
            'endpoint.url' => 'The endpoint must be an https:// address.',
        ]);
        $data['dest'] ??= '';
        if ($data['dest'] === 's3' && ($data['provider'] ?? '') !== 'AWS' && empty($data['endpoint'])) {
            return back()->withInput()->withErrors(['endpoint' => 'Add the endpoint, e.g. https://<account id>.r2.cloudflarestorage.com']);
        }
        if ($data['dest'] === 's3' && ($data['provider'] ?? '') === 'AWS' && empty($data['region'])) {
            return back()->withInput()->withErrors(['region' => 'Amazon S3 needs the bucket\'s region, e.g. eu-west-2.']);
        }
        if (! empty($data['drive_token']) && ! is_array(json_decode($data['drive_token'], true))) {
            return back()->withInput()->withErrors(['drive_token' => 'Paste the whole token rclone printed, from { to }.']);
        }

        // Check the new details before saving them, so a typo never silently stops off-server copies.
        $candidate = Backup::settings();
        foreach ($data as $k => $v) {
            if (! (in_array($k, ['secret', 'drive_token'], true) && ($v ?? '') === '')) {
                $candidate[$k] = (string) ($v ?? '');
            }
        }
        if ($data['dest'] !== '') {
            if (! Backup::remote($candidate)) {
                return back()->withInput()->withErrors(['dest' => $data['dest'] === 's3' ? 'Add the bucket, access key ID and secret.' : 'Paste the Google Drive token.']);
            }
            if ($error = Backup::check($candidate)) {
                return back()->withInput()->withErrors(['dest' => "Couldn't write to ".Backup::describe($candidate).": $error"]);
            }
        }

        $before = Backup::settings();
        Backup::save($candidate);
        Audit::record('settings.backup_updated', null, Audit::diff($before, $candidate));

        return back()->with('status', $data['dest'] === ''
            ? 'Saved. Backups stay on this server only.'
            : 'Saved and checked: '.Brand::name().' could write to '.Backup::describe().'. Each nightly backup is copied there.');
    }

    public function runBackup()
    {
        Backup::requestRun();
        Audit::record('backup.run');

        return back()->with('status', 'Backup started. It takes a minute or so; refresh this page to see the result.');
    }

    /**
     * Turn on the 90-day clean-up and start it now: monthly reports are saved first, then each site's page views
     * older than 90 days are deleted (PageViewTrim). Runs in the background, a minute or so after this.
     */
    public function trimPageViews(Request $request)
    {
        $request->validate(['confirm' => ['required', 'accepted']], ['confirm.accepted' => 'Confirm that page views older than 90 days can be deleted.']);
        try {
            $plan = PageViewTrim::plan();
        } catch (\Throwable $e) {
            return back()->withErrors(['pageViews' => 'Couldn’t count the page views in ClickHouse, so nothing was deleted: '.mb_substr($e->getMessage(), 0, 200)]);
        }
        $was = PageViewTrim::enabled();
        PageViewTrim::enable();
        PageViewTrim::requestRun();
        if (! $was) {
            Audit::record('page_views.clean_up_on', null, ['days' => $plan['days'], 'rows' => $plan['rows'], 'first' => $plan['first'], 'last' => $plan['last']]);
        }

        return back()->with('status', $plan['rows'] > 0
            ? 'Started. The monthly reports are saved first, then '.number_format($plan['rows']).' page view rows older than '.PageViewTrim::DAYS.' days are deleted. Refresh in a few minutes to see the result.'
            : 'Nothing older than '.PageViewTrim::DAYS.' days to delete. The nightly clean-up is on.');
    }

    public function updateMail(Request $request)
    {
        if ($request->boolean('remove')) {
            MailSettings::clear();
            Audit::record('settings.mail_updated', null, ['mail' => 'removed']);

            return back()->with('status', 'Email settings removed.');
        }
        $data = $request->validate([
            'host' => ['required', 'string', 'max:255', 'regex:/^[a-z0-9.\-]+$/i'],
            'port' => ['nullable', 'integer', 'between:1,65535'],
            'encryption' => ['required', Rule::in(['tls', 'ssl', 'none'])],
            'username' => ['nullable', 'string', 'max:255'],
            'password' => ['nullable', 'string', 'max:255'],
            'from_address' => ['required', 'email', 'max:255'],
            'from_name' => ['nullable', 'string', 'max:100'],
        ]);
        $before = MailSettings::all();
        MailSettings::save($data);
        Audit::record('settings.mail_updated', null, Audit::diff($before, $data));

        return back()->with('status', 'Email settings saved. Send yourself a test to check them.');
    }

    public function testMail(Request $request)
    {
        MailSettings::apply();
        try {
            Mail::raw("This is a test from ".Brand::name().". If you can read it, email is working and the weekly summary can go out.\n\n".url('/'),
                fn ($m) => $m->to($request->user()->email)->subject(Brand::name().' test email'));
        } catch (\Throwable $e) {
            return back()->withErrors(['mail' => 'Sending failed: '.mb_substr($e->getMessage(), 0, 300)]);
        }

        return back()->with('status', 'Test email sent to '.$request->user()->email.'. Check the inbox (and spam).');
    }

    public function updateWebhook(Request $request)
    {
        if ($request->boolean('remove')) {
            AlertWebhook::save(null);
            Audit::record('settings.webhook_updated', null, ['webhook' => 'removed']);

            return back()->with('status', 'Webhook removed. Alerts go by email only.');
        }
        $data = $request->validate(['url' => ['required', 'url:https', 'max:1000']], ['url.url' => 'Paste the whole https:// webhook address.']);

        // Post a hello first, so a wrong URL is caught now rather than when something breaks.
        $kind = AlertWebhook::kind($data['url']);
        if ($error = AlertWebhook::send(Brand::name().' is connected', 'Alerts about slower sites and outages will be posted here. '.url('/'), $data['url'])) {
            throw ValidationException::withMessages(['url' => "Couldn't post to that address: $error"]);
        }
        AlertWebhook::save($data['url']);
        Audit::record('settings.webhook_updated', null, ['webhook' => Audit::REDACTED, 'kind' => $kind]);

        return back()->with('status', 'Saved, and a test message was posted to '.AlertWebhook::label($kind).'.');
    }

    public function testWebhook()
    {
        if ($error = AlertWebhook::send(Brand::name().' test message', 'If you can read this, alerts reach this channel. '.url('/'))) {
            return back()->withErrors(['webhook' => "Posting failed: $error"]);
        }

        return back()->with('status', 'Test message posted.');
    }
}
