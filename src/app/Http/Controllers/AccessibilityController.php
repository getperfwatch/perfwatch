<?php

namespace App\Http\Controllers;

use App\Http\Controllers\Concerns\SiteShell;
use App\Models\LabTask;
use App\Models\Site;
use App\Support\A11y\Readouts;
use App\Support\A11y\Registry;
use App\Models\A11yIssueStatus;
use App\Models\A11yEvidence;
use App\Models\A11yManualCheck;
use App\Models\User;
use App\Support\A11y\Conformance;
use App\Support\A11y\ManualChecks;
use App\Support\A11y\Scans;
use App\Support\A11y\Statuses;
use App\Support\A11y\UrlImport;
use App\Support\Audit;
use App\Support\ClickHouse;
use Illuminate\Http\Request;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Inertia\Inertia;
use Symfony\Component\HttpFoundation\StreamedResponse;

/**
 * Accessibility: automated WCAG checks of the site's pages, graded against
 * each WCAG version and level and the laws the site is checked against, and
 * the elements to fix. Guidance only, not legal advice.
 */
class AccessibilityController extends Controller
{
    use SiteShell;

    private function task(Request $request, Site $site): ?LabTask
    {
        // Share links see accessibility only when the site has turned that on.
        abort_unless(auth()->check() || $site->a11y_shared, 404);
        $id = (string) $request->query('scan', '');
        $q = LabTask::where('site_id', $site->id)->where('kind', 'a11y');
        if ($id !== '' && Str::isUuid($id)) {
            return (clone $q)->whereKey($id)->first() ?? abort(404);
        }

        return $q->whereIn('status', ['done', 'timed_out'])->latest()->first();
    }

