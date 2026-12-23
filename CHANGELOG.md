# Changelog

What changed in each PerfWatch release, newest first. Written by `deploy/changelog.sh` from the git history.

## [1.9.9](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.9) - 2026-12-23

- Changelog for 1.9.9
- The monthly report says when measuring began, if that was partway through the month (fixes #55)

## [1.9.8](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.8) - 2026-12-23

- Changelog for 1.9.8
- Clearer wording on the report cover, and Google's bars show poor visits in red (fixes #53)

## [1.9.7](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.7) - 2026-12-23

- Changelog for 1.9.7
- The monthly report judges all devices when mobile visits didn't measure LCP, INP and CLS, so one mobile visit can't hide the verdict

## [1.9.6](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.6) - 2026-12-23

- Changelog for 1.9.6
- The monthly report and the overview say which way a quiet site's Core Web Vitals point, and the report shows Google's result beside them or says it isn't connected

## [1.9.5](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.5) - 2026-12-23

- Changelog for 1.9.5
- The monthly report needs 50 visits for each Core Web Vital before it gives a verdict, and one visit reads "1 page view"

## [1.9.4](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.4) - 2026-12-23

- Changelog for 1.9.4
- The monthly report's PDF prints its ticks and crosses, has no dark box on the cover, and keeps lab tests clear of the footer

## [1.9.3](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.3) - 2026-12-23

- Changelog for 1.9.3
- The monthly report's cover says whether its Core Web Vitals verdict is for mobile or all devices

## [1.9.2](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.2) - 2026-12-23

- Changelog for 1.9.2
- The monthly report explains its Core Web Vitals verdict, shows Google's own result beside it, and no longer counts missing data as a failure
- README points to the Laravel package

## [1.9.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.1) - 2026-12-22

- Changelog for 1.9.1
- The API's list of monthly reports has a link to each report
- A documentation page for the API, built from the guide and the API's own description and published with GitHub Pages

## [1.9.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.9.0) - 2026-12-22

- Changelog for 1.9.0
- API security review: links in an answer can't be forged by another caller, figures from fewer than 10 page views are never shown, and a new token can't be read with the Back button after signing out
- Pin the redis extension to 6.3.0 so the app image builds again
- A read-only API lets other systems, such as an agency's own dashboard, show PerfWatch's figures
- Numbers as page types or releases no longer break a page, and heavy queries are limited
- The Lab page and System status show how often PageSpeed Insights tests fail
- Scheduled jobs' output and errors go to the scheduler's log
- PageSpeed Insights tests that time out are tried again, and give up sooner
- The Google API key no longer appears in stored PageSpeed Insights errors

## [1.8.2](https://github.com/getperfwatch/perfwatch/releases/tag/v1.8.2) - 2026-12-21

- Changelog for 1.8.2
- ClickHouse's own logs no longer fill its memory on small servers, which caused occasional 500s

## [1.8.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.8.1) - 2026-12-20

- Changelog for 1.8.1

## [1.8.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.8.0) - 2026-12-20

- Changelog for 1.8.0
- Page views are kept for 90 days, then only monthly totals

## [1.7.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.7.0) - 2026-12-19

- Changelog for 1.7.0
- Heatmaps, step 5: clicks and scrolling are kept only as daily totals, with an opt-out checkbox for visitors, a comparison of two periods or releases, tablet pictures and an optional page in the client report.
- Less that could identify a visitor is stored or shown: conversions are only kept when a site has them on, emails, tokens and customer numbers are taken out of page addresses and element names, and share links need at least 10 page views.
- Heatmaps, step 4: clicks are drawn over a picture of the page, for mobile and desktop, with a line at the typical fold.
- The number beside Overview in the menu now says what it counts
- Heatmaps, step 3: the Clicks & scrolling page shows rage clicks, dead clicks, the most clicked elements and how far down visitors get.
- Heatmaps, step 2: heat.js records clicks, scroll depth, and rage and dead clicks.
- Heatmaps, step 1: an opt-in setting for each site, off by default, with its own script, endpoint, queue and tables.

## [1.6.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.6.0) - 2026-12-19

- Changelog for 1.6.0
- The lab report download test no longer fails once its fixed date is more than 30 days old
- Deleting a site deletes its collected data: page views, errors, lab tests, CrUX history, uptime checks and accessibility scans go within a minute, from a scheduled job that retries if ClickHouse is down, and a daily sweep clears data left by sites deleted before now.
- Privacy page: what PerfWatch collects, where it's kept and for how long, linked from the README, the self-hosting guide, Help and Install

## [1.5.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.5.1) - 2026-12-18

- Changelog for 1.5.1
- Scheduled jobs no longer stop after a few days: the scheduler and lab worker containers now clear up their finished processes (init: true), which used to pile up until the container couldn't start anything, silently stopping the beacon flush, lab tests, uptime checks, alerts and backups
- The Uptime page passes the accessibility self-scan with data on it: the history strip is an image with a label that sums up the checks, and it fits a 320px phone screen.

## [1.5.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.5.0) - 2026-12-18

- The device buttons fit a 320px phone screen: words only, smaller and tighter below 640px, so the page no longer scrolls sideways
- Changelog for 1.5.0
- make deploy rolls back by itself again: the health check was reading the rest of the script from stdin, so a release that didn't start stayed live and the deploy still reported success; a failed build now rolls back too.
- The Upgrade page puts the update command for this install first, with the other ways under "Installed another way?": install.sh, setup-server.sh and make deploy record themselves in .env (PERFWATCH_INSTALL), and older installs are worked out from COMPOSE_FILE or Coolify's variables.
- Every signed-in user sees the PerfWatch version at the foot of the sidebar (a link to Upgrade for admins); update checks and the changelog point at getperfwatch/perfwatch; make up stamps the version from git, and every git describe matches only vX.Y.Z tags so the moving v1 tag no longer turns the version into "1-7-g…"
- The device filter is a row of buttons (All devices, Mobile, Tablet when there's tablet data, Desktop) instead of a dropdown, so the device in view is always visible and one click away; a radio group for assistive tech, and no separate chip for it
- Metric charts show soft good, needs-improvement and poor bands behind the line, and their axis always reaches past the poor limit so all three show; Lab score charts use Lighthouse's own bands and the Overview and CrUX "% good" charts tint the pass zone above 75%.
- The GitHub organisation is getperfwatch, now created: the move plan names it in place of the placeholder and marks that step done
- A plan for moving PerfWatch from the benwake1 account to a GitHub organisation: what the transfer carries, the container images it doesn't, and the references to change
- An admin Upgrade page shows which version this is, the release notes of anything newer on GitHub, and how to update for each kind of install.

## [1.4.4](https://github.com/getperfwatch/perfwatch/releases/tag/v1.4.4) - 2026-12-09

- Lab worker: the stopped-task skip comes first, before calibration, and is tested (taskStopped and handleLab exported; test/stopped.test.js)

## [1.4.3](https://github.com/getperfwatch/perfwatch/releases/tag/v1.4.3) - 2026-12-09

- Lab worker: minimatch 11.0.12 (was 11.0.8), for the low-severity shared matcher cache advisory (Dependabot alert 1)
- Prettier formatting for the Checks and Site settings wording
- A staging check that CI gives up on (timeout or cancelled job) is stopped in PerfWatch through DELETE /api/checks/{id}, and the lab worker skips a stopped check's queued tests, so they can't run later against the next deploy.

## [1.4.2](https://github.com/getperfwatch/perfwatch/releases/tag/v1.4.2) - 2026-12-09

- CI configs lock staging from the pull request's deploy until its check has finished, so two pull requests can't deploy over each other: on GitHub a concurrency group on the staging job (the second waits), on Bitbucket a stage with deployment: staging around both steps (Bitbucket halts the second until someone presses Resume).

## [1.4.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.4.1) - 2026-12-08

- Ready-made CI configs are a whole deploy pipeline, with PerfWatch's step after each deploy (the staging check after the pull request's staging deploy, the release marker after the live deploy), and always include the staging check, with a placeholder address until the site has a staging host.

## [1.4.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.4.0) - 2026-12-08

- The CI script tests exit 0 under dash: waiting for the stopped mock server no longer ends them with its 143 under set -e
- On a GitHub pull request the release is the pull request's own commit, not the temporary merge commit GITHUB_SHA names
- The CI docs, templates, Help and Site settings say how it fits a release: on a pull request, deploy to staging and then check it (the check tests whatever staging serves, so it comes after the staging deploy); once merged and live, mark the release, whose verdict measures what the change did for real visitors
- Staging checks report on the pull request, on GitHub and Bitbucket: one script, integrations/ci/perfwatch.sh (sh, curl and jq), marks releases or runs a check, writes perfwatch-report/junit.xml and report.md, and on GitHub posts the result as a comment (updated in place on later pushes) plus the job summary and annotations; on Bitbucket it adds a Code Insights report and the Tests tab without a token, and a comment with PERFWATCH_BITBUCKET_TOKEN.

## [1.3.2](https://github.com/getperfwatch/perfwatch/releases/tag/v1.3.2) - 2026-12-08

- A new install can only be claimed by its owner: in production, /setup creates the first admin only with SETUP_TOKEN, given as the first-visit link APP_URL/setup?token=… (compared in constant time).

## [1.3.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.3.1) - 2026-12-08

- The accessibility MCP tool says when a scan is running and reads one that has finished: it marks the latest scan done when all its pages are in (only get-task-result did, so a finished first scan read as nothing until it was polled), and a running scan is in the data as running_scan with its task id and pages done and expected, and in the text, alongside the last finished scan's grades when there is one

## [1.3.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.3.0) - 2026-12-08

- The pages table's "/" link, whose path sits in a code element, is named "/ (home page)" too; Prettier formatting
- Links whose text is only "/" (the home page's path, in the pages table and the lab card headings) are named "/ (home page)", so screen readers don't read just "slash" and the new punctuation-only link rule passes on PerfWatch's own pages
- Accessibility scans answer more questions themselves and are scored against GOV.UK's audit: when every page scanned has no form fields, forms, drag, motion or keyboard shortcuts, the criteria about them (1.3.5, 2.1.4, 2.5.1, 2.5.4, 2.5.7 and 3.3.1 to 3.3.7) are marked not on the pages scanned, with the reason, on the Accessibility page, in the conformance report and in the MCP tool; it never counts as a pass and a person's answer overrides it.

## [1.2.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.2.0) - 2026-12-08

- Contrast over images takes less time: Chrome compresses its screenshots with its faster lossless setting (optimizeForSpeed), and after each scroll it waits for two frames and 50 ms instead of a fixed 150 ms.
- Accessibility scans of full-tier desktop pages take about a fifth less time.
- Accessibility scans are steadier and say what they couldn't do, and the scanner's results on 11 public sites are published each week.
- Accessibility scans finish the C1 rules: pw-resize-text (1.4.4) zooms each desktop page to 200% (683x384 at scale 2, as browser zoom does) and fails text newly cut off, with pw-resize-overlap and "…" hints for a person; pw-language (3.1.1) uses franc on 300-character pieces of main text and fails a page whose lang names another language, with pw-language-parts (3.1.2) hinting long passages in another language; pw-autocomplete-purpose (1.3.5) fails name, email, phone, address and card fields known from their type, name or id with no, off or the wrong autocomplete, and hints ones known only from their label, skipping search, filters, other people's details and region pickers; pw-colour-only (1.4.1) hints links in text told apart only by colour with no cue on hover and focus, and fields that only change colour after an empty submit; pw-reading-order (1.3.2) hints content CSS shows ahead of where the code puts it.
- The Users page and the README show what each role can do, in one grid for viewers, accessibility testers and admins: which sites they see, which tests they can run, release notes, hand-recorded accessibility results, and the site, sharing and install settings only admins can change.
- The reset-password page offers "Send me a new link" only when email is set up.
- ClickHouse queries reuse their connections, slow uploads can no longer stall the app, and PHP accepts the 20 MB sitemap uploads the app allows.
- The app runs Laravel in FrankenPHP's worker mode (Octane), so each worker boots once and keeps its Redis, Postgres and ClickHouse connections open.

## [1.1.1](https://github.com/getperfwatch/perfwatch/releases/tag/v1.1.1) - 2026-12-06

- git blame skips the Prettier reformat
- Reformat the frontend with Prettier
- Add Prettier to the frontend, with a format check in CI

## [1.1.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.1.0) - 2026-12-05

- A release scan takes its pages in the order the previous scan queued them, which that scan now saves on its task.
- The release-scan tier test pins its scan rows to one second, so they're always in URL order.
- The production override also serves plain HTTP on port 8080 inside Docker, through the image's own Caddyfile, so update.sh's health check and the lab worker's PDF reports (app:8080) work on setup-server.sh installs.
- The one-command installers run the prebuilt public images instead of building on the server: setup-server.sh pulls docker-compose.images.yml with the production override and install.sh pulls docker-compose.images.yml, both keep building from source behind --build, honour and save PERFWATCH_VERSION, write COMPOSE_FILE and BACKUP_PATH=./backups to .env so plain docker compose commands and backups match, and remove PerfWatch images nothing uses after an update.
- README has suggested server specs and a step-by-step installation guide for people new to servers: get a server, point a domain at it, install Docker, clone, run setup-server.sh, create the admin account, rename it with APP_NAME or the dashboard branding, add a site, day-one settings, updating, and trying it locally first.
- Example site names in code comments and tests are a generic Acme demo instead of a real store's name: /sites/8-acme-demo/..., demo.acme.example
- The prebuilt images are public: Portainer no longer needs a ghcr.io registry and token first, and the Images workflow's comment says anyone can pull them
- Design notes in docs/plans stay local: they're no longer tracked, .gitignore keeps them out, and the README's folder list drops them

## [1.0.0](https://github.com/getperfwatch/perfwatch/releases/tag/v1.0.0) - 2026-12-01

- First release.
