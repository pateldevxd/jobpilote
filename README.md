# DorkPilot

A Chrome extension that works through a list of search queries (dorks), saves the results, optionally visits the result pages to extract public data, and exports everything. That part needs no server, no API keys and no AI. An optional job server on your own computer finds new student jobs, writes a CV and letter for each and fills in the forms.

## How it works

1. **Import** a TXT file: one query per line, kept exactly as written.
2. Press **Start**. DorkPilot opens the first dork in a Chrome tab on the search engine you chose and **saves the results automatically** once the page has loaded.
3. Press **Next** (the button on the page, in the dashboard, or **Alt+Shift+N**). DorkPilot opens the next page or the next dork. Every dork ends with a visible status: done, failed, skipped, duplicate or held.
4. Optional: **page visits** run on their own and open each result page (only where robots.txt allows it) to extract the fields you configured.
5. **Export** as CSV, Excel CSV, JSON or TXT.

Searches are deliberately **one press per dork**. Search engines do not allow automated searching. DorkPilot never solves CAPTCHAs and never switches IPs to avoid blocks. If a CAPTCHA appears, you solve it, and DorkPilot saves the page afterwards.

## Search engines

| Engine | What is saved | Pages | Notes |
|---|---|---|---|
| **Bing** (default) | Full URL, title, snippet | Several | Supports `site:`, `filetype:`, `intitle:`, `inbody:`; **not** `inurl:` |
| **DuckDuckGo** | Full URL, title, snippet | First page only | Supports `site:`, `filetype:`, `intitle:`, `inurl:` |
| **Google** | Title, snippet, domain, visible (shortened) address. **No full URL** | Several | Google's result links no longer contain the real address (checked December 2026) |
| **Brave Search** | Same as Google: **no full URL** | Several | Brave also uses opaque `/go/v1` links |
| **Custom search site** | Whatever your CSS selectors point to | If the template has `{page}`, `{start}` or `{offset}` | E.g. a company's own job search page |

When you import, DorkPilot flags operators the selected engine does not document. It never changes your query. Under Settings you can choose to run flagged dorks anyway (and mark them) or hold them.

## Install (Chrome Developer Mode)

1. Download this repository (green **Code** button, **Download ZIP**, unzip it) or clone it.
2. Open `chrome://extensions` and turn on **Developer mode** (top right).
3. Click **Load unpacked** and choose the folder with `manifest.json` in it.
4. Click the DorkPilot icon in the toolbar (pin it via the puzzle icon) to open the dashboard.

## First run

1. **Settings**: choose the engine, the **search region** (default Germany: Bing `cc=de&mkt=de-DE`, DuckDuckGo `kl=de-de`, Google `gl=de`, Brave `country=de`) and pages per dork. A starter list for German Werkstudent jobs is in `examples/germany-werkstudent-dorks.txt`. Keep the minimum interval at 8 s or more.
2. **Queue**: choose your TXT file, click **Check lines**, review the counts, then **Add to queue**.
3. **Overview**: click **Start**, then **Next** for each dork.
4. Optional, **Page visits**: click **Allow page visits** (Chrome asks once), choose fields and rules, then click **Start page visits** on the Overview page.
5. **Results**: filter, select, then **Export**.

## Page visits and extraction

- Fields: title, description, meta keywords, main heading, canonical URL, language, public links, structured-data types, keyword matches.
- **Job preset** (optional): company, job title, location, remote type, employment type, date posted, valid through, description, apply link. It reads schema.org `JobPosting` data, and falls back to the page heading.
- **Custom rules**: name, site (or `*`), CSS selector, attribute (empty = text), all matches, optional regex (the first group is kept).
- Rules for polite visiting:
  - robots.txt is always respected.
  - One request at a time per site, with your delay setting or the site's crawl-delay, whichever is longer.
  - 403 or 401 marks the page "denied" and pauses that site; 429 and 503 pause the site and retry later with growing waits.
  - The number of retries is capped, and there is a daily visit limit.
  - Pages are fetched without your cookies. Page scripts never run.

