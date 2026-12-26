# Project status: v1.0.0 (2026-12-14)

## Tested
- Unit tests (`npm test`): 28 of 28 passing. They cover TXT import (BOM, CRLF/CR, empty lines, duplicates, 10,000 lines, too-long lines), operator flags, URL normalisation and redirect unwrapping, robots.txt, CSV and Excel CSV escaping, secret redaction, PAC routing and injection safety, the Next decision, company names from 24 real career-site and job-board addresses, the career-page finder (career page from result addresses, picking the career link from homepage links, company list merging), and the apply-link finder (buttons in German and English, career-system links, forms with CV upload, application emails, embedded career systems, LinkedIn and unsolicited-application links ignored, deep-search link choice).
- End-to-end (`npm run e2e`): 63 of 63 checks passing. It runs real Chrome (headless, temporary profile) with a local test site and an authenticated local test proxy, and covers:
  - import, the queue with 2 pages per dork, and a Chrome restart in the middle of the queue with correct resume
  - result deduplication across dorks
  - page visits: JSON-LD job preset, custom rule, keywords, robots.txt, 404, 429 backoff and retry cap, non-HTML pages, scripts never executed
  - companies & career pages: list built from results (JOIN address gives the career page directly), the career link found on a homepage with a <base> tag (LinkedIn link ignored), /karriere tried when the homepage has no link, job-board companies never visited, "Search for the rest" queues one search per company, and that search's result becomes the career page; Companies page and export
  - apply links: list built from results without job portals, "Jetzt bewerben" found on the job page, Manual deep search follows the job-detail link and finds the career-system button (LinkedIn button ignored, legal pages never visited), nothing found waits in Manual, an apply link pasted in Manual is saved, Apply links page and export; a page that keeps answering 429 no longer blocks the other links on its site
  - direct apply: source label per result, Results filter by source, direct-apply export without job portals, import option that adds -site: exclusions for job portals (the file line stays unchanged)
  - every export scope, including the Companies export and the Company column filled from the job ad
  - retry failed
  - Test saves the on-screen proxy form before testing
  - diagnostics panel (shows background status, proxy setup and logs; no password or full username)
  - switch after N page visits: 2 visits through proxy 1, the 3rd through proxy 2
  - proxy for all page visits: sites not on the domain list go through the proxy, switching after 2 visits, no search-engine request proxied
  - proxy list switching: switch timer scheduled, switch to proxy 2 with its own credentials, timer removed on disconnect, proxy page shows status
  - proxy sign-in, the allow-list only, search never proxied, settings restored, no password in logs
- Live check of the results reader on 2026-12-14 with one search per engine: Bing (10 results, full URLs), DuckDuckGo (6, full URLs), Brave (11, no full URLs), Google (9, no full URLs).

- Source labels on a real export (70 links, 2026-12-14): 29 company site, 10 career system, 31 job portal.
- Company detection on a real export (70 links, 2026-12-14): a company for all 40 non-job-board links; the 30 job-board pages correctly get none.
- Real Webshare proxy (Germany, Direct Connection list): the dashboard Test passed on 2026-12-14 (reported by the user).

## New jobs feed (2026-12-25)
- Server tests (`cd server && python3 -m unittest`): adapters, filter, storage, pausing after HTTP 429, API and token. The browser test runs the real server with made-up jobs.
- Checked live on 2026-12-25: Greenhouse, Lever, Ashby, Personio, SmartRecruiters and Arbeitnow. Recruitee: tested with made-up data only.
- Left out: **Bundesagentur für Arbeit** (no official API; the community-documented v4 address answered 403), **Adzuna** (needs your own key).
- Different from the first plan: collecting runs on the job server instead of inside Chrome.
- Not built yet: AI filter for unclear jobs, notifications, run times and search terms in Settings.