    public function show(Request $request, Site $site)
    {
        abort_unless(auth()->check() || $site->a11y_shared, 404);
        [$f, , $common] = $this->setup($request, $site, 'accessibility', options: false);
        $ch = ClickHouse::make();
        $latest = Scans::latest($site);
        if ($latest?->status === 'running') {
            Scans::refresh($latest, $ch);
        }
        $running = $latest?->status === 'running' ? $latest : null;
        $task = $this->task($request, $site);
        $target = Registry::siteTarget($site);
        $admin = (bool) auth()->user()?->isAdmin();
        $tester = (bool) auth()->user()?->canTestA11y();

        $report = null;
        if ($task) {
            $in = Scans::gradeInputs($task, $ch);
            $grades = Scans::grades($site, $in);
            $issues = Scans::issues($task, $ch);
            if (! auth()->check()) {
                // Share visitors don't see who marked or is fixing what.
                foreach ($issues as &$i) {
                    $i['status'] && $i['status'] = ['by' => null, 'assignee' => null] + $i['status'];
                }
                unset($i);
            }
            $fixes = array_intersect_key(Registry::fixes(), array_flip(array_column($issues, 'rule')));
            $report = [
                'id' => $task->id, 'status' => $task->status, 'at' => $task->created_at->format('j M Y, H:i'), 'ago' => $task->created_at->diffForHumans(),
                'by' => $task->creator?->name ?? (($task->spec['trigger'] ?? '') === 'weekly' ? 'Weekly schedule' : null),
                'pages' => $in['pages'], 'types' => $in['types'], 'errors' => $in['errors'], 'unfinished' => $in['unfinished'], 'scans' => $in['scans'], 'expected' => $task->expected, 'axe' => $in['axe'],
                'grades' => $grades['wcag'], 'laws' => $grades['laws'],
                'issues' => $issues,
                'fixes' => (object) $fixes,
                // Results recorded by hand; who recorded them only for people signed in.
                // Share visitors see results, not who recorded them or the evidence.
                'manual' => (object) array_map(fn ($m) => auth()->check() ? $m : ['by' => null, 'evidence' => [], 'tools' => null] + $m, ManualChecks::forSite($site->id, $task, $ch)),
                'absent' => (object) ManualChecks::absent($site),
                'absentWhy' => (object) $in['absent'],
                'reportUrl' => route('site.a11y', [$site, 'scan' => $task->id]),
                'fixed' => Scans::fixed($task, $ch),
                'pageRows' => Scans::pageRows($task, $ch),
                'compared' => (bool) Scans::earlier($task, 1),
                'csvUrl' => route('site.a11y.csv', [$site, 'scan' => $task->id], false),
                'elementsUrl' => route('site.a11y.elements', [$site, 'scan' => $task->id], false),
                'pictureUrl' => route('site.a11y.picture', [$site, 'scan' => $task->id], false),
                'readoutUrl' => route('site.a11y.readout', [$site, 'scan' => $task->id], false),
                'readoutPages' => Readouts::pages($task, $ch),
                'excluded' => $in['excluded'],
                'releases' => Scans::releasesBetween($task),
            ];
        }

        $scans = LabTask::where('site_id', $site->id)->where('kind', 'a11y')->with('creator:id,name')->latest()->limit(20)->get()
            ->map(fn ($t) => ['id' => $t->id, 'status' => $t->status, 'at' => $t->created_at->format('j M Y, H:i'), 'pages' => $t->spec['pages'] ?? null,
                'href' => route('site.a11y', [$site, 'scan' => $t->id], false)])->values();

        return Inertia::render('Accessibility', $this->shell($f, $common) + [
            'report' => $report,
            'running' => $running ? ['id' => $running->id, 'done' => Scans::done($running, $ch), 'expected' => $running->expected,
                'ago' => $running->created_at->diffForHumans()] : null,
            'scans' => $scans,
            'history' => $task ? Scans::history($site, $target, $ch) : [],
            'target' => $target,
            'targets' => collect(Registry::targets())->map(fn ($t, $k) => ['key' => $k, 'label' => $t['label']])->values(),
            'siteLaws' => Registry::siteLaws($site),
            'allLaws' => collect(Registry::laws())->map(fn ($l) => ['id' => $l['id'], 'short' => $l['short'], 'name' => $l['name'], 'jurisdiction' => $l['jurisdiction']])->values(),
            'setup' => [
                'urls' => count($site->a11y_urls ?? []),
                'urlSample' => array_slice($site->a11y_urls ?? [], 0, 20),
                'sample' => (int) $site->a11y_sample,
                'sampleChoices' => Scans::SAMPLE_CHOICES,
                'weekly' => (bool) $site->a11y_weekly,
                'shared' => (bool) $site->a11y_shared,
                'interact' => $site->a11y_interact !== false,
                'flashes' => (bool) $site->a11y_flashes,
                'onRelease' => (bool) $site->a11y_on_release,
                'maxPages' => Scans::MAX_PAGES,
                'maxUrls' => UrlImport::MAX_URLS,
                'origin' => $site->origin,
                'githubRepo' => auth()->check() ? $site->a11y_github_repo : null,
            ],
            // People an issue can be given to: everyone who can see this site.
            'users' => $tester ? User::orderBy('name')->get(['id', 'name', 'role', 'all_sites'])->filter(fn ($u) => $u->canSee($site))
                ->map(fn ($u) => ['id' => $u->id, 'name' => $u->name])->values() : [],
            'me' => auth()->id(),
            // How to check each criterion by hand, and the features a site may not have.
            'guide' => (object) ManualChecks::guide()['criteria'],
            'features' => collect(ManualChecks::features())->map(fn ($f, $k) => ['key' => $k, 'label' => $f['label'], 'hint' => $f['hint'], 'criteria' => $f['criteria'],
                'absent' => in_array($k, $site->a11y_absent ?? [], true)])->values(),
            'evidenceLimits' => ['count' => ManualChecks::MAX_EVIDENCE, 'kb' => ManualChecks::MAX_EVIDENCE_KB],
            'manualResults' => collect(ManualChecks::RESULTS)->map(fn ($label, $key) => ['key' => $key, 'label' => $label])->values(),
            'urls' => [
                'scan' => auth()->check() ? route('a11y.scan', $site, false) : null,
                'import' => $admin ? route('a11y.import', $site, false) : null,
                'clear' => $admin ? route('a11y.urls.clear', $site, false) : null,
                'settings' => $admin ? route('a11y.settings', $site, false) : null,
                'preview' => auth()->check() ? route('a11y.preview', $site, false) : null,
                'status' => $tester ? route('a11y.status', $site, false) : null,
                'manual' => $tester ? route('a11y.manual', $site, false) : null,
                'features' => $tester ? route('a11y.features', $site, false) : null,
                'evidence' => $tester ? route('a11y.evidence.store', $site, false) : null,
                'evidenceView' => auth()->check() ? route('a11y.evidence.store', $site, false) : null,
                'statement' => auth()->check() && $task ? route('a11y.statement', $site, false) : null,
                'conformance' => auth()->check() && $task ? route('a11y.conformance', $site, false) : null,
            ],
            'statuses' => collect(Statuses::ALL)->map(fn ($label, $key) => ['key' => $key, 'label' => $label])->values(),
        ]);
    }