## Proxy (optional, off by default)

Enter the host, port, username and password from your Webshare dashboard (HTTP proxy) and list the domains that may use it. Only **page visits** to those domains go through the proxy. Search engines always connect directly. **Test** shows your own IP, the proxy's IP, its location and latency.

Proxy switching: paste several proxies (Webshare "Direct Connection" list, `ip:port:username:password` per line) and set "Switch to the next proxy every N minutes" or "…after every N page visits" (only visits that go through the proxy count). **Switch proxy now** moves to the next one immediately. Or use Webshare's rotating endpoint (`p.webshare.io`, port 80, username ending in `-rotate`), which changes IP on every request. Switching follows the timer only: a site that blocks or rate-limits DorkPilot is paused, never retried from another IP.

Chrome applies proxy settings to the whole profile, so run DorkPilot in a **separate Chrome profile**. Disconnect (or Stop page visits, with auto-connect) restores Chrome's normal proxy settings. Bandwidth shown is an estimate of DorkPilot's own page visits; Webshare's dashboard has the exact figures. Importing proxies with a Webshare API token is not included.

## Direct apply (company sites, no job portals)

Every result gets a **Source**: *company site* (the employer's own website or career site), *career system* (the employer's own job page on JOIN, Personio, Greenhouse, Workday and similar: you apply directly), *job portal* (Indeed, StepStone, XING, LinkedIn, Glassdoor, …) or *other*.
- **Results → source filter → Direct apply only** shows only company sites and career systems.
- **Export → Direct-apply ads only** exports them without any job-portal pages.
- **Queue → Keep job portals out of these searches**: when you import, adds `-site:indeed.com -site:stepstone.de -site:xing.com -site:linkedin.com -site:glassdoor.de -site:jooble.org -site:monster.de -site:kimeta.de` to each dork that doesn't already use `site:`. The line in your file is kept as written; the dork's query shows what is searched.

## Proxy for all page visits

On the Proxy page, tick **Use the proxy for all page visits**. Every job page and company website DorkPilot visits (page visits and the career-page search) then goes through your proxy list, not only the listed domains. With **…or after every N page visits** set, DorkPilot moves to the next proxy after every N visits. Only the exact sites DorkPilot is about to visit are routed through the proxy. Search engines and your own browsing in that Chrome stay on your normal connection. Searches are never proxied, so this does not help against search-engine CAPTCHAs (DorkPilot never tries to avoid those).

## New jobs feed

The **New jobs** page lists recent Werkstudent jobs (internships and theses are one filter away) in Germany for data, AI and software. A small **job server** collects them twice a day on a computer that is always on, so Chrome can be closed. No search engine is used and nothing costs money.

