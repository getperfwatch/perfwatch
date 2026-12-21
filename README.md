# Accessibility scanner calibration

Every week GitHub Actions scans the same 11 public pages, at desktop and mobile sizes, with PerfWatch's accessibility scanner (the code in [`lab-worker/`](https://github.com/getperfwatch/perfwatch/tree/main/lab-worker), as it is on `main`) and publishes what it found here. It's how we check the scanner on real sites, not just on test pages, and you can check it too.

The pages are from sites that take care over accessibility (they have few real problems, so anything flagged there is the first place to look for a mistake of ours) and busy shops (pop-ups, carousels, menus and drawers, where checks most often go wrong).

Failures are counted at WCAG levels A and AA, which most laws and accessibility policies ask for, and AAA apart: W3C doesn't recommend requiring AAA for whole sites, and few sites meet all of it.

**This isn't a judgement of these sites.** It's one automated scan of one page each, and automated checks find only some accessibility problems. Something counted as failing here may be a real problem, or a mistake of ours: each new rule is tried on these pages before it ships, and a failure we found to be wrong is fixed before release.

## Latest run: 2026-12-21

- Scanner code: [`e0a2f8f`](https://github.com/getperfwatch/perfwatch/commit/e0a2f8fc4aaa156efac2fcab2960b996ed0d9303); axe-core 4.14.0
- Pages that loaded: 22 of 22 page scans
- Known-answer tests: all 99 passed. These scan test pages with problems put there on purpose, next to correct markup that looks like them, and check each problem is found and the correct markup isn't flagged.

| Page | Size | Rules failing (A, AA) | Elements failing (A, AA) | Elements failing AAA | To check by hand | Scan time | Checks that didn’t finish |
|---|---|---:|---:|---:|---:|---:|---|
| gov.uk | desktop | 0 | 0 | 82 | 97 | 12 s | none |
| gov.uk | mobile | 0 | 0 | 62 | 68 | 6 s | none |
| bbc.co.uk | desktop | 2 | 27 | 57 | 84 | 23 s | none |
| bbc.co.uk | mobile | 2 | 27 | 25 | 91 | 10 s | none |
| en.wikipedia.org/wiki/Web_accessibility | desktop | 7 | 35 | 274 | 322 | 28 s | none |
| en.wikipedia.org/wiki/Web_accessibility | mobile | 2 | 2 | 107 | 12 | 8 s | none |
| developer.mozilla.org/en-US/ | desktop | 1 | 16 | 63 | 19 | 12 s | none |
| developer.mozilla.org/en-US/ | mobile | 1 | 16 | 54 | 3 | 5 s | none |
| design-system.service.gov.uk | desktop | 1 | 1 | 76 | 29 | 6 s | none |
| design-system.service.gov.uk | mobile | 0 | 0 | 48 | 1 | 5 s | none |
| screwfix.com | desktop | 8 | 50 | 132 | 81 | 11 s | none |
| screwfix.com | mobile | 4 | 11 | 57 | 37 | 10 s | none |
| allbirds.co.uk | desktop | 3 | 4 | 30 | 35 | 18 s | none |
| allbirds.co.uk | mobile | 3 | 5 | 27 | 17 | 10 s | none |
| johnlewis.com | desktop | 0 | 0 | 50 | 72 | 19 s | none |
| johnlewis.com | mobile | 0 | 0 | 42 | 54 | 11 s | none |
| ikea.com/gb/en/ | desktop | 4 | 7 | 63 | 130 | 24 s | none |
| ikea.com/gb/en/ | mobile | 0 | 0 | 56 | 88 | 13 s | none |
| nhs.uk | desktop | 0 | 0 | 64 | 28 | 8 s | none |
| nhs.uk | mobile | 0 | 0 | 53 | 4 | 6 s | none |
| github.com | desktop | 4 | 25 | 82 | 233 | 64 s | reduced motion |
| github.com | mobile | 3 | 10 | 64 | 116 | 19 s | none |

"To check by hand" counts elements a check couldn't decide on its own; the app lists them for a person to look at and never counts them as failures.

## Rules that failed

Rules starting `pw-` are PerfWatch's own; the rest are axe-core's.

| Rule | Level | What it checks | Page scans | Elements | Where |
|---|---|---|---:|---:|---|
| `label-content-name-mismatch` | A | Elements must have their visible text as part of their accessible name | 8 | 67 | bbc.co.uk, en.wikipedia.org/wiki/Web_accessibility (desktop), screwfix.com, ikea.com/gb/en/ (desktop), github.com |
| `target-size` | AA | All touch targets must be 24px large, or leave sufficient space | 7 | 56 | en.wikipedia.org/wiki/Web_accessibility (desktop), developer.mozilla.org/en-US/, screwfix.com, github.com |
| `pw-contrast-pixels` | AA | Text needs a contrast of at least 4.5:1 with what’s behind it, 3:1 when large (PerfWatch check: text over images or gradients, measured from the page’s pixels) | 4 | 20 | screwfix.com, allbirds.co.uk |
| `pw-text-spacing` | AA | Text must not be cut off when people increase line, letter and word spacing (PerfWatch check) | 3 | 18 | en.wikipedia.org/wiki/Web_accessibility (desktop), screwfix.com (desktop), github.com (desktop) |
| `color-contrast` | AA | Elements must meet minimum color contrast ratio thresholds | 3 | 17 | en.wikipedia.org/wiki/Web_accessibility (desktop), screwfix.com |
| `link-in-text-block` | A | Links must be distinguishable without relying on color | 2 | 4 | en.wikipedia.org/wiki/Web_accessibility |
| `pw-hover-content` | AA | Content shown on hover or focus must close with Escape, stay while the pointer is over it, and not vanish by itself (PerfWatch check) | 2 | 2 | allbirds.co.uk (desktop), ikea.com/gb/en/ (desktop) |
| `pw-reflow` | AA | Content must fit 320 CSS pixels wide without scrolling sideways (PerfWatch check) | 2 | 2 | allbirds.co.uk (mobile), github.com (mobile) |
| `pw-focus-obscured` | AA | Focused elements must not be hidden behind sticky headers, footers or banners (PerfWatch check) | 1 | 25 | screwfix.com (desktop) |
| `link-name` | A | Links must have discernible text | 1 | 6 | en.wikipedia.org/wiki/Web_accessibility (desktop) |
| `aria-valid-attr-value` | A | ARIA attributes must conform to valid values | 1 | 3 | allbirds.co.uk (mobile) |
| `pw-alt-quality` | A | Text alternatives must describe the image, not name its file or say only “image” (PerfWatch check) | 1 | 3 | ikea.com/gb/en/ (desktop) |
| `pw-focus-visible` | AA | Keyboard focus must be visible (PerfWatch check: nothing changed when the element got focus) | 1 | 3 | github.com (desktop) |
| `pw-label-in-name` | A | A control’s accessible name must contain the text it shows, so speech users can say what they see (PerfWatch check: aria-label or aria-labelledby that leaves out the visible words) | 1 | 2 | screwfix.com (desktop) |
| `button-name` | A | Buttons must have discernible text | 1 | 1 | bbc.co.uk (mobile) |
| `definition-list` | A | <dl> elements must only directly contain properly-ordered <dt> and <dd> groups, <script>, <template> or <div> elements | 1 | 1 | en.wikipedia.org/wiki/Web_accessibility (desktop) |
| `frame-title` | A | Frames must have an accessible name | 1 | 1 | bbc.co.uk (desktop) |
| `label` | A | Form elements must have labels | 1 | 1 | en.wikipedia.org/wiki/Web_accessibility (mobile) |
| `pw-autocomplete-purpose` | AA | Fields that ask for the person’s own details need the right autocomplete value, so browsers can fill them in (PerfWatch check: what a field asks for, from its type, name and label) | 1 | 1 | allbirds.co.uk (desktop) |
| `pw-keyboard-trap` | A | Keyboard focus must be able to move away from every element (PerfWatch check: Tab stayed put) | 1 | 1 | ikea.com/gb/en/ (desktop) |
| `pw-link-purpose` | A | A link’s purpose must be clear from its text, or its text with the sentence, list item, table cell or heading around it (PerfWatch check: links like “read more” or “click here”; English pages only) | 1 | 1 | design-system.service.gov.uk (desktop) |
| `pw-non-text-contrast` | AA | Form field edges, icons and focus indicators need a contrast of at least 3:1 with what’s next to them (PerfWatch check) | 1 | 1 | screwfix.com (desktop) |
| `pw-target-size-enhanced` | AAA | Controls should be at least 44 by 44 CSS pixels (PerfWatch check; links in a sentence and controls the browser draws are exempt) | 22 | 525 | gov.uk, bbc.co.uk, en.wikipedia.org/wiki/Web_accessibility, developer.mozilla.org/en-US/, design-system.service.gov.uk, screwfix.com, allbirds.co.uk, johnlewis.com, ikea.com/gb/en/, nhs.uk, github.com |
| `color-contrast-enhanced` | AAA | Elements must meet enhanced color contrast ratio thresholds | 19 | 822 | gov.uk, bbc.co.uk (desktop), en.wikipedia.org/wiki/Web_accessibility, developer.mozilla.org/en-US/, design-system.service.gov.uk, screwfix.com, johnlewis.com, ikea.com/gb/en/, nhs.uk, github.com |
| `pw-focus-appearance` | AAA | The focus indicator should be at least 2 CSS pixels thick around the element and have a contrast of at least 3:1 with how it looked before (PerfWatch check: outlines and borders measured on each element Tab reaches; the browser’s own focus ring is exempt) | 7 | 72 | gov.uk (desktop), bbc.co.uk (desktop), en.wikipedia.org/wiki/Web_accessibility (desktop), design-system.service.gov.uk (desktop), ikea.com/gb/en/ (desktop), nhs.uk (desktop), github.com (desktop) |
| `pw-contrast-pixels-enhanced` | AAA | Text needs a contrast of at least 7:1 with what’s behind it, 4.5:1 when large (PerfWatch check: text over images or gradients, measured from the page’s pixels) | 7 | 55 | en.wikipedia.org/wiki/Web_accessibility, screwfix.com, allbirds.co.uk, github.com (mobile) |
| `pw-visual-presentation` | AAA | Paragraphs should not be justified, should have line spacing of at least 1.5, and lines of no more than 80 characters (PerfWatch check) | 5 | 43 | bbc.co.uk (desktop), developer.mozilla.org/en-US/ (desktop), design-system.service.gov.uk (desktop), nhs.uk (desktop), github.com (desktop) |
| `pw-link-purpose-only` | AAA | A link’s text should say where it goes on its own (PerfWatch check: links like “read more”, and the same text going to different places; English pages only) | 5 | 17 | design-system.service.gov.uk (desktop), screwfix.com (desktop), johnlewis.com (desktop), ikea.com/gb/en/ (desktop), github.com (desktop) |
| `pw-focus-obscured-enhanced` | AAA | Focused elements should not be even partly hidden behind sticky headers, footers or banners (PerfWatch check) | 3 | 34 | bbc.co.uk (desktop), screwfix.com (desktop), allbirds.co.uk (desktop) |

## Since the last run (2026-12-15)

The worker code or axe changed since last week (worker d6380873ed50464b49d2c46a2ee0da6cf0b12752 → e0a2f8fc4aaa156efac2fcab2960b996ed0d9303, axe 4.14.0 → 4.14.0), so nothing is flagged: changes of ours are checked when they're made. Counts that moved:

| Page | Rule | Kind | Last week | This week |
|---|---|---|---:|---:|
| desktop https://www.bbc.co.uk/ | `pw-focus-obscured-enhanced` | failing | 2 | 6 |
| desktop https://en.wikipedia.org/wiki/Web_accessibility | `target-size` | to check | 32 | 0 |
| desktop https://en.wikipedia.org/wiki/Web_accessibility | `nested-interactive` | failing | 32 | 0 |
| mobile https://www.screwfix.com/ | `pw-status-messages` | to check | 6 | 0 |
| desktop https://www.johnlewis.com/ | `pw-abbreviations` | to check | 1 | 4 |
| desktop https://www.johnlewis.com/ | `color-contrast` | to check | 3 | 38 |
| desktop https://www.johnlewis.com/ | `color-contrast-enhanced` | failing | 0 | 21 |
| desktop https://www.johnlewis.com/ | `color-contrast-enhanced` | to check | 0 | 12 |
| desktop https://www.johnlewis.com/ | `aria-prohibited-attr` | to check | 0 | 6 |
| desktop https://www.ikea.com/gb/en/ | `color-contrast-enhanced` | to check | 0 | 4 |
| desktop https://www.ikea.com/gb/en/ | `pw-link-purpose-only` | to check | 2 | 6 |
| desktop https://www.ikea.com/gb/en/ | `pw-dialog-focus` | failing | 3 | 0 |
| desktop https://www.ikea.com/gb/en/ | `identical-links-same-purpose` | to check | 2 | 6 |
| mobile https://www.ikea.com/gb/en/ | `identical-links-same-purpose` | to check | 0 | 3 |

Wikipedia shows its fundraising banner on some loads and not others, so its counts vary on their own.

## GOV.UK's accessibility tool audit

GDS's [accessibility tool audit](https://alphagov.github.io/accessibility-tool-audit/) has 142 test pages, each with one accessibility barrier put there on purpose, and published how 13 tools did on them in 2018. Each week we scan every test page at desktop size. A test counts as found when a rule about that barrier fails, and flagged when a rule about it asks a person to check; a rule failing on the page for another reason doesn't count. Which rules count for each test is in [`lab-worker/benchmark.json`](https://github.com/getperfwatch/perfwatch/blob/main/lab-worker/benchmark.json).

| Tool | Found | Found or flagged |
|---|---:|---:|
| **PerfWatch, 2026-12-21** | **48 (34%)** | **68 (48%)** |
| PerfWatch, 2026-12-15 | 48 (34%) | 68 (48%) |
| SortSite (2018) | 35% | 35% |
| Tenon (2018) | 32% | 34% |
| axe (2018) | 29% | 30% |
| FAE (2018) | 25% | 50% |
| WAVE (2018) | 19% | 40% |

The 2018 figures come from GDS's `tests.json`, scored the same way.

Found here and by no tool in 2018: Focus not visible; Inadequate line height used; Long lines of text; Form control that changes context without warning; Inadequately-sized clickable targets found; Keyboard trap; Dropdown navigation - only the top level items receive focus; Tooltips don't receive keyboard focus; visibility:hidden used to visually hide content when it should be available to screenreader; display:none used to visually hide content when it should be available to screenreader.

<details><summary>Not found or flagged: 74</summary>

- **Content:** Content identified by location; Plain language is not used; Content is not in correct reading order in source code
- **Page Layout:** Wide page forces users to scroll horizontally
- **Colour and Contrast:** Colour alone is used to convey content
- **Typography:** All caps text found; Italics used on long sections of text; Very small text found
- **Language of content:** Text language changed without required change in direction; lang attribute not used to identify change of language; Text language is in the wrong direction; html element has lang attribute set to wrong language; lang attribute used to identify change of language, but with wrong language
- **Page Title:** Inappropriate page title
- **Headings:** Text formatting used instead of an actual heading
- **Lists:** List not marked up as a list
- **Tables:** Table with column headers and double row headers; Table has no scope attributes; Table with inconsistent numbers of columns in rows; Table is missing a caption; Table with some empty cells
- **Images:** Image has alt and title that are different; Image with presentation role has non-empty alt; Background image that conveys information does not have a text alternative; Image has empty alt and non-empty title; A distraction is present, an animated gif; Image that conveys information has an empty alt attribute; Image that conveys information has inappropriate alt text; Image with partial text alternative
- **Multimedia:** Flashing content doesn't have warning
- **Links:** Link to javascript, invalid hypertext reference; Link launches new window with no warning; Links not separated by printable characters; Link text with identical title; Links to a sound file, no transcript; Link to PDF does not include information on file format and file size; Link to #, invalid hypertext reference; Link text does not make sense out of context; Link not clearly identifiable and distinguishable from surrounding text; Link to a multimedia file, no transcript; Link to an image, no text alternative
- **Buttons:** Uninformative alt attribute value on image button
- **Forms:** Error messages - no suggestion for corrections given, e.g. required format; Left aligned form labels with too much white space; Group of radio buttons not enclosed in a fieldset; Fieldset without a legend; Empty legend; Group of check boxes not enclosed in a fieldset; Non-unique field label found; Field hint not associated with input; Placeholder no label; Errors are not identified
- **Keyboard Access:** Alert shows for a short time; Lightbox - close button doesn't receive focus; Focus order in wrong order; Keyboard focus assigned to a non focusable element using tabindex=0; Lightbox - ESC key doesn't close the lightbox; Accesskey attribute used; Lightbox - focus is not moved immediately to lightbox; Lightbox - focus is not retained within the lightbox
- **Frames:** iframe title attribute does not describe the content or purpose of the iframe
- **CSS:** Content is not readable and functional when text is increased; Non-decorative content inserted using CSS; Page zoom - boxes that don't expand with the text
- **HTML:** Duplicate id; Article element used to mark-up an element that's not an article/blog post etc.; Empty paragraph; Deprecated center element; Object not embedded accessibly - wmode parameter not set to window; Spacer image found; Inline style adds colour; Start and close tags don't match; PRE element without CODE element inside it; Deprecated font element

</details>

## History

| Run | Scanner code | axe-core | Pages loaded | Elements failing (A, AA) | Elements failing AAA | To check by hand | Average scan time |
|---|---|---|---:|---:|---:|---:|---:|
| [2026-12-21](runs/2026-12-21.jsonl) | [`e0a2f8f`](https://github.com/getperfwatch/perfwatch/commit/e0a2f8fc4aaa156efac2fcab2960b996ed0d9303) | 4.14.0 | 22 of 22 | 236 | 1568 | 1621 | 15 s |
| [2026-12-15](runs/2026-12-15.jsonl) | [`d638087`](https://github.com/getperfwatch/perfwatch/commit/d6380873ed50464b49d2c46a2ee0da6cf0b12752) | 4.14.0 | 22 of 22 | 270 | 1520 | 1580 | 19 s |
| [2026-12-08](runs/2026-12-08.jsonl) | [`7ed93d7`](https://github.com/getperfwatch/perfwatch/commit/7ed93d715ba3389def62d7b1e58caca1296272e1) | 4.14.0 | 22 of 22 | 227 | 1511 | 1524 | 16 s |

## The data

Each run is one file in [`runs/`](runs), one JSON line per page and size: the rule ids with how many elements failed and how many need checking by hand, the scanner code and axe-core version, how long the scan took and any checks that didn't finish.

To scan the same pages yourself, from a clone of PerfWatch: `make a11y-calibrate` (`node calibrate.js` in the lab-worker image).