    /** The pages the next scan would cover, so people know before they start one. */
    public function preview(Site $site)
    {
        $pages = Scans::pages($site);

        return response()->json(['pages' => count($pages), 'types' => count(array_unique(array_column($pages, 'page_type'))),
            'bySource' => array_count_values(array_column($pages, 'source')), 'sample' => array_slice($pages, 0, 50)]);
    }

    public function scan(Request $request, Site $site)
    {
        $running = Scans::latest($site);
        if ($running && Scans::refresh($running)->status === 'running') {
            return back()->with('status', 'A scan is already running.');
        }
        $task = Scans::queue($site, $request->user());
        if (! $task) {
            throw ValidationException::withMessages(['scan' => 'There are no pages to scan yet. Import a sitemap or a list of URLs, or add lab test pages.']);
        }
        Audit::record('a11y.scan_started', $site, ['pages' => $task->spec['pages']]);
        $minutes = max(1, (int) ceil($task->expected * 8 / 60));

        return redirect()->route('site.a11y', $site)->with('status', "Scan queued: {$task->spec['pages']} pages at desktop and mobile, roughly $minutes minutes once the lab worker reaches it.");
    }

    /** Pages to scan from a sitemap URL, an uploaded file (sitemap XML, CSV or text), or pasted text. */
    public function import(Request $request, Site $site)
    {
        $data = $request->validate([
            'sitemap_url' => ['nullable', 'url:http,https', 'max:2000'],
            'file' => ['nullable', 'file', 'max:20480', 'mimes:xml,csv,txt,gz', 'mimetypes:text/xml,application/xml,text/csv,text/plain,application/csv,application/gzip,application/x-gzip,application/octet-stream'],
            'text' => ['nullable', 'string', 'max:2000000'],
            'mode' => ['required', Rule::in(['replace', 'add'])],
        ]);
        $notes = [];
        if (! empty($data['sitemap_url'])) {
            $got = UrlImport::fetchSitemap($site, $data['sitemap_url']);
            $urls = $got['urls'];
            $notes = $got['errors'];
            $from = 'sitemap';
        } elseif ($request->hasFile('file')) {
            $urls = UrlImport::parse((string) file_get_contents($request->file('file')->getRealPath()));
            $from = 'file';
        } elseif (trim((string) ($data['text'] ?? '')) !== '') {
            $urls = UrlImport::parse((string) $data['text']);
            $from = 'text';
        } else {
            throw ValidationException::withMessages(['text' => 'Give a sitemap address, a file, or a list of URLs.']);
        }
        $clean = UrlImport::clean($site, $data['mode'] === 'add' ? [...($site->a11y_urls ?? []), ...$urls] : $urls);
        if (! $clean['urls'] && $urls) {
            throw ValidationException::withMessages(['text' => "None of those URLs are on {$site->origin} or a staging host, so none were kept."]);
        }
        $site->forceFill(['a11y_urls' => $clean['urls']])->save();
        Audit::record('a11y.urls_imported', $site, ['from' => $from, 'mode' => $data['mode'], 'kept' => count($clean['urls']), 'dropped' => $clean['dropped']]);
        $msg = (count($clean['urls']) === 1 ? '1 imported page' : count($clean['urls']).' imported pages').' to scan.'.($clean['dropped'] ? " {$clean['dropped']} skipped (another host, not a web address, or over the limit)." : '');

        return back()->with('status', trim($msg.' '.implode(' ', array_slice($notes, 0, 3))));
    }