- **Sources:** public job feeds of companies on Personio, Greenhouse, Lever, Ashby, SmartRecruiters and Recruitee, plus [Arbeitnow](https://www.arbeitnow.com). **Update feeds from companies** adds the companies from your Companies page.
- **Score:** student job in the title 40, field in the title 40, in Germany 20. From 70 it is a good match; "Unclear" shows the rest.
- **Save** jobs, then **Send saved to Apply links**. Jobs from Arbeitnow have no direct apply link: open their job page.
- A source that refuses or limits requests is paused alone and tried again later, with growing waits.

**On your own computer** (only that computer can reach it): `sh server/install-here.sh` on Linux, `sh server/install-mac.sh` on a Mac. Step by step for a Mac: [SETUP-MAC.md](SETUP-MAC.md).

Or install the server on a Linux computer in your Tailscale network (Python 3.10+, no sudo, no packages):

```
server/install.sh user@100.x.y.z
ssh user@100.x.y.z cat jobpilot-data/token
```

Enter `http://100.x.y.z:8765` and the token on the New jobs page under **Job server connection**. The API listens on the Tailscale address only, and every request needs the token.

**Filling in forms:** enter your details once under **My information**. After you approve an application, **Open and fill** opens its form and fills in your details, CV and letter. You check it, tick the consent boxes and press send. On other sites click the DorkPilot icon on the form, or press Alt+Shift+F.

## Companies & career pages

The **Companies** page lists every company found in your results and finds its career page so you can apply directly:
1. **Straight from the result address:** career systems (join.com/companies/…, …jobs.personio.de, Greenhouse, Lever, Ashby, SmartRecruiters, Workday, softgarden, Recruitee, Workable, Teamtailor), company career sites (jobs.siemens.com, bmwgroup.jobs) and /karriere or /careers pages.
2. **From the company website:** DorkPilot visits the homepage and follows its "Karriere" / "Careers" / "Jobs" link, or tries /karriere, /careers and /jobs. This uses the page-visit rules: site permission, robots.txt, the delay per site, pauses after refusals, and the daily limit.
3. **Companies seen only on job boards** (Indeed, StepStone, …) have no website yet. **Search for the rest** adds one search per company (`"Company" Karriere Stellenangebote`) to the queue. Run them with Start / Next like any dork, then click **Update list from results**.

**Export (Excel CSV)** gives company, career page, status, how it was found, website and example ads.

## Apply links ("Apply now" buttons)

The **Apply links** page finds the way to apply for every job link in your results (job portals are left out, because their button goes through the portal):
1. **On the job page:** an "Apply now" / "Jetzt bewerben" / "Zur Bewerbung" button or link, a link into a career system (Personio, Greenhouse, Lever, Workday, softgarden, …), an embedded career system, a form with a CV upload, or an application email (bewerbung@…, jobs@…). "Apply on LinkedIn/Indeed" and unsolicited-application links do not count.
2. **Manual, searched by DorkPilot:** links without a button go to the **Manual** tab, where DorkPilot follows the most promising links on the same site (job details, "Stellenangebote", career-system links) and looks again: up to 6 extra pages per link.
3. **Manual, for you:** what is still not found waits in Manual with the reason. Open the page, paste the apply link (or `mailto:` address) and click **Save**, or click **Search again** later.

Visits follow the page-visit rules (site permission, robots.txt, delay per site, backoff after refusals, daily limit). Pages that build their content with JavaScript can look empty to DorkPilot and end up in Manual. **Export (Excel CSV)** gives company, job, job page, apply link, type, button text and status.

## Exports

Every result gets a **Company** (shown on the Results page and in exports). It comes from the job ad's own data after a page visit, from the company part of a career-system address (join.com/companies/…, …jobs.personio.de, boards.greenhouse.io/…, jobs.lever.co/…, Ashby, SmartRecruiters, Workday, softgarden, Recruitee, Workable, Teamtailor), or from a company career site (jobs.siemens.com, …/careers). Job-board pages get none. The **Companies** export gives one row per company with the number of ads, titles and links. For company-focused searching, use `examples/thesis-company-career-sites-dorks.txt`.


Scope: all, filtered, selected, unique URLs, grouped by dork, failed dorks (a TXT you can re-import), or the execution report. Format: CSV, Excel CSV (`;` separator with a BOM, so umlauts display correctly, and protection against formula injection), JSON or TXT.

## Scheduling

Settings → Daily session time opens the dashboard at that time and can start page visits automatically. **Chrome must be open**, and searches still need you to press Next.

## Development

```
npm test        # unit tests (Node 20+, no dependencies)
npm run e2e     # loads the extension into a temporary headless Chrome against a local test site and proxy
npm run zip     # builds dist/DorkPilot-1.0.0.zip
npm start       # opens a separate Chrome window with DorkPilot loaded
```

`npm start` works on Windows, macOS and Linux. On Linux it finds Google Chrome or Chromium in `/usr/bin` or `/snap/bin`; anywhere else, set `CHROME_PATH=/path/to/chrome`. The profile folder is `~/.dorkpilot-chrome` (change it with `DORKPILOT_PROFILE`).

See ARCHITECTURE.md, PROJECT_STATUS.md and TROUBLESHOOTING.md.
