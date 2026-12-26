// DorkPilot dashboard. All page data is inserted with textContent; links are
// only created for http(s) URLs.

import * as db from './lib/db.js';
import { getSettings, saveSettings, secretsOf, publicSettings } from './lib/settings.js';
import { checkServerUrl, permissionFor, feedsFromCompanies, filterJobs, toApplyRecord, age } from './lib/server.js';
import { parseDorkFile } from './lib/parse.js';
import { unsupportedOperators } from './lib/operators.js';
import { ENGINE_IDS, engineLabel, getEngine } from './lib/engines.js';
import { toCsv, toJson, toTxt, flattenResult, columnsFor, companySummary, COMPANY_COLUMNS } from './lib/export.js';
import { resolveCompany } from './lib/company.js';
import { careerSearchQuery, sourceType, isDirectApply, excludePortals, SOURCE_LABELS } from './lib/careers.js';
import { APPLY_TYPES } from './lib/apply.js';
import { cleanDomain, validateProxyConfig, parseProxyList } from './lib/pac.js';
import { FORM_ORIGINS } from './lib/fill.js';
import { stepPage, openForm, refuseCookies, joinFile, joinNext } from './lib/step.js';
import { lookPage, showBar, pressButton, decide as decideStep } from './lib/autosend.js';
import { isHttpUrl } from './lib/url.js';
import { log, setSecrets } from './lib/log.js';
import { redact } from './lib/redact.js';

const $ = (id) => document.getElementById(id);
const STATUSES = ['pending', 'running', 'done', 'failed', 'skipped', 'duplicate', 'held'];
const ENRICH = ['none', 'done', 'retry', 'failed', 'blocked_robots', 'denied', 'not_html', 'no_permission', 'no_url'];

function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (v === true) el.setAttribute(k, '');
    else if (v !== false && v != null) el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid instanceof Node ? kid : String(kid));
  return el;
}
const link = (url, text) => (isHttpUrl(url) ? h('a', { class: 'ext', href: url, target: '_blank', rel: 'noopener noreferrer' }, text || url) : h('span', {}, text || url));
const badge = (s) => h('span', { class: 'badge ' + s }, s);
const stat = (label, value, tone = '') => h('div', { class: 'stat ' + tone }, h('div', { class: 'v' }, String(value)), h('div', { class: 'l' }, label));
const fmtTime = (ts) => (ts ? new Date(ts).toLocaleString() : '');
const fmtDur = (sec) => {
  if (!Number.isFinite(sec) || sec <= 0) return '—';
  const hh = Math.floor(sec / 3600); const mm = Math.round((sec % 3600) / 60);
  return hh ? `${hh} h ${mm} min` : `${mm} min`;
};
function setChildren(el, ...kids) { el.replaceChildren(...kids.flat().filter(Boolean)); }

let toastTimer;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 4500);
}

async function send(cmd, extra = {}) {
  try {
    const limitSec = cmd === 'proxyTest' ? 45 : 120;
    const r = await Promise.race([
      chrome.runtime.sendMessage({ cmd, ...extra }),
      new Promise((_, rej) => setTimeout(() => rej(new Error(`DorkPilot's background part did not answer within ${limitSec} s. Close this DorkPilot window and start it again.`)), limitSec * 1000)),
    ]);
    if (r && r.error) toast(/requested version .* less than the existing version/i.test(r.error)
      ? 'DorkPilot was updated, but its background part is still the old version. Open chrome://extensions and click the reload arrow on DorkPilot, then reopen this tab. Your data is kept.'
      : r.error);
    return r || {};
  } catch (e) {
    toast(e.message);
    log('error', `Dashboard: "${cmd}" failed: ${e.message}`);
    return { error: e.message };
  }
}

async function storage(key) { return (await chrome.storage.local.get(key))[key]; }

// ---------- navigation ----------

let currentPage = 'overview';
function show(page) {
  currentPage = page;
  document.querySelectorAll('.page').forEach((p) => p.classList.toggle('hidden', p.id !== 'page-' + page));
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.page === page));
  render(true);
startFromAddress().catch((e) => toast(e.message));
}
$('nav').addEventListener('click', (e) => { const a = e.target.closest('a[data-page]'); if (a) show(a.dataset.page); });

// ---------- overview ----------

async function statusCounts() {
  const out = {};
  for (const s of STATUSES) out[s] = await db.count('dorks', 'status', s);
  out.total = await db.count('dorks');
  return out;
}

async function avgSecondsPerDork() {
  const done = await db.getAll('dorks', 'status', 'done');
  const recent = done.filter((d) => d.startedAt && d.finishedAt).slice(-100);
  if (!recent.length) return NaN;
  return recent.reduce((n, d) => n + (d.finishedAt - d.startedAt) / 1000, 0) / recent.length;
}

async function renderOverview() {
  const [c, session, settings, counters] = await Promise.all([statusCounts(), storage('session'), getSettings(), storage('counters')]);
  const s = session || {};
  const cnt = counters && counters.date === new Date().toLocaleDateString('sv') ? counters : { searches: 0, fetches: 0 };
  const finished = c.done + c.failed + c.skipped + c.duplicate;
  const pct = c.total ? Math.round((finished / c.total) * 100) : 0;
  $('progressBar').style.width = pct + '%';
  const avg = await avgSecondsPerDork();
  $('progressText').textContent = `${pct}% complete · ${finished}/${c.total} dorks have a final status · estimated time left: ${fmtDur(avg * (c.pending + c.running))}`;

  const resultsTotal = await db.count('results');
  const all = resultsTotal ? await db.getAll('results') : [];
  const hits = all.reduce((n, r) => n + (r.seenCount || 1), 0);
  setChildren($('statCards'),
    stat('Imported dorks', c.total), stat('Completed', c.done, 'ok'), stat('Pending', c.pending + c.running),
    stat('Failed', c.failed, c.failed ? 'err' : ''), stat('Skipped', c.skipped), stat('Duplicates', c.duplicate),
    stat('Held', c.held, c.held ? 'warn' : ''), stat('Unique results', resultsTotal, 'ok'),
    stat('Found again by other dorks', hits - resultsTotal), stat(`Searches today / ${settings.dailySearchLimit}`, cnt.searches));

  const enrichCounts = {};
  for (const e of ENRICH) enrichCounts[e] = await db.count('results', 'enrich', e);
  setChildren($('enrichCards'),
    stat('Waiting', enrichCounts.none + enrichCounts.retry), stat('Visited', enrichCounts.done, 'ok'),
    stat('Failed', enrichCounts.failed + enrichCounts.denied, enrichCounts.failed ? 'err' : ''),
    stat('Blocked by robots.txt', enrichCounts.blocked_robots), stat('No full URL (Google/Brave)', enrichCounts.no_url), stat('No permission', enrichCounts.no_permission, enrichCounts.no_permission ? 'warn' : ''),
    stat(`Visits today / ${settings.enrich.dailyFetchLimit}`, cnt.fetches));

  const engine = getEngine(settings.engine, settings);
  let current = null;
  if (s.dorkId) current = await db.get('dorks', s.dorkId);
  setChildren($('currentBox'),
    h('div', { class: 'muted small' }, `Engine: ${engine.label} · ${s.running ? 'Running' : 'Not running'}${s.captcha ? ' · CAPTCHA waiting for you' : ''}`),
    current
      ? h('div', {}, h('div', { class: 'q' }, current.query),
        h('div', { class: 'muted small' }, `Dork #${current.id} · page ${(s.page || 0) + 1}/${settings.maxPagesPerDork} · ${s.currentCaptured ? `saved (${s.lastCount} results)` : 'not saved yet'}`))
      : h('div', { class: 'muted' }, s.finished ? 'Queue finished.' : 'No dork open. Press Start or Next.'));
  $('btnStart').disabled = !!s.running;
  $('btnEnrichStart').disabled = !!s.enrichRunning;
  $('btnEnrichStop').disabled = !s.enrichRunning;
  $('sideStatus').textContent = (s.running ? `Searching · dork #${s.dorkId || '—'}` : 'Search paused') + (s.enrichRunning ? ' · visiting pages' : '');
}

$('btnStart').onclick = () => send('start').then(render);
$('btnNext').onclick = () => send('next').then(render);
$('btnSkip').onclick = () => send('skip').then(render);
$('btnPause').onclick = () => send('pause').then(render);
$('btnStop').onclick = () => send('stop').then(render);
$('btnRetry').onclick = async () => { const r = await send('retryFailed'); if (r.count != null) toast(`${r.count} dorks moved back to pending.`); render(); };
$('btnEnrichStart').onclick = () => send('enrichStart').then(render);
$('btnEnrichStop').onclick = () => send('enrichStop').then(render);

// ---------- queue / import ----------

let pendingImport = null;

async function existingKeys() {
  const all = await db.getAll('dorks');
  return { keys: new Set(all.map((d) => d.key)), byKey: new Map(all.map((d) => [d.key, d.id])) };
}

let lastImportText = ''; let lastImportName = '';
async function previewImport(text, fileName) {
  if (text.length > 50 * 1024 * 1024) { toast('File is larger than 50 MB.'); return null; }
  const settings = await getSettings();
  const { keys } = await existingKeys();
  const parsed = parseDorkFile(text, keys);
  lastImportText = text; lastImportName = fileName;
  if ($('impNoPortals').checked) for (const it of parsed.items) it.query = excludePortals(it.query);
  for (const it of parsed.items) it.unsupported = unsupportedOperators(it.query, settings.engine);
  parsed.flagged = parsed.items.filter((it) => it.unsupported.length);
  parsed.fileName = fileName || 'pasted text';
  pendingImport = parsed;
  setChildren($('previewCards'),
    stat('Lines in file', parsed.totalLines), stat('Queries', parsed.items.length, 'ok'), stat('Empty lines', parsed.emptyLines),
    stat('Duplicates', parsed.duplicates, parsed.duplicates ? 'warn' : ''), stat('Unknown operators', parsed.flagged.length, parsed.flagged.length ? 'warn' : ''),
    stat('Too long', parsed.tooLong, parsed.tooLong ? 'err' : ''));
  setChildren($('previewFlags'),
    parsed.flagged.length ? h('div', {}, h('b', {}, `Operators ${engineLabel(settings.engine)} does not document (they will be ${settings.unsupportedPolicy === 'hold' ? 'held' : 'run and marked'}):`),
      h('ul', {}, parsed.flagged.slice(0, 15).map((it) => h('li', {}, `Line ${it.line}: ${it.unsupported.join(', ')} — `, h('code', {}, it.query))))) : null,
    parsed.duplicates ? h('div', { class: 'muted' }, 'Duplicates are added with status "duplicate" so nothing disappears; they are not searched again.') : null);
  $('importPreview').classList.remove('hidden');
  return parsed;
}

