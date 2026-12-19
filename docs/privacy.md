# Privacy: what PerfWatch collects

What the tracking script (`rum.js`) records about visitors to your website, what it leaves out, and how long it's kept. Use it to write your own privacy notice or to answer a client's questions.

PerfWatch is self-hosted: visitor data goes to your own PerfWatch server, not to the PerfWatch project. You decide how it's used and what you tell visitors. This page describes the software and isn't legal advice.

## In short

- No cookies are set on visitors.
- Visitors' IP addresses aren't stored with the data. Only the country is.
- No names, email addresses, typed text or form contents are collected.
- Visitors aren't followed between websites, or from one visit to the next.

## What is stored for each page view

| | |
| --- | --- |
| **The page** | Its address without the query string (apart from the parameters below), its page type, the release, and the website the visitor came from (host name only) |
| **Speed** | Core Web Vitals and other timings, web fonts, cache status, and the page elements and scripts behind slow results |
| **The device** | Phone, tablet or desktop, browser name, connection type and delay, and the approximate memory and number of processor cores |
| **The visitor** | Country, and the currency they're shopping in if your site sends it |
| **Errors** | JavaScript errors, failed requests and browser warnings. Emails, long numbers, IDs and tokens are removed from messages before they're stored |
| **An ID** | Random and new for every page view |

The browser sends the full page address and the address of the page before it. Before storing them, the server drops everything but the host name of the previous page, and all query parameters except the ones you keep. New sites keep campaign tags and page numbers (`utm_*`, `page` and `p`); change the list in Site settings.

## IP addresses

The server uses a visitor's IP address to:

- work out the country, on your own server, unless Cloudflare has already supplied it,
- limit floods of requests, for which it's held for about a minute,
- leave out traffic you've excluded, such as your office.

It isn't saved with the page view. Your own web server, proxy, CDN or hosting company may log IP addresses separately, so check those too.

## Optional extras

These are off, or send nothing, until you set them up:

- **Conversions** (Site settings): puts a random ID in the browser tab's session storage, so the page views in one visit can be linked to a conversion. The browser clears it when the tab closes. The conversion's name, value and currency are stored.
- **Console messages** (Site settings): also records your site's own `console.error` and `console.warn` messages, cleaned like other errors.
- **Custom dimensions and timings**: whatever labels and numbers your site sends. Labels are stored as they are.

## Where personal data could still get in

PerfWatch doesn't ask for personal data, but your website could put some in what it sends:

- **Page addresses.** A path such as `/account/jane-smith` is stored as it is. Only query parameters are removed.
- **Custom dimensions.** Never use emails, names or customer numbers as labels.
- **Query parameters you choose to keep.** Keep ones like `page`, not ones like `email`.
- **Error and console messages.** Cleaning catches common patterns, but not a name written in plain text.
- **Element names.** If your site puts a customer number in an element's `id`, it can appear in the slow elements.

## How long it's kept

| | Kept for |
| --- | --- |
| Page views | 13 months |
| Errors | 90 days |
| Backups | The last 7 on the server by default (1 to 60, in Settings), and any copies you send elsewhere |

Deleting a site in PerfWatch deletes everything collected for it, usually within a minute: page views, errors, lab tests, CrUX history, uptime checks and accessibility scans. The audit log keeps a note of who deleted the site and when. Backups made before then still hold its data until they're replaced, and restoring one brings the site and its data back.

## Who can see it

- People with a PerfWatch account, for the sites they're allowed to see, and anyone with a share link you've made.
- An AI assistant, if someone connects one with their own access token. It sees the same figures they can.
- Your backup storage, if you've set up copies off the server.

The tracking script contacts only your PerfWatch server.

## People who sign in to PerfWatch

This is separate from your website's visitors. PerfWatch stores the name and email address of each account, and uses cookies to keep people signed in. The audit log records sign-ins and changes with the person's IP address, for a year by default (`AUDIT_RETENTION_DAYS`).

## Do I need consent?

It depends on where your visitors are and on your own legal advice. Two sets of rules usually matter:

- **Data protection law**, such as the GDPR, covers personal data. An IP address can count, even when it's used briefly and not stored.
- **ePrivacy rules**, such as PECR in the UK, cover storing or reading information on someone's device. They can apply to analytics scripts that don't use cookies. Exemptions vary by country.

If you need consent first, load the snippet through your consent manager or tag manager so it only runs once the visitor agrees. You'll then have no speed data for visitors who say no.