    public function clearUrls(Site $site)
    {
        $n = count($site->a11y_urls ?? []);
        $site->forceFill(['a11y_urls' => null])->save();
        Audit::record('a11y.urls_cleared', $site, ['removed' => $n]);

        return back()->with('status', 'Imported pages removed.');
    }

    public function settings(Request $request, Site $site)
    {
        // A pasted repository address works too: https://github.com/acme/shop(.git) is acme/shop.
        $request->merge(['github_repo' => preg_replace('#^(https?://)?(www\.)?github\.com/|\.git$|/+$#i', '', trim((string) $request->input('github_repo', ''))) ?: null]);
        $data = $request->validate([
            'target' => ['required', Rule::in(array_keys(Registry::targets()))],
            'laws' => ['array'],
            'laws.*' => [Rule::in(array_column(Registry::laws(), 'id'))],
            'sample' => ['required', 'integer', Rule::in(Scans::SAMPLE_CHOICES)],
            'weekly' => ['boolean'],
            'shared' => ['boolean'],
            'interact' => ['boolean'],
            'flashes' => ['boolean'],
            'on_release' => ['boolean'],
            'github_repo' => ['nullable', 'string', 'max:140', 'regex:#^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$#'],
        ], ['github_repo.regex' => 'Give the repository as owner/name, e.g. acme/shop.']);
        $repo = $data['github_repo'] ?? null;
        $before = ['target' => Registry::siteTarget($site), 'laws' => Registry::siteLaws($site), 'sample' => (int) $site->a11y_sample, 'weekly' => (bool) $site->a11y_weekly, 'shared' => (bool) $site->a11y_shared, 'interact' => $site->a11y_interact !== false, 'flashes' => (bool) $site->a11y_flashes, 'on_release' => (bool) $site->a11y_on_release, 'github_repo' => $site->a11y_github_repo];
        $after = ['target' => $data['target'], 'laws' => array_values(array_unique($data['laws'] ?? [])), 'sample' => (int) $data['sample'], 'weekly' => (bool) ($data['weekly'] ?? false), 'shared' => (bool) ($data['shared'] ?? false), 'interact' => (bool) ($data['interact'] ?? true), 'flashes' => (bool) ($data['flashes'] ?? false), 'on_release' => (bool) ($data['on_release'] ?? false), 'github_repo' => $repo];
        $site->forceFill(['a11y_target' => $after['target'], 'a11y_laws' => $after['laws'] ?: null, 'a11y_sample' => $after['sample'], 'a11y_weekly' => $after['weekly'], 'a11y_shared' => $after['shared'], 'a11y_interact' => $after['interact'], 'a11y_flashes' => $after['flashes'], 'a11y_on_release' => $after['on_release'], 'a11y_github_repo' => $after['github_repo']])->save();
        $changes = array_filter($after, fn ($v, $k) => $before[$k] !== $v, ARRAY_FILTER_USE_BOTH);
        $changes && Audit::record('a11y.settings', $site, $changes);

        return back()->with('status', 'Accessibility settings saved.');
    }