async function commitImport(parsed = pendingImport) {
  if (!parsed) return null;
  const settings = await getSettings();
  const { byKey } = await existingKeys();
  const importId = await db.add('imports', { fileName: parsed.fileName, at: Date.now(), lines: parsed.totalLines, queries: parsed.items.length, empty: parsed.emptyLines, duplicates: parsed.duplicates });
  const lineToId = new Map();
  let added = 0;
  await db.withTx(['dorks'], 'readwrite', async (tx) => {
    const st = tx.objectStore('dorks');
    for (const it of parsed.items) {
      let status = 'pending'; let error = null; let duplicateOf = null;
      if (it.duplicateOfLine) { status = 'duplicate'; duplicateOf = lineToId.get(it.duplicateOfLine) || null; error = `Same as line ${it.duplicateOfLine}`; }
      else if (it.duplicateOfQueue) { status = 'duplicate'; duplicateOf = byKey.get(it.key) || null; error = `Already in queue as #${duplicateOf}`; }
      else if (it.tooLong) { status = 'failed'; error = 'Query longer than 2048 characters'; }
      else if (it.unsupported.length && settings.unsupportedPolicy === 'hold') { status = 'held'; error = 'Held: unknown operator ' + it.unsupported.join(', '); }
      const id = await db.req(st.add({
        importId, line: it.line, raw: it.raw, query: it.query, key: it.key, status, error, duplicateOf,
        unsupported: it.unsupported, pagesDone: 0, resultCount: 0, newCount: 0, createdAt: Date.now(), forCompany: it.forCompany || null,
      }));
      lineToId.set(it.line, id);
      added++;
    }
  });
  await log('info', `Imported ${added} dorks from ${parsed.fileName} (${parsed.emptyLines} empty lines, ${parsed.duplicates} duplicates, ${parsed.flagged.length} with unknown operators).`);
  pendingImport = null;
  $('importPreview').classList.add('hidden');
  $('pasteInput').value = '';
  $('fileInput').value = '';
  toast(`${added} dorks added to the queue.`);
  render(true);
startFromAddress().catch((e) => toast(e.message));
  return { added, importId };
}

$('fileInput').onchange = async () => {
  const f = $('fileInput').files[0];
  if (f) await previewImport(await f.text(), f.name);
};
$('btnPreview').onclick = () => { const t = $('pasteInput').value; if (t.trim()) previewImport(t, 'pasted text'); else toast('Paste some dorks first.'); };
$('btnImport').onclick = () => commitImport();
$('impNoPortals').onchange = () => { if (pendingImport && lastImportText) previewImport(lastImportText, lastImportName); };
$('btnCancelImport').onclick = () => { pendingImport = null; $('importPreview').classList.add('hidden'); };

let dorkPage = 0;
async function renderQueue() {
  const status = $('dorkStatusFilter').value;
  const q = $('dorkSearch').value.trim().toLowerCase();
  let list = status ? await db.getAll('dorks', 'status', status) : await db.getAll('dorks');
  if (q) list = list.filter((d) => d.query.toLowerCase().includes(q));
  const per = 50;
  const pages = Math.max(1, Math.ceil(list.length / per));
  dorkPage = Math.min(dorkPage, pages - 1);
  const slice = list.slice(dorkPage * per, dorkPage * per + per);
  setChildren($('dorkRows'), slice.map((d) => h('tr', {},
    h('td', {}, String(d.id)), h('td', {}, String(d.line)), h('td', { class: 'q' }, d.query), h('td', {}, badge(d.status)),
    h('td', {}, String(d.pagesDone || 0)), h('td', {}, String(d.resultCount || 0)), h('td', {}, String(d.newCount || 0)),
    h('td', { class: 'small' }, [d.unsupported && d.unsupported.length ? 'Unknown operator: ' + d.unsupported.join(', ') : '', d.error || ''].filter(Boolean).join(' · ')),
    h('td', {}, ['failed', 'skipped', 'held'].includes(d.status) ? h('button', { onclick: () => setDorkStatus(d.id, 'pending') }, 'Retry') : null,
      d.status === 'pending' ? h('button', { onclick: () => setDorkStatus(d.id, 'skipped', 'Skipped by you') }, 'Skip') : null))));
  setChildren($('dorkPager'), h('span', {}, `${list.length} dorks · page ${dorkPage + 1}/${pages}`),
    h('button', { onclick: () => { dorkPage = Math.max(0, dorkPage - 1); renderQueue(); } }, '‹'),
    h('button', { onclick: () => { dorkPage = Math.min(pages - 1, dorkPage + 1); renderQueue(); } }, '›'));
}

async function setDorkStatus(id, status, error = null) {
  const d = await db.get('dorks', id);
  if (!d) return;
  d.status = status; d.error = error;
  if (status === 'pending') { d.pagesDone = 0; d.finishedAt = null; }
  if (status === 'skipped') d.finishedAt = Date.now();
  await db.put('dorks', d);
  await log('info', `Dork #${id} set to ${status} by you.`);
  render(true);
startFromAddress().catch((e) => toast(e.message));
}

$('dorkStatusFilter').onchange = () => { dorkPage = 0; renderQueue(); };
$('dorkSearch').oninput = () => { dorkPage = 0; renderQueue(); };
$('btnReleaseHeld').onclick = async () => {
  const held = await db.getAll('dorks', 'status', 'held');
  for (const d of held) { d.status = 'pending'; d.error = null; await db.put('dorks', d); }
  await log('info', `${held.length} held dorks released.`);
  toast(`${held.length} held dorks released.`);
  render(true);
startFromAddress().catch((e) => toast(e.message));
};
$('btnClearQueue').onclick = async () => {
  if (!confirm('Delete all dorks and their search history? Results are kept.')) return;
  await send('stop');
  await db.clear('dorks'); await db.clear('attempts'); await db.clear('imports');
  await chrome.storage.local.set({ session: {} });
  await log('info', 'Queue cleared by you.');
  render(true);
startFromAddress().catch((e) => toast(e.message));
};

// ---------- results ----------

let resCache = null;
let resCacheCount = -1;
let resPage = 0;
const selected = new Set();

async function loadResults(force) {
  const n = await db.count('results');
  if (force || !resCache || n !== resCacheCount) {
    resCache = await db.getAll('results');
    resCacheCount = n;
  }
  return resCache;
}

function filteredResults(all) {
  const q = $('resSearch').value.trim().toLowerCase();
  const dom = $('resDomain').value.trim().toLowerCase();
  const dork = Number($('resDork').value) || null;
  const en = $('resEnrich').value;
  const src = $('resSource').value;
  let list = all.filter((r) =>
    (!q || [r.url, r.title, r.snippet, resolveCompany(r).company, JSON.stringify(r.extracted || {})].join(' ').toLowerCase().includes(q)) &&
    (!dom || r.domain.includes(dom)) && (!dork || r.dorkIds.includes(dork)) && (!en || r.enrich === en) &&
    (!src || (src === 'direct' ? isDirectApply(r) : sourceType(r) === src)));
  const [key, dir] = $('resSort').value.split(':');
  list = list.slice().sort((a, b) => {
    const x = a[key] ?? ''; const y = b[key] ?? '';
    return (x < y ? -1 : x > y ? 1 : 0) * (dir === 'desc' ? -1 : 1);
  });
  return list;
}

function extractedSummary(r) {
  const x = r.extracted || {};
  const keys = Object.keys(x).filter((k) => x[k] !== '' && !(Array.isArray(x[k]) && !x[k].length) && k !== 'links');
  return keys.slice(0, 4).map((k) => `${k}: ${String(Array.isArray(x[k]) ? x[k].join(', ') : x[k]).slice(0, 80)}`).join(' · ');
}

async function renderResults(force) {
  const list = filteredResults(await loadResults(force));
  const per = 100;
  const pages = Math.max(1, Math.ceil(list.length / per));
  resPage = Math.min(resPage, pages - 1);
  const slice = list.slice(resPage * per, resPage * per + per);
  setChildren($('resRows'), slice.map((r) => {
    const cb = h('input', { type: 'checkbox' });
    cb.checked = selected.has(r.urlNorm);
    cb.onchange = () => { if (cb.checked) selected.add(r.urlNorm); else selected.delete(r.urlNorm); updateSelCount(); };
    return h('tr', {},
      h('td', {}, cb),
      h('td', {}, h('div', {}, link(r.url || r.searchLink, r.title || r.url)), h('div', { class: 'sub' }, r.url || ('No full URL shown by the engine: ' + (r.display || r.domain)))),
      h('td', {}, h('div', {}, h('b', {}, resolveCompany(r).company || '—')), h('div', { class: 'sub' }, r.domain), h('span', { class: 'badge ' + sourceType(r) }, SOURCE_LABELS[sourceType(r)])), h('td', { class: 'small' }, r.snippet || ''),
      h('td', { class: 'small' }, r.dorkIds.map((i) => '#' + i).join(' ')),
      h('td', {}, badge(r.enrich), r.enrichError ? h('div', { class: 'sub' }, r.enrichError) : null),
      h('td', { class: 'small' }, extractedSummary(r)));
  }));
  $('resSelectPage').checked = slice.length > 0 && slice.every((r) => selected.has(r.urlNorm));
  $('resSelectPage').onchange = () => { for (const r of slice) { if ($('resSelectPage').checked) selected.add(r.urlNorm); else selected.delete(r.urlNorm); } renderResults(); };
  setChildren($('resPager'), h('span', {}, `${list.length} results · page ${resPage + 1}/${pages}`),
    h('button', { onclick: () => { resPage = Math.max(0, resPage - 1); renderResults(); } }, '‹'),
    h('button', { onclick: () => { resPage = Math.min(pages - 1, resPage + 1); renderResults(); } }, '›'));
  updateSelCount();
}
function updateSelCount() { $('resSelCount').textContent = selected.size ? `${selected.size} selected` : ''; }

$('resSource').onchange = () => { resPage = 0; renderResults(); };
['resSearch', 'resDomain', 'resDork'].forEach((id) => { $(id).oninput = () => { resPage = 0; renderResults(); }; });
['resEnrich', 'resSort'].forEach((id) => { $(id).onchange = () => { resPage = 0; renderResults(); }; });
$('btnResDelete').onclick = async () => {
  if (!selected.size) return toast('Nothing selected.');
  if (!confirm(`Delete ${selected.size} selected results?`)) return;
  for (const k of selected) await db.del('results', k);
  await log('info', `${selected.size} results deleted by you.`);
  selected.clear();
  renderResults(true);
};

// ---------- export ----------

