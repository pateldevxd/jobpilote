// Works out the hiring company of a result. Pure functions, no network.
// Order: the job ad's own structured data (JSON-LD hiringOrganization),
// then the company part of a career-system address (join.com/companies/<x>,
// <x>.jobs.personio.de, boards.greenhouse.io/<x>, ...), then a company career
// domain (jobs.siemens.com -> Siemens), then the page's site name.
// Job boards (Indeed, StepStone, ...) give no company.

const JOB_BOARDS = /(^|\.)(indeed|stepstone|xing|linkedin|glassdoor|jooble|monster|kimeta|jobware|jobrobot|jobriver|stellenanzeigen|meinestadt|absolventa|academics|get-in-it|jobvector|praktikum|jobteaser|expertini|dailyremote|ingenieursjobs|workingstudentjobs|studentjob|arbeitsagentur|yourfirm|hokify|heyjobs|jobninja|joblift|adzuna|arbeitnow|careerjet|jobted|jobsora|neuvoo|ziprecruiter|totaljobs|simplyhired|whatjobs|stellenonline|experteer|wizbii|workwise|honeypot|berlinstartupjobs|jobmensa|staufenbiel|azubiyo|stellenwerk|jobstairs|jobleads|kununu|jobufo|jobvenue|jobs\.ch|karriere\.at|jobscout24|jobup|stellenmarkt|jobboerse|jobbörse|talent\.com|jobs\.de|unicum|monster|google|bing|duckduckgo)\./i;
const PORTAL_NAMES = /^(join|join\.com|indeed|stepstone|xing|linkedin|glassdoor|personio|greenhouse|lever|ashby|smartrecruiters|workday|softgarden|recruitee|workable|teamtailor|jobteaser|jooble)$/i;

// [host test, function(url) -> slug]
const ATS = [
  [/^join\.com$/, (u) => (u.pathname.match(/^\/companies\/([^/]+)/) || [])[1]],
  [/\.jobs\.personio\.(de|com)$/, (u) => u.hostname.split('.')[0]],
  [/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/, (u) => u.pathname.split('/')[1]],
  [/^jobs(\.eu)?\.lever\.co$/, (u) => u.pathname.split('/')[1]],
  [/^jobs\.ashbyhq\.com$/, (u) => u.pathname.split('/')[1]],
  [/^(jobs|careers)\.smartrecruiters\.com$/, (u) => u.pathname.split('/')[1]],
  [/\.wd\d+\.myworkdayjobs\.com$/, (u) => u.hostname.split('.')[0]],
  [/\.myworkdayjobs\.com$/, (u) => u.hostname.split('.')[0]],
  [/\.softgarden\.io$/, (u) => u.hostname.split('.')[0]],
  [/\.recruitee\.com$/, (u) => u.hostname.split('.')[0]],
  [/^apply\.workable\.com$/, (u) => u.pathname.split('/')[1]],
  [/\.teamtailor\.com$/, (u) => u.hostname.split('.')[0]],
  [/\.bamboohr\.com$/, (u) => u.hostname.split('.')[0]],
  [/\.successfactors\.(eu|com)$/, (u) => u.searchParams.get('company')],
];

const STOP = new Set(['www', 'jobs', 'job', 'careers', 'career', 'karriere', 'stellen', 'apply', 'en', 'de', 'global']);

// "anton-roboticscom" -> "Anton Robotics", "1komma5grad" -> "1komma5grad", "bmwgroup" -> "Bmwgroup"
export function prettyCompany(slug) {
  let s = decodeURIComponent(String(slug || '')).trim();
  if (!s) return '';
  // JOIN builds slugs from domains: anton-robotics.com -> anton-roboticscom
  if (/^[a-z0-9-]{4,}com$/i.test(s) && !/(tele|si|in)com$/i.test(s)) s = s.slice(0, -3);
  s = s.replace(/[-_.+]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s || s.length < 2) return '';
  return s.split(' ').map((w) => (/^[a-z]/.test(w) ? w[0].toUpperCase() + w.slice(1) : w)).join(' ');
}

export function isJobBoard(host) {
  return JOB_BOARDS.test(String(host || '').toLowerCase() + '.');
}

// Returns { company, source } or { company: '', source: '' }.
export function companyFromUrl(url) {
  let u;
  try { u = new URL(url); } catch { return { company: '', source: '' }; }
  const host = u.hostname.toLowerCase();
  for (const [test, pick] of ATS) {
    if (test.test(host)) {
      const name = prettyCompany(pick(u));
      return name && !STOP.has(name.toLowerCase()) ? { company: name, source: 'career-system address' } : { company: '', source: '' };
    }
  }
  if (isJobBoard(host)) return { company: '', source: '' };
  // Company career domains: jobs.siemens.com, careers.vattenfall.com, bmwgroup.jobs, karriere.x.de
  const h = host.replace(/^www\./, '');
  const labels = h.split('.');
  let core = '';
  if (/\.jobs$/.test(h)) core = labels[labels.length - 2];
  else if (/^(jobs|careers|career|karriere|stellen)\./.test(h) && labels.length >= 3) core = labels[labels.length - 2];
  const name = prettyCompany(core);
  if (name && !STOP.has(core)) return { company: name, source: 'company career domain' };
  // Career page on the company's own website: okta.com/company/careers, reply.com/en/about/careers
  if (/\/(careers?|karriere|jobs|stellenangebote|stellen)(\/|$|[?#-])/i.test(u.pathname) && labels.length >= 2) {
    const own = prettyCompany(labels[labels.length - 2]);
    if (own) return { company: own, source: 'company website career page' };
  }
  return { company: '', source: '' };
}

// Best company for a stored result (r.extracted holds page-visit fields).
export function resolveCompany(r) {
  const x = (r && r.extracted) || {};
  const fromLd = x.job_source === 'json-ld' ? String(x.job_company || '').trim() : '';
  if (fromLd && !PORTAL_NAMES.test(fromLd)) return { company: fromLd, source: 'job ad data' };
  const fromUrl = companyFromUrl((r && (r.finalUrl || r.url)) || '');
  if (fromUrl.company) return fromUrl;
  const site = String(x.job_company || '').trim();
  if (site && !PORTAL_NAMES.test(site) && !isJobBoard((() => { try { return new URL(r.url).hostname; } catch { return ''; } })())) return { company: site, source: 'page site name' };
  return { company: '', source: '' };
}