## Not tested
- "Use the proxy for all page visits" with the real Webshare list (tested with two local test proxies).
- The career-page finder on real company websites (tested only against the local test site).
- The scheduled-time alarm firing at a real clock time.
- The switch timer actually firing after N minutes (the timer is checked to be scheduled; the switch it runs is tested through "Switch proxy now").
- The keyboard shortcut (it can't be driven in headless Chrome).
- Very large runs (10,000+ dorks) in real use. Storage and import are tested at 10,000 lines.

## Known limitations
- Google and Brave do not expose the real result URLs (see README).
- Search-engine page layouts change. Selectors live in `lib/serp.js`, and there is a generic fallback.
- No Webshare API-token import; credentials are entered by hand.
- Chrome must be open; no 24/7 operation.

## Next ideas
- Real .xlsx export.
- Per-engine selector overrides in Settings.

## Applications (CV and cover letter per job)

- `server/documents.py` writes a LaTeX CV and letter for new good Werkstudent matches (last 14 days, at most 15 per run) and for saved jobs, in the language of the ad. Tectonic compiles them on the job server. It must be at `~/jobpilot/bin/tectonic` there; `install.sh` does not install it.
- Every fact and sentence comes from `profile.json` in `~/jobpilot-data` (source: `server/private/`, not in git). The program selects and orders them; there is no AI text. Each document must be exactly one page, otherwise it is marked as failed.
- Approve, skip and "Mark as sent" are on the New jobs page and in the phone web app at the server address (`review.html`; PDFs open through links signed for one hour). **Nothing is sent automatically yet.**
- Seen on one page per system: Ashby and Lever application pages load a CAPTCHA, so those will always need you. Arbeitnow forwards `<job page>/apply` to the company form: of 13 checked, 8 lead to JOIN (Turnstile), 3 to Recruitee (hCaptcha), 1 to Ashby (reCAPTCHA) and 1 only to the Recruitee home page. Bosch (SmartRecruiters) and Personio job pages showed no CAPTCHA; their application forms are not checked yet.

## Filling in application forms

- **My information** (New jobs page and phone app) is saved in `answers.json` on the job server. `server/answers.py` holds the list of fields; your own questions and answers can be added.
- **Open and fill** opens the form of an approved application. `lib/fill.js` fills in what it knows, attaches CV and letter, and follows later steps for 15 minutes. It never overwrites your text, ticks a consent box, touches a CAPTCHA or presses send. Required questions it cannot answer get an orange frame.
- It fills by itself on JOIN, Recruitee, Personio, Ashby, Lever, Greenhouse, SmartRecruiters and Arbeitnow after you allow these sites once. Elsewhere click the DorkPilot icon on the form, or press Alt+Shift+F.
- Tested in the browser with a local test form, and offline with saved copies of three Recruitee forms, one Lever form and one Arbeitnow page. **Not tested on a live form**, and JOIN, Personio, Ashby, Greenhouse and SmartRecruiters forms are not tested at all. The permission question, icon click and shortcut cannot be driven in headless Chrome.
- Custom drop-down lists that are not a normal `<select>` are left to you. On the iPhone use the phone view below.
- Fields and rules come from 30 application forms read once on 2026-12-25 (nothing typed or sent): 5 Greenhouse (official questions API), 4 Lever, 4 Ashby + 1 through Arbeitnow, 3 Personio, 3 Recruitee, 8 JOIN and 2 SmartRecruiters. JOIN shows only the email step before you continue, and SmartRecruiters showed no fields, so their questions are still unknown. The filler's matching was checked against these questions; it has not filled a live form.
- Every upload is looked for afterwards (file name on the page, no new error message). A lost one is put in again, up to 5 times; then it is named and nothing is sent.
- Required questions no rule knows go to Claude on this computer (`server/ask.py`): the `claude` program you are logged in to, without tools, on your own plan, at most 80 times a day. It gets your saved details without email, phone, address or date of birth, the ad and the questions. An answer counts only with a word-for-word fact from your details, and for lists only when it is one of the options. Never asked: secrets, bank, tax, health, religion, consents. Kept in `asked.json`; `JOBPILOT_CLAUDE=off` switches it off.
- Left to you: consent boxes, disability, export-control and multiple-choice questions, "why this company", grade transcripts and work certificates.

## Forms on the phone

- **Fill in the form** in the phone app opens the form of an accepted application in Chrome on the job server (`server/live.py`), fills it in with `lib/fill.js` and shows the page on the phone. Taps, scrolling and typing are passed on.
- You solve the CAPTCHA on that picture. With "After the CAPTCHA: ..." set to yes in My info, the required privacy box, "next" and "send" are pressed for you: only when every required question is answered, once per page, with 5 seconds to stop. Newsletter, talent-pool and other declarations stay yours. The job is marked as sent when the page says thank you. **Start all forms** goes through the accepted ones. Nothing solves a CAPTCHA, and the browser does not hide what it is, so a site may refuse it: then use the laptop.
- One form at a time; the browser profile is deleted afterwards, and the browser closes after 10 minutes without use. The API service may use up to 1.8 GB for it.
- Test: `python3 tests/e2e/live_test.py` (needs Chrome; made-up form with a frame of another site in place of a CAPTCHA). Forms inside a frame of another site are not filled in.

## Autopilot

- `server/autopilot.py`, switched on in My info under Automation. New good Werkstudent matches are accepted without asking and sent one after another: machine learning and data first, then programming, web and cloud, then IT security. Titles about marketing, sales, HR and the like are not accepted by themselves. At most 15 applications a day.
- A form that reaches its CAPTCHA stays open for up to 2 hours and appears in the phone app by itself while the app is open; a missed one comes back after 6 hours. There is no push notification yet.
- A form that needs an answer, or shows no confirmation after "send", is put aside with the reason and not tried again by itself.
- `examples/recent-werkstudent-dorks-google.txt` (with `after:`) and `-bing.txt` hold searches in the same order. They still need one click per search.