async function exportData(scope, format) {
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const excel = format === 'excel';
  const csvLike = format === 'csv' || excel;
  const ext = csvLike ? 'csv' : format;
  const all = await loadResults(true);
  const dorks = await db.getAll('dorks');
  let content; let name = scope;

  if (['all', 'filtered', 'selected', 'direct'].includes(scope)) {
    const list = scope === 'all' ? all : scope === 'filtered' ? filteredResults(all) : scope === 'direct' ? all.filter(isDirectApply) : all.filter((r) => selected.has(r.urlNorm));
    const rows = list.map(flattenResult);
    if (csvLike) content = toCsv(rows, columnsFor(rows), { excel });
    else if (format === 'json') content = toJson(rows);
    else content = toTxt(rows.map((r) => r.url));
    name = scope + '-results';
  } else if (scope === 'unique') {
    const rows = all.filter((r) => r.url).map((r) => ({ url: r.url, company: resolveCompany(r).company, domain: r.domain, title: r.title }));
    if (csvLike) content = toCsv(rows, [['url', 'URL'], ['company', 'Company'], ['domain', 'Domain'], ['title', 'Title']], { excel });
    else if (format === 'json') content = toJson(rows);
    else content = toTxt(rows.map((r) => r.url));
    name = 'unique-urls';
  } else if (scope === 'companies') {
    const rows = companySummary(all);
    if (csvLike) content = toCsv(rows, COMPANY_COLUMNS, { excel });
    else if (format === 'json') content = toJson(rows);
    else content = toTxt(rows.map((r) => `${r.company} (${r.ads})`));
    name = 'companies';
  } else if (scope === 'byDork') {
    const byId = new Map(dorks.map((d) => [d.id, d]));
    const groups = new Map();
    for (const r of all) for (const id of r.dorkIds) { if (!groups.has(id)) groups.set(id, []); groups.get(id).push(r); }
    const ids = [...groups.keys()].sort((a, b) => a - b);
    if (format === 'json') {
      content = toJson(ids.map((id) => ({ dorkId: id, dork: byId.get(id) ? byId.get(id).query : '', results: groups.get(id).map(flattenResult) })));
    } else if (format === 'txt') {
      content = ids.map((id) => `### #${id} ${byId.get(id) ? byId.get(id).query : ''}\r\n` + toTxt(groups.get(id).map((r) => r.url))).join('\r\n');
    } else {
      const rows = [];
      for (const id of ids) for (const r of groups.get(id)) rows.push({ dorkId: id, dork: byId.get(id) ? byId.get(id).query : '', ...flattenResult(r) });
      content = toCsv(rows, [['dorkId', 'Dork ID'], ['dork', 'Dork'], ...columnsFor(rows)], { excel });
    }
    name = 'results-by-dork';
  } else if (scope === 'failedDorks') {
    const list = dorks.filter((d) => ['failed', 'skipped', 'held'].includes(d.status));
    if (format === 'txt') content = toTxt(list.map((d) => d.raw.trim()));
    else if (format === 'json') content = toJson(list.map((d) => ({ id: d.id, line: d.line, dork: d.raw, status: d.status, error: d.error })));
    else content = toCsv(list.map((d) => ({ id: d.id, line: d.line, dork: d.raw, status: d.status, error: d.error })),
      [['id', 'ID'], ['line', 'Line'], ['dork', 'Dork'], ['status', 'Status'], ['error', 'Error']], { excel });
    name = 'failed-dorks';
  } else if (scope === 'report') {
    const settings = await getSettings();
    const counts = {};
    for (const s of STATUSES) counts[s] = dorks.filter((d) => d.status === s).length;
    const attempts = await db.getAll('attempts');
    const rows = dorks.map((d) => ({
      id: d.id, line: d.line, dork: d.raw, status: d.status, pages: d.pagesDone || 0, results: d.resultCount || 0, newResults: d.newCount || 0,
      started: d.startedAt ? new Date(d.startedAt).toISOString() : '', finished: d.finishedAt ? new Date(d.finishedAt).toISOString() : '',
      error: d.error || '', unknownOperators: (d.unsupported || []).join(' '),
    }));
    const summary = { generatedAt: new Date().toISOString(), dorks: dorks.length, ...counts, uniqueResults: all.length, searchesOpened: attempts.filter((a) => a.status === 'opened').length, captchas: attempts.filter((a) => a.status === 'captcha').length };
    if (format === 'json') content = toJson({ summary, settings: publicSettings(settings), dorks: rows, history: attempts });
    else if (format === 'txt') content = toTxt(Object.entries(summary).map(([k, v]) => `${k}: ${v}`));
    else content = toCsv(rows, Object.keys(rows[0] || { id: 0 }).map((k) => [k, k]), { excel });
    name = 'execution-report';
  }
  return { filename: `dorkpilot-${name}-${stamp}.${ext}`, content, mime: format === 'json' ? 'application/json' : csvLike ? 'text/csv' : 'text/plain' };
}

function download({ filename, content, mime }) {
  const url = URL.createObjectURL(new Blob([content], { type: mime + ';charset=utf-8' }));
  const a = h('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

$('btnExport').onclick = async () => {
  const out = await exportData($('expScope').value, $('expFormat').value);
  download(out);
  await log('info', `Exported ${out.filename}.`);
};

// ---------- page visits / extraction ----------

const FIELD_LABELS = { title: 'Page title', description: 'Description', keywords: 'Meta keywords', h1: 'Main heading', canonical: 'Canonical URL', language: 'Language', links: 'Public links', jsonldTypes: 'Structured data types' };
let ruleDraft = [];

function ruleRow(rule, i) {
  const inp = (key, ph, type = 'text') => {
    const el = h('input', { type, placeholder: ph });
    if (type === 'checkbox') { el.checked = !!rule[key]; el.onchange = () => { ruleDraft[i][key] = el.checked; }; } else { el.value = rule[key] || ''; el.oninput = () => { ruleDraft[i][key] = el.value; }; }
    return el;
  };
  return h('div', { class: 'rule' }, inp('name', 'name'), inp('urlPattern', 'site or *'), inp('selector', 'CSS selector'), inp('attribute', 'attribute'),
    h('label', { class: 'chk' }, inp('all', '', 'checkbox'), 'all'), inp('regex', 'regex (optional)'),
    h('button', { onclick: () => { ruleDraft.splice(i, 1); drawRules(); } }, '✕'));
}
function drawRules() { setChildren($('ruleRows'), ruleDraft.map(ruleRow)); }

async function renderExtraction() {
  const s = await getSettings();
  setChildren($('fieldChecks'), Object.entries(FIELD_LABELS).map(([k, label]) => {
    const cb = h('input', { type: 'checkbox', 'data-field': k });
    cb.checked = !!s.extract.fields[k];
    return h('label', { class: 'chk' }, cb, label);
  }));
  $('exMaxLinks').value = s.extract.maxLinks;
  $('exJob').checked = s.extract.jobPreset;
  $('exKeywords').value = s.extract.keywords.join(', ');
  ruleDraft = JSON.parse(JSON.stringify(s.extract.customRules || []));
  drawRules();
  $('enConc').value = s.enrich.concurrency; $('enDelay').value = s.enrich.perDomainDelaySec; $('enTimeout').value = s.enrich.timeoutSec;
  $('enRetries').value = s.enrich.maxRetries; $('enMaxKb').value = Math.round(s.enrich.maxBytes / 1024); $('enDaily').value = s.enrich.dailyFetchLimit;
  const ok = await chrome.permissions.contains({ origins: ['https://*/*', 'http://*/*'] });
  $('permStatus').textContent = ok ? 'Allowed for all websites.' : 'Not allowed yet.';
}

const clampInt = (v, lo, hi, dflt) => { const n = Math.round(Number(v)); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

$('btnAddRule').onclick = () => { ruleDraft.push({ name: '', urlPattern: '*', selector: '', attribute: '', all: false, regex: '' }); drawRules(); };
$('btnSaveExtract').onclick = async () => {
  const fields = {};
  document.querySelectorAll('#fieldChecks input[data-field]').forEach((cb) => { fields[cb.dataset.field] = cb.checked; });
  const rules = ruleDraft.filter((r) => r.name && r.selector).map((r) => ({ ...r, name: r.name.replace(/[^\w-]/g, '_').slice(0, 40) }));
  for (const r of rules) {
    try { document.createDocumentFragment().querySelector(r.selector); } catch { return toast(`Rule "${r.name}": invalid CSS selector.`); }
    if (r.regex) { try { new RegExp(r.regex); } catch { return toast(`Rule "${r.name}": invalid regex.`); } }
  }
  await saveSettings({
    extract: { fields, maxLinks: clampInt($('exMaxLinks').value, 1, 500, 50), jobPreset: $('exJob').checked,
      keywords: $('exKeywords').value.split(',').map((x) => x.trim()).filter(Boolean), customRules: rules },
    enrich: { concurrency: clampInt($('enConc').value, 1, 4, 2), perDomainDelaySec: clampInt($('enDelay').value, 2, 600, 10),
      timeoutSec: clampInt($('enTimeout').value, 5, 60, 15), maxRetries: clampInt($('enRetries').value, 0, 10, 3),
      maxBytes: clampInt($('enMaxKb').value, 64, 10240, 2048) * 1024, dailyFetchLimit: clampInt($('enDaily').value, 1, 1e7, 2000) },
  });
  await send('settingsChanged');
  toast('Saved.');
  renderExtraction();
};
$('btnAllowVisits').onclick = () => {
  chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] }).then((ok) => { toast(ok ? 'Page visits allowed.' : 'Permission not granted.'); renderExtraction(); });
};
$('btnTestUrl').onclick = async () => {
  $('testOut').textContent = 'Loading…';
  const r = await send('testExtract', { url: $('testUrl').value.trim() });
  $('testOut').textContent = JSON.stringify(r, null, 2);
};

// ---------- proxy ----------

async function renderProxy() {
  const s = await getSettings();
  const p = s.proxy;
  $('pxEnabled').checked = p.enabled; $('pxHost').value = p.host; $('pxPort').value = p.port; $('pxUser').value = p.username;
  $('pxPass').value = p.password; $('pxDomains').value = p.domains.join('\n'); $('pxAuto').checked = p.autoConnectWithVisits; $('pxAll').checked = !!p.allPageVisits;
  $('pxList').value = (p.list || []).map((e) => [e.host, e.port, e.username, e.password].join(':')).join('\n'); $('pxRotate').value = p.rotateMinutes || 0; $('pxRotateVisits').value = p.rotateAfterVisits || 0;
  await renderProxyStatus();
}
async function renderProxyStatus() {
  const [s, st, test, counters] = await Promise.all([getSettings(), storage('proxyState'), storage('proxyTest'), storage('counters')]);
  const t = test || {};
  setChildren($('pxCards'),
    stat('Module', s.proxy.enabled ? 'Enabled' : 'Disabled', s.proxy.enabled ? 'ok' : ''),
    stat('Connection', st && st.connected ? 'Connected' : 'Not connected', st && st.connected ? 'ok' : ''),
    stat('Your own IP', t.directIp || '—'), stat('Proxy IP', t.proxyIp || '—', t.ok ? 'ok' : t.at ? 'err' : ''),
    stat('Location', [t.city, t.region, t.country].filter(Boolean).join(', ') || '—'), stat('Latency', t.latencyMs ? t.latencyMs + ' ms' : '—'),
    stat('Bandwidth (estimate, page visits only)', ((counters && counters.proxyBytes) || 0) > 0 ? ((counters.proxyBytes / 1048576).toFixed(2) + ' MB') : '0 MB'),
    stat('Proxy in use', st && st.connected && st.host ? `${st.host}:${st.port}${st.count > 1 ? ` (${st.index + 1} of ${st.count})` : ''}` : '—'),
    stat('Next switch', [
      st && st.connected && st.nextSwitchAt ? 'at ' + new Date(st.nextSwitchAt).toLocaleTimeString() : (s.proxy.rotateMinutes > 0 && (s.proxy.list || []).length > 1 ? 'timer when connected' : ''),
      s.proxy.rotateAfterVisits > 0 && (s.proxy.list || []).length > 1 ? `after ${s.proxy.rotateAfterVisits} visits (${(st && st.visitsSinceSwitch) || 0} done)` : '',
    ].filter(Boolean).join(' · ') || 'off'),
    stat('Last test', t.at ? new Date(t.at).toLocaleTimeString() : '—', t.error ? 'err' : ''));
  $('pxMsg').textContent = t.at ? (t.ok ? `Test passed: traffic goes through ${t.proxyIp} (${t.country || '?'}).` : `Test failed: ${t.error || t.note || 'unknown error'}`) : '';
  $('pxMsg').className = 'small ' + (t.at ? (t.ok ? 'ok' : 'err') : '');
}

