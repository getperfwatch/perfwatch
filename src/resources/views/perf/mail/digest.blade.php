@php
  $F = \App\Support\Fmt::class;
  $colour = ['good' => '#1f7a3a', 'ni' => '#a35a00', 'poor' => '#b42318', 'none' => '#6f6f69'];
  $bg = ['good' => '#e7f4ea', 'ni' => '#fdf1dc', 'poor' => '#fbe9e7', 'none' => '#f1f1ee'];
@endphp
<!doctype html>
<html><body style="margin:0;padding:24px;background:#f6f6f3;font-family:-apple-system,system-ui,Segoe UI,Roboto,sans-serif;color:#1d1d1b;font-size:14px;line-height:1.5">
<div style="max-width:620px;margin:0 auto">
  <p style="margin:0 0 4px;font-weight:700;font-size:16px">{{ \App\Support\Brand::name() }}</p>
  <p style="margin:0 0 20px;color:#6f6f69">Hi {{ $user->name }}, here's how your sites did for real visitors over the last 7 days, compared with the 7 days before. Values are the 75th percentile, the measure Google uses.</p>

  @foreach ($sites as $s)
    @php $a = \App\Mail\WeeklyDigest::assessment($s['summary']); @endphp
    <div style="background:#fff;border:1px solid #e4e4df;border-radius:10px;padding:18px 20px;margin-bottom:16px">
      <p style="margin:0 0 2px;font-size:17px;font-weight:700"><a href="{{ $s['url'] }}" style="color:#1d1d1b">{{ $s['site']->name }}</a></p>
      <p style="margin:0 0 12px;color:#6f6f69">{{ \App\Support\Fmt::pageViews((int) ($s['summary']['est_views'] ?? $s['summary']['views'] ?? 0)) }}</p>
      <p style="margin:0 0 12px;padding:8px 12px;border-radius:8px;background:{{ $bg[$a === 'good' ? 'good' : ($a === 'poor' ? 'poor' : 'none')] }};font-weight:600">
        @if ($a === 'good') ✓ Passes Core Web Vitals @elseif ($a === 'poor') ✕ Fails Core Web Vitals @else Not enough data yet @endif
      </p>
      <table style="width:100%;border-collapse:collapse">
        @foreach (['lcp', 'inp', 'cls', 'fcp', 'ttfb'] as $m)
          @php
            $n = $s['summary'][$m.'_n'] ?? 0; $r = $n ? $F::rating($m, $s['summary'][$m]) : 'none';
            $d = $F::delta($s['summary'], $s['previous'], $m);
          @endphp
          <tr>
            <td style="padding:5px 0;border-top:1px solid #f0f0ec">{{ $F::NAMES[$m] }}</td>
            <td style="padding:5px 0;border-top:1px solid #f0f0ec;text-align:right;font-weight:700;color:{{ $colour[$r] }}">{{ $n ? $F::value($m, $s['summary'][$m]) : '–' }}</td>
            <td style="padding:5px 0 5px 12px;border-top:1px solid #f0f0ec;text-align:right;color:#6f6f69;white-space:nowrap;width:120px">
              @if ($d === null) &nbsp; @elseif (abs($d) < 1) no change @else {{ $d > 0 ? '▲' : '▼' }} {{ abs(round($d)) }}% {{ $d > 0 ? 'slower' : 'faster' }} @endif
            </td>
          </tr>
        @endforeach
      </table>

      @if ($s['targets'])
        <p style="margin:14px 0 4px;font-weight:600">Targets</p>
        @foreach ($s['targets'] as $t)
          <p style="margin:0;color:{{ $t['met'] === null ? '#6f6f69' : ($t['met'] ? $colour['good'] : $colour['poor']) }}">
            {{ $t['met'] === null ? '·' : ($t['met'] ? '✓' : '✕') }}
            {{ $t['type'] === '*' ? 'Whole site' : $t['type'] }}: {{ $F::LABELS[$t['metric']] }} {{ $t['p75'] === null ? 'no data' : $F::value($t['metric'], $t['p75']) }} (target {{ $F::value($t['metric'], $t['value']) }})
          </p>
        @endforeach
      @endif

      @if ($s['insights'])
        <p style="margin:14px 0 4px;font-weight:600">Needs attention</p>
        @foreach (array_slice($s['insights'], 0, 4) as $i)
          <p style="margin:0 0 6px"><span style="color:{{ $colour[$i['level']] ?? '#1d1d1b' }}">●</span> {{ $i['title'] }}<br><span style="color:#6f6f69">{{ $i['detail'] }}</span></p>
        @endforeach
      @endif
      <p style="margin:14px 0 0"><a href="{{ $s['url'] }}" style="color:#2a5bd7">Open the dashboard →</a></p>
    </div>
  @endforeach

  <p style="color:#6f6f69;font-size:12px">You get this because you turned on the weekly email in {{ \App\Support\Brand::name() }}. Turn it off on your <a href="{{ route('account') }}" style="color:#6f6f69">account page</a>.</p>
</div>
</body></html>
