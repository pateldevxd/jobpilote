# Architecture

Plain JavaScript ES modules, Manifest V3, with no build step and no runtime dependencies.

```
dashboard.html/js (extension tab) ──messages──► background.js (service worker)
        │ reads/writes IndexedDB directly          │ chrome.scripting → results tab (lib/serp.js)
        ▼                                          │ fetch → page visits → offscreen.html (lib/extract.js, DOMParser)
   IndexedDB "dorkpilot"  ◄────────────────────────┘ chrome.proxy (PAC) + webRequest.onAuthRequired
   chrome.storage.local: settings, session, counters, proxyState
```

## Files
- `background.js`: the queue state machine (start, next, skip, pause, stop, retry), result capture, page visits (robots.txt, per-site delay, backoff), proxy connect, disconnect and test, schedule, retention. Calls that change state run through `serial()`. Each step saves before the next one starts.
- `lib/serp.js`: functions injected into the results tab (they must stay self-contained). `extractSerp` waits up to 5 s for results, detects CAPTCHAs, and returns full URLs (Bing, DuckDuckGo, custom) or partial records (Google `/goto`, Brave `/go/v1`).
- `lib/extract.js`: field extraction from fetched HTML (generic fields, custom CSS/regex rules, JobPosting preset).
- `lib/parse.js`: TXT import. `lib/operators.js`: operator flags. `lib/url.js`: redirect unwrapping and normalisation. `lib/robots.js`: robots.txt rules. `lib/pac.js`: the PAC builder (allow-list; search engines always DIRECT). `lib/export.js`: CSV, Excel CSV, JSON and TXT. `lib/flow.js`: the decision behind Next. `lib/company.js`: company name per result. `lib/careers.js`: career page per company (from addresses, homepage links, common paths); the visits run in `background.js` (`careerStep`) under the page-visit rules. `lib/redact.js`, `lib/log.js`, `lib/db.js`, `lib/settings.js`, `lib/engines.js`.

## Job server (`server/`, Python standard library only)
- `feeds.py`: one adapter per source. `jobfilter.py`: rules and score. `store.py`: SQLite in `~/jobpilot-data`. `collect.py`: one run over all due feeds (systemd user timer, 07:00 and 19:00). `api.py`: JSON API with a bearer token. `companies.json`: the first list of companies.
- The extension talks to it through `serverCall` in `background.js`; `lib/server.js` holds the pure helpers. Jobs live on the server, not in IndexedDB, so collecting does not depend on Chrome.

## IndexedDB stores
| Store | Key | Indexes | Content |
|---|---|---|---|
| imports | id | – | file name, counts |
| dorks | id | status, key | raw, query, key, status, pagesDone, resultCount, newCount, unsupported, error, duplicateOf, times |
| attempts | id | dorkId, ts | opened, ok, empty, captcha, finished:* (the execution history) |
| results | urlNorm (or `nourl:engine:host\|title`) | enrich, domain | url, title, snippet, display, dorkIds, seenCount, enrich status, extracted fields |
| domains | domain (host) | – | robots, robotsAt, lastFetchAt, pausedUntil, blocks |
| logs | id | ts | level, message (secrets removed) |
| companies | key (normalised name) | status | company, careerUrl, via, status, origin, pathsLeft, ads, domains, sampleUrls (added in DB version 2) |

## Company career-page statuses
found (career page known) · to_check (website known, not yet visited) · needs_search (seen only on job boards) · search_queued · not_found · denied · no_permission

## Dork statuses
pending → running → done | failed | skipped; set at import: duplicate, held. "Retry failed" moves failed and skipped dorks back to pending.

## Result visit statuses
none → done | retry → failed | blocked_robots | denied | not_html | no_permission; no_url (Google/Brave records, never visited).

## Design decisions
- Searches are opened by you (one press per dork). There is no automatic searching, no CAPTCHA solving and no IP rotation.
- The proxy is only for allow-listed page-visit domains. The PAC script hard-codes search engines as DIRECT.
- There is no backend, so the extension works only while Chrome is open.
- Google and Brave hide the real URLs. DorkPilot does not follow their redirect links automatically, since that would send automated requests to those engines.