// Saves the form. Called by Save, Test and Connect, so they always use what is on screen.
// chrome.permissions.request runs before any await, while the click still counts as a user action.
function saveProxyForm({ quiet = false } = {}) {
  const msg = (t, tone = 'err') => { $('pxMsg').textContent = t; $('pxMsg').className = 'small ' + tone; toast(t); };
  const domains = $('pxDomains').value.split(/\s+/).map(cleanDomain).filter(Boolean);
  const cfg = { enabled: $('pxEnabled').checked, host: $('pxHost').value.trim(), port: $('pxPort').value.trim(),
    username: $('pxUser').value.trim(), password: $('pxPass').value, domains, autoConnectWithVisits: $('pxAuto').checked, allPageVisits: $('pxAll').checked };
  const parsed = parseProxyList($('pxList').value, cfg);
  if (parsed.errors.length) { msg('Proxy list: ' + parsed.errors.slice(0, 3).join(' ')); return Promise.resolve(false); }
  cfg.list = parsed.list;
  cfg.rotateMinutes = Math.max(0, Math.min(1440, Math.round(Number($('pxRotate').value) || 0)));
  cfg.rotateAfterVisits = Math.max(0, Math.min(100000, Math.round(Number($('pxRotateVisits').value) || 0)));
  if (cfg.enabled) {
    const errors = cfg.list.length ? validateProxyConfig({ host: cfg.list[0].host, port: cfg.list[0].port, domains }) : validateProxyConfig(cfg);
    if (errors.length) { msg(errors.join(' ')); return Promise.resolve(false); }
  }
  // Proxy sign-in needs permission for the allow-listed sites (asked now, while you clicked).
  const origins = cfg.allPageVisits ? ['https://*/*', 'http://*/*'] : domains.flatMap((d) => [`https://${d}/*`, `https://*.${d}/*`, `http://${d}/*`, `http://*.${d}/*`]);
  const perm = cfg.enabled && origins.length ? chrome.permissions.request({ origins }).catch((e) => { toast('Permission request failed: ' + e.message); return false; }) : Promise.resolve(true);
  return perm.then(async (granted) => {
    await saveSettings({ proxy: cfg });
    await send('settingsChanged');
    setSecrets(secretsOf(await getSettings()));
    await renderProxy();
    const notes = [];
    if (!cfg.enabled) notes.push('The proxy module is not enabled (tick "Enable proxy module").');
    if (cfg.enabled && !domains.length && !cfg.allPageVisits) notes.push('No domains listed: the test works, but no job site will use the proxy until you add domains (one per line).');
    if ((cfg.rotateMinutes || cfg.rotateAfterVisits) && cfg.list.length < 2) notes.push('Switching needs at least 2 proxies in the Proxy list.');
    if (!granted) notes.push('Chrome permission for the listed sites was not granted, so proxy sign-in will not work for them.');
    if (notes.length) msg('Saved. ' + notes.join(' '), 'err'); else if (!quiet) msg('Proxy settings saved.', 'ok');
    return cfg.enabled;
  });
}
$('btnPxSave').onclick = () => { saveProxyForm(); };
$('btnPxTest').onclick = async () => {
  if (!(await saveProxyForm({ quiet: true }))) return;
  $('pxMsg').textContent = 'Saved. Testing… (up to 25 seconds)'; $('pxMsg').className = 'small';
  const r = await send('proxyTest');
  await renderProxyStatus();
  if (r && r.error) { $('pxMsg').textContent = 'Test failed: ' + r.error; $('pxMsg').className = 'small err'; }
};
$('btnPxNext').onclick = async () => { await send('proxyNext'); renderProxyStatus(); };
$('btnPxConnect').onclick = async () => { if (!(await saveProxyForm({ quiet: true }))) return; await send('proxyConnect'); renderProxyStatus(); };
$('btnPxDisconnect').onclick = async () => { await send('proxyDisconnect'); renderProxyStatus(); };

// ---------- logs ----------

// ---------- companies & career pages ----------

const CO_STATUSES = ['found', 'to_check', 'needs_search', 'search_queued', 'not_found', 'denied', 'no_permission'];
let coPage = 0;

async function renderCompanies() {
  const all = await db.getAll('companies');
  const n = (s) => all.filter((c) => c.status === s).length;
  const s = (await storage('session')) || {};
  setChildren($('coCards'),
    stat('Companies', all.length), stat('Career page found', n('found'), 'ok'),
    stat(s.careersRunning ? 'Websites to check (running)' : 'Websites to check', n('to_check')),
    stat('Need a search', n('needs_search')), stat('Search in queue', n('search_queued')),
    stat('Not found', n('not_found') + n('denied'), n('not_found') ? 'warn' : ''));
  $('btnCoStart').disabled = !!s.careersRunning;
  $('btnCoStop').disabled = !s.careersRunning;
  $('coPerm').textContent = (await chrome.permissions.contains({ origins: ['https://*/*'] })) ? 'Page visits allowed.' : 'Needed before DorkPilot can visit company websites.';
  const q = $('coSearch').value.trim().toLowerCase();
  const st = $('coStatus').value;
  const order = (c) => CO_STATUSES.indexOf(c.status);
  const list = all.filter((c) => (!q || c.company.toLowerCase().includes(q)) && (!st || c.status === st))
    .sort((a, b) => order(a) - order(b) || b.ads - a.ads || a.company.localeCompare(b.company));
  const per = 100;
  const pages = Math.max(1, Math.ceil(list.length / per));
  coPage = Math.min(coPage, pages - 1);
  setChildren($('coRows'), list.slice(coPage * per, coPage * per + per).map((c) => h('tr', {},
    h('td', {}, h('b', {}, c.company), c.domains.length ? h('div', { class: 'sub' }, c.domains.slice(0, 3).join(', ')) : null),
    h('td', {}, c.careerUrl ? link(c.careerUrl, c.careerUrl) : h('span', { class: 'muted' }, c.origin ? 'website: ' + c.origin : '—')),
    h('td', {}, badge(c.status)),
    h('td', { class: 'small' }, [c.via, c.error].filter(Boolean).join(' · ')),
    h('td', {}, String(c.ads || 0)),
    h('td', { class: 'small' }, c.sampleUrls && c.sampleUrls[0] ? link(c.sampleUrls[0], 'open ad') : ''))));
  setChildren($('coPager'), h('span', {}, `${list.length} companies · page ${coPage + 1}/${pages}`),
    h('button', { onclick: () => { coPage = Math.max(0, coPage - 1); renderCompanies(); } }, '‹'),
    h('button', { onclick: () => { coPage = Math.min(pages - 1, coPage + 1); renderCompanies(); } }, '›'));
}

async function queueCareerSearches() {
  await send('companiesRefresh');
  const todo = (await db.getAll('companies', 'status', 'needs_search')).concat(await db.getAll('companies', 'status', 'not_found'))
    .filter((c) => !c.searchQueued);
  if (!todo.length) { toast('No companies need a search.'); return { added: 0 }; }
  const settings = await getSettings();
  const { keys } = await existingKeys();
  const parsed = parseDorkFile(todo.map((c) => careerSearchQuery(c.company).replace(/[\r\n]+/g, ' ')).join('\n'), keys);
  parsed.fileName = 'career-page searches';
  parsed.items.forEach((it, i) => { it.forCompany = todo[i] && todo[i].key; it.unsupported = unsupportedOperators(it.query, settings.engine); });
  parsed.items = parsed.items.filter((it) => it.forCompany);
  parsed.flagged = parsed.items.filter((it) => it.unsupported.length);
  const r = await commitImport(parsed);
  for (const c of todo) { c.status = 'search_queued'; c.searchQueued = true; c.error = ''; await db.put('companies', c); }
  toast(`${r ? r.added : 0} searches added to the queue. Run them with Start / Next, then click "Update list from results".`);
  renderCompanies();
  return r;
}

async function exportCompanies(format = 'excel') {
  const rows = (await db.getAll('companies')).sort((a, b) => a.company.localeCompare(b.company)).map((c) => ({
    company: c.company, careerUrl: c.careerUrl || '', status: c.status, via: c.via || '', note: c.error || '',
    website: c.origin || '', ads: c.ads || 0, domains: (c.domains || []).join(' | '), ads_links: (c.sampleUrls || []).join(' | '),
  }));
  const cols = [['company', 'Company'], ['careerUrl', 'Career page'], ['status', 'Status'], ['via', 'Found via'], ['note', 'Note'], ['website', 'Website'], ['ads', 'Ads found'], ['domains', 'Domains'], ['ads_links', 'Example ads']];
  const content = format === 'json' ? toJson(rows) : toCsv(rows, cols, { excel: format === 'excel' });
  return { content, name: 'dorkpilot-career-pages', rows: rows.length };
}

