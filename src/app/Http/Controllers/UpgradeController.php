<?php

namespace App\Http\Controllers;

use App\Support\Audit;
use App\Support\InstallMethod;
use App\Support\Releases;
use Inertia\Inertia;

/** Admins only: which version this is, what's new since, and how to update. */
class UpgradeController extends Controller
{
    public function show()
    {
        return Inertia::render('Upgrade', [
            'release' => Releases::state(),
            'install' => InstallMethod::detect(),
            'urls' => [
                'check' => route('upgrade.check', [], false),
                'changelog' => route('upgrade.changelog', [], false),
            ],
        ]);
    }

    public function check()
    {
        $error = Releases::check();
        Audit::record('upgrade.check');
        if ($error) {
            return back()->withErrors(['upgrade' => $error]);
        }
        $state = Releases::state();

        return back()->with('status', match (true) {
            $state['latest'] === null => 'Checked: no releases published yet.',
            $state['available'] === true => "PerfWatch {$state['latest']} is out.",
            default => 'Checked: you’re on the latest release.',
        });
    }

    /** The changelog, loaded when it's opened rather than with every page. */
    public function changelog()
    {
        return response()->json(['html' => Releases::changelog()]);
    }
}
