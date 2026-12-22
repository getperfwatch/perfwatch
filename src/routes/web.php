<?php

use App\Http\Controllers\AccessibilityController;
use App\Http\Controllers\AccountTwoFactorController;
use App\Http\Controllers\ApiTokenController;
use App\Http\Controllers\AuditController;
use App\Http\Controllers\AuthController;
use App\Http\Controllers\DashboardController;
use App\Http\Controllers\ExportController;
use App\Http\Controllers\HeatShotController;
use App\Http\Controllers\HelpController;
use App\Http\Controllers\LabTaskController;
use App\Http\Controllers\NoticeController;
use App\Http\Controllers\PasswordResetController;
use App\Http\Controllers\ReleaseController;
use App\Http\Controllers\ReportController;
use App\Http\Controllers\SettingsController;
use App\Http\Controllers\ShareController;
use App\Http\Controllers\StatusPageController;
use App\Http\Controllers\SiteController;
use App\Http\Controllers\SsoController;
use App\Http\Controllers\StatusController;
use App\Http\Controllers\TwoFactorController;
use App\Http\Controllers\UpgradeController;
use App\Http\Controllers\UserController;
use App\Support\Ingest;
use Illuminate\Support\Facades\Route;

// Signed-out pages.
Route::middleware('guest')->group(function () {
    Route::get('/login', [AuthController::class, 'showLogin'])->name('login');
    Route::post('/login', [AuthController::class, 'login'])->middleware('throttle:10,1');
    Route::get('/two-factor', [TwoFactorController::class, 'show'])->name('two-factor');
    Route::post('/two-factor', [TwoFactorController::class, 'verify'])->middleware('throttle:10,1');
    Route::get('/forgot-password', [PasswordResetController::class, 'showForgot'])->name('password.request');
    Route::post('/forgot-password', [PasswordResetController::class, 'sendLink'])->middleware('throttle:5,1')->name('password.email');
    Route::get('/reset-password/{token}', [PasswordResetController::class, 'showReset'])->name('password.reset');
    Route::post('/reset-password', [PasswordResetController::class, 'reset'])->middleware('throttle:10,1')->name('password.update');
    Route::get('/setup', [AuthController::class, 'showSetup'])->name('setup');
    Route::post('/setup', [AuthController::class, 'setup'])->middleware('throttle:10,1');
    Route::get('/auth/{provider}/redirect', [SsoController::class, 'redirect'])->whereIn('provider', ['google', 'github'])->name('sso.redirect');
    Route::get('/auth/{provider}/callback', [SsoController::class, 'callback'])->whereIn('provider', ['google', 'github'])->name('sso.callback');
});

// For uptime monitors: 503 when page views have stopped reaching ClickHouse. /up only says the app answers.
Route::get('/health', function () {
    $ingest = Ingest::status();

    return response()->json(['ok' => $ingest['ok'], 'ingest' => $ingest], $ingest['ok'] ? 200 : 503);
})->middleware('throttle:60,1')->name('health');

// Read-only share links: opening one lets the browser view that one site's dashboard.
// The CI script (integrations/ci/perfwatch.sh), so a pipeline can fetch the copy that matches this server.
// No secrets in it, so no sign-in.
Route::get('/ci/perfwatch.sh', function () {
    $file = resource_path('ci/perfwatch.sh');
    abort_unless(is_file($file), 404);

    return response()->file($file, ['Content-Type' => 'text/x-shellscript; charset=utf-8', 'Cache-Control' => 'public, max-age=300']);
})->middleware('throttle:60,1')->name('ci.script');

Route::get('/share/{token}', [ShareController::class, 'open'])->middleware('throttle:30,1')->name('share.open');

// Opt-in public status page per site. Not under /status: that's the admin system status.
Route::get('/s/{slug}.json', [StatusPageController::class, 'json'])->where('slug', '[a-z0-9]{16,64}')->middleware('throttle:60,1')->name('statuspage.json');
Route::get('/s/{slug}', [StatusPageController::class, 'show'])->where('slug', '[a-z0-9]{16,64}')->middleware('throttle:60,1')->name('statuspage');