$('btnCoRefresh').onclick = async () => { const r = await send('companiesRefresh'); if (!r.error) toast(`${r.companies} companies in the list.`); renderCompanies(); };
$('btnCoStart').onclick = async () => { await send('careersStart'); renderCompanies(); };
$('btnCoStop').onclick = async () => { await send('careersStop'); renderCompanies(); };
$('btnCoSearch').onclick = () => queueCareerSearches();
$('btnCoAllow').onclick = () => {
  chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] }).then((ok) => { toast(ok ? 'Page visits allowed.' : 'Permission not granted.'); renderCompanies(); });
};
async function clearCompanies() {
  await send('careersStop');
  await db.clear('companies');
  await log('info', 'Company list cleared.');
  coPage = 0;
  await renderCompanies();
}
$('btnCoClear').onclick = async () => {
  if (!confirm('Clear the company list and all career pages found so far? Your search results are kept; "Update list from results" builds the list again from scratch.')) return;
  await clearCompanies();
  toast('Company list cleared.');
};
$('btnCoExport').onclick = async () => {
  const { content, name, rows } = await exportCompanies('excel');
  const a = h('a', { href: URL.createObjectURL(new Blob([content], { type: 'text/csv' })), download: `${name}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv` });
  a.click();
  toast(`${rows} companies exported.`);
};
$('coSearch').oninput = () => { coPage = 0; renderCompanies(); };
$('coStatus').onchange = () => { coPage = 0; renderCompanies(); };

// ---------- new jobs (from your job server) ----------

let njPage = 0;
let njJobs = [];
let njApps = [];
let njLoaded = ''; // which list njJobs holds, so filters don't ask the server again
const server = (path, body) => chrome.runtime.sendMessage({ cmd: 'server', path, method: body ? 'POST' : 'GET', body }).then((r) => { if (r.error) throw new Error(r.error); return r; });

async function renderNewJobs(force) {
  const s = await getSettings();
  if (document.activeElement !== $('njUrl')) $('njUrl').value = s.server.url;
  $('njToken').placeholder = s.server.token ? 'saved (type to replace)' : 'paste the token';
  if (!s.server.url || !s.server.token) {
    $('njConnect').open = true;
    $('njMsg').textContent = 'Not connected yet: enter the address and token of your job server below.';
    return;
  }
  const hidden = $('njStatus').value === 'hidden';
  const want = `/jobs?days=${$('njDays').value}${hidden ? '&hidden=1' : ''}`;
  let st;
  try {
    st = await server('/status');
    const stamp = want + JSON.stringify([st.lastRun && st.lastRun.at, st.counts]);
    if (force === true || stamp !== njLoaded) {
      const [jobs, feeds] = await Promise.all([server(want), server('/feeds')]);
      njJobs = jobs.jobs;
      njLoaded = stamp;
      drawFeeds(feeds.feeds);
    }
    njApps = (await server('/applications')).applications;
    $('njMsg').textContent = '';
  } catch (e) {
    $('njMsg').textContent = e.message;
    return;
  }
  drawApplications();
  const run = st.lastRun || {};
  $('btnNjRun').disabled = st.running;
  setChildren($('njCards'),
    stat('Good Werkstudent matches', filterJobs(njJobs, { type: 'werkstudent', verdict: 'match' }).length, 'ok'),
    stat('All jobs in this window', filterJobs(njJobs).length), stat('Saved', st.counts.saved || 0), stat('Applied', st.counts.applied || 0, 'ok'),
    stat('Sources failing', run.failed || 0, run.failed ? 'warn' : ''),
    stat('Last run', st.running ? 'running now' : run.at ? age(run.at) : 'never'));
  drawNewJobs();
}

function currentNewJobs() {
  return filterJobs(njJobs, { type: $('njType').value, category: $('njCategory').value, verdict: $('njVerdict').value, status: $('njStatus').value, source: $('njSource').value, text: $('njSearch').value });
}

function drawNewJobs() {
  const sources = [...new Set(njJobs.map((j) => j.source))].sort();
  const chosen = $('njSource').value;
  setChildren($('njSource'), h('option', { value: '' }, 'All sources'), sources.map((x) => h('option', { value: x }, x)));
  $('njSource').value = sources.includes(chosen) ? chosen : '';
  const list = currentNewJobs();
  const per = 100;
  const pages = Math.max(1, Math.ceil(list.length / per));
  njPage = Math.min(njPage, pages - 1);
  const act = (j, status, label) => h('button', { onclick: () => setJobStatus(j.key, j.status === status ? 'seen' : status) }, j.status === status ? 'Undo ' + label.toLowerCase() : label);
  setChildren($('njRows'), list.length ? list.slice(njPage * per, njPage * per + per).map((j) => h('tr', { 'data-key': j.key },
    h('td', {}, h('b', {}, link(j.url, j.title)), h('div', { class: 'sub' }, `${j.company} · ${j.source}${j.open ? '' : ' · no longer online'}`)),
    h('td', { class: 'small' }, j.location || (j.remote ? 'Remote' : '—')),
    h('td', { class: 'small nowrap' }, age(j.posted_at), j.date_source === 'first_seen' ? h('div', { class: 'sub' }, 'first seen') : null),
    h('td', { class: 'small' }, h('span', { class: 'badge ' + (j.verdict === 'match' ? 'ok' : 'warn') }, `${j.category} ${j.score}`), h('div', { class: 'sub' }, j.reasons.join(', '))),
    h('td', {}, j.apply_url ? link(j.apply_url, 'Apply') : link(j.url, 'Job page')),
    h('td', { class: 'nowrap' }, njApps.some((a) => a.job_key === j.key) ? null : h('button', { onclick: () => makeApplication([j.key]) }, 'Write CV'), act(j, 'saved', 'Save'), act(j, 'applied', 'Applied'), act(j, 'hidden', 'Hide'))))
    : h('tr', {}, h('td', { colspan: 6, class: 'muted' }, 'No jobs for these filters. Try a longer time window or "All types".')));
  setChildren($('njPager'), h('span', {}, `${list.length} jobs · page ${njPage + 1}/${pages}`),
    h('button', { onclick: () => { njPage = Math.max(0, njPage - 1); drawNewJobs(); } }, '‹'),
    h('button', { onclick: () => { njPage = Math.min(pages - 1, njPage + 1); drawNewJobs(); } }, '›'));
}

// ---------- applications: CV and letter per job ----------

const makeApplication = (keys) => njDo(() => server('/applications/make', { keys }), (r) => (r.queued ? 'Writing the CV and cover letter. They appear under Applications.' : 'Nothing to write.'));
const decide = (a, decision) => njDo(() => server('/applications/decide', { id: a.id, decision }));

// Opens the form in a new tab; the background fills it in. Asks once for access to the usual form systems.
async function openAndFill(a) {
  const ok = await chrome.permissions.request({ origins: FORM_ORIGINS }).catch(() => false);
  await startForm(a, ok);
}

async function startForm(a, ok) {
  const r = await send('fillOpen', { id: a.id, url: a.send_url || a.apply_url || a.url });
  if (r && r.error) return toast(r.error);
  if (!ok) return toast('No access to the form sites: click the DorkPilot icon on the form to fill it in.');
  const { values } = await server('/me');
  if (values.auto_send !== 'yes') return;
  const tabId = (r && r.tabId) || (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0].id;
  autoRuns.set(tabId, { app: a, hadForm: false, pressed: {}, last: '', since: Date.now(), opened: 0, busy: false });
  autoStep(tabId); // the page may have loaded already
}

// ---------- sending an accepted application by itself ----------

// "Fill and send all": your fields first (data, AI, software), forms that need your own words last. Each one once.
const allTried = new Set();
let allOn = false;
const ORDER = ['data', 'ai', 'software', 'automation', 'testing'];
const nextOne = () => njApps.filter((a) => a.status === 'approved' && a.lang && a.open && !allTried.has(a.id))
  .sort((a, b) => /^Needs your answer/.test(a.note) - /^Needs your answer/.test(b.note) || ORDER.indexOf(a.focus) - ORDER.indexOf(b.focus))[0];
async function startNext() {
  const a = allOn && nextOne();
  if (!a) { if (allOn) toast('All accepted applications have been worked through.'); allOn = false; return; }
  allTried.add(a.id);
  await startForm(a, true);
}
$('btnAqAll').onclick = async () => {
  if (!(await chrome.permissions.request({ origins: FORM_ORIGINS }).catch(() => false))) return toast('Chrome needs your permission for the form sites.');
  if ((await server('/me')).values.auto_send !== 'yes') return toast('First turn on "press send for me" in My information.');
  if (autoRuns.size) return toast('One application is still open. Finish or stop it first.');
  allTried.clear(); allOn = true;
  await startNext();
};

const autoRuns = new Map(); // tab -> its application, while this page is open
const inTab = async (tabId, func, ...args) => (await chrome.scripting.executeScript({ target: { tabId }, func, args }))[0].result;

// JOIN's own pages for the CV and the letter. -> true while one of them is worked on
async function joinStep(tabId, run) {
  const step = await inTab(tabId, () => (location.hostname === 'join.com' && (/\/apply\/(cv|coverLetter)$/.exec(location.pathname) || [])[1]) || '');
  run.join = run.join || {};
  if (!step || run.join[step] || !run.app.lang) return false;
  await inTab(tabId, showBar, step === 'cv' ? 'Putting in the CV for this job ...' : 'Putting in the cover letter ...', false);
  const name = step === 'cv' ? 'cv' : 'letter';
  const { pdf } = await server(`/applications/file?id=${run.app.id}&name=${name}`);
  const r = await inTab(tabId, joinFile, { step, name: decodeURIComponent(run.app[name + '_url'].split('/').pop()), pdf });
  if (r === 'done') { run.join[step] = true; run.since = Date.now(); await new Promise((ok) => setTimeout(ok, 1000)); await inTab(tabId, joinNext); }
  if (r === 'stuck') await inTab(tabId, showBar, 'Your turn: please choose the file for this page yourself, then continue.', true);
  return !!r;
}

async function autoStep(tabId) {
  const run = autoRuns.get(tabId);
  if (!run || run.busy) return;
  run.busy = true;
  try {
    await inTab(tabId, refuseCookies);
    if (await joinStep(tabId, run)) { run.busy = false; return; }
    const s = await inTab(tabId, stepPage, true);
    const now = Date.now();
    if (!s.count && !run.hadForm && run.opened < 3 && now - run.since > 3000 * (run.opened + 1)) { run.opened++; await inTab(tabId, openForm); }
    const d = decideStep(run, s, await inTab(tabId, lookPage), now);
    await inTab(tabId, showBar, d.text, d.do === 'yours' || d.do === 'stop');
    if (d.do === 'press') {
      run.pressed[s.fields] = now; // never twice on the same page
      if (!(await inTab(tabId, pressButton, s.text))) delete run.pressed[s.fields];
    }
    if (d.do === 'sent' || d.do === 'stop') autoRuns.delete(tabId);
    if (d.do === 'sent') { await server('/applications/decide', { id: run.app.id, decision: 'sent' }); toast(`Sent: ${run.app.company}`); await renderNewJobs(true); if (allOn) setTimeout(() => startNext().catch((e) => toast(e.message)), 4000); }
    if (d.do === 'stop') allOn = false;
  } catch { /* between two pages, or a site without access: the next tick tries again */ }
  run.busy = false;
}
chrome.runtime.onMessage.addListener((msg, sender) => {
  if (sender.tab && msg && msg.cmd === 'autoTick') autoStep(sender.tab.id);
  if (sender.tab && msg && msg.cmd === 'autoStop') { autoRuns.delete(sender.tab.id); allOn = false; }
  return false;
});
setInterval(() => { for (const tabId of autoRuns.keys()) autoStep(tabId); }, 1000); // starts on every new page; its bar then keeps the pace
// Chrome runs the timers of a tab behind others only once a minute. A page that has loaded wakes this one at once.
chrome.tabs.onUpdated.addListener((tabId, info) => { if (info.status === 'complete' && autoRuns.has(tabId)) autoStep(tabId); });
chrome.tabs.onRemoved.addListener((tabId) => { if (autoRuns.delete(tabId)) allOn = false; });

