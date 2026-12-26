import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { parseDorkFile, MAX_QUERY_LENGTH } from '../../lib/parse.js';
import { findOperators, unsupportedOperators } from '../../lib/operators.js';
import { normalizeUrl, unwrapRedirect, domainOf } from '../../lib/url.js';
import { parseRobots, robotsAllows, crawlDelay } from '../../lib/robots.js';
import { toCsv, csvCell, toTxt, flattenResult, columnsFor } from '../../lib/export.js';
import { redact } from '../../lib/redact.js';
import { buildPac, validateProxyConfig } from '../../lib/pac.js';
import { decideNext } from '../../lib/flow.js';

// ---- TXT import ----
test('import keeps syntax, counts empty lines, marks duplicates', () => {
  const text = '﻿site:jobs.bmwgroup.com Werkstudent Robotics\r\n\r\n  "Working Student" "ROS2" Germany  \nsite:jobs.bmwgroup.com  werkstudent robotics\r\n\n';
  const r = parseDorkFile(text);
  assert.equal(r.items.length, 3);
  assert.equal(r.emptyLines, 2);
  assert.equal(r.items[0].query, 'site:jobs.bmwgroup.com Werkstudent Robotics');
  assert.equal(r.items[1].raw, '  "Working Student" "ROS2" Germany  ');
  assert.equal(r.items[1].query, '"Working Student" "ROS2" Germany');
  assert.equal(r.items[2].duplicateOfLine, 1);
  assert.equal(r.duplicates, 1);
});

test('import marks queries already in the queue and too-long lines', () => {
  const existing = new Set(['site:a.com x']);
  const r = parseDorkFile('site:a.com   X\n' + 'a'.repeat(MAX_QUERY_LENGTH + 1), existing);
  assert.equal(r.items[0].duplicateOfQueue, true);
  assert.equal(r.items[1].tooLong, true);
});

test('import handles umlauts, CR-only line endings and 10,000 lines', () => {
  const lines = Array.from({ length: 10000 }, (_, i) => `"Werkstudent" Größe ${i}`);
  const r = parseDorkFile(lines.join('\r'));
  assert.equal(r.items.length, 10000);
  assert.equal(r.items[9999].query, '"Werkstudent" Größe 9999');
  assert.equal(r.duplicates, 0);
});

test('import rejects non-string input', () => {
  assert.throws(() => parseDorkFile(null), TypeError);
});

// ---- operators ----
test('operators are found outside quotes only', () => {
  assert.deepEqual(findOperators('site:a.com -inurl:x "note: not an op" intitle:"y"'), ['site', 'inurl', 'intitle']);
  assert.deepEqual(findOperators('"https://x.com" plain'), []);
});

test('unsupported operators depend on the engine', () => {
  assert.deepEqual(unsupportedOperators('inurl:jobs site:a.com', 'google'), []);
  assert.deepEqual(unsupportedOperators('inurl:jobs site:a.com', 'bing'), ['inurl']);
  assert.deepEqual(unsupportedOperators('inurl:jobs', 'custom'), []);
});

// ---- URLs ----
test('normalizeUrl removes tracking, fragments and trailing slash', () => {
  assert.equal(normalizeUrl('HTTPS://Example.com/Jobs/?utm_source=x&b=2&a=1#top'), 'https://example.com/Jobs?a=1&b=2');
  assert.equal(normalizeUrl('https://example.com/'), 'https://example.com/');
  assert.equal(normalizeUrl('javascript:alert(1)'), null);
  assert.equal(normalizeUrl('not a url'), null);
});

test('redirect links of Google, Bing and DuckDuckGo are unwrapped', () => {
  assert.equal(unwrapRedirect('https://www.google.com/url?q=https://a.com/x&sa=U'), 'https://a.com/x');
  const b64 = Buffer.from('https://b.com/jobs?id=1').toString('base64url');
  assert.equal(unwrapRedirect(`https://www.bing.com/ck/a?!&&p=abc&u=a1${b64}&ntb=1`), 'https://b.com/jobs?id=1');
  assert.equal(unwrapRedirect('https://duckduckgo.com/l/?uddg=https%3A%2F%2Fc.com%2F'), 'https://c.com/');
  assert.equal(unwrapRedirect('https://www.bing.com/ck/a?u=a1bad!!'), 'https://www.bing.com/ck/a?u=a1bad!!');
  assert.equal(domainOf('https://www.Jobs.Example.com/a'), 'jobs.example.com');
});

// ---- robots.txt ----
test('robots.txt: specific agent, longest match, allow wins ties, wildcards', () => {
  const r = parseRobots([
    'User-agent: *', 'Disallow: /private/', 'Allow: /private/public', 'Crawl-delay: 5',
    '', 'User-agent: BadBot', 'Disallow: /',
    '', 'User-agent: *', 'Disallow: /*.pdf$',
  ].join('\n'));
  assert.equal(robotsAllows(r, 'https://a.com/jobs'), true);
  assert.equal(robotsAllows(r, 'https://a.com/private/x'), false);
  assert.equal(robotsAllows(r, 'https://a.com/private/public/x'), true);
  assert.equal(robotsAllows(r, 'https://a.com/file.pdf'), false);
  assert.equal(robotsAllows(r, 'https://a.com/file.pdf?x=1'), true);
  assert.equal(robotsAllows(r, 'https://a.com/x', 'badbot'), false);
  assert.equal(crawlDelay(r), 5);
});

test('robots.txt: empty Disallow allows everything, comments ignored', () => {
  const r = parseRobots('User-agent: * # all\nDisallow:\n');
  assert.equal(robotsAllows(r, 'https://a.com/anything'), true);
  assert.equal(robotsAllows({ groups: [] }, 'https://a.com/x'), true);
});

// ---- export ----
test('CSV escapes quotes, commas and newlines', () => {
  assert.equal(csvCell('a,"b"\nc'), '"a,""b""\nc"');
  const csv = toCsv([{ a: 'x', b: 1 }], [['a', 'A'], ['b', 'B']]);
  assert.equal(csv, 'A,B\r\nx,1\r\n');
});

test('Excel CSV: BOM, semicolons, formula guard, umlauts', () => {
  const csv = toCsv([{ a: '=HYPERLINK("x")', b: 'Größe; Köln' }], [['a', 'A'], ['b', 'B']], { excel: true });
  assert.ok(csv.startsWith('﻿A;B\r\n'));
  assert.ok(csv.includes(`"'=HYPERLINK(""x"")"`));
  assert.ok(csv.includes('"Größe; Köln"'));
});