Route::middleware('auth')->group(function () {
    Route::post('/logout', [AuthController::class, 'logout'])->name('logout');
    Route::get('/account', [UserController::class, 'account'])->name('account');
    Route::put('/account/password', [UserController::class, 'updatePassword'])->name('account.password');
    Route::post('/account/two-factor', [AccountTwoFactorController::class, 'begin'])->middleware('throttle:10,1')->name('account.two-factor.begin');
    Route::post('/account/two-factor/confirm', [AccountTwoFactorController::class, 'confirm'])->middleware('throttle:10,1')->name('account.two-factor.confirm');
    Route::delete('/account/two-factor', [AccountTwoFactorController::class, 'disable'])->middleware('throttle:10,1')->name('account.two-factor.disable');
    Route::post('/account/two-factor/recovery-codes', [AccountTwoFactorController::class, 'recoveryCodes'])->middleware('throttle:10,1')->name('account.two-factor.codes');
    Route::post('/account/tokens', [UserController::class, 'storeToken'])->middleware('throttle:10,1')->name('account.tokens.store');
    Route::delete('/account/tokens/{token}', [UserController::class, 'destroyToken'])->whereNumber('token')->name('account.tokens.destroy');

    // Admin only: sites and users. Registered before /sites/{site} so "new" isn't read as a site id.
    Route::middleware('can:admin')->group(function () {
        Route::get('/sites/new', [SiteController::class, 'create'])->name('site.create');
        Route::post('/sites', [SiteController::class, 'store'])->name('site.store');
        Route::get('/sites/{site}/settings', [SiteController::class, 'edit'])->name('site.settings');
        Route::put('/sites/{site}', [SiteController::class, 'update'])->name('site.update');
        Route::delete('/sites/{site}', [SiteController::class, 'destroy'])->name('site.destroy');
        Route::post('/sites/{site}/templates', [SiteController::class, 'storeTemplate'])->name('template.store');
        Route::delete('/sites/{site}/templates/{template}', [SiteController::class, 'destroyTemplate'])->name('template.destroy');
        Route::post('/sites/{site}/targets', [SiteController::class, 'storeTarget'])->name('target.store');
        Route::post('/sites/{site}/accessibility/urls', [AccessibilityController::class, 'import'])->middleware('throttle:20,1')->name('a11y.import');
        Route::delete('/sites/{site}/accessibility/urls', [AccessibilityController::class, 'clearUrls'])->name('a11y.urls.clear');
        Route::put('/sites/{site}/accessibility/settings', [AccessibilityController::class, 'settings'])->name('a11y.settings');
        Route::delete('/sites/{site}/targets/{index}', [SiteController::class, 'destroyTarget'])->whereNumber('index')->name('target.destroy');
        Route::post('/sites/{site}/budgets', [SiteController::class, 'storeBudget'])->name('budget.store');
        Route::delete('/sites/{site}/budgets/{index}', [SiteController::class, 'destroyBudget'])->whereNumber('index')->name('budget.destroy');
        Route::put('/sites/{site}/staging', [LabTaskController::class, 'updateStaging'])->name('staging.update');
        Route::post('/sites/{site}/flows', [LabTaskController::class, 'storeFlow'])->name('flow.store');
        Route::put('/sites/{site}/flows/{flow}', [LabTaskController::class, 'updateFlow'])->name('flow.update');
        Route::delete('/sites/{site}/flows/{flow}', [LabTaskController::class, 'destroyFlow'])->name('flow.destroy');
        Route::post('/settings/report', [ReportController::class, 'updateBrand'])->name('settings.report');
        Route::put('/sites/{site}/report-mail', [ReportController::class, 'updateSchedule'])->name('report.schedule');
        Route::post('/sites/{site}/report-mail/send', [ReportController::class, 'sendNow'])->middleware('throttle:3,10')->name('report.send');
        Route::put('/sites/{site}/status-page', [StatusPageController::class, 'update'])->name('statuspage.update');
        Route::post('/sites/{site}/status-page/regenerate', [StatusPageController::class, 'regenerate'])->name('statuspage.regenerate');
        Route::put('/sites/{site}/alert-webhook', [SiteController::class, 'updateWebhook'])->middleware('throttle:10,1')->name('site.webhook');
        Route::post('/sites/{site}/alert-webhook/test', [SiteController::class, 'testWebhook'])->middleware('throttle:5,1')->name('site.webhook.test');
        Route::post('/sites/{site}/shares', [ShareController::class, 'store'])->name('share.store');
        Route::delete('/sites/{site}/shares/{link}', [ShareController::class, 'destroy'])->name('share.destroy');

        Route::get('/audit', [AuditController::class, 'index'])->name('audit');
        Route::get('/api-tokens', [ApiTokenController::class, 'index'])->name('api-tokens');
        Route::post('/api-tokens', [ApiTokenController::class, 'store'])->middleware('throttle:20,1')->name('api-tokens.store');
        Route::put('/api-tokens/{token}', [ApiTokenController::class, 'update'])->whereNumber('token')->name('api-tokens.update');
        Route::delete('/api-tokens/{token}', [ApiTokenController::class, 'destroy'])->whereNumber('token')->name('api-tokens.destroy');
        Route::get('/users', [UserController::class, 'index'])->name('users');
        Route::post('/users', [UserController::class, 'store'])->name('user.store');
        Route::put('/users/{user}', [UserController::class, 'update'])->name('user.update');
        Route::delete('/users/{user}', [UserController::class, 'destroy'])->name('user.destroy');
        Route::delete('/users/{user}/two-factor', [UserController::class, 'resetTwoFactor'])->name('user.two-factor.reset');

        Route::get('/settings', [SettingsController::class, 'show'])->name('settings');
        Route::put('/settings', [SettingsController::class, 'update'])->name('settings.update');
        Route::put('/settings/backup', [SettingsController::class, 'updateBackup'])->name('settings.backup');
        Route::put('/settings/security', [SettingsController::class, 'updateSecurity'])->name('settings.security');
        Route::put('/settings/lab', [SettingsController::class, 'updateLab'])->name('settings.lab');
        Route::post('/settings/backup/run', [SettingsController::class, 'runBackup'])->name('settings.backup.run');
        Route::post('/settings/page-views/trim', [SettingsController::class, 'trimPageViews'])->name('settings.pageviews.trim');
        Route::put('/settings/mail', [SettingsController::class, 'updateMail'])->name('settings.mail');
        Route::post('/settings/mail/test', [SettingsController::class, 'testMail'])->middleware('throttle:5,1')->name('settings.mail.test');
        Route::put('/settings/webhook', [SettingsController::class, 'updateWebhook'])->middleware('throttle:10,1')->name('settings.webhook');
        Route::post('/settings/webhook/test', [SettingsController::class, 'testWebhook'])->middleware('throttle:5,1')->name('settings.webhook.test');
        Route::get('/status', [StatusController::class, 'show'])->name('status');
        Route::post('/status/flush', [StatusController::class, 'flush'])->middleware('throttle:10,1')->name('status.flush');
        Route::post('/status/locks', [StatusController::class, 'clearLocks'])->middleware('throttle:10,1')->name('status.locks');
        Route::post('/status/beacon', [StatusController::class, 'testBeacon'])->middleware('throttle:5,1')->name('status.beacon');
        Route::get('/upgrade', [UpgradeController::class, 'show'])->name('upgrade');
        Route::post('/upgrade/check', [UpgradeController::class, 'check'])->middleware('throttle:5,1')->name('upgrade.check');
        Route::get('/upgrade/changelog', [UpgradeController::class, 'changelog'])->name('upgrade.changelog');
        Route::post('/settings/crux/pull', [SettingsController::class, 'pullCrux'])->name('settings.crux.pull');
    });

    // Admins and accessibility testers: results by hand, issue statuses and the evidence behind them.
    Route::middleware('can:a11y-test')->group(function () {
        Route::put('/sites/{site}/accessibility/status', [AccessibilityController::class, 'status'])->middleware('throttle:120,1')->name('a11y.status');
        Route::put('/sites/{site}/accessibility/manual', [AccessibilityController::class, 'manual'])->middleware('throttle:120,1')->name('a11y.manual');
        Route::put('/sites/{site}/accessibility/features', [AccessibilityController::class, 'features'])->middleware('throttle:30,1')->name('a11y.features');
        Route::post('/sites/{site}/accessibility/evidence', [AccessibilityController::class, 'storeEvidence'])->middleware('throttle:30,1')->name('a11y.evidence.store');
        Route::delete('/sites/{site}/accessibility/evidence/{evidence}', [AccessibilityController::class, 'destroyEvidence'])->whereNumber('evidence')->name('a11y.evidence.destroy');
    });

    // Everyone signed in.
    Route::get('/sites/{site}/accessibility/evidence/{evidence}', [AccessibilityController::class, 'evidence'])->whereNumber('evidence')->middleware('throttle:120,1')->name('a11y.evidence');
    Route::get('/sites/{site}/accessibility/statement', [AccessibilityController::class, 'statement'])->middleware('throttle:30,1')->name('a11y.statement');
    Route::get('/sites/{site}/accessibility/conformance', [AccessibilityController::class, 'conformance'])->middleware('throttle:30,1')->name('a11y.conformance');
    Route::get('/', [DashboardController::class, 'index'])->name('sites');
    Route::put('/account/digest', [UserController::class, 'updateDigest'])->name('account.digest');
    Route::get('/account/digest', [UserController::class, 'previewDigest'])->name('account.digest.preview');
    Route::put('/account/alerts', [UserController::class, 'updateAlerts'])->name('account.alerts');
    Route::post('/sites/{site}/lab', [DashboardController::class, 'runLab'])->middleware('throttle:10,1')->name('site.lab.run');
    Route::post('/sites/{site}/checks', [LabTaskController::class, 'storeCheck'])->middleware('throttle:20,1')->name('check.store');
    Route::post('/sites/{site}/experiments', [LabTaskController::class, 'storeExperiment'])->middleware('throttle:20,1')->name('experiment.store');
    Route::post('/sites/{site}/flows/{flow}/run', [LabTaskController::class, 'runFlow'])->middleware('throttle:20,1')->name('flow.run');
    Route::post('/sites/{site}/accessibility/scan', [AccessibilityController::class, 'scan'])->middleware('throttle:6,1')->name('a11y.scan');
    Route::get('/sites/{site}/accessibility/preview', [AccessibilityController::class, 'preview'])->middleware('throttle:30,1')->name('a11y.preview');
    Route::get('/sites/{site}/report', [ReportController::class, 'show'])->name('site.report');
    Route::post('/sites/{site}/report/pdf', [ReportController::class, 'requestPdf'])->middleware('throttle:10,1')->name('report.pdf');
    Route::get('/sites/{site}/report/pdf/{id}', [ReportController::class, 'pdf'])->where('id', '[a-f0-9-]{36}')->name('report.pdf.get');
    Route::post('/sites/{site}/notes', [ReleaseController::class, 'storeNote'])->name('note.store');
    Route::post('/sites/{site}/notices/{notice}/dismiss', [NoticeController::class, 'dismiss'])->name('notice.dismiss');
    Route::delete('/sites/{site}/releases/{deploy}', [ReleaseController::class, 'destroy'])->name('release.destroy');
    Route::put('/sites/{site}/releases/{deploy}/review', [ReleaseController::class, 'review'])->name('release.review');
    Route::delete('/sites/{site}/releases/{deploy}/review', [ReleaseController::class, 'reopen'])->name('release.reopen');
    Route::get('/sites/{site}/install', [DashboardController::class, 'install'])->name('site.install');
    Route::get('/sites/{site}/install/status', [DashboardController::class, 'installStatus'])->name('site.install.status');
    // Clicks & scrolling: not in the share link group below, on purpose.
    Route::get('/sites/{site}/clicks', [DashboardController::class, 'clicks'])->name('site.clicks');
    Route::post('/sites/{site}/clicks/picture', [HeatShotController::class, 'store'])->middleware('throttle:10,1')->name('heat.shot.store');
    Route::get('/sites/{site}/clicks/picture/{shot}', [HeatShotController::class, 'show'])->where('shot', '[a-f0-9-]{36}')->middleware('throttle:120,1')->name('heat.shot');
});

