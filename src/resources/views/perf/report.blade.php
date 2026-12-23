@php
    use App\Support\Fmt;
    use App\Support\ReportCharts as C;
    $b = $r['brand'];
    $accent = preg_match('/^#[0-9a-f]{6}$/i', $b['accent'] ?? '') ? $b['accent'] : '#2563eb';
    $agency = trim($b['agency'] ?? '') ?: \App\Support\Brand::name();
    $ratingWord = ['good' => 'Good', 'ni' => 'Needs improvement', 'poor' => 'Poor', 'none' => 'No data'];
    // Ticks and crosses are drawn, not typed: the lab worker that prints the PDF has no font with them.
    $mark = fn (string $kind) => '<svg class="mark" viewBox="0 0 16 16" aria-hidden="true"><path d="'.($kind === 'tick' ? 'M3 8.5l3.4 3.4L13 4.6' : 'M4 4l8 8M12 4l-8 8').'"/></svg>';
    // The verdict in the report's own words, with its color and mark.
    $a = $r['assessment'];
    $lean = $a['leaning'] ?? $a['result'];
    $verdict = [
        'text' => \App\Support\Report::verdict($a),
        'color' => ['good' => C::GOOD, 'poor' => C::POOR, 'none' => C::MUTED][$lean],
        'mark' => ['good' => $mark('tick'), 'poor' => $mark('cross'), 'none' => '–'][$lean],
    ];
    $onMobile = $r['assessment']['device'] === 'mobile';
    $day = fn ($d) => \Illuminate\Support\Carbon::parse($d)->format('j M Y');
    // $short drops "vs last month" for tight cards, which say it on a line of their own.
    $chg = function ($c, $lowerBetter = true, $short = false) {
        $vs = $short ? '' : ' vs last month';
        if ($c === null) return '<span class="chg flat">no comparison</span>';
        $better = $lowerBetter ? $c < 0 : $c > 0;
        if (abs($c) < 2) return '<span class="chg flat">±'.number_format(abs($c), 0).'%'.$vs.'</span>';
        return '<span class="chg '.($better ? 'up' : 'down').'">'.($c < 0 ? '▼ ' : '▲ ').number_format(abs($c), 0).'%'.$vs.'</span>';
    };
    // Pack lab cards onto pages by estimated height (mm), so budgets or a long legend never push one into the footer.
    $labHeight = function ($l) {
        $content = 42 + ($l['types'] ? 20 : 0) + ($l['frames'] ? 27 : 0) + ($l['budgets'] ? 3 + 5.5 * (int) ceil(count($l['budgets']) / 3) : 0);
        $shot = $l['screenshot'] ? ($l['device'] === 'desktop' ? 30 : 86) : 20;
        return max($content, $shot) + 9 + 4;
    };
    $labPages = [];
    $room = 0;
    foreach ($r['lab'] as $l) {
        $h = $labHeight($l);
        if (! $labPages || $h > $room || count(end($labPages)) >= 2) {
            $labPages[] = [];
            $room = count($labPages) === 1 ? 205 : 242; // free height under the heading (first page) or page header
        }
        $labPages[array_key_last($labPages)][] = $l;
        $room -= $h;
    }
    $hasRum = ($r['summary']['views'] ?? 0) > 0;
    $sections = ['cover', 'summary'];
    if ($hasRum) { $sections[] = 'trends'; $sections[] = 'pages'; }
    foreach ($labPages as $i => $_) $sections[] = 'lab'.$i;
    $sections[] = 'more';
    if ($r['a11y'] ?? null) $sections[] = 'a11y';
    if ($r['clicks'] ?? null) $sections[] = 'clicks';
    $sections[] = 'fixes';
    $gradeTone = fn ($g) => match ($g) { 'A', 'B' => 'good', 'C', 'D' => 'ni', 'F' => 'poor', default => 'none' };
    $total = count($sections);
    $pageNo = fn ($key) => array_search($key, $sections, true) + 1;
    $font = base64_encode(file_get_contents(resource_path('fonts/inter-latin-wght.woff2')));