    /**
     * Mark an issue: being fixed, not a real problem (left out of the grade
     * and the release check), or accepted for now (graded, doesn't stop a
     * release). An empty status clears it.
     */
    public function status(Request $request, Site $site)
    {
        $data = $request->validate([
            'key' => ['required', 'string', 'regex:/^[a-f0-9]{16,64}$/'],
            'status' => ['nullable', Rule::in(array_keys(Statuses::ALL))],
            'note' => ['nullable', 'string', 'max:1000'],
            'rule' => ['nullable', 'string', 'max:100'],
            'assigned_to' => ['nullable', 'integer', Rule::exists('users', 'id')],
        ]);
        $assignee = ! empty($data['assigned_to']) ? User::find($data['assigned_to']) : null;
        if ($assignee && ! $assignee->canSee($site)) {
            throw ValidationException::withMessages(['assigned_to' => "{$assignee->name} can’t see this site."]);
        }
        // Giving an issue to someone with no status means they're fixing it.
        $status = ($data['status'] ?? null) ?: ($assignee ? 'in_progress' : null);
        $existing = A11yIssueStatus::where('site_id', $site->id)->where('issue_key', $data['key'])->first();
        if (! $status) {
            $existing?->delete();
        } else {
            A11yIssueStatus::updateOrCreate(['site_id' => $site->id, 'issue_key' => $data['key']],
                ['status' => $status, 'note' => $data['note'] ?? null, 'rule' => $data['rule'] ?? $existing?->rule, 'user_id' => $request->user()->id, 'assigned_to' => $assignee?->id]);
        }
        Audit::record('a11y.issue_status', $site, ['issue' => $data['key'], 'rule' => $data['rule'] ?? $existing?->rule,
            'from' => $existing?->status, 'to' => $status, 'assigned_from' => $existing?->assigned_to, 'assigned_to' => $assignee?->id]);

        return back()->with('status', ! $status ? 'Issue status cleared.' : 'Issue marked “'.Statuses::ALL[$status].'”'.($assignee ? " and given to {$assignee->name}." : '.'));
    }

    /**
     * Record a person's result for a criterion automated checks can't decide:
     * passes, fails (with how serious) or not on these pages. It counts for the
     * scan being looked at and later ones, for a year. An empty result clears it.
     */
    public function manual(Request $request, Site $site)
    {
        $data = $request->validate([
            'criterion' => ['required', 'string', Rule::in(array_keys(Registry::criteria()))],
            'result' => ['nullable', Rule::in(array_keys(ManualChecks::RESULTS))],
            'impact' => ['nullable', 'required_if:result,fail', Rule::in(array_keys(\App\Support\A11y\Grade::IMPACT))],
            'note' => ['nullable', 'string', 'max:1000'],
            'scan' => ['nullable', 'uuid'],
            'pages' => ['nullable', 'array', 'max:20'],
            'pages.*' => ['string', 'max:2000', 'url:http,https'],
            'tools' => ['nullable', 'string', 'max:200'],
            'mark_reviewed' => ['boolean'],
        ], ['impact.required_if' => 'Say how serious the failure is.', 'pages.*.url' => 'Give each page as a full web address.']);
        $scan = ! empty($data['scan']) ? LabTask::where('site_id', $site->id)->where('kind', 'a11y')->whereKey($data['scan'])->first() : null;
        $existing = A11yManualCheck::where('site_id', $site->id)->where('criterion', $data['criterion'])->first();
        if (empty($data['result'])) {
            $existing?->delete();
        } else {
            A11yManualCheck::updateOrCreate(['site_id' => $site->id, 'criterion' => $data['criterion']], [
                'result' => $data['result'], 'impact' => $data['result'] === 'fail' ? $data['impact'] : null, 'note' => $data['note'] ?? null,
                'user_id' => $request->user()->id, 'applies_from' => $scan?->created_at ?? now(), 'task_id' => $scan?->id,
                'pages' => array_values(array_unique($data['pages'] ?? [])) ?: null, 'tools' => $data['tools'] ?? null,
            ]);
        }
        // A pass can also settle the elements the scan flagged to check on this criterion.
        $reviewed = 0;
        if (($data['result'] ?? null) === 'pass' && ! empty($data['mark_reviewed']) && $scan) {
            $keys = Scans::reviewKeys($scan, ClickHouse::make(), $data['criterion']);
            $taken = A11yIssueStatus::where('site_id', $site->id)->whereIn('issue_key', $keys)->pluck('issue_key')->all();
            foreach (array_diff($keys, $taken) as $key) {
                A11yIssueStatus::create(['site_id' => $site->id, 'issue_key' => $key, 'status' => 'checked', 'note' => "Checked by hand with {$data['criterion']}.", 'user_id' => $request->user()->id]);
                $reviewed++;
            }
        }
        Audit::record('a11y.manual_check', $site, ['criterion' => $data['criterion'], 'from' => $existing?->result, 'to' => $data['result'] ?? null,
            'pages' => count($data['pages'] ?? []), 'reviewed' => $reviewed]);
        $name = Registry::criteria()[$data['criterion']]['name'];

        return back()->with('status', empty($data['result']) ? "Check by hand cleared for {$data['criterion']} $name."
            : "{$data['criterion']} $name recorded as “".ManualChecks::RESULTS[$data['result']].'” by hand. It counts for a year.'
                .($reviewed ? ' '.($reviewed === 1 ? '1 flagged element' : "$reviewed flagged elements").' marked “Checked: passes”.' : '')
                .($data['result'] === 'fail' ? ' It’s in the issues list to give to someone.' : ''));
    }

