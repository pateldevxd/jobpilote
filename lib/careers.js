// Career-page finder: pure functions (no network, no DOM).
// For every company found in the results it works out the career page:
//  1. straight from a result address (career systems such as join.com,
//     Personio, Greenhouse; company career sites such as jobs.siemens.com;
//     /karriere or /careers pages on the company's own site);
//  2. otherwise from the company's own website: the homepage's "Karriere" /
//     "Careers" / "Jobs" link, then a few common addresses (/karriere, ...);
//  3. companies seen only on job boards have no website yet: DorkPilot can add
//     one search per company to the queue, which you run with Next as usual.
import { resolveCompany, isJobBoard } from './company.js';

export const CAREER_PATH = /\/(karriere|careers?|jobs?|stellen(angebote)?|stellenmarkt|offene-stellen|join-us|arbeiten-bei[^/]*|vacancies|jobboerse|jobportal)(\/|$|[?#.\-_])/i;
const CAREER_HOST = /^(jobs|careers?|karriere|stellen|join)\.|\.jobs$/i;
export const COMMON_PATHS = ['/karriere', '/careers', '/jobs'];

// Career systems: [host test, function(URL) -> company career page URL or '']
const ATS = [
  [/^join\.com$/, (u) => { const m = u.pathname.match(/^\/companies\/([^/]+)/); return m ? `https://join.com/companies/${m[1]}` : ''; }],
  [/\.jobs\.personio\.(de|com)$/, (u) => `https://${u.hostname}/`],
  [/^(boards|job-boards)(\.eu)?\.greenhouse\.io$/, (u) => { const s = u.pathname.split('/')[1]; return s ? `https://${u.hostname}/${s}` : ''; }],
  [/^jobs(\.eu)?\.lever\.co$/, (u) => { const s = u.pathname.split('/')[1]; return s ? `https://${u.hostname}/${s}` : ''; }],
  [/^jobs\.ashbyhq\.com$/, (u) => { const s = u.pathname.split('/')[1]; return s ? `https://jobs.ashbyhq.com/${s}` : ''; }],
  [/^(jobs|careers)\.smartrecruiters\.com$/, (u) => { const s = u.pathname.split('/')[1]; return s ? `https://jobs.smartrecruiters.com/${s}` : ''; }],
  [/\.myworkdayjobs\.com$/, (u) => {
    const parts = u.pathname.split('/').filter(Boolean);
    const site = /^[a-z]{2}(-[A-Z]{2})?$/.test(parts[0] || '') ? parts.slice(0, 2) : parts.slice(0, 1);
    return `https://${u.hostname}/${site.join('/')}`;
  }],
  [/\.(softgarden\.io|recruitee\.com|teamtailor\.com|bamboohr\.com)$/, (u) => `https://${u.hostname}/`],
  [/^apply\.workable\.com$/, (u) => { const s = u.pathname.split('/')[1]; return s ? `https://apply.workable.com/${s}/` : ''; }],
];
export const ATS_HOST = /(^join\.com$|\.jobs\.personio\.(de|com)$|greenhouse\.io$|lever\.co$|ashbyhq\.com$|smartrecruiters\.com$|myworkdayjobs\.com$|softgarden\.io$|recruitee\.com$|teamtailor\.com$|bamboohr\.com$|workable\.com$|successfactors\.(eu|com)$|onlyfy\.jobs$|dvinci-hr\.com$|rexx-systems\.com$|concludis\.de$|umantis\.com$|jobs\.b-ite\.com$)/i;

// "www.foo.bar.co.uk" -> "bar.co.uk", "karriere.siemens.de" -> "siemens.de"
export function siteOf(host) {
  const l = String(host || '').toLowerCase().replace(/^www\./, '').split('.');
  if (l.length <= 2) return l.join('.');
  const sld = l[l.length - 2];
  const n = /^(co|com|org|net|ac|gov|or|ne)$/.test(sld) && l[l.length - 1].length === 2 ? 3 : 2;
  return l.slice(-n).join('.');
}

// What a single result address says about the company's career page.
// -> { kind: 'career', url, via } | { kind: 'site', origin } | { kind: 'none' }
export function careerTarget(url) {
  let u;
  try { u = new URL(url); } catch { return { kind: 'none' }; }
  if (!/^https?:$/.test(u.protocol)) return { kind: 'none' };
  const host = u.hostname.toLowerCase();
  for (const [test, pick] of ATS) {
    if (test.test(host)) { const c = pick(u); return c ? { kind: 'career', url: c, via: 'career system address' } : { kind: 'none' }; }
  }
  if (isJobBoard(host)) return { kind: 'none' };
  if (CAREER_HOST.test(host)) return { kind: 'career', url: `${u.protocol}//${u.host}/`, via: 'company career site' };
  const m = u.pathname.match(CAREER_PATH);
  if (m) return { kind: 'career', url: `${u.protocol}//${u.host}${u.pathname.slice(0, m.index + m[0].replace(/[?#.\-_]$/, '').length).replace(/\/?$/, '/')}`, via: 'career page address' };
  return { kind: 'site', origin: `${u.protocol}//${u.host}` };
}

const STRONG_TEXT = /^(karriere|careers?|jobs|stellen|stellenangebote|offene stellen|jobs (&|und) karriere|karriere (&|und) jobs|join us|join our team|work with us|arbeiten bei .{1,40}|vacancies|jobbörse|stellenmarkt)$/i;
const SOME_TEXT = /karriere|career|jobs\b|stellenangebot|offene stellen|join (us|our team)|arbeiten bei|vacanc|jobbörse/i;
const BAD_HREF = /^(mailto|tel|javascript):|\.(pdf|jpe?g|png|zip)(\?|$)/i;

// Picks the most likely career link from a page's links ([{ href, text }]).
export function pickCareerLink(anchors, baseUrl) {
  let base;
  try { base = new URL(baseUrl); } catch { return ''; }
  const own = siteOf(base.hostname);
  let best = null;
  for (const a of anchors || []) {
    const href = String(a.href || '').trim();
    if (!href || BAD_HREF.test(href) || href.startsWith('#')) continue;
    let u;
    try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const host = u.hostname.toLowerCase();
    if (isJobBoard(host)) continue;
    const text = String(a.text || '').replace(/\s+/g, ' ').trim();
    let score = 0;
    if (text.length <= 45 && STRONG_TEXT.test(text)) score += 10;
    else if (text.length <= 80 && SOME_TEXT.test(text)) score += 5;
    if (CAREER_PATH.test(u.pathname) || CAREER_HOST.test(host)) score += 4;
    if (score === 0) continue;
    if (ATS_HOST.test(host)) score += 6;
    else if (siteOf(host) === own) score += 2;
    else score -= 6; // another company's site
    if (u.pathname === '/' && u.hostname === base.hostname) continue; // just the homepage again
    if (score >= 6 && (!best || score > best.score)) best = { score, url: u.href.split('#')[0] };
  }
  return best ? best.url : '';
}

export function titleOf(html) {
  const m = /<title[^>]*>([\s\S]{0,300}?)<\/title>/i.exec(String(html || ''));
  return m ? m[1].replace(/\s+/g, ' ').trim() : '';
}

// After fetching one of COMMON_PATHS: is this really a career page?
export function looksLikeCareerPage(finalUrl, title) {
  let u;
  try { u = new URL(finalUrl); } catch { return false; }
  if (u.pathname === '/' || u.pathname === '') return /karriere|career|jobs|stellen/i.test(title || '');
  return CAREER_PATH.test(u.pathname) || /karriere|career|jobs|stellen/i.test(title || '');
}

export function companyKey(name) {
  return String(name || '').toLowerCase()
    .replace(/\b(gmbh|ag|se|kg|co|mbh|e\.?\s?v|inc|ltd|llc|group|gruppe)\b\.?/g, ' ')
    .replace(/[^a-z0-9äöüß]+/g, ' ').trim();
}

export function careerSearchQuery(company) {
  return `"${String(company).replace(/"/g, '')}" Karriere Stellenangebote`;
}

const RANK = { found: 5, checking: 4, to_check: 3, search_queued: 2, needs_search: 1, not_found: 1, no_permission: 1, denied: 1 };

// Builds the company list from the results, keeping progress already made.
// results: stored results; searchDorks: Map dorkId -> companyKey for the
// "find career page" searches; existing: stored company records.
export function buildCompanyList(results, searchDorks, existing) {
  const map = new Map((existing || []).map((c) => [c.key, { ...c, ads: 0, sampleUrls: [], domains: [] }]));
  const touch = (key, name) => {
    if (!map.has(key)) map.set(key, { key, company: name, status: 'needs_search', ads: 0, sampleUrls: [], domains: [], careerUrl: '', via: '', origin: '', pathsLeft: [], error: '' });
    return map.get(key);
  };
  const upgrade = (c, patch) => {
    if (c.status === 'found' && c.via !== 'search result' && patch.status === 'found' && patch.via === 'search result') return;
    if ((RANK[patch.status] || 0) > (RANK[c.status] || 0) || (patch.status === 'found' && c.status !== 'found')) Object.assign(c, patch);
  };
  const searchResults = [];
  for (const r of results || []) {
    const ids = r.dorkIds || [];
    const forKey = ids.map((id) => searchDorks && searchDorks.get(id)).find(Boolean);
    if (forKey && ids.every((id) => searchDorks.get(id))) { searchResults.push([forKey, r]); continue; }
    const { company } = resolveCompany(r);
    if (!company) continue;
    const c = touch(companyKey(company) || company.toLowerCase(), company);
    c.ads++;
    if (r.url && c.sampleUrls.length < 3) c.sampleUrls.push(r.url);
    if (r.domain && !c.domains.includes(r.domain)) c.domains.push(r.domain);
    const t = careerTarget(r.finalUrl || r.url || '');
    if (t.kind === 'career') upgrade(c, { status: 'found', careerUrl: t.url, via: t.via, error: '' });
    else if (t.kind === 'site' && c.status !== 'found') upgrade(c, { status: 'to_check', origin: t.origin, pathsLeft: ['/', ...COMMON_PATHS], error: '' });
  }
  // Results of the per-company searches: a career page, or at least the company's website.
  for (const [key, r] of searchResults.sort((a, b) => (a[1].rank || 99) - (b[1].rank || 99))) {
    const c = map.get(key);
    if (!c || c.status === 'found' || !r.url) continue;
    const t = careerTarget(r.url);
    const words = c.company.toLowerCase().split(/[^a-z0-9äöü]+/).filter((w) => w.length >= 3);
    const hostWords = (r.domain || '').toLowerCase();
    const mentions = words.some((w) => hostWords.includes(w));
    if (t.kind === 'career' && (mentions || ATS_HOST.test(r.domain || ''))) upgrade(c, { status: 'found', careerUrl: t.url, via: 'search result', error: '' });
    else if (t.kind === 'site' && mentions && c.status !== 'to_check') upgrade(c, { status: 'to_check', origin: t.origin, pathsLeft: ['/', ...COMMON_PATHS], error: '' });
  }
  return [...map.values()].filter((c) => c.ads > 0 || c.status !== 'needs_search' || c.searchQueued);
}

// Where a result comes from, for "direct apply":
//  company_site:  the employer's own website or career site
//  career_system: the employer's own job page on a career system (JOIN,
//                 Personio, Greenhouse, Workday, ...): you apply directly
//  job_portal:    a third-party job portal (Indeed, StepStone, XING, ...)
//  other:         anything else (news, universities, blogs, unknown pages)
export const SOURCE_LABELS = { company_site: 'company site', career_system: 'career system', job_portal: 'job portal', other: 'other' };
export function sourceType(r) {
  const url = (r && (r.finalUrl || r.url)) || '';
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return r && r.domain && isJobBoard(r.domain) ? 'job_portal' : 'other'; }
  if (ATS_HOST.test(host)) return 'career_system';
  if (isJobBoard(host)) return 'job_portal';
  if (careerTarget(url).kind === 'career') return 'company_site';
  const x = (r && r.extracted) || {};
  if (x.job_source === 'json-ld' && x.job_company) return 'company_site';
  return 'other';
}
export const isDirectApply = (r) => ['company_site', 'career_system'].includes(sourceType(r));

// The big portals, as exclusions you can add to dorks on import.
export const PORTAL_EXCLUSIONS = ['indeed.com', 'stepstone.de', 'xing.com', 'linkedin.com', 'glassdoor.de', 'jooble.org', 'monster.de', 'kimeta.de'];
export function excludePortals(query) {
  const q = String(query);
  if (/(^|\s)site:/i.test(q.replace(/"[^"]*"/g, ' '))) return q; // already limited to one site
  const missing = PORTAL_EXCLUSIONS.filter((d) => !q.toLowerCase().includes('-site:' + d));
  return missing.length ? q + ' ' + missing.map((d) => '-site:' + d).join(' ') : q;
}