// dashboard.html#fill=18 starts this accepted application at once. Websites cannot open this page.
async function startFromAddress() {
  const id = Number((/^#fill=(\d{1,11})$/.exec(location.hash) || [])[1]);
  if (!id) return;
  history.replaceState(null, '', location.pathname); // not again when the page is reloaded
  show('newjobs');
  const a = (await server('/applications')).applications.find((x) => x.id === id && x.status === 'approved');
  if (!a) return toast('This application is not waiting to be sent.');
  if (await chrome.permissions.contains({ origins: FORM_ORIGINS })) return startForm(a, true);
  const b = h('button', { class: 'primary', onclick: () => { $('banner').classList.add('hidden'); openAndFill(a); } }, 'Start');
  setChildren($('banner'), `${a.company}: ${a.title}. Chrome asks once for access to the form sites. `, b);
  $('banner').classList.remove('hidden');
}

// ---------- my information ----------

const meRow = (x = { question: '', answer: '' }) => {
  const row = h('div', { class: 'row me-extra' }, h('input', { class: 'q grow', placeholder: 'Question', value: x.question, maxlength: 300 }), h('textarea', { class: 'a grow', rows: 2, placeholder: 'Your answer', maxlength: 3000 }, x.answer));
  row.append(h('button', { onclick: () => row.remove() }, 'Remove'));
  return row;
};
function drawMe(info) {
  $('meHint').textContent = info.missing.length ? `Still empty: ${info.missing.join(', ')}` : 'Everything is filled in.';
  setChildren($('meFields'), info.fields.map((f) => {
    const e = f.kind === 'choice' ? h('select', { 'data-key': f.key }, h('option', { value: '' }, 'Choose'), f.options.map((o) => h('option', { value: o }, o))) : f.kind === 'textarea' ? h('textarea', { 'data-key': f.key, rows: 4, maxlength: 3000 }) : h('input', { 'data-key': f.key, type: ['date', 'month'].includes(f.kind) ? f.kind : 'text', autocomplete: 'off' });
    e.value = info.values[f.key];
    return h('label', { title: f.hint }, f.label, e);
  }));
  setChildren($('meExtra'), info.extra.map((x) => meRow(x)));
}
const loadMe = () => server('/me').then(drawMe).catch((e) => toast(e.message));
$('meBox').ontoggle = () => { if ($('meBox').open) loadMe(); };
$('btnMeAdd').onclick = () => $('meExtra').append(meRow());
$('btnMeSave').onclick = async () => {
  const values = Object.fromEntries([...$('meFields').querySelectorAll('[data-key]')].map((e) => [e.dataset.key, e.value]));
  const extra = [...$('meExtra').children].map((r) => ({ question: r.querySelector('.q').value, answer: r.querySelector('.a').value }));
  try { drawMe(await server('/me', { values, extra })); toast('Saved.'); } catch (e) { toast(e.message); }
};

async function openPdf(a, name) {
  const tab = window.open('about:blank'); // opened before the wait, while the click still counts
  try {
    const { pdf } = await server(`/applications/file?id=${a.id}&name=${name}`);
    const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(pdf), (c) => c.charCodeAt(0))], { type: 'application/pdf' }));
    if (tab) tab.location = url;
    setTimeout(() => URL.revokeObjectURL(url), 600000);
  } catch (e) { if (tab) tab.close(); toast(e.message); }
}

const AP_STATE = { queued: ['being written', ''], ready: ['to check', 'warn'], failed: ['failed', 'failed'], approved: ['approved, not sent', 'ok'], sent: ['sent', 'ok'], skipped: ['skipped', ''] };
const AP_FOCUS = { data: 'Data', ai: 'AI', software: 'Software', testing: 'Testing', automation: 'Automation' };

function drawApplications() {
  const want = $('aqStatus').value;
  const list = njApps.filter((a) => (want ? a.status === want : !['sent', 'skipped'].includes(a.status)));
  $('aqCount').textContent = `${njApps.filter((a) => a.status === 'ready').length} to check · ${njApps.filter((a) => a.status === 'approved').length} approved · ${njApps.filter((a) => a.status === 'sent').length} sent`;
  const btn = (label, fn, cls) => h('button', { class: cls || '', onclick: fn }, label);
  setChildren($('aqRows'), list.length ? list.map((a) => h('tr', { 'data-app': a.id },
    h('td', {}, h('b', {}, link(a.url, a.title)), h('div', { class: 'sub' }, `${a.company} · ${a.location || '—'}${a.open ? '' : ' · no longer online'}`)),
    h('td', { class: 'nowrap' }, a.made_at && a.lang ? [btn('CV', () => openPdf(a, 'cv')), btn('Letter', () => openPdf(a, 'letter'))] : '—'),
    h('td', { class: 'small' }, a.lang ? `${AP_FOCUS[a.focus] || a.focus}, ${a.lang === 'de' ? 'German' : 'English'}` : '—'),
    h('td', { class: 'small' }, h('span', { class: 'badge ' + AP_STATE[a.status][1] }, AP_STATE[a.status][0]), a.note ? h('div', { class: 'sub' }, a.note) : null),
    h('td', { class: 'nowrap' },
      a.status === 'ready' ? btn('Approve', () => decide(a, 'approved'), 'primary') : null,
      a.status === 'approved' ? [btn('Open and fill', () => openAndFill(a), 'primary'), link(a.send_url || a.apply_url || a.url, 'Open apply page'), btn('Mark as sent', () => decide(a, 'sent'), 'primary'), btn('Undo', () => decide(a, 'ready'))] : null,
      a.status === 'skipped' && a.lang ? btn('Undo', () => decide(a, 'ready')) : null,
      ['ready', 'failed'].includes(a.status) ? [btn('Write again', () => makeApplication([a.job_key])), btn('Skip', () => decide(a, 'skipped'))] : null)))
    : h('tr', {}, h('td', { colspan: 5, class: 'muted' }, 'Nothing here yet. Save a job, or click "Write CV" next to one.')));
}

function drawFeeds(feeds) {
  setChildren($('njFeeds'), feeds.map((f) => h('tr', {},
    h('td', {}, f.company || 'Arbeitnow (many companies)'), h('td', {}, f.system), h('td', { class: 'small' }, f.last_run ? age(f.last_run) : 'never'), h('td', {}, String(f.last_count)),
    h('td', { class: 'small' }, !f.enabled ? 'off' : f.last_error ? `${f.last_error}, next try ${fmtTime(f.next_at)}` : 'ok'),
    h('td', {}, h('button', { onclick: () => njDo(() => server('/feeds/enable', { id: f.id, enabled: !f.enabled })) }, f.enabled ? 'Turn off' : 'Turn on')))));
}

// Runs one action, shows its error, then reloads the page from the server.
async function njDo(fn, done) {
  try { const r = await fn(); if (done) toast(done(r)); } catch (e) { toast(e.message); }
  await renderNewJobs(true);
}
const setJobStatus = (key, status) => njDo(() => server('/jobs/status', { keys: [key], status }));

async function newJobsToApply() {
  const saved = (await server('/jobs?days=0')).jobs.filter((j) => j.status === 'saved');
  const known = new Set((await db.getAll('applies')).map((a) => a.key));
  const records = saved.map((j) => toApplyRecord(j)).filter(Boolean);
  const fresh = records.filter((r) => !known.has(r.key));
  for (const r of fresh) await db.put('applies', r);
  return { saved: saved.length, added: fresh.length, noLink: saved.length - records.length };
}

function exportNewJobs(format = 'excel') {
  const rows = currentNewJobs().map((j) => ({ ...j, posted: j.posted_at ? new Date(j.posted_at).toISOString().slice(0, 10) : '', why: j.reasons.join(', ') }));
  const cols = [['company', 'Company'], ['title', 'Job'], ['location', 'Location'], ['posted', 'Posted'], ['type', 'Type'], ['category', 'Field'], ['score', 'Score'], ['why', 'Why'], ['status', 'Status'], ['url', 'Job page'], ['apply_url', 'Apply link'], ['source', 'Source']];
  return { content: format === 'json' ? toJson(rows) : toCsv(rows, cols, { excel: format === 'excel' }), rows: rows.length };
}

$('btnNjRun').onclick = () => njDo(() => server('/run', {}), () => 'Collecting jobs. This takes a few minutes; the list updates by itself.');
$('btnNjFeeds').onclick = () => njDo(async () => { await send('companiesRefresh'); return server('/feeds/add', { feeds: feedsFromCompanies(await db.getAll('companies')) }); }, (r) => `${r.added} new company feeds added.`);
$('btnNjApply').onclick = () => njDo(newJobsToApply, (r) => (r.saved ? `${r.added} saved jobs added to Apply links.${r.noLink ? ` ${r.noLink} have no direct apply link: open their job page.` : ''}` : 'Save some jobs first.'));
$('btnNjExport').onclick = () => {
  const { content, rows } = exportNewJobs();
  download({ filename: `dorkpilot-new-jobs-${new Date().toISOString().slice(0, 10)}.csv`, content, mime: 'text/csv' });
  toast(`${rows} jobs exported.`);
};
$('btnNjSave').onclick = () => {
  const { origin, error } = checkServerUrl($('njUrl').value);
  if (error) return toast(error);
  const token = $('njToken').value.trim();
  // Asked before any await, while the click still counts as a user action.
  chrome.permissions.request({ origins: [permissionFor(origin)] }).then(async (ok) => {
    if (!ok) return toast('Permission not granted.');
    const old = (await getSettings()).server;
    if (!token && old.url !== origin) return toast('Paste the token for this address too.');
    await saveSettings({ server: { url: origin, token: token || old.token } });
    $('njToken').value = '';
    setSecrets(secretsOf(await getSettings()));
    await send('settingsChanged');
    await renderNewJobs(true);
    if (!$('njMsg').textContent) { $('njConnect').open = false; toast('Connected to the job server.'); }
  });
};
for (const id of ['njDays', 'njStatus']) $(id).onchange = () => { njPage = 0; renderNewJobs(true); };
for (const id of ['njType', 'njCategory', 'njVerdict', 'njSource']) $(id).onchange = () => { njPage = 0; drawNewJobs(); };
$('aqStatus').onchange = drawApplications;
$('njSearch').oninput = () => { njPage = 0; drawNewJobs(); };