    /** Features the site doesn't have (video, time limits…): their criteria count as not on these pages. */
    public function features(Request $request, Site $site)
    {
        $data = $request->validate(['absent' => ['array'], 'absent.*' => [Rule::in(array_keys(ManualChecks::features()))]]);
        $before = $site->a11y_absent ?? [];
        $after = array_values(array_unique($data['absent'] ?? []));
        $site->forceFill(['a11y_absent' => $after ?: null])->save();
        if ($before != $after) {
            Audit::record('a11y.features', $site, ['added' => array_values(array_diff($after, $before)), 'removed' => array_values(array_diff($before, $after))]);
        }

        return back()->with('status', $after ? 'Saved. Criteria for what the site doesn’t have count as not on these pages.' : 'Saved.');
    }

    /** A screenshot backing up a result recorded by hand. */
    public function storeEvidence(Request $request, Site $site)
    {
        $data = $request->validate([
            'criterion' => ['required', 'string', Rule::in(array_keys(Registry::criteria()))],
            'file' => ['required', 'file', 'max:'.ManualChecks::MAX_EVIDENCE_KB, 'mimes:png,jpg,jpeg,webp', 'mimetypes:image/png,image/jpeg,image/webp'],
        ], ['file.max' => 'Screenshots can be up to '.(ManualChecks::MAX_EVIDENCE_KB / 1024).' MB.']);
        $check = A11yManualCheck::where('site_id', $site->id)->where('criterion', $data['criterion'])->first();
        if (! $check) {
            throw ValidationException::withMessages(['file' => 'Record a result first, then add screenshots to it.']);
        }
        if ($check->evidence()->count() >= ManualChecks::MAX_EVIDENCE) {
            throw ValidationException::withMessages(['file' => 'A result can have up to '.ManualChecks::MAX_EVIDENCE.' screenshots. Remove one first.']);
        }
        $file = $request->file('file');
        $bytes = (string) file_get_contents($file->getRealPath());
        // Trust the bytes, not the name: only real PNG, JPEG or WebP images.
        $mime = match (true) {
            str_starts_with($bytes, "\x89PNG\r\n\x1a\n") => 'image/png',
            str_starts_with($bytes, "\xFF\xD8\xFF") => 'image/jpeg',
            substr($bytes, 0, 4) === 'RIFF' && substr($bytes, 8, 4) === 'WEBP' => 'image/webp',
            default => null,
        };
        if (! $mime) {
            throw ValidationException::withMessages(['file' => 'That isn’t a PNG, JPEG or WebP image.']);
        }
        $check->evidence()->create(['name' => mb_substr($file->getClientOriginalName() ?: 'screenshot', 0, 200), 'mime' => $mime, 'bytes' => strlen($bytes),
            'data' => base64_encode($bytes), 'user_id' => $request->user()->id]);
        Audit::record('a11y.evidence_added', $site, ['criterion' => $data['criterion'], 'bytes' => strlen($bytes)]);

        return back()->with('status', "Screenshot added to {$data['criterion']}.");
    }

    public function destroyEvidence(Site $site, int $evidence)
    {
        $e = $this->evidenceFor($site, $evidence);
        $criterion = $e->check->criterion;
        $e->delete();
        Audit::record('a11y.evidence_removed', $site, ['criterion' => $criterion]);

        return back()->with('status', "Screenshot removed from $criterion.");
    }

