# Privacy: what PerfWatch collects

What the tracking scripts (`rum.js`, and `heat.js` if you turn on heatmaps) record about visitors to your website, what they leave out, and how long it's kept. Use it to write your own privacy notice or to answer a client's questions.

PerfWatch is self-hosted: visitor data goes to your own PerfWatch server, not to the PerfWatch project. You decide how it's used and what you tell visitors. This page describes the software and isn't legal advice.

## In short

- No cookies are set on visitors.
- Visitors' IP addresses aren't stored with the data. Only the country is.
- No names, email addresses, typed text or form contents are collected.
- Visitors aren't followed between websites, or from one visit to the next.
- Visitors can opt out, if you put [the checkbox](#letting-visitors-opt-out) on your site.

## What is stored for each page view

| | |
| --- | --- |
| **The page** | Its address without the query string (apart from the parameters below), its page type, the release, and the website the visitor came from (host name only) |
| **Speed** | Core Web Vitals and other timings, web fonts, cache status, and the page elements and scripts behind slow results |
| **The device** | Phone, tablet or desktop, browser name, connection type and delay, and the approximate memory and number of processor cores |
| **The visitor** | Country, and the currency they're shopping in if your site sends it |
| **Errors** | JavaScript errors, failed requests and browser warnings. Emails, long numbers, IDs and tokens are removed from messages before they're stored |
| **An ID** | Random and new for every page view |

The browser sends the full page address and the address of the page before it. Before storing them, the server drops everything but the host name of the previous page, and all query parameters except the ones you keep. New sites keep campaign tags and page numbers (`utm_*`, `page` and `p`); change the list in Site settings. Emails, long random tokens, and the numbers after words such as `order`, `customer` or `account` are replaced with `*` in page addresses, so `/order/view/100234` is stored as `/order/view/*`.

## IP addresses

The server uses a visitor's IP address to:

- work out the country, on your own server, unless Cloudflare has already supplied it,
- limit floods of requests, for which it's held for about a minute,
- leave out traffic you've excluded, such as your office.

It isn't saved with the page view. Your own web server, proxy, CDN or hosting company may log IP addresses separately, so check those too.

## Optional extras

These are off, or send nothing, until you set them up:

- **Conversions** (Site settings, off by default): puts a random ID in the browser tab's session storage, so the page views in one visit can be linked to a conversion. The browser clears it when the tab closes. The conversion's name, value and currency are stored. While this is off, none of them are stored, even if your site sends them. Storing an ID on the visitor's device can need their consent under ePrivacy rules, so turn this on only after you've checked that for your visitors.
- **Console messages** (Site settings): also records your site's own `console.error` and `console.warn` messages, cleaned like other errors.
- **Clicks and scrolling (heatmaps)** (Site settings): loads a second script, `heat.js`. For each page view it stores:
  - which page elements were clicked, named as in the page's code (such as `button.add-to-basket`), where inside the element, when, and whether the click seemed to do nothing or was one of several in quick succession,
  - how far down the page the visitor got, the page's height and the size of the browser window,
  - the page's address without its query string, its page type, the release, the type of device, and a random ID, new for every page view.

  It never records the text on the page, anything typed or which keys were pressed. It sets no cookies and stores nothing in the browser; it only reads whether the visitor has opted out. These records aren't linked to the speed data or to the visitor's country. Visitors whose browser sends [Global Privacy Control](https://globalprivacycontrol.org) are left out.

  **Single page views are only kept until their day is over.** Each record stays while its day (UTC) can still change, which is that day and the next. Then the day is added up and the records are deleted. What's left is daily totals for each page, device and release: how many page views there were, how many got how far down, and how many clicks each element had in each part of it. Totals have no IDs and no times, and can't be put back together into visits.

  **Nothing is shown for fewer than 10 page views**, whatever the filters, as that few could show what one visitor did. Within a larger group, small counts are shown as they are.

  They can only be seen by people who sign in, not through share links. If you choose to (Site settings), the monthly client report has a page of totals from them: the most clicked elements, clicks that went wrong and how far down people scroll. It leaves out elements met in fewer than 5 page views.

  To draw the clicks on, PerfWatch's lab browser also opens your busiest pages about once a week and takes a picture of each, for mobile, tablet and desktop. Someone signed in can also ask for a picture of any other page your visitors opened. It visits as a new visitor with nobody signed in, so the pictures show only what your site shows everyone. It saves the clicked elements' visible names from that visit too. Pictures never come from your visitors' browsers.
- **Custom dimensions and timings**: whatever labels and numbers your site sends. Labels are stored as they are.

## Where personal data could still get in

PerfWatch doesn't ask for personal data, but your website could put some in what it sends:

- **Page addresses.** Emails, long tokens, and order, customer and account numbers are replaced with `*`, but a name in a path such as `/account/jane-smith` is stored, as it can't be told from any other page. Numbers elsewhere, such as `/p/1234567`, are kept because they're usually products.
- **Custom dimensions.** Never use emails, names or customer numbers as labels.
- **Query parameters you choose to keep.** Keep ones like `page`, not ones like `email`.
- **Error and console messages.** Cleaning catches common patterns, but not a name written in plain text.
- **Element names.** If your site puts a customer number in an element's `id`, it can appear in the slow elements, and in the clicked ones if you record clicks. Emails and numbers of five digits or more are removed, but not shorter numbers or names.

## How long it's kept

| | Kept for |
| --- | --- |
| Page views (each visit's pages and loading times) | Once the 90-day clean-up is turned on in Settings, 90 days, then deleted. Until then, 13 months |
| Monthly figures from those page views, for client reports | Kept while the site exists. They hold totals only, no single page views. Their list of pages leaves out pages with fewer than 10 page views, so a saved report can list fewer pages than the live one |
| Errors | 90 days |
| Clicks and scrolling, single page views | Until the end of the next day (UTC), then deleted within about an hour. Not included in backups |
| Clicks and scrolling, daily totals | 90 days |
| Pictures of your pages, for the heatmaps | 90 days. Not included in backups |
| Backups | The last 7 on the server by default (1 to 60, in Settings), and any copies you send elsewhere |

Deleting a site in PerfWatch deletes everything collected for it, usually within a minute: page views, errors, clicks and scrolling, page pictures, lab tests, CrUX history, uptime checks and accessibility scans. The audit log keeps a note of who deleted the site and when. Backups made before then still hold its data until they're replaced, and restoring one brings the site and its data back.

## Who can see it

- People with a PerfWatch account, for the sites they're allowed to see, and anyone with a share link you've made (apart from clicks and scrolling). Share links show no visitor figures when fewer than 10 page views match the dates and filters, so they can't be narrowed down to one visitor.
- An AI assistant, if someone connects one with their own access token. It sees the same figures they can.
- Whoever you send the monthly client report to. It holds totals, not single page views.
- Your backup storage, if you've set up copies off the server.

The tracking scripts contact only your PerfWatch server.

## Letting visitors opt out

Put this on your privacy page, or anywhere else on your site that loads the snippet:

```html
<label><input type="checkbox" data-perfwatch-opt-out> Don't measure my visits</label>
```

It shows the visitor's current choice. Ticking it stops both scripts at once in that browser, including the page they're on, and clears the tab's visit ID if there is one. Nothing is sent to PerfWatch about the choice.

For a button of your own, or a checkbox added after the page has loaded, call `PerfWatch.optOut()` and `PerfWatch.optIn()`, and read `PerfWatch.optedOut()`.

- The choice is kept in the browser's local storage until the visitor unticks it or clears their browsing data. Browsers keep it separately for each address, so `www.shop.com` and `blog.shop.com` each need their own checkbox. Safari can delete it after seven days without a visit.
- If you load the snippet through a consent manager, the checkbox only works once the snippet has loaded.

## People who sign in to PerfWatch

This is separate from your website's visitors. PerfWatch stores the name and email address of each account, and uses cookies to keep people signed in. The audit log records sign-ins and changes with the person's IP address, for a year by default (`AUDIT_RETENTION_DAYS`).

## Do I need consent?

It depends on where your visitors are and on your own legal advice. Two sets of rules usually matter:

- **Data protection law**, such as the GDPR, covers personal data. An IP address can count, even when it's used briefly and not stored.
- **ePrivacy rules**, such as PECR in the UK, cover storing or reading information on someone's device. They can apply to analytics scripts that don't use cookies. Exemptions vary by country.

Some countries let you measure how your site is used without asking first, on conditions. What we found in December 2026:

| | Without consent? | Conditions that fall to you |
| --- | --- | --- |
| **UK** | Statistics about how your site is used, to improve it, can be [exempt](https://ico.org.uk/for-organisations/direct-marketing-and-privacy-and-electronic-communications/guidance-on-the-use-of-storage-and-access-technologies/what-are-the-exceptions/). The regulator's examples include average scroll depth, hits on sections of a page and loading speeds | Tell visitors clearly, give them a simple and free way to object, and use it only to improve your site |
| **France** | Audience measurement can be [exempt](https://www.cnil.fr/sites/default/files/2025-07/outil_d_auto-evaluation_mesure_d_audience.pdf), including link and button clicks and scroll statistics | As above. Also turn off campaign tags (take `utm_*` out of the query parameters you keep), conversions and custom labels that describe a person |
| **Elsewhere in the EU** | Differs by country. An EU-wide exemption has been proposed but isn't law | Check the country's regulator |

Heatmaps were built to meet the UK and French conditions: daily totals, a minimum of 10 page views, no link to anything else, and a way to opt out. They still need you to add the checkbox and tell visitors. Once the 90-day clean-up is on, page speed data is kept as one record per page view for 90 days, then deleted; until then it's kept for 13 months.

The plain page speed snippet was designed with those UK and French conditions in mind: it sets no cookies, and a page view isn't stored with the visitor's IP address. Once the clean-up is on, its single page views are deleted after 90 days, and only totals are kept after that. Turn conversions off (it's off by default) and don't add anything that identifies a person. Whether you need consent or a privacy notice is still for you and your own adviser to decide. The regulators decide, not us, so take advice if it matters to you. No regulator has approved PerfWatch.

### Wording for your privacy notice

Change it to fit what you've turned on:

> We measure how quickly our pages load and how they're used, so we can fix and improve them. This records the page, loading times, errors, your type of device, browser and connection, and your country. *[Only once the 90-day clean-up is on:]* We keep each visit's records for 90 days. *[With heatmaps:]* It also counts which buttons and links are clicked and how far down pages people scroll, which we keep only as daily totals. It never records what you type, and we don't store your IP address with it. We run this ourselves and don't share it with advertisers. You can opt out here: *[the checkbox]*.

If you need consent first, load the snippet through your consent manager or tag manager so it only runs once the visitor agrees. You'll then have no speed data for visitors who say no.