// Dashboards: signed-in people, or anyone holding a share link for that site (read-only).
Route::middleware('auth.share')->group(function () {
    Route::get('/sites/{site}', [DashboardController::class, 'overview'])->name('site');
    Route::get('/sites/{site}/metric/{metric}', [DashboardController::class, 'metric'])
        ->whereIn('metric', DashboardController::METRIC_PAGES)->name('site.metric');
    Route::get('/sites/{site}/pages', [DashboardController::class, 'pages'])->name('site.pages');
    Route::get('/sites/{site}/pages.csv', [ExportController::class, 'pages'])->middleware('throttle:20,1')->name('site.pages.csv');
    Route::get('/sites/{site}/lab.csv', [ExportController::class, 'lab'])->middleware('throttle:20,1')->name('site.lab.csv');
    Route::get('/sites/{site}/third-parties', [DashboardController::class, 'thirdParties'])->name('site.third');
    Route::get('/sites/{site}/lab', [DashboardController::class, 'lab'])->name('site.lab');
    Route::get('/sites/{site}/lab/runs/{run}', [DashboardController::class, 'labRun'])->where('run', '[A-Za-z0-9-]{8,64}')->name('site.lab.debug');
    Route::get('/sites/{site}/lab/runs/{run}/report', [DashboardController::class, 'labReport'])->where('run', '[A-Za-z0-9-]{8,64}')->name('site.lab.report');
    Route::get('/sites/{site}/errors', [DashboardController::class, 'errors'])->name('site.errors');
    Route::get('/sites/{site}/cache', [DashboardController::class, 'cache'])->name('site.cache');
    Route::get('/sites/{site}/custom', [DashboardController::class, 'custom'])->name('site.custom');
    Route::get('/sites/{site}/conversions', [DashboardController::class, 'conversions'])->name('site.conversions');
    Route::get('/sites/{site}/crux', [DashboardController::class, 'crux'])->name('site.crux');
    Route::get('/sites/{site}/uptime', [DashboardController::class, 'uptime'])->name('site.uptime');
    Route::get('/sites/{site}/releases', [ReleaseController::class, 'index'])->name('site.releases');
    Route::get('/sites/{site}/releases/{deploy}', [ReleaseController::class, 'show'])->name('site.release');
    Route::get('/sites/{site}/checks', [LabTaskController::class, 'checks'])->name('site.checks');
    Route::get('/sites/{site}/checks/{task}', [LabTaskController::class, 'check'])->whereUuid('task')->name('site.check');
    Route::get('/sites/{site}/experiments', [LabTaskController::class, 'experiments'])->name('site.experiments');
    Route::get('/sites/{site}/experiments/{task}', [LabTaskController::class, 'experiment'])->whereUuid('task')->name('site.experiment');
    Route::get('/sites/{site}/flows', [LabTaskController::class, 'flows'])->name('site.flows');
    Route::get('/sites/{site}/help', [HelpController::class, 'show'])->name('site.help');
    Route::get('/sites/{site}/accessibility', [AccessibilityController::class, 'show'])->name('site.a11y');
    Route::get('/sites/{site}/accessibility.csv', [AccessibilityController::class, 'csv'])->middleware('throttle:20,1')->name('site.a11y.csv');
    Route::get('/sites/{site}/accessibility/elements', [AccessibilityController::class, 'elements'])->middleware('throttle:120,1')->name('site.a11y.elements');
    Route::get('/sites/{site}/accessibility/picture', [AccessibilityController::class, 'picture'])->middleware('throttle:240,1')->name('site.a11y.picture');
    Route::get('/sites/{site}/accessibility/readout', [AccessibilityController::class, 'readout'])->middleware('throttle:120,1')->name('site.a11y.readout');
});

// The same page for PerfWatch's own accessibility scan, which isn't signed in (a11y:self-urls). Signed and short-lived.
Route::get('/self-scan/sites/{site}/clicks', [DashboardController::class, 'clicks'])->middleware(['signed:relative', 'throttle:30,1'])->name('selfscan.clicks');

// The report as print-ready HTML, for the lab worker to turn into a PDF. Signed, short-lived, relative (the worker uses the internal address).
Route::get('/report-render/{site}', [ReportController::class, 'render'])->middleware(['signed:relative', 'throttle:30,1'])->name('report.render');
