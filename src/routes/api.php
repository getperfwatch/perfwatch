<?php

use App\Http\Controllers\BeaconController;
use App\Http\Controllers\CheckController;
use App\Http\Controllers\DeployController;
use App\Http\Controllers\HeatController;
use App\Http\Controllers\RumStatusController;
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