    /** One screenshot, for signed-in people only. */
    public function evidence(Site $site, int $evidence)
    {
        $e = $this->evidenceFor($site, $evidence);
        $e->makeVisible('data');

        return response(base64_decode($e->data), 200, [
            'Content-Type' => $e->mime, 'Cache-Control' => 'private, max-age=86400', 'X-Content-Type-Options' => 'nosniff',
            'Content-Security-Policy' => "default-src 'none'", 'Content-Disposition' => 'inline; filename="'.(preg_replace('/[^A-Za-z0-9._ -]+/', '', $e->name) ?: 'screenshot').'"',
        ]);
    }

    private function evidenceFor(Site $site, int $id): A11yEvidence
    {
        return A11yEvidence::whereKey($id)->whereHas('check', fn ($q) => $q->where('site_id', $site->id))->with('check')->firstOrFail();
    }

    /**
     * A draft accessibility statement from the latest scan (or the one asked
     * for) and the results checked by hand: to read, or to download as
     * Markdown or HTML and finish off.
     */
    public function statement(Request $request, Site $site)
    {
        $task = $this->task($request, $site) ?? abort(404);
        $d = Conformance::build($site, $task, ClickHouse::make(), (string) $request->query('target', ''));
        $md = Conformance::statement($d);
        $name = Str::slug($site->name).'-accessibility-statement-'.now()->format('Y-m-d');
        Audit::record('a11y.statement', $site, ['scan' => $task->id, 'format' => $request->query('format', 'html')]);
        if ($request->query('format') === 'md') {
            return response($md, 200, ['Content-Type' => 'text/markdown; charset=utf-8', 'Content-Disposition' => "attachment; filename=\"$name.md\"", 'X-Content-Type-Options' => 'nosniff']);
        }
        $html = view('perf.a11y-doc', ['title' => "Accessibility statement for {$site->name}", 'd' => $d, 'kind' => 'statement',
            'body' => Str::markdown($md, ['html_input' => 'escape', 'allow_unsafe_links' => false]), 'download' => $request->boolean('download')])->render();

        return response($html, 200, ['Content-Type' => 'text/html; charset=utf-8', 'X-Content-Type-Options' => 'nosniff']
            + ($request->boolean('download') ? ['Content-Disposition' => "attachment; filename=\"$name.html\""] : []));
    }

    /** A conformance report: each WCAG criterion at the target, how far the site supports it, and why. HTML or CSV. */
    public function conformance(Request $request, Site $site)
    {
        $task = $this->task($request, $site) ?? abort(404);
        $d = Conformance::build($site, $task, ClickHouse::make(), (string) $request->query('target', ''));
        $name = Str::slug($site->name).'-conformance-report-'.now()->format('Y-m-d');
        Audit::record('a11y.conformance', $site, ['scan' => $task->id, 'format' => $request->query('format', 'html')]);
        if ($request->query('format') === 'csv') {
            return ExportController::csv("$name.csv", ['Criterion', 'Name', 'Level', 'Conformance', 'Remarks'],
                array_map(fn ($r) => [$r['id'], $r['name'], $r['level'], $r['label'], $r['remarks']], $d['rows']));
        }
        $html = view('perf.a11y-doc', ['title' => "Accessibility conformance report: {$site->name}", 'd' => $d, 'kind' => 'conformance', 'body' => null,
            'download' => $request->boolean('download')])->render();

        return response($html, 200, ['Content-Type' => 'text/html; charset=utf-8', 'X-Content-Type-Options' => 'nosniff']
            + ($request->boolean('download') ? ['Content-Disposition' => "attachment; filename=\"$name.html\""] : []));
    }

    /** A picture of one issue's failing element, outlined. */
    public function picture(Request $request, Site $site)
    {
        $task = $this->task($request, $site) ?? abort(404);
        $key = (string) $request->query('key', '');
        abort_unless(preg_match('/^[a-f0-9]{16,64}$/', $key), 422);
        $shot = Scans::shot($task, ClickHouse::make(), $key) ?? abort(404);

        return response(base64_decode(substr($shot['image'], strlen('data:image/jpeg;base64,'))), 200, [
            'Content-Type' => 'image/jpeg', 'Cache-Control' => 'private, max-age=86400', 'X-Content-Type-Options' => 'nosniff',
        ]);
    }

