# Privacy: what PerfWatch collects

What the tracking scripts (`rum.js`, and `heat.js` if you turn on heatmaps) record about visitors to your website, what they leave out, and how long it's kept. Use it to write your own privacy notice or to answer a client's questions.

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
- **Clicks and scrolling (heatmaps)** (Site settings): loads a second script, `heat.js`. For each page view it stores:
  - which page elements were clicked, named as in the page's code (such as `button.add-to-basket`), where inside the element, when, and whether the click seemed to do nothing or was one of several in quick succession,
  - how far down the page the visitor got, the page's height and the size of the browser window,
  - the page's address without its query string, its page type, the release, the type of device, and a random ID, new for every page view.

  It never records the text on the page, anything typed or which keys were pressed. It sets no cookies and stores nothing in the browser. These records aren't linked to the speed data or to the visitor's country. They can only be seen by people who sign in, not through share links.

  To draw the clicks on, PerfWatch's lab browser also opens your busiest pages about once a week and takes a picture of each, for mobile and desktop. Someone signed in can also ask for a picture of any other page your visitors opened. It visits as a new visitor with nobody signed in, so the pictures show only what your site shows everyone. It saves the clicked elements' visible names from that visit too. Pictures never come from your visitors' browsers.
- **Custom dimensions and timings**: whatever labels and numbers your site sends. Labels are stored as they are.

## Where personal data could still get in

PerfWatch doesn't ask for personal data, but your website could put some in what it sends:

- **Page addresses.** A path such as `/account/jane-smith` is stored as it is. Only query parameters are removed.
- **Custom dimensions.** Never use emails, names or customer numbers as labels.
- **Query parameters you choose to keep.** Keep ones like `page`, not ones like `email`.
- **Error and console messages.** Cleaning catches common patterns, but not a name written in plain text.
- **Element names.** If your site puts a customer number in an element's `id`, it can appear in the slow elements, and in the clicked ones if you record clicks. Emails and numbers of five digits or more are removed from the clicked ones.

## How long it's kept

| | Kept for |
| --- | --- |
| Page views | 13 months |
| Errors | 90 days |
| Clicks and scrolling | 90 days |
| Pictures of your pages, for the heatmaps | 90 days. Not included in backups |
| Backups | The last 7 on the server by default (1 to 60, in Settings), and any copies you send elsewhere |

Deleting a site in PerfWatch deletes everything collected for it, usually within a minute: page views, errors, clicks and scrolling, page pictures, lab tests, CrUX history, uptime checks and accessibility scans. The audit log keeps a note of who deleted the site and when. Backups made before then still hold its data until they're replaced, and restoring one brings the site and its data back.

## Who can see it

- People with a PerfWatch account, for the sites they're allowed to see, and anyone with a share link you've made (apart from clicks and scrolling).
- An AI assistant, if someone connects one with their own access token. It sees the same figures they can.
- Your backup storage, if you've set up copies off the server.

The tracking scripts contact only your PerfWatch server.

## People who sign in to PerfWatch

This is separate from your website's visitors. PerfWatch stores the name and email address of each account, and uses cookies to keep people signed in. The audit log records sign-ins and changes with the person's IP address, for a year by default (`AUDIT_RETENTION_DAYS`).

## Do I need consent?

It depends on where your visitors are and on your own legal advice. Two sets of rules usually matter:

- **Data protection law**, such as the GDPR, covers personal data. An IP address can count, even when it's used briefly and not stored.
- **ePrivacy rules**, such as PECR in the UK, cover storing or reading information on someone's device. They can apply to analytics scripts that don't use cookies. Exemptions vary by country.

If you need consent first, load the snippet through your consent manager or tag manager so it only runs once the visitor agrees. You'll then have no speed data for visitors who say no.