// ---------- apply links ----------

const AP_STATUS_LABEL = { found: 'found', to_check: 'to check', deep: 'searching', manual: 'for you', denied: 'denied', no_permission: 'no permission', failed: 'failed' };
const AP_MANUAL = ['deep', 'manual', 'denied', 'failed', 'no_permission'];
let apTab = 'found';
let apPage = 0;

const applyLink = (a) => {
  if (!a.applyUrl) return h('span', { class: 'muted' }, '—');
  if (a.applyUrl.startsWith('mailto:')) return h('a', { class: 'ext', href: a.applyUrl }, a.applyUrl.slice(7));
  return link(a.applyUrl, a.applyText && a.applyText.length <= 60 ? a.applyText : a.applyUrl);
};

async function renderApply() {
  const all = await db.getAll('applies');
  const n = (st) => all.filter((a) => a.status === st).length;
  const s = (await storage('session')) || {};
  setChildren($('apCards'),
    stat('Job links', all.length), stat('Apply link found', n('found'), 'ok'),
    stat(s.applyRunning ? 'To check (running)' : 'To check', n('to_check')),
    stat('Manual: DorkPilot searching', n('deep')),
    stat('Manual: for you', n('manual'), n('manual') ? 'warn' : ''),
    stat('Refused / failed', n('denied') + n('failed') + n('no_permission')));
  $('btnApStart').disabled = !!s.applyRunning;
  $('btnApStop').disabled = !s.applyRunning;
  $('apPerm').textContent = (await chrome.permissions.contains({ origins: ['https://*/*'] })) ? 'Page visits allowed.' : 'Needed before DorkPilot can open job pages.';
  for (const b of $('apTabs').querySelectorAll('button')) b.classList.toggle('active', b.dataset.tab === apTab);
  const q = $('apSearch').value.trim().toLowerCase();
  const inTab = (a) => apTab === 'all' || (apTab === 'found' ? a.status === 'found' : AP_MANUAL.includes(a.status));
  const order = (a) => ['manual', 'deep', 'failed', 'denied', 'no_permission', 'to_check', 'found'].indexOf(a.status);
  const list = all.filter((a) => inTab(a) && (!q || [a.company, a.title, a.url, a.applyUrl, a.domain].join(' ').toLowerCase().includes(q)))
    .sort((x, y) => order(x) - order(y) || (x.company || '').localeCompare(y.company || '') || x.url.localeCompare(y.url));
  const per = 100;
  const pages = Math.max(1, Math.ceil(list.length / per));
  apPage = Math.min(apPage, pages - 1);
  const job = (a) => h('td', {}, h('b', {}, a.company || a.domain || '—'), h('div', { class: 'sub' }, link(a.url, a.title || a.url)));
  if (apTab === 'manual') {
    setChildren($('apHead'), h('tr', {}, h('th', {}, 'Company / job page'), h('th', {}, 'Status'), h('th', {}, 'What DorkPilot tried'), h('th', {}, 'Your apply link')));
    setChildren($('apRows'), list.slice(apPage * per, apPage * per + per).map((a) => {
      const input = h('input', { type: 'url', placeholder: 'Paste the apply link (or mailto:…)', class: 'grow' });
      return h('tr', { 'data-key': a.key },
        job(a),
        h('td', { class: 'nowrap' }, h('span', { class: 'badge ' + a.status }, AP_STATUS_LABEL[a.status] || a.status)),
        h('td', { class: 'small' }, a.error || '', a.status === 'deep' ? h('div', { class: 'sub' }, `${(a.queue || []).length} page(s) left to look at`) : null),
        h('td', {}, h('div', { class: 'row' }, input,
          h('button', { onclick: () => saveManualApply(a.key, input.value) }, 'Save'),
          h('button', { onclick: () => recheckApply(a.key) }, 'Search again'))));
    }));
  } else {
    setChildren($('apHead'), h('tr', {}, h('th', {}, 'Company / job page'), h('th', {}, 'Apply link'), h('th', {}, 'Type'), h('th', {}, 'Found via / note')));
    setChildren($('apRows'), list.slice(apPage * per, apPage * per + per).map((a) => h('tr', { 'data-key': a.key },
      job(a),
      h('td', {}, a.status === 'found' ? applyLink(a) : h('span', { class: 'badge ' + a.status }, AP_STATUS_LABEL[a.status] || a.status)),
      h('td', {}, a.applyType ? h('span', { class: 'badge found' }, APPLY_TYPES[a.applyType] || a.applyType) : ''),
      h('td', { class: 'small' }, [a.via, a.foundOn && a.foundOn !== a.url ? 'on ' + a.foundOn : '', a.status !== 'found' ? a.error : ''].filter(Boolean).join(' · ')))));
  }
  setChildren($('apPager'), h('span', {}, `${list.length} job links · page ${apPage + 1}/${pages}`),
    h('button', { onclick: () => { apPage = Math.max(0, apPage - 1); renderApply(); } }, '‹'),
    h('button', { onclick: () => { apPage = Math.min(pages - 1, apPage + 1); renderApply(); } }, '›'));
}

async function saveManualApply(key, value) {
  const v = String(value || '').trim();
  const ok = /^mailto:[^@\s]+@[^@\s]+$/i.test(v) || isHttpUrl(v);
  if (!ok) { toast('Paste a full address starting with https:// (or mailto:).'); return false; }
  const a = await db.get('applies', key);
  if (!a) return false;
  Object.assign(a, { status: 'found', applyUrl: v, applyType: 'manual', applyText: '', via: 'added by you', foundOn: a.url, queue: [], error: '' });
  await db.put('applies', a);
  toast('Apply link saved.');
  renderApply();
  return true;
}

async function recheckApply(key) {
  const a = await db.get('applies', key);
  if (!a) return;
  Object.assign(a, { status: 'to_check', queue: [], visited: [], nextAt: 0, tries: 0, error: '' });
  await db.put('applies', a);
  const s = (await storage('session')) || {};
  if (!s.applyRunning) await send('applyStart');
  toast('Searching this link again.');
  renderApply();
}

async function exportApply(format = 'excel') {
  const rows = (await db.getAll('applies')).sort((x, y) => (x.company || '').localeCompare(y.company || '')).map((a) => ({
    company: a.company || '', job: a.title || '', jobPage: a.url, applyUrl: a.applyUrl || '', type: a.applyType ? (APPLY_TYPES[a.applyType] || a.applyType) : '',
    buttonText: a.applyText || '', status: AP_STATUS_LABEL[a.status] || a.status, via: a.via || '', note: a.status === 'found' ? '' : (a.error || ''),
  }));
  const cols = [['company', 'Company'], ['job', 'Job'], ['jobPage', 'Job page'], ['applyUrl', 'Apply link'], ['type', 'Type'], ['buttonText', 'Button text'], ['status', 'Status'], ['via', 'Found via'], ['note', 'Note']];
  const content = format === 'json' ? toJson(rows) : toCsv(rows, cols, { excel: format === 'excel' });
  return { content, name: 'dorkpilot-apply-links', rows: rows.length };
}

$('apTabs').addEventListener('click', (e) => { const b = e.target.closest('button[data-tab]'); if (b) { apTab = b.dataset.tab; apPage = 0; renderApply(); } });
$('apSearch').oninput = () => { apPage = 0; renderApply(); };
$('btnApRefresh').onclick = async () => { const r = await send('applyRefresh'); if (!r.error) toast(`${r.links} job links in the list (${r.added} new).`); renderApply(); };
$('btnApStart').onclick = async () => { await send('applyStart'); renderApply(); };
$('btnApStop').onclick = async () => { await send('applyStop'); renderApply(); };
$('btnApAllow').onclick = () => {
  chrome.permissions.request({ origins: ['https://*/*', 'http://*/*'] }).then((ok) => { toast(ok ? 'Page visits allowed.' : 'Permission not granted.'); renderApply(); });
};
async function clearApply() {
  await send('applyStop');
  await db.clear('applies');
  await log('info', 'Apply-link list cleared.');
  apPage = 0;
  await renderApply();
}
$('btnApClear').onclick = async () => {
  if (!confirm('Clear the apply-link list, including links you added by hand? Your search results are kept; "Update list from results" builds the list again.')) return;
  await clearApply();
  toast('Apply-link list cleared.');
};
$('btnApExport').onclick = async () => {
  const { content, name, rows } = await exportApply('excel');
  const a = h('a', { href: URL.createObjectURL(new Blob([content], { type: 'text/csv' })), download: `${name}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.csv` });
  a.click();
  toast(`${rows} job links exported.`);
};

async function renderLogs() {
  const level = $('logLevel').value;
  let list = (await db.getAll('logs')).reverse();
  if (level) list = list.filter((l) => l.level === level);
  setChildren($('logRows'), list.slice(0, 500).map((l) => h('tr', {}, h('td', { class: 'small' }, fmtTime(l.ts)), h('td', {}, badge(l.level === 'error' ? 'error' : l.level === 'warn' ? 'warn' : 'ok')), h('td', {}, l.message), h('td', { class: 'details' }, l.data || ''))));
}
$('logLevel').onchange = renderLogs;
$('btnLogClear').onclick = async () => { if (confirm('Delete all log entries?')) { await db.clear('logs'); renderLogs(); } };
$('btnLogExport').onclick = async () => {
  const list = await db.getAll('logs');
  download({ filename: 'dorkpilot-logs.txt', mime: 'text/plain', content: toTxt(list.map((l) => `${new Date(l.ts).toISOString()} [${l.level}] ${l.message}${l.data ? ' ' + l.data : ''}`)) });
};

// ---------- diagnostics (built here in the page, so it works even if the background part hangs) ----------

const short = (v) => { const s = String(v || ''); return !s ? '(empty)' : s.length <= 4 ? s[0] + '***' : s.slice(0, 3) + '***' + ' (' + s.length + ' chars)'; };
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('no answer within ' + ms / 1000 + ' s')), ms))]);