test('flattened results include extracted fields as columns', () => {
  const row = flattenResult({ url: 'https://a.com', title: 't', domain: 'a.com', dorkIds: [1, 2], page: 0, capturedAt: 0, extracted: { job_title: 'Werkstudent' } });
  assert.equal(row.x_job_title, 'Werkstudent');
  assert.equal(row.page, 1);
  const cols = columnsFor([row]).map(([k]) => k);
  assert.ok(cols.includes('x_job_title'));
  assert.equal(toTxt(['a', 'b\nc']), 'a\r\nb c\r\n');
});

// ---- secrets ----
test('redact removes passwords, URL credentials and tokens', () => {
  const s = redact('user bob pass s3cret http://bob:s3cret@p.webshare.io:80 token=abc123', ['s3cret']);
  assert.ok(!s.includes('s3cret'));
  assert.ok(!s.includes('abc123'));
  assert.ok(s.includes('***:***@p.webshare.io'));
});

// ---- PAC ----
function runPac(pac, host) {
  const ctx = {
    dnsDomainIs: (h, d) => h.endsWith(d),
    shExpMatch: (s, p) => new RegExp('^' + p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$').test(s),
  };
  vm.createContext(ctx);
  vm.runInContext(pac, ctx);
  return vm.runInContext(`FindProxyForURL("https://${host}/", "${host}")`, ctx);
}

test('PAC proxies only allow-listed domains and never search engines', () => {
  const pac = buildPac({ host: 'p.webshare.io', port: 80, domains: ['example.com', 'google.com', 'www.google.de'] });
  assert.equal(runPac(pac, 'example.com'), 'PROXY p.webshare.io:80');
  assert.equal(runPac(pac, 'jobs.example.com'), 'PROXY p.webshare.io:80');
  assert.equal(runPac(pac, 'notexample.com'), 'DIRECT');
  assert.equal(runPac(pac, 'www.google.de'), 'DIRECT');
  assert.equal(runPac(pac, 'www.google.co.uk'), 'DIRECT');
  assert.equal(runPac(pac, 'www.bing.com'), 'DIRECT');
  assert.equal(runPac(pac, 'ipinfo.io'), 'PROXY p.webshare.io:80');
  assert.ok(!pac.includes('password'));
});

test('PAC refuses invalid input (no script injection)', () => {
  assert.throws(() => buildPac({ host: 'p.webshare.io', port: 80, domains: ['a.com"); alert(1); ("'] }));
  assert.throws(() => buildPac({ host: 'bad host', port: 80, domains: [] }));
  assert.throws(() => buildPac({ host: 'p.webshare.io', port: 70000, domains: [] }));
  assert.deepEqual(validateProxyConfig({ host: 'p.webshare.io', port: '80', domains: ['example.com'] }), []);
});

// ---- Next decision ----
test('Next: page 2 only when page 1 was saved and had results', () => {
  const base = { pagesCaptured: 1, currentCaptured: true, page: 0, lastCount: 10, maxPages: 3, pagingSupported: true, captcha: false };
  assert.deepEqual(decideNext(base), { action: 'page', page: 1 });
  assert.equal(decideNext({ ...base, lastCount: 0 }).status, 'done');
  assert.equal(decideNext({ ...base, maxPages: 1 }).status, 'done');
  assert.equal(decideNext({ ...base, pagingSupported: false }).status, 'done');
  assert.equal(decideNext({ ...base, pagesCaptured: 0, currentCaptured: false }).status, 'failed');
  assert.match(decideNext({ ...base, pagesCaptured: 0, currentCaptured: false, captcha: true }).reason, /CAPTCHA/);
  const partial = decideNext({ ...base, pagesCaptured: 1, currentCaptured: false, page: 1 });
  assert.equal(partial.status, 'done');
  assert.equal(partial.reason, 'Last page not captured');
});

test('proxy list parsing and active proxy selection', async () => {
  const { parseProxyList, activeProxy } = await import('../../lib/pac.js');
  const { list, errors } = parseProxyList('1.2.3.4:6001:u1:p:w\n\n# note\n5.6.7.8:6002\nbad line\n9.9.9.9:99999', { username: 'du', password: 'dp' });
  assert.equal(list.length, 2);
  assert.deepEqual(list[0], { host: '1.2.3.4', port: 6001, username: 'u1', password: 'p:w' });
  assert.deepEqual(list[1], { host: '5.6.7.8', port: 6002, username: 'du', password: 'dp' });
  assert.equal(errors.length, 2);
  assert.equal(activeProxy({ list }, 3).host, '5.6.7.8');
  assert.equal(activeProxy({ host: 'p.webshare.io', port: '80', username: 'x', list: [] }, 5).host, 'p.webshare.io');
});

test('company name from career-system and company career addresses', async () => {
  const { companyFromUrl, resolveCompany } = await import('../../lib/company.js');
  const c = (u) => companyFromUrl(u).company;
  assert.equal(c('https://join.com/companies/betterdoc/17032539-working-student-data-and-ai-m-f-d'), 'Betterdoc');
  assert.equal(c('https://join.com/companies/anton-roboticscom/17014330-x'), 'Anton Robotics');
  assert.equal(c('https://acme-gmbh.jobs.personio.de/job/123'), 'Acme Gmbh');
  assert.equal(c('https://boards.greenhouse.io/celonis/jobs/456'), 'Celonis');
  assert.equal(c('https://job-boards.greenhouse.io/n8n/jobs/1'), 'N8n');
  assert.equal(c('https://jobs.lever.co/helsing/abc'), 'Helsing');
  assert.equal(c('https://jobs.ashbyhq.com/aleph-alpha/xyz'), 'Aleph Alpha');
  assert.equal(c('https://jobs.smartrecruiters.com/BoschGroup/7439'), 'BoschGroup');
  assert.equal(c('https://siemens.wd3.myworkdayjobs.com/en-US/x'), 'Siemens');
  assert.equal(c('https://jobs.siemens.com/de_DE/externaljobs/JobDetail/515260'), 'Siemens');
  assert.equal(c('https://careers.siemens-healthineers.com/global/en/job/P-1'), 'Siemens Healthineers');
  assert.equal(c('https://www.bmwgroup.jobs/de/de/jobfinder/job-description.198692.html'), 'Bmwgroup');
  assert.equal(c('https://www.leonhard-weiss.jobs/studenten/offer/x'), 'Leonhard Weiss');
  assert.equal(c('https://careers.vattenfall.com/job/x'), 'Vattenfall');
  assert.equal(c('https://jobs.kpmg.de/job/x'), 'Kpmg');
  assert.equal(c('https://www.careers.philips.com/de/de/job/595435/x'), 'Philips');
  assert.equal(c('https://jobs.atos.net/job/x'), 'Atos');
  assert.equal(c('https://de.indeed.com/q-werkstudent-ki-jobs.html'), '');
  assert.equal(c('https://www.stepstone.de/jobs/werkstudent-analytics'), '');
  assert.equal(c('https://www.xing.com/jobs/x'), '');
  assert.equal(c('https://example.com/about'), '');
  assert.equal(c('https://www.okta.com/company/careers/'), 'Okta');
  assert.equal(c('https://www.reply.com/en/about/careers'), 'Reply');
  assert.equal(c('https://www.bwi.de/karriere/stellenangebote'), 'Bwi');
  // Job ad data wins; portal names are never used as the company.
  assert.equal(resolveCompany({ url: 'https://join.com/companies/acme/1', extracted: { job_source: 'json-ld', job_company: 'ACME Robotics GmbH' } }).company, 'ACME Robotics GmbH');
  assert.equal(resolveCompany({ url: 'https://join.com/companies/acme/1', extracted: { job_source: 'page-heuristic', job_company: 'JOIN' } }).company, 'Acme');
  assert.equal(resolveCompany({ url: 'https://www.stepstone.de/jobs/x', extracted: { job_source: 'page-heuristic', job_company: 'StepStone' } }).company, '');
});

test('career page from result addresses', async () => {
  const { careerTarget } = await import('../../lib/careers.js');
  const t = (u) => careerTarget(u);
  assert.deepEqual(t('https://join.com/companies/betterdoc/17032539-working-student'), { kind: 'career', url: 'https://join.com/companies/betterdoc', via: 'career system address' });
  assert.equal(t('https://acme.jobs.personio.de/job/123?language=de').url, 'https://acme.jobs.personio.de/');
  assert.equal(t('https://boards.greenhouse.io/celonis/jobs/456').url, 'https://boards.greenhouse.io/celonis');
  assert.equal(t('https://jobs.lever.co/helsing/abc-def').url, 'https://jobs.lever.co/helsing');
  assert.equal(t('https://siemens.wd3.myworkdayjobs.com/en-US/External/job/Munich/x_123').url, 'https://siemens.wd3.myworkdayjobs.com/en-US/External');
  assert.equal(t('https://jobs.siemens.com/de_DE/externaljobs/JobDetail/515260').url, 'https://jobs.siemens.com/');
  assert.equal(t('https://www.bmwgroup.jobs/de/de/jobfinder/job-description.198692.html').url, 'https://www.bmwgroup.jobs/');
  assert.equal(t('https://www.bwi.de/karriere/stellenangebote/123').url, 'https://www.bwi.de/karriere/');
  assert.equal(t('https://www.okta.com/company/careers/').url, 'https://www.okta.com/company/careers/');
  assert.deepEqual(t('https://www.example-robotics.de/produkte/arm'), { kind: 'site', origin: 'https://www.example-robotics.de' });
  assert.equal(t('https://de.indeed.com/viewjob?jk=1').kind, 'none');
  assert.equal(t('https://www.stepstone.de/stellenangebote--x.html').kind, 'none');
});

test('career link picked from a homepage', async () => {
  const { pickCareerLink, looksLikeCareerPage, siteOf } = await import('../../lib/careers.js');
  const base = 'https://www.acme-robotics.de/';
  assert.equal(pickCareerLink([{ href: '/produkte', text: 'Produkte' }, { href: '/unternehmen/karriere', text: 'Karriere' }, { href: 'https://www.linkedin.com/company/acme', text: 'Jobs on LinkedIn' }], base), 'https://www.acme-robotics.de/unternehmen/karriere');
  assert.equal(pickCareerLink([{ href: 'https://acme.jobs.personio.de/', text: 'Offene Stellen' }, { href: '/news', text: 'News' }], base), 'https://acme.jobs.personio.de/');
  assert.equal(pickCareerLink([{ href: 'https://karriere.acme-robotics.de/', text: 'Jobs & Karriere' }], base), 'https://karriere.acme-robotics.de/');
  assert.equal(pickCareerLink([{ href: 'https://www.stepstone.de/cmp/acme', text: 'Karriere' }, { href: 'mailto:jobs@acme.de', text: 'Jobs' }, { href: '#jobs', text: 'Jobs' }], base), '');
  assert.equal(pickCareerLink([{ href: 'https://www.other-company.com/careers', text: 'Partner' }], base), '');
  assert.equal(pickCareerLink([{ href: '/about', text: 'Über uns' }], base), '');
  assert.ok(looksLikeCareerPage('https://www.acme.de/karriere/', 'Karriere | ACME'));
  assert.ok(!looksLikeCareerPage('https://www.acme.de/', 'ACME – Home'));
  assert.equal(siteOf('karriere.siemens.de'), 'siemens.de');
  assert.equal(siteOf('www.bbc.co.uk'), 'bbc.co.uk');
});

test('company list: status from results, progress kept, per-company search results', async () => {
  const { buildCompanyList } = await import('../../lib/careers.js');
  const results = [
    { url: 'https://join.com/companies/betterdoc/1-working-student', domain: 'join.com', dorkIds: [1] },
    { url: 'https://www.acme-robotics.de/news/werkstudent', domain: 'www.acme-robotics.de', dorkIds: [1], extracted: { job_source: 'json-ld', job_company: 'ACME Robotics GmbH' } },
    { url: 'https://de.indeed.com/viewjob?jk=9', domain: 'de.indeed.com', dorkIds: [1], extracted: { job_source: 'json-ld', job_company: 'Krones AG' } },
    { url: 'https://de.indeed.com/viewjob?jk=10', domain: 'de.indeed.com', dorkIds: [1] },
  ];
  let list = buildCompanyList(results, new Map(), []);
  const by = (k) => list.find((c) => c.key === k);
  assert.equal(list.length, 3);
  assert.equal(by('betterdoc').status, 'found');
  assert.equal(by('betterdoc').careerUrl, 'https://join.com/companies/betterdoc');
  assert.equal(by('acme robotics').status, 'to_check');
  assert.deepEqual(by('acme robotics').pathsLeft, ['/', '/karriere', '/careers', '/jobs']);
  assert.equal(by('krones').status, 'needs_search');
  // Progress made earlier is kept.
  by('acme robotics').status = 'found'; by('acme robotics').careerUrl = 'https://www.acme-robotics.de/karriere/'; by('acme robotics').via = 'link on homepage';
  by('krones').status = 'search_queued'; by('krones').searchQueued = true;
  // A per-company search (dork 7) returned the Krones career site.
  results.push({ url: 'https://www.krones.com/de/karriere/stellenangebote.php', domain: 'www.krones.com', dorkIds: [7], rank: 1 });
  results.push({ url: 'https://www.stepstone.de/cmp/krones', domain: 'www.stepstone.de', dorkIds: [7], rank: 0 });
  list = buildCompanyList(results, new Map([[7, 'krones']]), list);
  assert.equal(by('acme robotics').careerUrl, 'https://www.acme-robotics.de/karriere/');
  assert.equal(by('krones').status, 'found');
  assert.equal(by('krones').via, 'search result');
  assert.equal(by('krones').careerUrl, 'https://www.krones.com/de/karriere/');
  assert.equal(list.length, 3, 'per-company search results do not add new companies');
});

test('PAC for all page visits: exact visited sites only, search engines and other sites direct', () => {
  const pac = buildPac({ host: '10.0.0.1', port: 6001, domains: [] }, ['www.acme-robotics.de', 'join.com', 'www.bing.com', 'www.google.de', 'bad host"); x("', 'karriere.example.de:8080']);
  assert.equal(runPac(pac, 'www.acme-robotics.de'), 'PROXY 10.0.0.1:6001');
  assert.equal(runPac(pac, 'join.com'), 'PROXY 10.0.0.1:6001');
  assert.equal(runPac(pac, 'karriere.example.de'), 'PROXY 10.0.0.1:6001');
  assert.equal(runPac(pac, 'shop.acme-robotics.de'), 'DIRECT');
  assert.equal(runPac(pac, 'www.youtube.com'), 'DIRECT');
  assert.equal(runPac(pac, 'www.bing.com'), 'DIRECT');
  assert.equal(runPac(pac, 'www.google.de'), 'DIRECT');
  assert.ok(!pac.includes('x("'));
});

test('<base> tags removed before parsing, their address kept for links', async () => {
  const { stripBase } = await import('../../lib/extract.js');
  const r = stripBase('<html><head><BASE HREF="https://cdn.example.com/jobs/"><title>x</title></head><body><a href="apply">A</a></body></html>', 'https://example.com/jobs/1');
  assert.ok(!/<base/i.test(r.html));
  assert.equal(r.baseUrl, 'https://cdn.example.com/jobs/');
  assert.equal(stripBase("<base href='javascript:alert(1)'>", 'https://example.com/').baseUrl, 'https://example.com/');
  assert.equal(stripBase('<p>no base</p>', 'https://example.com/a').baseUrl, 'https://example.com/a');
});

test('source type for direct apply, portal exclusions on import', async () => {
  const { sourceType, isDirectApply, excludePortals } = await import('../../lib/careers.js');
  const s = (url, extracted) => sourceType({ url, extracted });
  assert.equal(s('https://jobs.siemens.com/de_DE/externaljobs/JobDetail/515260'), 'company_site');
  assert.equal(s('https://www.acme.de/karriere/werkstudent-devops'), 'company_site');
  assert.equal(s('https://www.acme.de/news/werkstudent', { job_source: 'json-ld', job_company: 'ACME' }), 'company_site');
  assert.equal(s('https://join.com/companies/betterdoc/1-x'), 'career_system');
  assert.equal(s('https://acme.jobs.personio.de/job/1'), 'career_system');
  assert.equal(s('https://siemens.wd3.myworkdayjobs.com/en-US/External/job/1'), 'career_system');
  for (const u of ['https://de.indeed.com/viewjob?jk=1', 'https://www.stepstone.de/x', 'https://www.xing.com/jobs/x', 'https://de.linkedin.com/jobs/view/1', 'https://www.yourfirm.de/x', 'https://www.heyjobs.co/de-de/jobs/1', 'https://www.jobteaser.com/de/job-offers/1'])
    assert.equal(s(u), 'job_portal', u);
  assert.equal(s('https://www.uni-muenchen.de/studium/info'), 'other');
  assert.ok(isDirectApply({ url: 'https://join.com/companies/x/1' }));
  assert.ok(!isDirectApply({ url: 'https://de.indeed.com/viewjob?jk=1' }));
  assert.equal(excludePortals('"Werkstudent" Kubernetes'), '"Werkstudent" Kubernetes -site:indeed.com -site:stepstone.de -site:xing.com -site:linkedin.com -site:glassdoor.de -site:jooble.org -site:monster.de -site:kimeta.de');
  assert.equal(excludePortals('site:jobs.bosch.de Werkstudent'), 'site:jobs.bosch.de Werkstudent');
  assert.equal(excludePortals('"site: tips" Werkstudent').includes('-site:indeed.com'), true);
});

// ---- "Apply now" finder ----
test('apply: buttons, career systems, forms, email and embedded systems found', async () => {
  const { findApply } = await import('../../lib/apply.js');
  const base = 'https://www.acme.de/karriere/werkstudent-robotik';
  const a = (href, text) => ({ href, text });
  // German button link on the company site
  let r = findApply({ anchors: [a('/impressum', 'Impressum'), a('/karriere/bewerbung?job=12', 'Jetzt bewerben')] }, base);
  assert.equal(r.url, 'https://www.acme.de/karriere/bewerbung?job=12');
  assert.equal(r.type, 'button');
  // English button into a career system
  r = findApply({ anchors: [a('https://acme.jobs.personio.de/job/123?display=de#apply', 'Apply now')] }, base);
  assert.equal(r.type, 'career_system');
  assert.ok(r.url.startsWith('https://acme.jobs.personio.de/job/123'));
  // "Apply on LinkedIn" is not a direct application; unsolicited applications rank below a real one
  r = findApply({ anchors: [a('https://www.linkedin.com/jobs/view/1', 'Apply now'), a('/initiativbewerbung', 'Initiativbewerbung')] }, base);
  assert.equal(r, null);
  // Form with a file upload
  r = findApply({ forms: [{ action: '/upload', hasFile: true }] }, base);
  assert.equal(r.type, 'form');
  assert.equal(r.url, base);
  // Application email
  r = findApply({ anchors: [a('mailto:bewerbung@acme.de?subject=Werkstudent', 'bewerbung@acme.de')] }, base);
  assert.equal(r.type, 'email');
  assert.equal(r.url, 'mailto:bewerbung@acme.de');
  assert.equal(findApply({ anchors: [a('mailto:info@acme.de', 'info@acme.de')] }, base), null);
  // Embedded career system and a JavaScript button
  r = findApply({ iframes: ['https://acme.softgarden.io/job/55'] }, base);
  assert.equal(r.type, 'embedded');
  r = findApply({ buttons: [{ text: 'Bewerbung starten' }] }, base);
  assert.equal(r.type, 'button');
  assert.equal(r.url, base);
  // Nothing that looks like applying
  assert.equal(findApply({ anchors: [a('/ueber-uns', 'Über uns'), a('/kontakt', 'Kontakt')] }, base), null);
});

test('apply: deep-search links stay on the site, job details first, portals and legal pages skipped', async () => {
  const { deepCandidates } = await import('../../lib/apply.js');
  const base = 'https://www.acme.de/karriere';
  const list = deepCandidates([
    { href: '/datenschutz', text: 'Datenschutz' },
    { href: 'https://www.stepstone.de/job/1', text: 'Werkstudent (m/w/d) bei StepStone' },
    { href: 'https://www.other-company.de/jobs/1', text: 'Werkstudent (m/w/d)' },
    { href: '/karriere/stellenangebote', text: 'Alle Stellenangebote' },
    { href: '/karriere/jobs/werkstudent-robotik-123', text: 'Werkstudent Robotik (m/w/d)' },
    { href: 'https://acme.jobs.personio.de/', text: 'Unsere Jobs' },
    { href: '/produkte', text: 'Produkte' },
  ], base, 6);
  assert.equal(list[0], 'https://www.acme.de/karriere/jobs/werkstudent-robotik-123');
  assert.ok(list.includes('https://acme.jobs.personio.de/'));
  assert.ok(list.includes('https://www.acme.de/karriere/stellenangebote'));
  assert.ok(!list.some((u) => /stepstone|other-company|datenschutz|produkte/.test(u)));
});

test('apply list: job portals left out, progress kept', async () => {
  const { buildApplyList } = await import('../../lib/apply.js');
  const results = [
    { url: 'https://www.acme.de/karriere/job-1', urlNorm: 'https://www.acme.de/karriere/job-1', domain: 'acme.de', title: 'Werkstudent' },
    { url: 'https://de.indeed.com/viewjob?jk=1', urlNorm: 'https://de.indeed.com/viewjob?jk=1', domain: 'de.indeed.com', title: 'Werkstudent' },
  ];
  const first = buildApplyList(results, []);
  assert.equal(first.length, 1);
  assert.equal(first[0].status, 'to_check');
  first[0].status = 'found';
  const again = buildApplyList(results, first);
  assert.equal(again.length, 1);
  assert.equal(again[0].status, 'found');
});

// ---- "New jobs" server ----

test('job server address: token goes over plain http only on private networks', async () => {
  const { checkServerUrl, permissionFor } = await import('../../lib/server.js');
  for (const ok of ['http://100.101.102.103:8765', 'http://192.168.1.5:8765/', 'http://localhost:8765', 'http://box.tail1.ts.net:8765', 'https://jobs.example.com']) assert.ok(checkServerUrl(ok).origin, ok);
  for (const bad of ['', 'http://example.com:8765', 'http://8.8.8.8', 'http://100.200.1.1', 'http://10.evil.com', 'ftp://localhost', 'javascript:1']) assert.ok(checkServerUrl(bad).error, bad);
  assert.equal(permissionFor('http://100.101.102.103:8765'), 'http://100.101.102.103/*');
});

test('job feeds from company career pages', async () => {
  const { feedsFromCompanies } = await import('../../lib/server.js');
  const f = feedsFromCompanies([
    { company: 'ACME', careerUrl: 'https://acme.jobs.personio.de/' }, { company: 'Beta', careerUrl: 'https://job-boards.greenhouse.io/beta/jobs/1' },
    { company: 'Site', careerUrl: 'https://www.site.de/karriere' }, { company: 'None', careerUrl: '' }, { company: 'Bad', careerUrl: 'https://jobs.lever.co/%2e%2e%2fx' },
  ]);
  assert.deepEqual(f, [{ system: 'personio', slug: 'acme', company: 'ACME' }, { system: 'greenhouse', slug: 'beta', company: 'Beta' }]);
});

test('new jobs: filters, age, hand-over to Apply links', async () => {
  const { filterJobs, age, toApplyRecord } = await import('../../lib/server.js');
  const jobs = [{ title: 'Werkstudent KI', type: 'werkstudent', verdict: 'match', status: 'new' }, { title: 'X', type: 'internship', verdict: 'unclear', status: 'hidden' }];
  assert.equal(filterJobs(jobs).length, 1);
  assert.equal(filterJobs(jobs, { status: 'hidden' })[0].title, 'X');
  assert.equal(filterJobs(jobs, { text: 'ki', type: 'internship' }).length, 0);
  assert.equal(age(0), '');
  assert.equal(age(1000, 1000 + 5 * 3600e3), '5 h ago');
  assert.equal(toApplyRecord({ url: 'https://www.arbeitnow.com/x', apply_url: '' }), null);
  assert.equal(toApplyRecord({ url: 'https://x.de/1', apply_url: 'javascript:alert(1)' }), null);
  assert.equal(toApplyRecord({ url: 'https://x.de/1', apply_url: 'https://x.de/1/a', title: 'T' }).status, 'found');
});

test('server token is hidden in exported settings', async () => {
  const { DEFAULT_SETTINGS, publicSettings, secretsOf } = await import('../../lib/settings.js');
  const s = { ...DEFAULT_SETTINGS, server: { url: 'http://100.101.102.103:8765', token: 'tok-123456' } };
  assert.ok(secretsOf(s).includes('tok-123456'));
  assert.ok(!/tok-123456|100\.101/.test(JSON.stringify(publicSettings(s))));
});

test('application forms: which detail belongs to which question', async () => {
  const { keyFor } = await import('../../lib/fill.js');
  const key = (label, kind = 'text', more = {}) => keyFor({ label, kind, name: '', auto: '', placeholder: '', ...more });
  const cases = { // questions seen on real Recruitee and Lever forms, and tricky ones
    'Full name *': 'full_name', 'Vor- und Nachname *': 'full_name', 'First and last name': 'full_name', Vorname: 'first_name', 'Last name': 'last_name', 'E-Mail-Adresse *': 'email', 'Telefonnummer *': 'phone',
    'Earliest entry date? *': 'start', 'What is your earliest possible start date? *': 'start', 'Wann ist dein frühestes Startdatum? ✱': 'start', 'What is your salary expectation? *': 'salary_hour', 'Until when are you registered as a student? *': 'study_end',
    'What is your nationality? *': 'nationality', 'Current location ✱': 'city', 'Location (City)*': 'city', 'LinkedIn URL': 'linkedin', 'Straße und Hausnummer': 'street', Hausnummer: 'house',
    'Name of the employee?': null, 'Current company': null, 'Country of birth': 'birth_country', 'Current manager name': null, 'What makes you a strong fit for this position? (Max 3 sentences) *': 'strength', 'Gehaltsvorstellung (Jahresgehalt)': 'salary_year', 'PLZ / Ort': null, 'Why do you want to work here?': null,
  };
  for (const [label, want] of Object.entries(cases)) assert.equal(key(label), want, label);
  const radio = { 'Are you legally authorized to work in Germany? *': 'permit', 'Do you now or in the future require visa sponsorship?': 'sponsorship', 'Do you have the right to work in Switzerland?': null, 'Benötigst du eine Arbeitserlaubnis?': null, 'Are you already an employee of an SGB-SMIT Group company? *': 'worked_before',
    'Was the position recommended by an employee of the SGB-SMIT Group?': 'referred', 'Are you willing to undergo a background check? *': 'background', 'Wie würdest du deine DEUTSCH-KENNTNISSE einschätzen? ✱': 'german', 'Handelt es sich bei dem Praktikum um ein Pflichtpraktikum? ✱': null, 'Bist du aktuell immatrikuliert?': 'enrolled' };
  for (const [label, want] of Object.entries(radio)) assert.equal(key(label, 'radio'), want, label);
  assert.equal(key('', 'text', { name: 'candidate.firstName' }), 'first_name');
  assert.equal(key('', 'text', { name: 'x1', auto: 'section-a family-name' }), 'last_name');
  assert.equal(key('Something new', 'text', { name: 'email' }), null);
});

test('application forms: options, dates, files and own answers', async () => {
  const { pickOption, planFill, isFormHost, mayFill } = await import('../../lib/fill.js');
  const lever = ['Keine', 'Anfänger / Grundkenntnisse (A1 - A2)', 'Erweiterte Kenntnisse (B1 - B2)', 'Fortgeschritten (C1)', 'Muttersprachniveau (C2)'];
  assert.equal(pickOption('german', 'B2', lever), 2);
  assert.equal(pickOption('english', 'fluent', lever), -1);
  const join = ['Muttersprache oder verhandlungssicher (C2)', 'Fließend (C1)', 'Gut (B2)', 'Grundkenntnisse (A1–B1)'];
  assert.equal(pickOption('german', 'B2', join), 2);
  assert.equal(pickOption('english', 'fluent', join), 1); // the site calls it fluent itself
  const permits = ['Ich habe eine uneingeschränkte Arbeitserlaubnis', 'Ich habe eine befristete Arbeitserlaubnis', 'Ich habe eine arbeitgebergebundene Arbeitserlaubnis', 'Ich benötige eine Arbeitserlaubnis'];
  assert.equal(pickOption('permit_kind', 'I have a visa or residence permit', permits), 1);
  assert.equal(pickOption('permit', 'yes', ['Ja', 'Nein']), 0);
  assert.equal(pickOption('german', 'B2', ['Grundkenntnisse', 'Gut', 'Sehr gut', 'Muttersprache']), 1);
  assert.equal(pickOption('english', 'fluent', ['Grundkenntnisse (A1-A2)', 'Gut (B1-B2)', 'Verhandlungssicher (C1-C2)', 'Muttersprache']), 2);
  const tools = (label, options) => (planFill([{ i: 0, kind: 'select', many: true, label, options }], { values: {}, skills: [['Python', 'python'], ['Linux', 'linux'], ['Git', '\\bgit\\b']] })[0] || {}).options;
  assert.deepEqual(tools('Welche IT-Kenntnisse und Tools bringst du bereits mit? (Mehrfachauswahl möglich) *', ['Windows', 'Linux (Administration)', 'Python / Skripting', 'Git / Jenkins', 'Git', 'Keine']), [1, 2, 4]);
  assert.equal(tools('Wie würdest du deine Deutschkenntnisse einschätzen?', ['Python']), undefined);
  assert.deepEqual(planFill([{ i: 0, kind: 'radio', label: 'Bist du in der Lage, regelmäßig vor Ort im Labor in Hildesheim zu arbeiten (auch an festen Blocktagen)? *', options: ['Ja', 'Nein'] }], { values: { office: 'yes' } }), [{ i: 0, option: 0 }]);
  const start = (now, values = {}) => planFill([{ i: 0, kind: 'calendar', label: 'Wann wäre Ihr frühestmögliches Startdatum?' }], { values }, { now: new Date(now).getTime(), lang: 'de' });
  assert.deepEqual(start('2026-12-26T14:00'), [{ i: 0, value: '2026-12-28' }]);
  assert.deepEqual(start('2026-12-26T14:00', { start: '2027-02-01' }), [{ i: 0, value: '2027-02-01' }]);
  assert.deepEqual(planFill([{ i: 0, kind: 'calendar', label: 'When can we call you?' }], { values: {} }), []);
  const lio = [{ i: 0, kind: 'radio', label: 'What is your current work authorization status for Germany?*', options: ["I'm a citizen of the EU/EEA or Switzerland", 'I hold a German residence permit that allows me to work (e.g. EU Blue Card, settlement permit, post-study job seeker permit)', "I'm currently enrolled at a university in Germany (student residence permit)", "I'm not authorized to work in Germany and would need visa sponsorship"] }, { i: 1, kind: 'text', label: 'Please specify your residence permit type and its expiry date.*' }];
  const status = (values) => planFill(lio, { values: { permit_kind: 'I have a visa or residence permit', ...values } });
  assert.deepEqual(status({ permit_note: 'Student residence permit' }), [{ i: 0, option: 2 }]);
  assert.deepEqual(status({ permit_note: 'Student residence permit', permit_until: '2027-09-30' })[1], { i: 1, value: 'Student residence permit, valid until 30.09.2027' });
  assert.deepEqual(status({ permit_note: 'EU Blue Card' }), [{ i: 0, option: 1 }]);
  assert.equal(pickOption('permit', 'yes', ['Yes, EU citizen', 'Yes, with a visa', 'No']), -1);
  assert.equal(pickOption('permit', '', ['', 'Nein']), -1);
  assert.equal(pickOption('country', 'Germany', ['Choose', 'Dänemark', 'Deutschland']), 2);
  const me = { values: { first_name: 'Ada', last_name: 'Test', phone: '+49 176 1', street: 'Am Weg 5a', zip: '89073', city: 'Ulm', salary_hour: '16', study_end: '2028-02', birth_date: '2000-02-01', start: '' }, extra: [{ question: 'Why do you want to join us?', answer: 'Because.' }] };
  const f = (label, kind = 'text', more = {}) => ({ label, kind, name: '', ...more });
  const run = (fields, ctx) => planFill(fields.map((x, i) => ({ ...x, i })), me, { now: new Date(2026, 11, 25).getTime(), ...ctx }).map((p) => [p.i, p.value ?? p.files ?? p.option]);
  assert.deepEqual(run([f('Name'), f('Phone', 'tel'), f('Start date', 'date'), f('Startdatum'), f('Salary', 'number'), f('Gehaltsvorstellung'), f('Expected graduation', 'date'), f('Geburtsdatum')], { lang: 'de' }),
    [[0, 'Ada Test'], [1, '+491761'], [2, '2026-12-25'], [3, 'ab sofort'], [4, '16'], [5, '16 € pro Stunde'], [6, '2028-02-29'], [7, '01.02.2000']]);
  assert.deepEqual(run([f('Street'), f('House number'), f('Address')]), [[0, 'Am Weg'], [1, '5a'], [2, 'Am Weg 5a, 89073 Ulm']]);
  assert.deepEqual(run([f('Start date', 'date'), f('End date', 'date')]), []);
  assert.deepEqual(run([f('Wann ist dein frühestes Startdatum?')], { lang: 'en' }), [[0, 'ab sofort']]);
  assert.deepEqual(run([f('Nationality'), f('Why do you want to join us? *', 'textarea')]), [[1, 'Because.']]);
  const files = [f('CV or resume *', 'file'), f('Cover letter', 'file'), f('Additional documents', 'file'), f('Resume', 'file', { accept: '.docx' }), f('Lebenslauf und Anschreiben', 'file', { multiple: true })];
  assert.deepEqual(run(files, { files: true }), [[0, ['cv']], [1, ['letter']], [4, ['cv', 'letter']]]);
  assert.deepEqual(run(files), []);
  assert.deepEqual(['https://join.com/x', 'https://a.recruitee.com/o', 'http://join.com/', 'https://join.com.evil.de/', 'https://evil-join.com/'].map(isFormHost), [true, true, false, false, false]);
  assert.deepEqual(['https://www.google.com/recaptcha/api2', 'https://newassets.hcaptcha.com/x', 'https://challenges.cloudflare.com/', 'chrome://x', 'https://jobs.x.de/'].map(mayFill), [false, false, false, false, true]);
});

test('application forms: questions found on 28 real forms', async () => {
  const { planFill, keyFor } = await import('../../lib/fill.js');
  const me = { values: { first_name: 'Ada', last_name: 'Test', city: 'Ulm', german: 'B2', english: 'fluent', enrolled: 'yes', permit: 'yes', permit_kind: 'I have a visa or residence permit', salary_hour: '16', salary_year: '45000', worked_before: 'no', referred: 'no', gender: 'female', driving: 'yes', notice: 'none', strength: 'Fit.', strength_de: 'Passt.', phone: '+49 1', study: 'AI', nationality: 'X' } };
  const one = (label, kind = 'text', options, ctx) => { const [p] = planFill([{ i: 0, label, kind, options, name: '' }], me, { heard: 'Arbeitnow', files: true, ...ctx }); return p && (p.value ?? p.files ?? options[p.option]); };
  const yn = ['Yes', 'No'];
  assert.equal(one('Are you currently enrolled in and actively pursuing a PhD program (i.e., not yet graduated/defended)? *', 'select', yn), undefined);
  assert.equal(one("Are you currently enrolled in a bachelor's or master's program in Germany? *", 'select', yn), 'Yes');
  const b2 = (l) => one(`Do you have German language skills at ${l} level or higher (required for customer communication)?* (required)`, 'select', ['Please select', ...yn]);
  assert.deepEqual([b2('B2'), b2('C1')], ['Yes', 'No']);
  assert.equal(one('3. Which applies to you?', 'radio', ["I don't need a permit to work in this role's location", "I hold a visa or residence permit for this role's location", "I don't currently hold permission to work in this role's location"]), "I hold a visa or residence permit for this role's location");
  assert.equal(one('Which best describes when you could start at Raisin? *', 'select', ['Immediately Available', '1 Month', '2 Months']), 'Immediately Available');
  assert.equal(one('When can you start?', 'select', ['Immediately Available', '1 Month']), 'Immediately Available');
  assert.equal(one('Please enter your annual gross salary expectation', 'number'), '45000');
  assert.equal(one('Salary expectation (gross/monthly in EUR) *'), undefined);
  assert.equal(one('Do you currently or have you previously worked for Databricks in the past? *', 'select', ['No', 'Yes - I currently work at Databricks', 'Yes - Previous Intern']), 'No');
  assert.equal(one('Was the position recommended by an employee of the SGB-SMIT Group?', 'radio', yn), 'No');
  assert.equal(one('Geschlecht* (erforderlich)', 'select', ['Bitte auswählen', 'Männlich', 'Weiblich', 'Divers']), 'Weiblich');
  assert.equal(one('Do you have a valid driving licence?'), 'Yes');
  assert.equal(one('When could you start, and what is your notice period?', 'textarea'), 'immediately (notice period: none)');
  assert.equal(one('What makes you a strong fit for this position? (Max 3 sentences) *', 'textarea'), 'Fit.');
  assert.equal(one('Was macht dich passend für die Stelle?', 'textarea'), 'Passt.');
  assert.equal(one('How did you hear about us? *', 'select', ['Career page', 'LinkedIn', 'Other job portal']), 'Other job portal');
  assert.equal(one('Autofill from resumeUpload your resume here', 'file'), undefined);
  const keys = { 'Preferred First Name': 'first_name', 'What is your preferred name?': 'first_name', First: 'first_name', Last: 'last_name', 'LocationWhere are you living?': 'city', 'What is your current city?': 'city', 'Most Recent Employer *': 'last_employer', 'In welchem Studiengang bist du eingeschrieben?✱': 'study',
    'Wann planst du, dein Studium zu beenden?✱': 'study_end', 'Visa situation* (required)': 'permit_note', 'Current company': null, 'Why Raisin? And why this specific role?': null, 'Where would you like to work from?': null };
  for (const [label, want] of Object.entries(keys)) assert.equal(keyFor({ label, kind: 'text', name: '' }), want, label);
  assert.equal(keyFor({ label: 'Number', kind: 'tel', name: '' }), 'phone');
});

test('automatic sending: waits for answers and the CAPTCHA, presses once, needs a confirmation', async () => {
  const { decide } = await import('../../lib/autosend.js');
  const run = { hadForm: false, pressed: {}, last: '', since: 0 };
  const s = { count: 3, fields: '/a|n', need: [], captcha: '', button: 'send', text: 'Send', thanks: false, refused: false };
  const look = { open: 0, filled: true, box: '', turnstile: false };
  assert.equal(decide(run, { ...s, count: 0 }, look, 0).do, 'wait');
  assert.equal(decide(run, s, { ...look, open: 1 }, 1000).do, 'yours');
  assert.equal(decide(run, { ...s, captcha: 'todo' }, look, 2000).do, 'yours');
  assert.equal(decide(run, s, { ...look, turnstile: true }, 3000).do, 'yours');
  assert.equal(decide(run, s, look, 4000).do, 'wait');
  assert.equal(decide(run, s, look, 9100).do, 'press');
  run.pressed[s.fields] = 9100;
  assert.equal(decide(run, s, look, 15000).do, 'wait');
  assert.equal(decide(run, s, look, 30000).do, 'stop');
  assert.equal(decide(run, { ...s, count: 0, thanks: true }, look, 31000).do, 'sent');
  assert.equal(decide({ hadForm: true, pressed: {} }, { ...s, count: 0, thanks: true }, look, 0).do, 'stop');
  const page = { hadForm: true, pressed: { '/a|n': 1 }, last: '', since: 0 };
  assert.equal(decide(page, { ...s, button: 'next' }, look, 20000).do, 'yours');
});

test('message to the hiring team: only the text written for this ad', async () => {
  const { planFill } = await import('../../lib/fill.js');
  const f = [{ i: 0, kind: 'textarea', label: 'Interesse am Unternehmen bekunden', name: '' }];
  assert.deepEqual(planFill(f, { values: {}, extra: [] }, { message: 'Hallo' }), [{ i: 0, value: 'Hallo' }]);
  const en = [{ i: 0, kind: 'textarea', label: 'Let the company know about your interest working there', name: '' }];
  assert.deepEqual(planFill(en, { values: {}, extra: [] }, { message: 'Hello' }), [{ i: 0, value: 'Hello' }]);
  assert.deepEqual(planFill(f, { values: {}, extra: [] }, {}), []);
});

test('application forms: what follows from your details, and the letter as an answer to "why us?"', async () => {
  const { planFill } = await import('../../lib/fill.js');
  const now = new Date(2026, 11, 26).getTime(); const YN = ['Yes', 'No'];
  const me = { values: { salary_hour: '16', hours: '20', enrolled: 'yes', office: 'yes', relocate: 'yes', german: 'B2', worked_before: 'no', birth_date: '2003-01-02', nationality: 'Indian' }, extra: [], documents: ['transcript'], history: { en: { education: { from: '2024-10' } } } };
  const ask = (label, kind, options, ctx = {}, more = {}) => { const p = planFill([{ i: 0, kind, label, options, ...more }], me, { now, files: true, heard: 'Company career page', ...ctx })[0]; return p && (p.files || (options ? options[p.option] : p.value)); };
  assert.equal(ask('Gross Annual Salary Expectation in €:', 'text'), '€16640 gross per year (20 hours per week)');
  assert.equal(ask('Monthly salary', 'number'), '1387');
  assert.equal(ask('In welchem Semester bist du?', 'text'), '5');
  assert.equal(ask('Which semester are you currently in?', 'select', ['4', '5', '6']), '5');
  assert.equal(ask('How many semesters have you completed?', 'text'), undefined);
  assert.equal(ask('How many hours per week are you available?', 'select', ['10', '16-20', 'more than 20']), '16-20');
  assert.equal(ask('Can you work 20 hours per week?', 'radio', YN), 'Yes');
  assert.equal(ask('Can you work 40 hours per week?', 'radio', YN), undefined);
  assert.equal(ask('This role is hybrid: 2 days per week in our Cologne office. Can you commit to that?', 'radio', YN), 'Yes');
  assert.equal(ask('I am aware that the position requires on-site presence in the Munich office.', 'select', YN), 'Yes');
  assert.equal(ask('Can you come to the office 5 days per week?', 'radio', YN), undefined);
  assert.equal(ask('Do you need relocation support?', 'radio', YN), undefined);
  assert.equal(ask('Are you able to communicate in German (min. B2)?', 'radio', YN), 'Yes');
  assert.equal(ask('Are you able to communicate in German (min. C1)?', 'radio', YN), 'No');
  assert.equal(ask('Are you an EU citizen?', 'radio', YN), 'No');
  assert.equal(ask('Are you an EU citizen or do you have a work permit?', 'radio', YN) === 'No', false);
  assert.equal(ask('Are you at least 18 years old?', 'radio', YN), 'Yes');
  assert.equal(ask('Wie bist Du auf uns aufmerksam geworden?', 'radio', ['Karriereseite SOLVIN', 'LinkedIn Anzeige']), 'Karriereseite SOLVIN');
  me.extra = [{ question: 'duration of the working student position', answer: 'Long-term' }];
  assert.equal(ask('I confirm that I am enrolled and will remain enrolled throughout the duration of the Working Student position.', 'select', YN), 'Yes');
  assert.deepEqual(ask('Transcript of Records', 'file', undefined), ['transcript']);
  const why = { why: ['Erster Satz.', 'Zweiter Absatz.'], whyLang: 'de' };
  assert.equal(ask('Warum möchtest du bei uns arbeiten?', 'textarea', undefined, why), 'Erster Satz.\n\nZweiter Absatz.');
  assert.equal(ask('Warum möchtest du bei uns arbeiten?', 'textarea', undefined, why, { max: 15 }), 'Erster Satz.');
  assert.equal(ask('Why do you want to join us?', 'textarea', undefined, why), undefined);
  assert.equal(ask('Why did you leave your last company?', 'textarea', undefined, { why: ['x'], whyLang: 'en' }), undefined);
});

test('extra documents: letter, and the enrolment certificate only where it is asked for', async () => {
  const { planFill } = await import('../../lib/fill.js');
  const f = { i: 0, kind: 'file', label: 'Zusätzliche Anhänge', name: '', multiple: true };
  const me = { values: {}, extra: [], documents: ['enrolment'] };
  assert.deepEqual(planFill([{ ...f, enrolment: true }], me, { files: true }), [{ i: 0, files: ['letter', 'enrolment'] }]);
  const box = (label, more) => planFill([{ ...f, label, ...more }], me, { files: true }).map((x) => x.files);
  assert.deepEqual(box('Other (Optional)', { noLetter: true, name: 'documents.other' }), [['letter']]);
  assert.deepEqual(box('Other (Optional)', {}), []); // the page has its own box for the letter
  assert.deepEqual(box('Certificate (required)', { needed: true }), [['enrolment']]);
  assert.deepEqual(box('Language certificate (required)', { needed: true }), []);
  assert.deepEqual(planFill([f], me, { files: true }), []);
});