@endphp
<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{{ $r['site']['name'] }} performance report, {{ $r['monthLabel'] }}</title>
<style>
@font-face { font-family: "Inter"; src: url(data:font/woff2;base64,{{ $font }}) format("woff2"); font-weight: 100 900; font-display: block; }
@page { size: A4; margin: 0; }
:root { --accent: {{ $accent }}; --ink: #1d1d1f; --ink2: #424245; --muted: #86868b; --line: #e8e8ed; --soft: #f5f5f7; --good: {{ C::GOOD }}; --ni: {{ C::NI }}; --poor: {{ C::POOR }}; }
* { box-sizing: border-box; margin: 0; padding: 0; }
html, body { background: #fff; }
body { font-family: "Inter", system-ui, sans-serif; color: var(--ink); font-size: 9.5pt; line-height: 1.45; -webkit-print-color-adjust: exact; print-color-adjust: exact; font-feature-settings: "cv11", "ss01"; }
.page { width: 210mm; height: 297mm; padding: 18mm 16mm 20mm; position: relative; overflow: hidden; page-break-after: always; break-after: page; }
.page:last-child { page-break-after: auto; }
@media screen { body { background: #e5e5ea; } .page { margin: 10mm auto; box-shadow: 0 4px 30px rgba(0,0,0,.12); background: #fff; } }
.tnum { font-variant-numeric: tabular-nums; }
h1 { font-size: 30pt; line-height: 1.05; letter-spacing: -0.03em; font-weight: 750; }
h2 { font-size: 17pt; letter-spacing: -0.02em; font-weight: 700; margin-bottom: 1.5mm; }
h3 { font-size: 10.5pt; font-weight: 650; margin-bottom: 2mm; }
.lede { color: var(--ink2); font-size: 10pt; max-width: 150mm; margin-bottom: 7mm; }
.eyebrow { text-transform: uppercase; letter-spacing: .12em; font-size: 7.5pt; font-weight: 650; color: var(--accent); margin-bottom: 2mm; }
.muted { color: var(--muted); }
.small { font-size: 8pt; }
.foot { position: absolute; left: 16mm; right: 16mm; bottom: 9mm; display: flex; justify-content: space-between; font-size: 7.5pt; color: var(--muted); border-top: 0.5pt solid var(--line); padding-top: 3mm; }
.foot b { color: var(--ink2); font-weight: 600; }
.head { display: flex; justify-content: space-between; align-items: center; margin-bottom: 9mm; }
.head .logo img { max-height: 9mm; max-width: 45mm; }
.head .agency { font-weight: 700; font-size: 10pt; letter-spacing: -0.01em; }
.head .what { font-size: 7.5pt; color: var(--muted); text-align: right; }
.grid { display: grid; gap: 4mm; }
.g2 { grid-template-columns: 1fr 1fr; } .g3 { grid-template-columns: repeat(3, 1fr); } .g5 { grid-template-columns: repeat(5, minmax(0, 1fr)); }
.card { border: 0.6pt solid var(--line); border-radius: 3mm; padding: 4.5mm; background: #fff; }
.card.soft { background: var(--soft); border-color: transparent; }
.pill { display: inline-flex; align-items: center; gap: 1.2mm; font-size: 7.5pt; font-weight: 600; padding: .6mm 2.2mm; border-radius: 10mm; white-space: nowrap; }
.pill.good { background: color-mix(in srgb, var(--good) 12%, white); color: var(--good); }
.pill.ni { background: color-mix(in srgb, var(--ni) 14%, white); color: var(--ni); }
.pill.poor { background: color-mix(in srgb, var(--poor) 12%, white); color: var(--poor); }
.pill.none { background: var(--soft); color: var(--muted); }
.dot { width: 2mm; height: 2mm; border-radius: 50%; display: inline-block; }
.good-t { color: var(--good); } .ni-t { color: var(--ni); } .poor-t { color: var(--poor); }
.chg { font-size: 7.5pt; font-weight: 600; } .chg.up { color: var(--good); } .chg.down { color: var(--poor); } .chg.flat { color: var(--muted); font-weight: 500; }
.metric .label { font-size: 7.5pt; color: var(--muted); font-weight: 600; letter-spacing: .02em; }
.metric .v { white-space: nowrap; font-size: 17pt; font-weight: 700; letter-spacing: -0.02em; margin: 1mm 0 1.2mm; }
.metric .bar { margin: 2mm 0 1.5mm; }
.g5 { gap: 3mm; }
.cwvrow { display: flex; justify-content: space-between; align-items: center; gap: 3mm; padding: 1.8mm 0; border-top: 0.5pt solid var(--line); font-size: 8.5pt; }
.cwvrow > span:first-child { min-width: 0; }
.cwvrow .pill { flex: none; }
.g5 .metric { padding: 4mm 3.2mm; min-width: 0; }
.metric .pill { font-size: 6.2pt; padding: .5mm 1.3mm; letter-spacing: -0.01em; max-width: 100%; }
.metric .vs { font-size: 6.5pt; color: var(--muted); margin-top: .3mm; }
table { width: 100%; border-collapse: collapse; }
th { text-align: left; font-size: 7pt; text-transform: uppercase; letter-spacing: .06em; color: var(--muted); font-weight: 600; padding: 0 2mm 2mm; border-bottom: 0.6pt solid var(--line); }
td { padding: 2.2mm 2mm; border-bottom: 0.5pt solid var(--line); vertical-align: middle; }
tr:last-child td { border-bottom: none; }
th.r, td.r { text-align: right; }
.path { font-family: ui-monospace, "SF Mono", Menlo, monospace; font-size: 8pt; max-width: 70mm; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.nochart { height: 30mm; display: flex; align-items: center; justify-content: center; color: var(--muted); background: var(--soft); border-radius: 2mm; font-size: 8pt; }
.legend { display: flex; gap: 4mm; font-size: 7.5pt; color: var(--muted); align-items: center; }
.legend span { display: inline-flex; align-items: center; gap: 1.2mm; }

/* Cover */
.cover { padding: 0; color: #fff; background: #0b0b0f; }
.cover .bg { position: absolute; inset: 0; background: radial-gradient(120% 80% at 100% 0%, color-mix(in srgb, var(--accent) 70%, transparent) 0%, transparent 55%), radial-gradient(90% 70% at 0% 100%, color-mix(in srgb, var(--accent) 35%, transparent) 0%, transparent 60%), #0b0b0f; }
.cover .inner { position: relative; height: 100%; padding: 20mm 18mm; display: flex; flex-direction: column; }
.cover .brand { display: flex; align-items: center; gap: 3mm; font-weight: 700; font-size: 11pt; }
.cover .brand img { max-height: 11mm; max-width: 55mm; background: #fff; padding: 1.5mm 2.5mm; border-radius: 1.5mm; }
.cover .title { margin-top: 42mm; }
.cover .kicker { text-transform: uppercase; letter-spacing: .2em; font-size: 8pt; font-weight: 600; color: rgba(255,255,255,.7); margin-bottom: 5mm; }
.cover h1 { font-size: 40pt; }
.cover .sub { margin-top: 4mm; font-size: 13pt; color: rgba(255,255,255,.75); }
.cover .shot { position: absolute; right: 18mm; top: 110mm; width: 52mm; max-height: 106mm; border-radius: 6mm; overflow: hidden; border: 2mm solid #1c1c22; background: #1c1c22; }
.cover .shot img { width: 100%; display: block; border-radius: 4mm; }
.cover .verdict { margin-top: auto; display: flex; flex-wrap: wrap; gap: 6mm 9mm; align-items: flex-end; max-width: 112mm; }
.cover .assess + .assess { margin-top: -3.5mm; }
.cover .big { font-size: 9pt; color: rgba(255,255,255,.65); }
.cover .big b { display: block; font-size: 26pt; color: #fff; letter-spacing: -0.02em; font-weight: 700; line-height: 1.1; }
.cover .assess { flex: 0 0 100%; display: flex; align-items: baseline; gap: 2mm; font-weight: 650; font-size: 9.5pt; }
.cover .meta { margin-top: 10mm; padding-top: 5mm; border-top: 0.6pt solid rgba(255,255,255,.18); display: flex; justify-content: space-between; font-size: 8pt; color: rgba(255,255,255,.6); }

/* Summary */
.mark { width: 1em; height: 1em; vertical-align: -.12em; fill: none; stroke: currentColor; stroke-width: 2.2; stroke-linecap: round; stroke-linejoin: round; }
.hl { display: grid; gap: 2.5mm; }
.hl div { display: flex; gap: 3mm; align-items: flex-start; font-size: 10pt; }
.hl i { flex: none; width: 5mm; height: 5mm; border-radius: 50%; display: inline-flex; align-items: center; justify-content: center; font-style: normal; font-size: 7pt; font-weight: 700; color: #fff; margin-top: .3mm; }
.hl .good i { background: var(--good); } .hl .poor i { background: var(--poor); } .hl .neutral i { background: var(--accent); }
.assessbox { display: flex; align-items: center; gap: 4mm; }
.assessbox .seal { width: 13mm; height: 13mm; border-radius: 50%; display: flex; align-items: center; justify-content: center; font-size: 13pt; font-weight: 700; color: #fff; flex: none; }
.assessbox .seal.unsure { background: #fff; border: 0.6mm dashed currentColor; }

/* Lab */
.labcard { display: grid; grid-template-columns: 43mm 1fr; align-items: start; gap: 6mm; padding: 4.5mm; border: 0.6pt solid var(--line); border-radius: 3mm; margin-bottom: 4mm; }
.phone { border-radius: 4mm; overflow: hidden; border: 1.6mm solid #1d1d1f; background: #1d1d1f; height: 86mm; }
.phone.desk { border-width: 1mm; border-radius: 2mm; height: auto; }
.phone img { width: 100%; display: block; }
.noshot { height: 86mm; border-radius: 3mm; background: var(--soft); display: flex; align-items: center; justify-content: center; color: var(--muted); font-size: 8pt; text-align: center; padding: 4mm; }
.labtop { display: flex; justify-content: space-between; align-items: flex-start; gap: 4mm; }
.labstats { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2.5mm; margin: 4mm 0; }
.labstats > div { background: var(--soft); border-radius: 2mm; padding: 2.5mm 3mm; min-width: 0; }
.labstats .k { font-size: 7pt; color: var(--muted); font-weight: 600; }
.labstats .v { font-size: 12pt; font-weight: 700; white-space: nowrap; margin-top: .5mm; }
.film { display: grid; grid-template-columns: repeat(6, 1fr); gap: 1.5mm; margin-top: 2mm; }
.film div { text-align: center; font-size: 6.5pt; color: var(--muted); }
.film img { width: 100%; height: 17mm; object-fit: cover; object-position: top; border-radius: 1mm; border: 0.5pt solid var(--line); display: block; margin-bottom: .8mm; }
.chips { display: flex; flex-wrap: wrap; gap: 1.2mm; margin-top: 3mm; }
.chips .pill { font-size: 6.5pt; padding: .4mm 1.8mm; }
.wlegend { display: flex; flex-wrap: wrap; gap: 1.5mm 3mm; font-size: 6.8pt; color: var(--muted); margin-top: 1.5mm; }
.wlegend span { display: inline-flex; align-items: center; gap: 1mm; }
.wlegend i { width: 2mm; height: 2mm; border-radius: .5mm; display: inline-block; }

/* Fixes */
.fix { display: grid; grid-template-columns: 9mm 1fr auto; gap: 4mm; align-items: start; padding: 3.5mm 0; border-bottom: 0.5pt solid var(--line); }
.fix .n { width: 7mm; height: 7mm; border-radius: 50%; background: color-mix(in srgb, var(--accent) 12%, white); color: var(--accent); display: flex; align-items: center; justify-content: center; font-weight: 700; font-size: 8.5pt; }
.gloss { display: grid; grid-template-columns: 1fr 1fr; gap: 3mm 6mm; font-size: 8pt; color: var(--ink2); }
.gloss b { color: var(--ink); }
</style>
</head>
<body>

{{-- 1. Cover --}}
@php $hero = collect($r['lab'])->first(fn ($l) => $l['screenshot'] && $l['device'] === 'mobile') ?? collect($r['lab'])->first(fn ($l) => $l['screenshot']); @endphp
<section class="page cover">
  <div class="bg"></div>
  <div class="inner">
    <div class="brand">
      @if ($b['logo'])<img src="{{ $b['logo'] }}" alt="">@else<span>{{ $agency }}</span>@endif
    </div>
    <div class="title">
      <div class="kicker">Website performance report</div>
      <h1>{{ $r['site']['name'] }}</h1>
      <div class="sub">{{ $r['monthLabel'] }}{{ $r['began'] ? ', from '.$r['began'] : ($r['partial'] ? ',' : '') }}{{ $r['partial'] ? ' to '.$r['period'][1] : '' }} · {{ $r['site']['host'] }}</div>
    </div>
    @if ($hero)
      <div class="shot"><img src="{{ $hero['screenshot'] }}" alt=""></div>
    @endif
    <div class="verdict">
      @if ($hasRum)
        <div class="big"><b class="tnum">{{ number_format((int) ($r['summary']['est_views'] ?? $r['summary']['views'])) }}</b>{{ (int) ($r['summary']['est_views'] ?? $r['summary']['views']) === 1 ? 'page view' : 'page views' }} measured, all devices</div>
        <div class="big"><b class="tnum">{{ Fmt::value('lcp', $onMobile ? $r['devices']['mobile']['now']['lcp'] ?? null : $r['metrics']['lcp']['p75']) }}</b>to load the main content{{ $onMobile ? ' on mobile' : '' }}, target 2.5 s</div>
      @endif
      @if ($r['assessment']['known'])
        <div class="assess"><span class="dot" style="background: {{ $verdict['color'] }}"></span>Core Web Vitals on {{ $onMobile ? 'mobile' : 'all devices' }}: {{ lcfirst($verdict['text']) }}{{ \App\Support\Report::needsWork($a) }}</div>
      @endif
      @if ($g = $r['googleResult'])
        <div class="assess"><span class="dot" style="background: {{ $g['passed'] ? C::GOOD : C::POOR }}"></span>Google’s own mobile result{{ $lean === 'none' ? '' : ($g['passed'] === ($lean === 'good') ? ' agrees' : ' differs') }}: {{ $g['passed'] ? 'passed' : 'not passed' }}</div>
      @endif
    </div>
    <div class="meta">
      <span>Prepared by {{ $agency }}{{ $b['contact'] ? ' · '.$b['contact'] : '' }}</span>
      <span>{{ $r['generated'] }}</span>
    </div>
  </div>
</section>

{{-- 2. Summary --}}
<section class="page">
  @include('perf.report-head', ['title' => 'Summary'])
  <div class="eyebrow">The month at a glance</div>
  <h2>How fast the site felt to real visitors</h2>
  <p class="lede">{{ trim($b['intro'] ?? '') ?: 'Measured in the browsers of real visitors on '.$r['site']['host'].', from '.$r['period'][0].($r['began'] ? ', when measuring began,' : '').' to '.$r['period'][1].'. Each figure is the 75th percentile: three in four visits were at least this fast, which is how Google judges a site.' }}</p>

  <div class="grid g2" style="grid-template-columns: 1.35fr 1fr; margin-bottom: 5mm;">
    <div class="card">
      <h3>Highlights</h3>
      <div class="hl">
        @forelse ($r['highlights'] as $h)
          <div class="{{ $h['tone'] }}"><i>{!! $h['tone'] === 'good' ? $mark('tick') : ($h['tone'] === 'poor' ? '!' : '•') !!}</i><span>{{ $h['text'] }}</span></div>
        @empty
          <div class="neutral"><i>•</i><span>Not enough data this month for highlights yet.</span></div>
        @endforelse
      </div>
    </div>
    <div class="card soft">
      <h3>Core Web Vitals</h3>
      @if ($r['assessment']['known'])
        <div class="assessbox" style="margin: 1mm 0 3mm">
          <div class="seal{{ $a['leaning'] ? ' unsure' : '' }}" style="{{ $a['leaning'] ? 'color' : 'background' }}: {{ $verdict['color'] }}">{!! $verdict['mark'] !!}</div>
          <div><b style="font-size: 12pt">{{ $verdict['text'] }}</b><div class="muted small">{{ $a['leaning'] ? ($onMobile ? 'On mobile: ' : 'All devices: ').\App\Support\Report::fewVisits($a).'.'.($onMobile ? '' : ' '.\App\Support\Report::whyAllDevices($a).'.') : ($onMobile ? 'for real visitors on mobile, across the whole site.' : 'for real visitors on all devices, across the whole site. '.\App\Support\Report::whyAllDevices($a).'.') }}</div></div>
        </div>
        @foreach (['lcp', 'inp', 'cls'] as $k)
          <div class="cwvrow">
            <span>{{ Fmt::NAMES[$k] }} <span class="muted">({{ Fmt::LABELS[$k] }})</span></span>
            <span class="pill {{ $r['assessment']['metrics'][$k] }}">{{ $ratingWord[$r['assessment']['metrics'][$k]] }}</span>
          </div>
        @endforeach
      @else
        <p class="muted">No visitor data for this month yet.</p>
      @endif
      @if ($g = $r['googleResult'])
        <div class="cwvrow">
          <span>Google’s own mobile result <span class="muted">(28 days to {{ $day($g['period_end']) }})</span></span>
          <span class="pill {{ $g['passed'] ? 'good' : 'poor' }}">{{ $g['passed'] ? 'Passed' : 'Not passed' }}</span>
        </div>
      @endif
      <p class="muted" style="font-size: 7.5pt; margin-top: 2mm">@if ($g && ($a['leaning'] || $a['result'] === 'none'))With this little measured here, go by Google’s result, from its Chrome users.@elseif ($g && $g['passed'] !== $a['passed'])The two results can differ: Google’s covers Chrome users over 28 days, and ours every browser over the month.@elseif (! $r['googleConnected'])Google’s own result isn’t connected to PerfWatch, so it isn’t shown. PageSpeed Insights has it: look under Origin, not This URL.@else In PageSpeed Insights, compare with Origin, not This URL. Google’s figures cover Chrome users over a rolling 28 days, so may differ slightly.@endif</p>
    </div>
  </div>

  <div class="grid g5" style="margin-bottom: 5mm">
    @foreach ($r['metrics'] as $k => $mt)
      <div class="card metric">
        <div class="label">{{ Fmt::LABELS[$k] }}<span class="muted" style="font-weight: 500; letter-spacing: 0; text-transform: none">, all devices</span></div>
        <div class="v tnum {{ $mt['rating'] }}-t">{{ Fmt::value($k, $mt['p75']) }}</div>
        <span class="pill {{ $mt['rating'] }}">{{ $ratingWord[$mt['rating']] }}</span>
        <div class="bar">{!! C::split($mt['split']['good'], $mt['split']['ni'], $mt['split']['poor']) !!}</div>
        <div class="small muted tnum">{{ $mt['split']['n'] ? round($mt['split']['good']).'% good' : '' }}</div>
        <div>{!! $chg($mt['change'], true, true) !!}</div>
        @if ($mt['change'] !== null)<div class="vs">vs last month</div>@endif
      </div>
    @endforeach
  </div>

  <div class="card">
    <h3>Mobile and desktop</h3>
    <table class="tnum">
      <thead><tr><th>Device</th><th class="r">Page views</th>@foreach (['lcp', 'inp', 'cls', 'ttfb'] as $k)<th class="r">{{ Fmt::LABELS[$k] }}</th>@endforeach</tr></thead>
      <tbody>
      @foreach ($r['devices'] as $d => $dv)
        <tr>
          <td style="text-transform: capitalize; font-weight: 600">{{ $d }}</td>
          <td class="r">{{ number_format((int) ($dv['now']['est_views'] ?? $dv['now']['views'] ?? 0)) }}</td>
          @foreach (['lcp', 'inp', 'cls', 'ttfb'] as $k)
            @php $v = $dv['now'][$k] ?? null; $rt = Fmt::rating($k, $v); @endphp
            <td class="r"><span class="{{ $rt }}-t" style="font-weight:600">{{ Fmt::value($k, $v) }}</span><br><span class="small">{!! $chg(Fmt::delta($dv['now'], $dv['before'], $k)) !!}</span></td>
          @endforeach
        </tr>
      @endforeach
      </tbody>
    </table>
  </div>
  @include('perf.report-foot', ['n' => $pageNo('summary')])
</section>

@if ($hasRum)
{{-- 3. Trends --}}
<section class="page">
  @include('perf.report-head', ['title' => 'Trends'])
  <div class="eyebrow">Day by day</div>
  <h2>How the month went</h2>
  <p class="lede" style="margin-bottom: 5mm">The 75th percentile for each day, on Google’s good, needs improvement and poor bands. The dashed line is the “good” limit; each ▼ is a release.</p>
  @foreach (['lcp', 'inp', 'cls'] as $k)
    <div class="card" style="margin-bottom: 3.5mm; padding: 3.5mm 4.5mm">
      <div style="display:flex; justify-content:space-between; align-items: baseline; margin-bottom: 1mm">
        <h3 style="margin:0">{{ Fmt::NAMES[$k] }} <span class="muted" style="font-weight:500">· {{ Fmt::LABELS[$k] }}</span></h3>
        <div><b class="tnum {{ $r['metrics'][$k]['rating'] }}-t">{{ Fmt::value($k, $r['metrics'][$k]['p75']) }}</b> <span class="small muted">for the month</span> &nbsp; {!! $chg($r['metrics'][$k]['change']) !!}</div>
      </div>
      <p class="small muted" style="margin-bottom: 1.5mm">{{ Fmt::ABOUT[$k] }}</p>
      {!! C::trend($k, $r['trend'], $r['markers'], $accent, 600, 112) !!}
    </div>
  @endforeach
  <div class="grid g2">
    @foreach (['fcp', 'ttfb'] as $k)
      <div class="card" style="padding: 3.5mm 4.5mm">
        <div style="display:flex; justify-content:space-between; align-items: baseline; margin-bottom: 1mm">
          <h3 style="margin:0">{{ Fmt::NAMES[$k] }}</h3>
          <b class="tnum {{ $r['metrics'][$k]['rating'] }}-t">{{ Fmt::value($k, $r['metrics'][$k]['p75']) }}</b>
        </div>
        {!! C::trend($k, $r['trend'], $r['markers'], $accent, 300, 95) !!}
      </div>
    @endforeach
  </div>
  @include('perf.report-foot', ['n' => $pageNo('trends')])
</section>

{{-- 4. Pages --}}
<section class="page">
  @include('perf.report-head', ['title' => 'Pages'])
  <div class="eyebrow">Where visitors went</div>
  <h2>The busiest pages</h2>
  <p class="lede">The most visited pages this month, with how each felt to visitors. Colour shows Google’s rating; the arrows compare with last month.</p>
  <div class="card" style="margin-bottom: 6mm">
    <table class="tnum">
      <thead><tr><th>Page</th><th class="r">Views</th><th class="r">LCP</th><th class="r">INP</th><th class="r">CLS</th><th class="r">TTFB</th></tr></thead>
      <tbody>
      @foreach (array_slice($r['pages'], 0, 8) as $p)
        <tr>
          <td><div class="path">{{ $p['path'] ?: '/' }}</div>@if ($p['template'])<div class="small muted">{{ $p['template'] }}</div>@endif</td>
          <td class="r">{{ number_format((int) ($p['est_views'] ?? $p['views'])) }}</td>
          @foreach (['lcp', 'inp', 'cls', 'ttfb'] as $k)
            @php
              $v = $p[$k] ?? null; $rt = Fmt::rating($k, $v);
              $pb = $p['before'][$k] ?? null; $c = $k !== 'ttfb' && $pb ? Fmt::change($v, $pb) : null;
            @endphp
            <td class="r"><span class="{{ $rt }}-t" style="font-weight:600">{{ Fmt::value($k, $v) }}</span>@if ($c !== null && abs($c) >= 5)<br><span class="chg {{ $c < 0 ? 'up' : 'down' }}">{{ $c < 0 ? '▼' : '▲' }} {{ round(abs($c)) }}%</span>@endif</td>
          @endforeach
        </tr>
      @endforeach
      </tbody>
    </table>
  </div>
  @php $types = array_slice(array_values(array_filter($r['types'], fn ($t) => ($t['value'] ?? '') !== '')), 0, 5); @endphp
  @if ($types)
    <div class="card">
      <h3>By type of page</h3>
      <table class="tnum">
        <thead><tr><th>Page type</th><th class="r">Views</th><th style="width: 45mm">Good LCP</th><th class="r">LCP</th><th class="r">INP</th><th class="r">CLS</th></tr></thead>
        <tbody>
        @foreach ($types as $t)
          @php [$g, $ni, $po] = Fmt::split($t, 'lcp'); @endphp
          <tr>
            <td style="font-weight:600">{{ $t['value'] }}</td>
            <td class="r">{{ number_format((int) ($t['est_views'] ?? $t['views'] ?? 0)) }}</td>
            <td>{!! C::split($g, $ni, $po, 160, 6) !!}</td>
            @foreach (['lcp', 'inp', 'cls'] as $k)
              <td class="r {{ Fmt::rating($k, $t[$k] ?? null) }}-t" style="font-weight:600">{{ Fmt::value($k, $t[$k] ?? null) }}</td>
            @endforeach
          </tr>
        @endforeach
        </tbody>
      </table>
    </div>
  @endif
  @include('perf.report-foot', ['n' => $pageNo('pages')])
</section>
@endif

{{-- 5. Lab tests, two pages per sheet --}}
@foreach ($labPages as $i => $chunk)
<section class="page">
  @include('perf.report-head', ['title' => 'Lab tests'])
  @if ($i === 0)
    <div class="eyebrow">Controlled tests</div>
    <h2>Lighthouse lab tests</h2>
    <p class="lede">Each key page is loaded on a schedule by a test browser with a fixed slow-4G connection and phone-speed CPU, so changes show up even on quiet days. These are the latest results of the month. The score in the ring is Lighthouse’s performance score out of 100, which weighs up LCP, TBT, CLS and other loading measures; 90 or more is good.</p>
  @endif
  @foreach ($chunk as $l)
    <div class="labcard">
      @if ($l['screenshot'])
        <div class="phone {{ $l['device'] === 'desktop' ? 'desk' : '' }}"><img src="{{ $l['screenshot'] }}" alt=""></div>
      @else
        <div class="noshot">No screenshot kept for this run</div>
      @endif
      <div>
        <div class="labtop">
          <div>
            <div class="path" style="font-size: 10pt; font-weight: 600; max-width: 90mm">{{ $l['path'] ?: '/' }}</div>
            <div class="small muted">{{ ucfirst($l['device']) }} · {{ $l['runs'] }} {{ $l['runs'] == 1 ? 'test' : 'tests' }} this month · latest {{ trim($l['last_run']) }}</div>
            @if ($l['first_score'] !== null && $l['score'] !== null && $l['runs'] > 1)
              @php $d = round($l['score']) - round($l['first_score']); @endphp
              <div style="margin-top: 2.5mm" class="small muted">Performance score through the month</div>
              <div style="margin-top: .5mm; display:flex; align-items:center; gap: 3mm">{!! C::spark($l['history']) !!}<span class="chg {{ $d > 0 ? 'up' : ($d < 0 ? 'down' : 'flat') }}">{{ $d === 0.0 || $d == 0 ? 'no change' : ($d > 0 ? '+' : '−').abs($d).' points' }}</span></div>
            @endif
          </div>
          <div style="text-align:center">{!! C::ring($l['score'] !== null ? (float) $l['score'] : null, 60) !!}<div class="small muted" style="line-height: 1.25; margin-top: .8mm">Lighthouse<br>performance score</div></div>
        </div>
        <div class="labstats tnum">
          <div><div class="k">LCP</div><div class="v {{ Fmt::rating('lcp', $l['lcp']) }}-t">{{ Fmt::value('lcp', $l['lcp']) }}</div></div>
          <div><div class="k">TBT</div><div class="v {{ $l['tbt'] === null ? '' : ($l['tbt'] <= 200 ? 'good' : ($l['tbt'] <= 600 ? 'ni' : 'poor')) }}-t">{{ Fmt::value('tbt', $l['tbt']) }}</div></div>
          <div><div class="k">CLS</div><div class="v {{ Fmt::rating('cls', $l['cls']) }}-t">{{ Fmt::value('cls', $l['cls']) }}</div></div>
          <div><div class="k">Weight</div><div class="v">{{ Fmt::bytes($l['page_bytes']) }}</div></div>
        </div>
        @if ($l['types'])
          {!! C::weight($l['types']) !!}
          <div class="wlegend">
            @foreach (C::WEIGHT_COLOURS as $t => $col)
              @if (($l['types'][$t] ?? 0) > 10240)<span><i style="background: {{ $col }}"></i>{{ \App\Support\PageWeight::LABELS[$t] }} {{ Fmt::bytes($l['types'][$t]) }}</span>@endif
            @endforeach
          </div>
        @endif
        @if ($l['frames'])
          <div class="film" style="margin-top: 4mm">
            @foreach ($l['frames'] as $fr)
              <div><img src="{{ $fr['img'] }}" alt="">{{ number_format($fr['t'] / 1000, 1) }}s</div>
            @endforeach
          </div>
        @endif
        @if ($l['budgets'])
          <div class="chips">
            @foreach ($l['budgets'] as $bc)
              <span class="pill {{ $bc['pass'] === false ? 'poor' : ($bc['pass'] ? 'good' : 'none') }}">{!! $bc['pass'] === false ? $mark('cross') : ($bc['pass'] ? $mark('tick') : '') !!} {{ $bc['text'] }}</span>
            @endforeach
          </div>
        @endif
      </div>
    </div>
  @endforeach
  @include('perf.report-foot', ['n' => $pageNo('lab'.$i)])
</section>
@endforeach

{{-- 6. Google data, releases, checks and flows --}}
<section class="page">
  @include('perf.report-head', ['title' => 'Google data and releases'])
  <div class="eyebrow">Second opinions and changes</div>
  <h2>Google’s view, and what changed</h2>
  <p class="lede">Google’s Chrome UX Report (CrUX) is what Google itself sees for this site over 28 days, from Chrome users who share statistics. It moves slowly but it’s the number search uses.</p>
  <div class="grid g2" style="margin-bottom: 6mm">
    @forelse (array_slice($r['crux'], 0, 2) as $c)
      <div class="card">
        <h3 style="text-transform: capitalize">{{ strtolower($c['device']) === 'phone' ? 'Mobile' : ucfirst(strtolower($c['device'])) }} <span class="muted small" style="font-weight: 500">· 28 days to {{ $day($c['period_end']) }}</span></h3>
        @foreach (['lcp', 'inp', 'cls', 'ttfb'] as $k)
          @if (isset($c[$k]))
            @php
              $rt = Fmt::rating($k, $c[$k]);
              $share = fn (string $part) => isset($c[$k.'_'.$part]) ? 100 * (float) $c[$k.'_'.$part] : null;
              $good = $share('good');
            @endphp
            <div style="display:grid; grid-template-columns: 12mm 1fr 18mm; gap: 3mm; align-items:center; padding: 1.4mm 0">
              <span class="small muted" style="font-weight:600">{{ Fmt::LABELS[$k] }}</span>
              <span>@if ($good !== null){!! C::split($good, $share('ni') ?? 0, $share('poor') ?? 0, 200, 6) !!}@endif</span>
              <span class="r tnum {{ $rt }}-t" style="font-weight:600; text-align:right">{{ Fmt::value($k, $c[$k]) }}</span>
            </div>
          @endif
        @endforeach
      </div>
    @empty
      <div class="card soft" style="grid-column: span 2"><p class="muted">@if ($r['googleConnected'])PerfWatch has no CrUX figures for this site from a 28-day period that ended in {{ $r['monthLabel'] }}. Smaller sites often don’t have enough Chrome traffic for it.@else Google’s figures aren’t connected to PerfWatch, so this report can’t say what Google sees. PageSpeed Insights shows them for any site with enough Chrome traffic.@endif</p></div>
    @endforelse
  </div>

  <div class="card" style="margin-bottom: 6mm">
    <h3>Releases this month</h3>
    @if ($r['releases'])
      <table class="tnum">
        <thead><tr><th>Release</th><th>When</th><th>For visitors</th><th>Signed off</th></tr></thead>
        <tbody>
        @foreach (array_slice(array_reverse($r['releases']), 0, 10) as $rel)
          @php $vw = ['worse' => ['poor', 'Slower'], 'better' => ['good', 'Faster'], 'same' => ['none', 'No clear change'], 'collecting' => ['none', 'Too few visits to tell']][$rel['verdict'] ?? ''] ?? ['none', 'Not compared']; @endphp
          <tr>
            <td class="path" style="font-weight:600">{{ $rel['release'] }}</td>
            <td class="muted">{{ $rel['when'] }}</td>
            <td><span class="pill {{ $vw[0] }}">{{ $vw[1] }}</span></td>
            <td class="small {{ $rel['reviewed'] ? '' : 'muted' }}">@if ($rel['reviewed']){!! $mark('tick') !!} {{ $rel['note'] ?: 'Reviewed' }}@else Not yet @endif</td>
          </tr>
        @endforeach
        </tbody>
      </table>
      @if (count($r['releases']) > 10)<p class="small muted" style="margin-top:2mm">And {{ count($r['releases']) - 10 }} earlier.</p>@endif
    @else
      <p class="muted">No releases were recorded this month.</p>
    @endif
  </div>

  <div class="grid g2">
    <div class="card">
      <h3>Before releases</h3>
      @if ($r['checks']['total'])
        <p><b class="tnum" style="font-size: 16pt">{{ $r['checks']['passed'] }}</b> <span class="muted">of {{ $r['checks']['total'] }} staging checks passed</span></p>
        <p class="small muted" style="margin-top: 1.5mm">Each one tested staging against production before a release went out{{ $r['checks']['failed'] ? ', and '.$r['checks']['failed'].' caught a slowdown first' : '' }}.</p>
      @else
        <p class="muted small">No staging checks ran this month.</p>
      @endif
      @if ($r['checks']['experiments'])
        <h3 style="margin-top: 4mm">Experiments</h3>
        @foreach ($r['checks']['experiments'] as $x)
          <div class="small" style="display:flex; justify-content:space-between; gap: 3mm; padding: 1mm 0; border-top: 0.5pt solid var(--line)"><span>{{ $x['name'] }}</span><span class="tnum muted">{{ $x['summary'] }}</span></div>
        @endforeach
      @endif
    </div>
    <div class="card">
      <h3>User journeys</h3>
      @forelse (array_slice($r['flows'], 0, 4) as $fl)
        <div style="padding: 1.5mm 0; border-top: 0.5pt solid var(--line)">
          <div style="display:flex; justify-content:space-between"><b>{{ $fl['name'] }}</b><span class="small muted" style="text-transform: capitalize">{{ $fl['device'] }}</span></div>
          <div class="small muted">
            @if ($fl['error']) <span class="poor-t">Stopped: {{ \Illuminate\Support\Str::limit($fl['error'], 80) }}</span>
            @else {{ implode(' → ', array_map(fn ($s) => $s['step_name'].($s['step_kind'] === 'navigation' && $s['lcp'] ? ' '.Fmt::value('lcp', $s['lcp']) : ''), $fl['steps'])) }}
            @endif
          </div>
        </div>
      @empty
        <p class="muted small">No scripted journeys are set up. They test paths like search → product → basket step by step.</p>
      @endforelse
    </div>
  </div>
  @include('perf.report-foot', ['n' => $pageNo('more')])
</section>

{{-- 6b. Accessibility: the latest automated scan --}}
@if ($a = ($r['a11y'] ?? null))
<section class="page">
  @include('perf.report-head', ['title' => 'Accessibility'])
  <div class="eyebrow">Automated accessibility checks</div>
  <h2>How accessible the site is</h2>
  <p class="lede">An automated scan of {{ $a['pages'] }} {{ $a['pages'] === 1 ? 'page' : 'pages' }} at desktop and mobile on {{ $a['at'] }}, graded against {{ $a['target'] }}. Automated checks find only some problems, so a good grade doesn’t mean the site conforms. This is guidance, not legal advice.</p>
  <div class="grid g2" style="margin-bottom: 6mm">
    <div class="card">
      <h3>Grade at {{ $a['target'] }}</h3>
      <div style="display:flex; align-items:baseline; gap: 4mm; margin-top: 2mm">
        <span class="{{ $gradeTone($a['grade']) }}-t" style="font-size: 34pt; font-weight: 750; line-height: 1">{{ $a['grade'] }}</span>
        <span class="tnum" style="font-size: 14pt; font-weight: 600">{{ rtrim(rtrim(number_format($a['score'], 1), '0'), '.') }}<span class="muted small"> / 100</span></span>
      </div>
      @if ($a['before'])
        <p class="small muted" style="margin-top: 2mm">{{ $a['before']['grade'] }} ({{ rtrim(rtrim(number_format($a['before']['score'], 1), '0'), '.') }}) at the scan before, {{ $a['before']['at'] }}.</p>
      @endif
      <p class="small" style="margin-top: 2mm"><b>{{ $a['counts']['fail'] }}</b> criteria fail, <b>{{ $a['counts']['review'] }}</b> need a person to check. {{ $a['coverage']['auto'] }} of {{ $a['coverage']['total'] }} were tested automatically{{ $a['coverage']['byHand'] ? ', '.$a['coverage']['byHand'].' checked by hand' : '' }}.</p>
      @if ($a['compared'])
        <p class="small muted" style="margin-top: 1.5mm">Since the scan before: {{ $a['new'] }} new {{ $a['new'] === 1 ? 'issue' : 'issues' }}, {{ $a['fixed'] }} fixed.</p>
      @endif
    </div>
    <div class="card">
      <h3>Laws and standards</h3>
      @forelse ($a['laws'] as $l)
        <div style="display:flex; justify-content:space-between; align-items:center; gap: 3mm; padding: 1.4mm 0; border-top: 0.5pt solid var(--line)">
          <div><b>{{ $l['name'] }}</b>@if ($l['standard'])<div class="small muted">{{ $l['standard'] }}{{ $l['next'] ? ' · '.$l['next'] : '' }}</div>@endif</div>
          <span class="pill {{ $gradeTone($l['grade']) }}">{{ $l['grade'] ?? 'No standard' }}</span>
        </div>
      @empty
        <p class="muted small">No laws are chosen for this site. They can be picked on the Accessibility page.</p>
      @endforelse
    </div>
  </div>
  <div class="card">
    <h3>The issues to fix first</h3>
    @if ($a['issues'])
      <table class="tnum">
        <thead><tr><th>Issue</th><th>WCAG</th><th>Impact</th><th class="r">Pages</th><th class="r">Elements</th></tr></thead>
        <tbody>
        @foreach ($a['issues'] as $i)
          <tr>
            <td style="font-weight:600">{{ \Illuminate\Support\Str::limit($i['help'], 90) }}@if ($i['new']) <span class="pill ni" style="font-size:6.5pt">New</span>@endif</td>
            <td class="small muted">{{ implode(', ', array_slice($i['criteria'], 0, 3)) }}</td>
            <td><span class="pill {{ in_array($i['impact'], ['critical', 'serious'], true) ? 'poor' : 'ni' }}" style="text-transform: capitalize">{{ $i['impact'] }}</span></td>
            <td class="r">{{ $i['pages'] }}</td>
            <td class="r">{{ $i['elements'] ?: 'By hand' }}</td>
          </tr>
        @endforeach
        </tbody>
      </table>
      @if ($a['total'] > count($a['issues']))<p class="small muted" style="margin-top:2mm">And {{ $a['total'] - count($a['issues']) }} more. The full list of elements to fix is on the Accessibility page, with a spreadsheet export.</p>@endif
    @else
      <p class="muted">The scan found no failures at {{ $a['target'] }}. Some criteria still need a person to check.</p>
    @endif
  </div>
  @include('perf.report-foot', ['n' => $pageNo('a11y')])
</section>
@endif

{{-- 6c. Clicks and scrolling, when the site puts them in the report --}}
@if ($u = ($r['clicks'] ?? null))
@php $pct = fn ($n, $of) => $of > 0 ? (($p = 100 * $n / $of) > 0 && $p < 1 ? 'under 1%' : round($p).'%') : '0%'; @endphp
<section class="page">
  @include('perf.report-head', ['title' => 'Clicks and scrolling'])
  <div class="eyebrow">Clicks and scrolling</div>
  <h2>How visitors use the site</h2>
  <p class="lede">Based on {{ number_format($u['summary']['views']) }} recorded page views. These are totals: no visitor is identified or followed from page to page, and nothing typed is recorded.</p>
  <div class="grid g2" style="margin-bottom: 6mm">
    <div class="card">
      <h3>Clicks</h3>
      @foreach ([['Page views with a click', 'clicked'], ['With repeated, frustrated clicks', 'rage'], ['With a click that seemed to do nothing', 'dead']] as [$label, $k])
        <div class="cwvrow"><span>{{ $label }}</span><b class="tnum">{{ $pct($u['summary'][$k], $u['summary']['views']) }}</b></div>
      @endforeach
    </div>
    <div class="card">
      <h3>How far down the page people get</h3>
      @if ($u['scroll']['views'] > 0)
        @foreach ([30 => 2, 50 => 4, 80 => 7, 100 => 9] as $depth => $i)
          <div class="cwvrow"><span>{{ $depth === 100 ? 'Reached the end' : "Reached $depth% of the page" }}</span><b class="tnum">{{ $pct($u['scroll']['reached'][$i]['views'], $u['scroll']['views']) }}</b></div>
        @endforeach
        <p class="small muted" style="margin-top: 1.5mm">A typical visitor sees the first {{ $u['scroll']['fold'] }}% without scrolling.</p>
      @else
        <p class="muted small">No page heights were recorded.</p>
      @endif
    </div>
  </div>
  <div class="card" style="margin-bottom: 6mm">
    <h3>What people click most</h3>
    @if ($u['types'])
      <table class="tnum">
        <thead><tr><th>Page type</th><th>Element</th><th class="r">Share of page views</th></tr></thead>
        <tbody>
        @foreach ($u['types'] as $t)
          @foreach ($t['elements'] as $e)
            <tr><td class="muted">{{ $loop->first ? \Illuminate\Support\Str::limit($t['type'], 40) : '' }}</td><td style="font-weight:600">{{ \Illuminate\Support\Str::limit($e['name'], 60) }}</td><td class="r">{{ $pct($e['share'], 100) }}</td></tr>
          @endforeach
        @endforeach
        </tbody>
      </table>
    @else
      <p class="muted small">No element was clicked often enough to list, or PerfWatch has no picture of these pages to name them from yet.</p>
    @endif
  </div>
  @if ($u['rage'] || $u['dead'])
  <div class="grid g2">
    @foreach ([['Where people click in frustration', 'rage', 'Several quick clicks in one spot, often because something is slow or broken.'], ['Clicks that seem to do nothing', 'dead', 'A best guess: some pages respond in ways that can’t be seen.']] as [$title, $k, $note])
      <div class="card">
        <h3>{{ $title }}</h3>
        @forelse ($u[$k] as $e)
          <div class="cwvrow"><span><b>{{ \Illuminate\Support\Str::limit($e['name'], 40) }}</b><br><span class="small muted">{{ \Illuminate\Support\Str::limit($e['type'], 40) }}</span></span><span class="tnum small" style="white-space:nowrap">{{ number_format($e['affected']) }} page views</span></div>
        @empty
          <p class="muted small">None seen often enough to list.</p>
        @endforelse
        <p class="small muted" style="margin-top: 1.5mm">{{ $note }}</p>
      </div>
    @endforeach
  </div>
  @endif
  @include('perf.report-foot', ['n' => $pageNo('clicks')])
</section>
@endif

{{-- 7. What to fix --}}
<section class="page">
  @include('perf.report-head', ['title' => 'Next steps'])
  <div class="eyebrow">Recommendations</div>
  <h2>What would help most</h2>
  <p class="lede">The biggest savings Lighthouse found across the tested pages, most widespread first. Times are the estimated saving on the slowest page it affects.</p>
  <div class="card" style="margin-bottom: 6mm; padding-top: 1mm; padding-bottom: 1mm">
    @forelse ($r['fixes'] as $i => $fx)
      <div class="fix" @if ($loop->last) style="border-bottom:none" @endif>
        <div class="n">{{ $i + 1 }}</div>
        <div><b>{{ $fx['title'] }}</b><div class="small muted">{{ implode(', ', array_slice($fx['pages'], 0, 4)) }}{{ count($fx['pages']) > 4 ? ' and '.(count($fx['pages']) - 4).' more' : '' }}</div></div>
        <div class="tnum" style="font-weight:700; color: var(--accent)">up to {{ Fmt::value('lcp', $fx['ms']) }}</div>
      </div>
    @empty
      <p class="muted" style="padding: 3mm 0">Lighthouse found no big savings on the tested pages. Nice.</p>
    @endforelse
  </div>

  @if ($r['notices'])
    <div class="card" style="margin-bottom: 6mm">
      <h3>Flagged during the month</h3>
      @foreach ($r['notices'] as $n)
        <div class="small" style="display:flex; justify-content:space-between; gap: 4mm; padding: 1.4mm 0; border-top: 0.5pt solid var(--line)">
          <span>{{ $n['title'] }}</span>
          <span class="pill {{ $n['resolved'] ? 'good' : $n['level'] }}">{{ $n['resolved'] ? 'Resolved' : 'Open' }}</span>
        </div>
      @endforeach
    </div>
  @endif

  <div class="card soft">
    <h3>Reading this report</h3>
    <div class="gloss">
      <div><b>LCP, Largest Contentful Paint.</b> When the main content appears. Good is under 2.5 s.</div>
      <div><b>INP, Interaction to Next Paint.</b> How quickly the page reacts to taps and clicks. Good is under 200 ms.</div>
      <div><b>CLS, Cumulative Layout Shift.</b> How much the page jumps about. Good is under 0.1.</div>
      <div><b>TTFB, Time to First Byte.</b> How long the server takes to start answering. Good is under 800 ms.</div>
      <div><b>75th percentile.</b> Three in four visits were at least this fast. Google uses the same measure.</div>
      <div><b>Lab score.</b> Lighthouse’s 0–100 score from a controlled test. 90+ is good. It isn’t what visitors felt, and isn’t part of the Core Web Vitals pass or fail.</div>
    </div>
  </div>
  @include('perf.report-foot', ['n' => $pageNo('fixes')])
</section>

</body>
</html>