async function buildDiagnostics() {
  const lines = []; const add = (k, v) => lines.push(k.padEnd(30) + ' ' + v);
  const section = (t) => lines.push('', '== ' + t + ' ==');
  const s = await getSettings();
  const p = s.proxy;
  const secrets = secretsOf(s).filter((x) => x && String(x).length >= 3);
  section('DorkPilot');
  add('Version', chrome.runtime.getManifest().version);
  add('Time', new Date().toString());
  add('Browser', navigator.userAgent.replace(/^.*?(Chrome\/[\d.]+).*$/, '$1'));
  const t0 = performance.now();
  try { const r = await withTimeout(chrome.runtime.sendMessage({ cmd: 'ping' }), 5000); add('Background part', r && r.pong ? `answers (${Math.round(performance.now() - t0)} ms)` : 'answers, but unexpected reply ' + JSON.stringify(r)); }
  catch (e) { add('Background part', 'NOT ANSWERING: ' + e.message + ' -> close this window and run npm start again'); }
  const session = (await storage('session')) || {}; const counters = (await storage('counters')) || {};
  add('Search running', String(!!session.running)); add('Page visits running', String(!!session.enrichRunning));
  add('Counters today', JSON.stringify(counters));
  add('Search engine / region', s.engine + ' / ' + (s.region || 'none'));

  section('Proxy settings');
  add('Module enabled', String(p.enabled));
  add('Host : port', (p.host || '(empty)') + ' : ' + (p.port || '(empty)'));
  add('Username', short(p.username));
  add('Password', p.password ? 'set (' + p.password.length + ' chars)' : 'NOT SET');
  add('Proxy list entries', String((p.list || []).length) + ((p.list || []).length ? ' (in use instead of host/port)' : ''));
  (p.list || []).slice(0, 5).forEach((e, i) => add('  list #' + (i + 1), `${e.host}:${e.port}  user ${short(e.username)}  password ${e.password ? 'set' : 'NOT SET'}`));
  if ((p.list || []).length > 5) add('  …', ((p.list || []).length - 5) + ' more');
  const userSet = new Set((p.list || []).map((e) => e.username)); if (userSet.size > 1) add('  note', userSet.size + ' different usernames in the list');
  add('Switch every (minutes)', String(p.rotateMinutes || 0));
  add('Switch after (page visits)', String(p.rotateAfterVisits || 0));
  add('Auto-connect with visits', String(p.autoConnectWithVisits));
  add('Allowed domains', (p.domains || []).join(', ') || '(none)');

  section('Chrome proxy state');
  try { const ps = await chrome.proxy.settings.get({}); add('Control', ps.levelOfControl); add('Mode', ps.value && ps.value.mode); }
  catch (e) { add('Control', 'error: ' + e.message); }
  const st = (await storage('proxyState')) || {};
  add('DorkPilot connection', st.connected ? `connected to ${st.host}:${st.port}${st.count > 1 ? ` (${st.index + 1} of ${st.count})` : ''}` : 'not connected');
  if (st.connected) add('Visits since last switch', String(st.visitsSinceSwitch || 0));
  if (st.nextSwitchAt) add('Next switch', new Date(st.nextSwitchAt).toLocaleTimeString());
  const perms = await chrome.permissions.getAll();
  const missing = (p.domains || []).filter((d) => !(perms.origins || []).some((o) => o.includes('://' + d + '/') || o.includes('://*.' + d + '/') || o === 'https://*/*'));
  add('Site permissions missing', missing.length ? missing.join(', ') + ' (click Save on the Proxy page and allow)' : 'none');
  const t = (await storage('proxyTest')) || {};
  add('Last proxy test', t.at ? new Date(t.at).toLocaleString() : 'never');
  if (t.at) {
    add('  result', t.ok ? 'PASSED' : 'FAILED');
    add('  your own IP', t.directIp || t.directError || '—');
    add('  proxy IP / location', (t.proxyIp || '—') + ' / ' + ([t.city, t.country].filter(Boolean).join(', ') || '—'));
    if (t.error || t.note) add('  error', t.error || t.note);
  }

  section('Latest log lines (newest first)');
  const logs = (await db.getAll('logs')).reverse().slice(0, 40);
  if (!logs.length) lines.push('(no log entries)');
  for (const l of logs) lines.push(`${new Date(l.ts).toLocaleTimeString()} [${l.level}] ${l.message}${l.data ? '  ' + l.data : ''}`);
  return redact(lines.join('\n'), secrets).trim();
}
async function refreshDiagnostics() {
  $('diagText').textContent = 'Collecting…';
  try { $('diagText').textContent = await buildDiagnostics(); }
  catch (e) { $('diagText').textContent = 'Could not collect diagnostics: ' + e.message; }
}
$('btnDiagRefresh').onclick = refreshDiagnostics;
$('btnDiagCopy').onclick = async () => {
  if ($('diagText').textContent === 'Click Refresh.') await refreshDiagnostics();
  try { await navigator.clipboard.writeText($('diagText').textContent); toast('Diagnostics copied. Paste them into the chat.'); } catch (e) { toast('Copy failed: ' + e.message); }
};
$('btnDiagDownload').onclick = async () => {
  await refreshDiagnostics();
  download({ filename: 'dorkpilot-diagnostics.txt', mime: 'text/plain', content: $('diagText').textContent + '\n' });
};

// ---------- settings ----------

async function renderSettings() {
  const s = await getSettings();
  setChildren($('stEngine'), ENGINE_IDS.map((id) => { const o = h('option', { value: id }, engineLabel(id)); o.selected = id === s.engine; return o; }));
  $('stRegion').value = s.region || ''; $('stGoogleDomain').value = s.googleDomain; $('stLang').value = s.language; $('stPages').value = s.maxPagesPerDork;
  $('stInterval').value = s.minIntervalSec; $('stDaily').value = s.dailySearchLimit; $('stPolicy').value = s.unsupportedPolicy;
  const c = s.customEngine;
  $('ceTemplate').value = c.urlTemplate; $('ceResult').value = c.resultSelector; $('ceLink').value = c.linkSelector;
  $('ceTitle').value = c.titleSelector; $('ceSnippet').value = c.snippetSelector; $('cePaging').checked = c.paging;
  $('stSchedule').value = s.scheduleTime; $('stSchedEnrich').checked = s.scheduleAutoEnrich;
  $('stRetLogs').value = s.retentionDays.logs; $('stRetAtt').value = s.retentionDays.attempts;
}

$('btnSaveSettings').onclick = () => {
  const customEngine = { urlTemplate: $('ceTemplate').value.trim(), resultSelector: $('ceResult').value.trim(), linkSelector: $('ceLink').value.trim() || 'a',
    titleSelector: $('ceTitle').value.trim(), snippetSelector: $('ceSnippet').value.trim(), paging: $('cePaging').checked };
  const engineId = $('stEngine').value;
  let perm = Promise.resolve(true);
  if (engineId === 'custom') {
    const e = getEngine('custom', { customEngine });
    if (!e.valid) return toast('The custom URL template must be an http(s) URL containing {query}.');
    perm = chrome.permissions.request({ origins: [e.origin + '/*'] }); // asked now, while you clicked
  }
  perm.then(async (granted) => {
    if (!granted) return toast('Chrome permission for the custom search site was not granted.');
    await saveSettings({
      engine: engineId, region: $('stRegion').value, googleDomain: $('stGoogleDomain').value, language: $('stLang').value.trim().replace(/[^a-zA-Z-]/g, ''),
      maxPagesPerDork: clampInt($('stPages').value, 1, 10, 1), minIntervalSec: clampInt($('stInterval').value, 3, 600, 8),
      dailySearchLimit: clampInt($('stDaily').value, 1, 1e6, 300), unsupportedPolicy: $('stPolicy').value, customEngine,
      scheduleTime: $('stSchedule').value, scheduleAutoEnrich: $('stSchedEnrich').checked,
      retentionDays: { logs: clampInt($('stRetLogs').value, 1, 3650, 30), attempts: clampInt($('stRetAtt').value, 1, 3650, 365) },
    });
    await send('settingsChanged');
    toast('Settings saved.');
  });
};
$('btnClearResults').onclick = async () => {
  if (!confirm('Delete all results and visited-page data? This cannot be undone.')) return;
  await db.clear('results'); await db.clear('domains'); await db.clear('companies'); await db.clear('applies');
  await log('info', 'All results deleted by you.');
  render(true);
startFromAddress().catch((e) => toast(e.message));
};
$('btnResetAll').onclick = async () => {
  if (!confirm('Delete everything: queue, results, history, logs and settings (including proxy credentials)? This cannot be undone.')) return;
  await send('stop'); await send('enrichStop'); await send('careersStop'); await send('applyStop'); await send('proxyDisconnect');
  for (const s of ['dorks', 'attempts', 'imports', 'results', 'domains', 'companies', 'applies', 'logs']) await db.clear(s);
  await chrome.storage.local.clear();
  await send('settingsChanged');
  toast('Everything deleted.');
  render(true);
startFromAddress().catch((e) => toast(e.message));
};

// ---------- refresh loop ----------

let busy = false; let again = null;
async function render(force) {
  if (busy) { again = again === true || force === true ? true : (again || false); return; }
  busy = true;
  try {
    if (currentPage === 'overview') await renderOverview();
    else if (currentPage === 'queue') await renderQueue();
    else if (currentPage === 'results') await renderResults(force === true);
    else if (currentPage === 'companies') { if (force === true) await send('companiesRefresh'); await renderCompanies(); }
    else if (currentPage === 'newjobs') await renderNewJobs(force);
    else if (currentPage === 'apply') { if (force === true) await send('applyRefresh'); await renderApply(); }
    else if (force === true) {
      if (currentPage === 'extraction') await renderExtraction();
      if (currentPage === 'proxy') await renderProxy();
      if (currentPage === 'settings') await renderSettings();
    }
    if (currentPage === 'logs') { await renderLogs(); if (force === true) refreshDiagnostics(); }
    if (currentPage === 'proxy' && force !== true) await renderProxyStatus();
    if (currentPage !== 'overview') {
      const s = (await storage('session')) || {};
      $('sideStatus').textContent = (s.running ? `Searching · dork #${s.dorkId || '—'}` : 'Search paused') + (s.enrichRunning ? ' · visiting pages' : '') + (s.careersRunning ? ' · finding career pages' : '') + (s.applyRunning ? ' · finding apply buttons' : '');
    }
  } catch (e) {
    console.error(e);
    log('error', 'Dashboard display error: ' + e.message);
    toast('Display error: ' + e.message + (/context invalidated/i.test(e.message) ? ' — close this tab and reopen DorkPilot.' : ''));
  } finally {
    busy = false;
    if (again !== null) { const f = again; again = null; render(f); }
  }
}

let pendingRender = null;
chrome.runtime.onMessage.addListener((msg) => {
  if (msg && msg.event === 'changed') { clearTimeout(pendingRender); pendingRender = setTimeout(render, 300); }
  return false;
});
setInterval(() => { if (!document.hidden && currentPage === 'newjobs') render(); }, 10000);
setInterval(() => { if (!document.hidden && ['overview', 'queue', 'logs', 'companies', 'apply'].includes(currentPage)) render(); }, 3000);

if (new URLSearchParams(location.search).has('scheduled')) {
  $('banner').textContent = 'Scheduled session: press Start (or Next) to continue the queue.';
  $('banner').classList.remove('hidden');
}

// Hooks for the automated end-to-end test.
window.__dp = { startForm, previewImport, commitImport, exportData, render, send, show, queueCareerSearches, exportCompanies, clearCompanies, exportApply, saveManualApply, recheckApply, clearApply, newJobsToApply, exportNewJobs, buildDiagnostics, db };

getSettings().then((s) => setSecrets(secretsOf(s))).catch(() => {});
render(true);
startFromAddress().catch((e) => toast(e.message));
