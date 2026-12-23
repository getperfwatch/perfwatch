# API

Read PerfWatch's figures from another system, such as a company dashboard that shows every client's site on one page. It's a read-only JSON API at `APP_URL/api/v1`, on every PerfWatch install.

This guide is also [a web page](https://getperfwatch.github.io/perfwatch/), with every field and an example answer for each address.

- [Get started](#get-started)
- [Keep the token safe](#keep-the-token-safe)
- [Addresses](#addresses)
- [Choose a period and filter](#choose-a-period-and-filter)
- [Read the figures](#read-the-figures)
- [Errors](#errors)
- [Limits](#limits)
- [Examples](#examples)
- [Changes to the API](#changes-to-the-api)

## Get started

1. Sign in to PerfWatch as an admin and open **API access**.
2. Create a token. Name it after the system that will use it, and pick the sites it can read.
3. Copy the token. It's shown once.
4. Check it from the server that will use it:

```bash
curl -H "Authorization: Bearer pwi_your_token" https://perfwatch.example.com/api/v1
```

You get back what the token can read:

```json
{
  "data": {
    "api": "v1",
    "perfwatch_version": "1.9.0",
    "token": {
      "name": "Agency dashboard",
      "expires_at": "2027-12-22T10:00:00+00:00",
      "rate_limit_per_minute": 120,
      "all_sites": false,
      "sites": 12,
      "conversions": false
    }
  },
  "meta": { "generated_at": "2026-12-22T10:00:00+00:00" }
}
```

Every answer has this shape: the figures in `data`, and when they were worked out in `meta.generated_at`.

## Keep the token safe

Anyone with the token can read those sites' figures, so treat it like a password.

- **Only use it on a server.** Never put it in a web page, a mobile app or a repository. Browsers can't read the API from another website, on purpose. Have your server fetch the figures and pass on what the page needs.
- **Use HTTPS** for PerfWatch's address, or the token can be read on the way.
- **Send it in the `Authorization` header only.** It isn't accepted in the address, where it would end up in logs.
- **Pick only the sites it needs.** To the token, the others don't exist.
- **List your server's IP addresses** in "Allowed addresses". A leaked token is then no use from anywhere else, and attempts show in the audit log. If PerfWatch is behind a proxy, check that "last used from" shows your server's address and not the proxy's: [`TRUSTED_PROXIES`](self-hosting.md) decides which proxies are believed.
- **Give each system its own token**, so you can revoke one without breaking the others.
- **Replace it before it expires.** Create a new one, switch over, then revoke the old one. You can see when each was last used, and from where.

PerfWatch keeps only a hash of the token, so nobody can look it up later. Creating, changing and revoking tokens is recorded in the audit log.

Tokens for AI assistants (on the Account page) don't work here, and these don't work for AI assistants.

## Addresses

All are `GET`, below `APP_URL/api/v1`.

| Address | What you get | Parameters |
| --- | --- | --- |
| `/` | What this token can read, and until when | |
| `/openapi.json` | A description of the API for tools and code generators (OpenAPI 3.1) | |
| `/sites` | Every site, with Core Web Vitals, lab score, uptime, accessibility grade and open notices | `range` |
| `/sites/{site}` | One site: all five metrics, targets, insights and notices | Period and filters |
| `/sites/{site}/metrics/{metric}` | One metric over time, and split by something. `metric` is `lcp`, `inp`, `cls`, `fcp` or `ttfb` | Period and filters, `by`, `dimension` |
| `/sites/{site}/lab` | The latest lab test of each page, with its score history | `page`, `device` |
| `/sites/{site}/crux` | Google's own figures (Chrome UX Report), including competitors | `device` |
| `/sites/{site}/uptime` | Whether it's up, availability, outages and certificate | |
| `/sites/{site}/accessibility` | The latest accessibility scan: grades, laws and issues | `standard`, `include_review` |
| `/sites/{site}/releases` | Releases, and whether each made the site faster or slower | `kind` |
| `/sites/{site}/notices` | What needs attention now | |
| `/sites/{site}/conversions` | Conversion rate and value. Needs a token with "Can read conversions" | Period and filters |
| `/sites/{site}/reports` | The months that have a report, with a link to each | |
| `/sites/{site}/reports/{month}` | The figures in a monthly client report. `month` is like `2026-11` | |

`site` is the number from `/sites`. Every field of every answer is listed in `/openapi.json`, which you can open in tools such as Postman or Insomnia, or use to generate a client.

For one page across all sites, use `/sites`: it's a single request however many sites there are.

### Parameters for single addresses

| Parameter | Values |
| --- | --- |
| `by` | Split the metric by `page_type`, `device`, `browser`, `country`, `connection`, `navigation`, `page` or `custom_dimension`. For `inp` also `interaction_type` or `page_state` |
| `dimension` | With `by=custom_dimension`: the dimension's name |
| `standard` | Grade against this standard instead of the site's own, such as `2.1-AA` |
| `include_review` | `1` to include issues that a person needs to check |
| `kind` | `release` (the default), `note` or `all` |

## Choose a period and filter

| Parameter | Values |
| --- | --- |
| `range` | `1h`, `2h`, `6h`, `12h`, `24h`, `3d`, `7d` (the default), `14d`, `28d`, `30d` or `90d` |
| `from` and `to` | Instead of `range`: dates or times in UTC, such as `2026-12-01` or `2026-12-01T09:00`, at most 90 days apart |
| `device` | `mobile`, `desktop` or `tablet` |
| `page_type` | Such as `Product page` |
| `page` | A path, such as `/basket` |
| `country` | Two capital letters, such as `GB` |
| `browser`, `connection`, `navigation`, `release` | As they appear in a breakdown |

```bash
curl -H "Authorization: Bearer pwi_your_token" \
  "https://perfwatch.example.com/api/v1/sites/3/metrics/lcp?range=28d&device=mobile&by=page_type"
```

A parameter that isn't known, or has a wrong value, gets an error. A misspelt filter can't quietly give you figures for the whole site.

## Read the figures

- **p75** is the 75th percentile: three quarters of page views were this fast or faster. Google judges Core Web Vitals this way.
- Times are in milliseconds, in fields ending in `_ms`. CLS has no unit.
- **rating** is `good`, `needs_improvement`, `poor` or `no_data`.
- **cwv_assessment** is `passed` when LCP, INP and CLS are all good, otherwise `failed`, or `not_enough_data`. In the monthly report, a metric measured on fewer than 50 visits can't pass or fail a site (from version 1.9.5). The report's own pages say which way such a month points, for example “Passing, on few visits”; the API keeps to `not_enough_data`.
- **change_pct** compares with the period before. Above zero is slower, so worse. It's `null` when there's too little to compare.
- **samples** is how many page views a figure comes from. Treat small numbers with care.
- `null` means there's no figure. It never means zero.
- Times of day are UTC, in ISO 8601.
- **lab** figures come from a test browser and **metrics** from real visitors, so they differ. Lab scores made with `simulated` and `applied` throttling can't be compared.
- Accessibility grades come from automated checks. They're guidance, not legal advice.

The figures are the same as on the dashboard. Each answer has a `dashboard_url` to link to. Opening it needs a PerfWatch login.

To link staff to the monthly client reports, use `/sites/{site}/reports`: each month has its own `dashboard_url` (from version 1.9.1). Someone who isn't signed in is asked to, then taken to the report. The links don't work for clients without a login.

### Fewer than 10 page views

When there are fewer than 10 page views to answer from (a narrow filter, a short period or a quiet site), `too_few_views` is `true` and the figures are empty. In the list of sites, such a site has its number of page views but no metrics. Breakdowns leave out rows with fewer than 10 page views and count them in `rows_left_out`. This makes it hard to pick out a single visitor.

### Escape text before you show it

Page types, paths, page elements, HTML snippets, release names and notices can contain text from the measured website or its visitors' browsers. PerfWatch shortens it and removes control characters but doesn't make it safe for HTML. Escape it like any other text from outside: `{{ $value }}` in Blade, never `{!! $value !!}`.

## Errors

```json
{ "error": { "code": "token_expired", "message": "This token has expired. Create a new one in PerfWatch." } }
```

Check `code` in your own code. The wording of `message` can change.

| Status | `code` | What to do |
| --- | --- | --- |
| 401 | `unauthorized` | Send a valid token |
| 401 | `token_expired` | Create a new token |
| 401 | `wrong_token_type` | This is a token for AI assistants. Create one under API access |
| 403 | `ip_not_allowed` | Add this server's address to the token |
| 403 | `conversions_not_allowed` | Turn on "Can read conversions" for the token |
| 404 | `not_found` | No such address, or the token can't read that site |
| 405 | `method_not_allowed` | Use `GET` |
| 422 | `invalid_parameters` | See `fields` for what's wrong with each parameter |
| 429 | `rate_limited` | Wait for the number of seconds in the `Retry-After` header |
| 500 | `server_error` | Look in PerfWatch's own log |
| 503 | `unavailable` | PerfWatch is being updated or can't reach its database. Try again shortly |

## Limits

- 120 requests a minute for each token, unless an admin picks another number (10 to 600). `X-RateLimit-Remaining` says how many are left.
- Answers are reused for up to a minute, so asking more often gets you nothing new. Every 5 minutes is plenty for most dashboards.
- Lists have at most 50 entries, or 100 accessibility issues. `/sites` always has every site.
- After 30 refused requests in a minute, an address has to wait before trying again. Requests with a working token aren't affected.

Keep the last answer on your side. If PerfWatch is being updated or can't be reached, you can still show the last known figures with their `generated_at` time.

## Examples

### PHP (Laravel)

```php
$sites = Cache::remember('perfwatch.sites', now()->addMinutes(5), fn () => Http::withToken(config('services.perfwatch.token'))
    ->baseUrl(config('services.perfwatch.url').'/api/v1')
    ->withoutRedirecting()
    ->acceptJson()->timeout(10)->retry(2, 500, throw: false)
    ->get('/sites', ['range' => '28d'])
    ->throw()
    ->json('data.sites'));
```

### JavaScript (Node, on the server)

```js
const res = await fetch("https://perfwatch.example.com/api/v1/sites?range=28d", {
  headers: { Authorization: `Bearer ${process.env.PERFWATCH_TOKEN}` },
  redirect: "error",
  signal: AbortSignal.timeout(10_000),
});
const body = await res.json();
if (!res.ok) throw new Error(`${body.error.code}: ${body.error.message}`);
for (const site of body.data.sites) {
  console.log(site.name, site.cwv_assessment, site.metrics.lcp.lcp_p75_ms);
}
```

### Python

```python
import os, requests

r = requests.get(
    "https://perfwatch.example.com/api/v1/sites",
    params={"range": "28d"},
    headers={"Authorization": f"Bearer {os.environ['PERFWATCH_TOKEN']}"},
    timeout=10,
    allow_redirects=False,
)
r.raise_for_status()
for site in r.json()["data"]["sites"]:
    print(site["name"], site["cwv_assessment"])
```

The examples don't follow redirects. The API never sends one, so a redirect means the address is wrong, and following it could send your token to another server.

## Changes to the API

Within `v1`, fields and addresses are only ever added, so ignore any you don't know. Values such as `code` and `kind` can gain new ones too. Anything that would break a caller gets a new version next to this one.

For contributors: an address needs a route in `src/routes/api.php`, an entry in `src/resources/api/v1.json`, a line on this page and an example answer in `docs/site/examples`. The tests fail if one is missing, if an answer has a field that isn't described, or if a route can be read without a token. They try every route with every kind of bad token and hostile input, so a new one is covered from the start.