    /** What a screen reader would say on one scanned page, with a summary; or as plain text to download. */
    public function readout(Request $request, Site $site)
    {
        $task = $this->task($request, $site) ?? abort(404);
        $data = $request->validate(['url' => 'required|string|max:2000', 'device' => ['required', Rule::in(['desktop', 'mobile'])], 'format' => 'nullable|in:json,txt']);
        $lines = Readouts::lines($task, ClickHouse::make(), $data['url'], $data['device']) ?? abort(404);

        if (($data['format'] ?? 'json') === 'txt') {
            $name = 'screen-reader-'.Str::slug(parse_url($data['url'], PHP_URL_HOST).' '.(parse_url($data['url'], PHP_URL_PATH) ?: '')).'-'.$data['device'].'.txt';
            $head = "What a screen reader would say on {$data['url']} ({$data['device']}), scanned {$task->created_at->format('j M Y')}.\n"
                ."From Guidepup's Virtual Screen Reader: a close guide, not a recording of VoiceOver, NVDA or JAWS.\n\n";

            return response($head.implode("\n", $lines)."\n", 200, [
                'Content-Type' => 'text/plain; charset=utf-8', 'Content-Disposition' => 'attachment; filename="'.$name.'"', 'X-Content-Type-Options' => 'nosniff',
            ]);
        }

        return response()->json(['lines' => $lines, 'summary' => Readouts::summarise($lines)]);
    }

    /** Every element of one issue, for expanding a row in the list. */
    public function elements(Request $request, Site $site)
    {
        $task = $this->task($request, $site) ?? abort(404);
        $fp = (string) $request->query('fingerprint', '');
        abort_unless(preg_match('/^[a-f0-9]{16,64}$/', $fp), 422);

        return response()->json(['elements' => Scans::elements($task, ClickHouse::make(), $fp, 500)]);
    }

    /** The elements to fix, one row per element, for a spreadsheet or a ticket tracker. */
    public function csv(Request $request, Site $site): StreamedResponse
    {
        $task = $this->task($request, $site) ?? abort(404);
        $ch = ClickHouse::make();
        $issues = collect(Scans::issues($task, $ch))->keyBy('fingerprint');
        $lawsBy = Registry::lawsByCriterion(Registry::siteLaws($site), now()->toDateString());
        $lines = array_map(fn ($r) => [
            $r['kind'] === 'fail' ? 'Fails' : 'Needs a check', $r['impact'], $r['help'], implode(' ', $r['criteria']),
            implode(', ', array_unique(array_merge(...array_map(fn ($c) => $lawsBy[$c] ?? [], $r['criteria'] ?: [''])))),
            $r['url'], $r['page_type'], $r['device'], $r['selector'], $r['html'], $r['summary'], $r['rule'], $r['help_url'],
            $issues[$r['fingerprint']]['change'] ?? '', $r['fingerprint'],
        ], Scans::elements($task, $ch, null, 50000));
        // Failures found by hand, first: they have no element, but the pages checked.
        $hand = array_map(fn ($i) => ['Fails (found by hand)', $i['impact'], $i['help'], implode(' ', $i['criteria']),
            implode(', ', $lawsBy[$i['criteria'][0]] ?? []), implode(' ', $i['byHand']['pages']), '', '', '', '', $i['summary'], ManualChecks::RULE, $i['help_url'], '', $i['fingerprint']],
            array_filter($issues->all(), fn ($i) => $i['byHand'] ?? null));
        $lines = [...array_values($hand), ...$lines];

        return ExportController::csv(Str::slug($site->name).'-accessibility-'.$task->created_at->format('Y-m-d').'.csv',
            ['Result', 'Impact', 'Issue', 'WCAG criteria', 'Laws', 'URL', 'Page type', 'Viewport', 'Element (CSS selector)', 'HTML', 'What to fix', 'Rule', 'How to fix', 'Since last scan', 'Issue id'],
            $lines);
    }
}
