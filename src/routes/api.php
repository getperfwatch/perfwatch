<?php

use App\Http\Controllers\Api\V1Controller;
use App\Http\Controllers\BeaconController;
use App\Http\Controllers\CheckController;
use App\Http\Controllers\DeployController;
use App\Http\Controllers\HeatController;
use App\Http\Controllers\RumStatusController;
use App\Http\Middleware\ApiAccess;
use Illuminate\Support\Facades\Route;

// Page-view beacons from rum.js (sent as text/plain to skip CORS preflight).
Route::post('/beacon', BeaconController::class);
Route::options('/beacon', fn () => response('', 204)->withHeaders(BeaconController::CORS));

// Clicks and scroll depth from heat.js, for sites with heatmaps on.
Route::post('/heat', HeatController::class);
Route::options('/heat', fn () => response('', 204)->withHeaders(BeaconController::CORS));

// Whether page views are arriving, by public key, for plugins' settings pages (see the controller).
Route::get('/rum-status', RumStatusController::class)->middleware('throttle:60,1');

// Release markers from CI: POST /api/deploys with "Authorization: Bearer <deploy token>".
Route::post('/deploys', DeployController::class)->middleware('throttle:60,1');

// Staging checks from CI, with the same token: test a release on staging before it goes live.
Route::middleware('throttle:60,1')->group(function () {
    Route::post('/checks', [CheckController::class, 'store']);
    Route::get('/checks/{id}', [CheckController::class, 'show'])->whereUuid('id')->name('api.check');
    Route::delete('/checks/{id}', [CheckController::class, 'destroy'])->whereUuid('id');
});

// The data API for other systems: read-only, with an integration token (see ApiAccess). Described in
// resources/api/v1.json and docs/api.md; ApiV1Test fails for a route that's missing from either.
// Within v1, only add fields and routes. Anything that would break a caller needs a v2.
Route::prefix('v1')->middleware(ApiAccess::class)->name('api.v1.')->group(function () {
    Route::get('/', [V1Controller::class, 'index'])->name('index');
    Route::get('/openapi.json', [V1Controller::class, 'openapi'])->name('openapi');
    Route::get('/sites', [V1Controller::class, 'sites'])->name('sites');
    Route::prefix('/sites/{site}')->where(['site' => '[1-9][0-9]{0,8}'])->group(function () {
        Route::get('/', [V1Controller::class, 'site'])->name('site');
        Route::get('/metrics/{metric}', [V1Controller::class, 'metricDetail'])->whereIn('metric', \App\Support\Metrics::METRICS)->name('metric');
        Route::get('/lab', [V1Controller::class, 'lab'])->name('lab');
        Route::get('/crux', [V1Controller::class, 'crux'])->name('crux');
        Route::get('/uptime', [V1Controller::class, 'uptime'])->name('uptime');
        Route::get('/accessibility', [V1Controller::class, 'accessibility'])->name('accessibility');
        Route::get('/releases', [V1Controller::class, 'releases'])->name('releases');
        Route::get('/notices', [V1Controller::class, 'notices'])->name('notices');
        Route::get('/conversions', [V1Controller::class, 'conversions'])->name('conversions');
        Route::get('/reports', [V1Controller::class, 'reports'])->name('reports');
        Route::get('/reports/{month}', [V1Controller::class, 'report'])->where('month', '[0-9]{4}-[0-9]{2}')->name('report');
    });
});
