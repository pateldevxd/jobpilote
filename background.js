// DorkPilot service worker: queue, search capture, page visits, proxy.
// Every step saves its state immediately, so Chrome may stop this worker
// at any time without losing progress.

import * as db from './lib/db.js';
import { getSettings, saveSettings, secretsOf, DEFAULT_SETTINGS } from './lib/settings.js';
import { checkServerUrl, permissionFor } from './lib/server.js';
import { getEngine } from './lib/engines.js';
import { extractSerp, showOverlay } from './lib/serp.js';
import { normalizeUrl, unwrapRedirect, domainOf } from './lib/url.js';
import { decideNext } from './lib/flow.js';
import { log, setSecrets } from './lib/log.js';
import { parseRobots, robotsAllows, crawlDelay } from './lib/robots.js';
import { buildPac, cleanDomain, isNeverProxied, activeProxy } from './lib/pac.js';
import { buildCompanyList, looksLikeCareerPage, titleOf } from './lib/careers.js';
import { buildApplyList } from './lib/apply.js';
import { fillPage, planFill, isFormHost, mayFill } from './lib/fill.js';

// ---------- small helpers ----------

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toLocaleDateString('sv'); // YYYY-MM-DD, local time

let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

const SESSION_DEFAULT = {
  running: false, tabId: null, dorkId: null, page: 0, currentCaptured: false,
  captcha: false, lastCount: 0, lastSearchAt: 0, finished: false, enrichRunning: false,
  careersRunning: false, applyRunning: false,
};
async function getSession() {
  const o = await chrome.storage.local.get('session');
  return { ...SESSION_DEFAULT, ...(o.session || {}) };
}
async function setSession(patch) {
  const s = { ...(await getSession()), ...patch };
  await chrome.storage.local.set({ session: s });
  return s;
}

async function counters() {
  const o = await chrome.storage.local.get('counters');
  const c = o.counters || {};
  if (c.date !== today()) return { date: today(), searches: 0, fetches: 0, proxyBytes: c.proxyBytes || 0 };
  return { searches: 0, fetches: 0, proxyBytes: 0, ...c };
}
async function bump(field, n = 1) {
  const c = await counters();
  c[field] = (c[field] || 0) + n;
  await chrome.storage.local.set({ counters: c });
  return c;
}

function notifyUI() {
  chrome.runtime.sendMessage({ event: 'changed' }).catch(() => {});
}

async function overlay(tabId, text, tone = 'info') {
  try {
    await chrome.scripting.executeScript({ target: { tabId }, func: showOverlay, args: [text, tone] });
  } catch { /* tab may have navigated away */ }
}

async function openDashboard(query = '') {
  const url = chrome.runtime.getURL('dashboard.html') + query;
  const tabs = await chrome.tabs.query({ url: chrome.runtime.getURL('dashboard.html') + '*' });
  if (tabs.length) {
    await chrome.tabs.update(tabs[0].id, { active: true, ...(query ? { url } : {}) });
    await chrome.windows.update(tabs[0].windowId, { focused: true });
  } else {
    await chrome.tabs.create({ url });
  }
}

// ---------- assisted search queue ----------

async function pickDork(s) {
  if (s.dorkId) {
    const d = await db.get('dorks', s.dorkId);
    if (d && (d.status === 'running' || d.status === 'pending')) return d;
  }
  return (await db.firstByIndex('dorks', 'status', 'running')) || (await db.firstByIndex('dorks', 'status', 'pending'));
}

async function ensureTab(s) {
  if (s.tabId != null) {
    try { await chrome.tabs.get(s.tabId); return s.tabId; } catch { /* closed */ }
  }
  const t = await chrome.tabs.create({ url: 'about:blank', active: true });
  await setSession({ tabId: t.id });
  return t.id;
}

async function finishDork(d, status, reason) {
  d.status = status;
  d.finishedAt = Date.now();
  d.error = reason || null;
  await db.put('dorks', d);
  await db.add('attempts', { dorkId: d.id, page: null, status: 'finished:' + status, note: reason || '', ts: Date.now() });
  await log(status === 'done' ? 'info' : 'warn', `Dork #${d.id} ${status}${reason ? ' — ' + reason : ''}: ${d.query}`);
}

async function openCurrent() {
  const settings = await getSettings();
  let s = await getSession();
  const engine = getEngine(settings.engine, settings);
  if (!engine.valid) {
    await setSession({ running: false });
    await log('error', 'The custom search site URL template is invalid. Check Settings.');
    notifyUI();
    return { error: 'Invalid custom search site' };
  }

  for (;;) {
    const d = await pickDork(s);
    if (!d) {
      await setSession({ running: false, dorkId: null, page: 0, finished: true });
      await log('info', 'Queue finished: every imported dork has a final status.');
      notifyUI();
      return { finished: true };
    }
    const page = s.dorkId === d.id ? s.page : (d.pagesDone || 0);
    if (page >= settings.maxPagesPerDork || (page > 0 && !engine.paging)) {
      await finishDork(d, 'done', null);
      s = await setSession({ dorkId: null, page: 0 });
      continue;
    }

    const c = await counters();
    if (c.searches >= settings.dailySearchLimit) {
      await setSession({ running: false });
      await log('warn', `Daily search limit reached (${settings.dailySearchLimit}). Paused until you continue tomorrow or raise the limit.`);
      notifyUI();
      return { limit: true };
    }

    const wait = s.lastSearchAt + settings.minIntervalSec * 1000 - Date.now();
    if (wait > 0) {
      if (s.tabId != null) await overlay(s.tabId, `Waiting ${Math.ceil(wait / 1000)} s (minimum interval between searches)…`, 'info');
      await sleep(Math.min(wait, 25000));
    }
    s = await getSession();
    if (!s.running) return { paused: true };

    const url = engine.build(d.query, page);
    d.status = 'running';
    d.startedAt = d.startedAt || Date.now();
    d.engine = engine.id;
    await db.put('dorks', d);
    const tabId = await ensureTab(s);
    await setSession({ dorkId: d.id, page, currentCaptured: false, captcha: false, lastCount: 0, lastSearchAt: Date.now() });
    await bump('searches');
    await db.add('attempts', { dorkId: d.id, page, engine: engine.id, url, status: 'opened', ts: Date.now() });
    await chrome.tabs.update(tabId, { url, active: true });
    notifyUI();
    return { opened: d.id, page };
  }
}

async function saveResults(d, items, page, engineId) {
  const now = Date.now();
  let added = 0;
  await db.withTx(['results'], 'readwrite', async (tx) => {
    const st = tx.objectStore('results');
    for (const it of items) {
      if (!it.url) {
        // Google / Brave: no full URL on the page. Keyed by site + title.
        const key = `nourl:${engineId}:${it.host}|${it.title.toLowerCase()}`;
        const ex = await db.req(st.get(key));
        if (ex) {
          if (!ex.dorkIds.includes(d.id)) { ex.dorkIds.push(d.id); ex.seenCount = ex.dorkIds.length; st.put(ex); }
          continue;
        }
        added++;
        st.put({
          urlNorm: key, url: '', display: it.display, searchLink: it.link, title: it.title, snippet: it.snippet,
          domain: it.host.replace(/^www\./, ''), dorkIds: [d.id], firstDorkId: d.id, query: d.query, rank: it.rank, page,
          engine: engineId, capturedAt: now, seenCount: 1, enrich: 'no_url', enrichError: 'The search engine did not show the full address',
        });
        continue;
      }
      const real = unwrapRedirect(it.url);
      const norm = normalizeUrl(real);
      if (!norm) continue;
      const ex = await db.req(st.get(norm));
      if (ex) {
        if (!ex.dorkIds.includes(d.id)) {
          ex.dorkIds.push(d.id);
          ex.seenCount = ex.dorkIds.length; // number of different dorks that found it
          st.put(ex);
        }
      } else {
        added++;
        st.put({
          urlNorm: norm, url: real, title: it.title, snippet: it.snippet, domain: domainOf(norm),
          dorkIds: [d.id], firstDorkId: d.id, query: d.query, rank: it.rank, page, engine: engineId,
          capturedAt: now, seenCount: 1, enrich: 'none', enrichAttempts: 0,
        });
      }
    }
  });
  return added;
}

async function captureTab(tabId, tab) {
  const s = await getSession();
  if (!s.running || tabId !== s.tabId || !s.dorkId) return;
  const settings = await getSettings();
  const engine = getEngine(settings.engine, settings);
  let u;
  try { u = new URL(tab.url); } catch { return; }
  if (!engine.isResults(u) || s.currentCaptured) return;
  const d = await db.get('dorks', s.dorkId);
  if (!d) return;

  const shownQuery = engine.queryOf(u);
  if (shownQuery != null && shownQuery.trim() !== d.query && !u.pathname.startsWith('/sorry')) {
    await overlay(tabId, 'This search is not the current queue item, so it was not saved. Press Next to continue the queue.', 'warn');
    return;
  }

  let result;
  try {
    [{ result }] = await chrome.scripting.executeScript({ target: { tabId }, func: extractSerp, args: [engine.id, settings.customEngine] });
  } catch (e) {
    await log('error', `Could not read the results page for dork #${d.id}: ${e.message}`);
    return;
  }
  if (!result) return;

  if (result.captcha) {
    await setSession({ captcha: true });
    await db.add('attempts', { dorkId: d.id, page: s.page, engine: engine.id, status: 'captcha', ts: Date.now() });
    await log('warn', `CAPTCHA shown for dork #${d.id}. Waiting for you to solve it.`);
    await overlay(tabId, 'CAPTCHA detected. Please solve it yourself; DorkPilot saves the results once they appear. Then press Next.', 'warn');
    notifyUI();
    return;
  }

  const added = await saveResults(d, result.results, s.page, engine.id);
  d.pagesDone = Math.max(d.pagesDone || 0, s.page + 1);
  d.resultCount = (d.resultCount || 0) + result.results.length;
  d.newCount = (d.newCount || 0) + added;
  d.lastCaptureAt = Date.now();
  await db.put('dorks', d);
  await db.add('attempts', {
    dorkId: d.id, page: s.page, engine: engine.id, url: result.pageUrl, ts: Date.now(),
    status: result.results.length ? 'ok' : 'empty', count: result.results.length, added, fallback: !!result.fallback,
  });
  await setSession({ currentCaptured: true, captcha: false, lastCount: result.results.length });

  const total = await db.count('dorks');
  const open = (await db.count('dorks', 'status', 'pending')) + (await db.count('dorks', 'status', 'running'));
  const more = engine.paging && s.page + 1 < settings.maxPagesPerDork && result.results.length > 0;
  await overlay(tabId,
    `Saved ${result.results.length} results (${added} new) — dork #${d.id}, page ${s.page + 1}/${settings.maxPagesPerDork}. ` +
    `${total - open + 1}/${total} dorks. Next opens ${more ? 'page ' + (s.page + 2) : 'the next dork'}.` +
    (result.fallback ? ' (Generic reader used; check the results.)' : '') +
    (result.partial ? ' This engine hides full addresses: title, site, snippet and visible address were saved. Use Bing or DuckDuckGo for full URLs.' : ''),
    result.results.length ? 'ok' : 'warn');
  notifyUI();
}

async function cmdStart() {
  const n = (await db.count('dorks', 'status', 'pending')) + (await db.count('dorks', 'status', 'running'));
  if (!n) return { error: 'No pending dorks. Import a TXT file first.' };
  const s = await setSession({ running: true, finished: false });
  await log('info', 'Search session started.');
  // The open page was already saved (e.g. before a restart): move on instead of searching it again.
  if (s.dorkId && s.currentCaptured) return advance();
  return openCurrent();
}

async function cmdNext() {
  const s = await getSession();
  if (!s.running) return cmdStart();
  return advance();
}

async function advance() {
  const s = await getSession();
  if (!s.dorkId) return openCurrent();
  const settings = await getSettings();
  const engine = getEngine(settings.engine, settings);
  const d = await db.get('dorks', s.dorkId);
  if (!d) { await setSession({ dorkId: null }); return openCurrent(); }
  const dec = decideNext({
    pagesCaptured: d.pagesDone || 0, currentCaptured: s.currentCaptured, page: s.page,
    lastCount: s.lastCount, maxPages: settings.maxPagesPerDork, pagingSupported: engine.paging, captcha: s.captcha,
  });
  if (dec.action === 'page') {
    await setSession({ page: dec.page });
    return openCurrent();
  }
  await finishDork(d, dec.status, dec.reason);
  await setSession({ dorkId: null, page: 0 });
  return openCurrent();
}

async function cmdSkip() {
  const s = await getSession();
  if (s.dorkId) {
    const d = await db.get('dorks', s.dorkId);
    if (d) await finishDork(d, 'skipped', 'Skipped by you');
    await setSession({ dorkId: null, page: 0 });
  }
  return s.running ? openCurrent() : {};
}

async function cmdPause() {
  await setSession({ running: false });
  await log('info', 'Search session paused. Progress is saved.');
  notifyUI();
  return {};
}

async function cmdStop() {
  const s = await getSession();
  if (s.dorkId) {
    const d = await db.get('dorks', s.dorkId);
    if (d && d.status === 'running') { d.status = 'pending'; await db.put('dorks', d); }
  }
  await setSession({ running: false, dorkId: null, page: 0 });
  await log('info', 'Search session stopped. Unfinished dorks stay pending and continue from their last saved page.');
  notifyUI();
  return {};
}

async function cmdRetryFailed() {
  const ids = [];
  await db.withTx(['dorks'], 'readwrite', async (tx) => {
    const st = tx.objectStore('dorks');
    for (const status of ['failed', 'skipped']) {
      const list = await db.req(st.index('status').getAll(status));
      for (const d of list) {
        d.status = 'pending'; d.error = null; d.pagesDone = 0; d.finishedAt = null; d.retries = (d.retries || 0) + 1;
        st.put(d); ids.push(d.id);
      }
    }
  });
  await log('info', `${ids.length} failed or skipped dorks moved back to pending.`);
  notifyUI();
  return { count: ids.length };
}

// ---------- page visits (enrichment) ----------

let offscreenPromise = null;
async function ensureOffscreen() {
  const ctx = await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] });
  if (ctx.length) return;
  if (!offscreenPromise) {
    offscreenPromise = chrome.offscreen.createDocument({
      url: 'offscreen.html',
      reasons: ['DOM_PARSER'],
      justification: 'Parse downloaded public pages to extract the fields you configured.',
    }).finally(() => { offscreenPromise = null; });
  }
  await offscreenPromise;
}

async function extractViaOffscreen(html, url, opts) {
  await ensureOffscreen();
  const r = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'extract', html, url, opts });
  if (!r || !r.ok) throw new Error((r && r.error) || 'Extraction failed');
  return r.fields;
}

async function timedFetch(url, { timeoutSec = 15, method = 'GET' } = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutSec * 1000);
  const started = performance.now();
  try {
    const resp = await fetch(url, { method, credentials: 'omit', redirect: 'follow', cache: 'no-store', signal: ctrl.signal });
    return { resp, ms: Math.round(performance.now() - started) };
  } finally {
    clearTimeout(t);
  }
}

async function readLimited(resp, maxBytes) {
  const reader = resp.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxBytes) { await reader.cancel(); break; }
    chunks.push(value);
  }
  const buf = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
  let o = 0;
  for (const c of chunks) { buf.set(c, o); o += c.length; }
  const charset = (/charset=([^;]+)/i.exec(resp.headers.get('content-type') || '') || [])[1];
  let text;
  try { text = new TextDecoder((charset || 'utf-8').trim()).decode(buf); } catch { text = new TextDecoder().decode(buf); }
  return { text, bytes: buf.length };
}

async function hasOriginPermission(origin) {
  try { return await chrome.permissions.contains({ origins: [origin + '/*'] }); } catch { return false; }
}

async function domainRecord(host) {
  return (await db.get('domains', host)) || { domain: host, robots: null, robotsAt: 0, lastFetchAt: 0, pausedUntil: 0, blocks: 0, fetches: 0 };
}

async function loadRobots(dom, origin, timeoutSec) {
  if (dom.robots && Date.now() - dom.robotsAt < 24 * 3600e3) return dom.robots;
  try {
    const { resp } = await timedFetch(origin + '/robots.txt', { timeoutSec });
    if (resp.ok) {
      const { text } = await readLimited(resp, 512 * 1024);
      dom.robots = parseRobots(text);
    } else if (resp.status >= 400 && resp.status < 500) {
      dom.robots = { groups: [] }; // no robots.txt: everything allowed
    } else {
      return null; // server error: try again later
    }
  } catch {
    return null;
  }
  dom.robotsAt = Date.now();
  return dom.robots;
}

function backoffMs(attempts) {
  return Math.min(3600e3, 30e3 * 2 ** attempts);
}

async function proxiedHost(host) {
  const s = await getSettings();
  const st = await chrome.storage.local.get('proxyState');
  if (!s.proxy.enabled || !(st.proxyState && st.proxyState.connected)) return false;
  if (s.proxy.allPageVisits && !isNeverProxied(host)) return true;
  return s.proxy.domains.map(cleanDomain).some((d) => !isNeverProxied(d) && (host === d || host.endsWith('.' + d)));
}

// Counts page visits that go through the proxy and, when "switch after N page
// visits" is set, moves to the next proxy in the list before visit N+1.
// Only the count decides: a block or rate limit never triggers a switch.
let visitLock = Promise.resolve();
function countProxiedVisit(host) {
  const p = visitLock.then(async () => {
    if (!(await proxiedHost(host))) return;
    const s = await getSettings();
    const n = Number(s.proxy.rotateAfterVisits) || 0;
    let st = (await chrome.storage.local.get('proxyState')).proxyState || {};
    if (n > 0 && (s.proxy.list || []).length > 1 && (st.visitsSinceSwitch || 0) >= n) {
      await log('info', `${n} page visits done through this proxy: switching to the next one.`);
      await connectProxy((st.index || 0) + 1);
      st = (await chrome.storage.local.get('proxyState')).proxyState || {};
      st.visitsSinceSwitch = 0;
    }
    st.visitsSinceSwitch = (st.visitsSinceSwitch || 0) + 1;
    await chrome.storage.local.set({ proxyState: st });
  });
  visitLock = p.catch(() => {});
  return p;
}

async function enrichOne(r, settings) {
  const cfg = settings.enrich;
  const save = async (patch) => { Object.assign(r, patch); await db.put('results', r); };
  let u;
  try { u = new URL(r.url); } catch { return save({ enrich: 'failed', enrichError: 'Invalid URL' }); }
  if (!(await hasOriginPermission(u.origin))) {
    return save({ enrich: 'no_permission', enrichError: 'Page visits are not allowed for this site (click "Allow page visits").' });
  }
  try { await ensureProxyRoute(r.url); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }
  const dom = await domainRecord(u.host);
  const robots = await loadRobots(dom, u.origin, cfg.timeoutSec);
  if (!robots) {
    dom.pausedUntil = Date.now() + 15 * 60e3;
    await db.put('domains', dom);
    return save({ enrich: 'retry', enrichAttempts: (r.enrichAttempts || 0) + 1, nextAt: Date.now() + 15 * 60e3, enrichError: 'robots.txt not reachable' });
  }
  if (!robotsAllows(robots, r.url)) {
    await db.put('domains', dom);
    return save({ enrich: 'blocked_robots', enrichError: 'Disallowed by robots.txt', enrichedAt: Date.now() });
  }
  dom.lastFetchAt = Date.now();
  dom.fetches = (dom.fetches || 0) + 1;
  await db.put('domains', dom);
  await bump('fetches');
  try { await countProxiedVisit(u.hostname); } catch (e) { await log('error', 'Proxy switch failed: ' + e.message); }
  try { await ensureProxyRoute(r.url); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }

  const attempts = (r.enrichAttempts || 0) + 1;
  const retry = async (reason, waitMs) => {
    if (attempts > cfg.maxRetries) return save({ enrich: 'failed', enrichAttempts: attempts, enrichError: reason });
    return save({ enrich: 'retry', enrichAttempts: attempts, nextAt: Date.now() + (waitMs || backoffMs(attempts)), enrichError: reason });
  };

  let resp;
  try {
    ({ resp } = await timedFetch(r.url, { timeoutSec: cfg.timeoutSec }));
  } catch (e) {
    return retry(e.name === 'AbortError' ? 'Timed out' : 'Network error: ' + e.message);
  }

  if ([401, 403, 429, 503].includes(resp.status)) {
    const ra = Number(resp.headers.get('retry-after'));
    const pause = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(24 * 3600e3, 10 * 60e3 * 2 ** (dom.blocks || 0));
    dom.blocks = (dom.blocks || 0) + 1;
    dom.pausedUntil = Date.now() + pause;
    await db.put('domains', dom);
    await log('warn', `Access denied (${resp.status}) by ${u.host}. Visits to this site paused for ${Math.round(pause / 60000)} min.`);
    if (resp.status === 401 || resp.status === 403) return save({ enrich: 'denied', httpStatus: resp.status, enrichError: `HTTP ${resp.status}: access denied`, enrichedAt: Date.now() });
    return retry(`HTTP ${resp.status}`, pause);
  }
  if (resp.status === 404 || resp.status === 410) return save({ enrich: 'failed', httpStatus: resp.status, enrichError: `HTTP ${resp.status}: page gone` });
  if (resp.status >= 500) return retry(`HTTP ${resp.status}`);
  if (!resp.ok) return save({ enrich: 'failed', httpStatus: resp.status, enrichError: `HTTP ${resp.status}` });

  const ctype = resp.headers.get('content-type') || '';
  if (!/text\/html|application\/xhtml/i.test(ctype)) {
    try { await resp.body.cancel(); } catch { /* ignore */ }
    return save({ enrich: 'not_html', httpStatus: resp.status, enrichError: 'Not an HTML page: ' + ctype.split(';')[0], enrichedAt: Date.now() });
  }
  const { text, bytes } = await readLimited(resp, cfg.maxBytes);
  if (await proxiedHost(u.hostname)) await bump('proxyBytes', bytes);
  try {
    const fields = await extractViaOffscreen(text, resp.url || r.url, settings.extract);
    return save({ enrich: 'done', httpStatus: resp.status, finalUrl: resp.url, bytes, extracted: fields, enrichedAt: Date.now(), enrichError: null, enrichAttempts: attempts });
  } catch (e) {
    return save({ enrich: 'failed', enrichError: 'Extraction error: ' + e.message, enrichAttempts: attempts });
  }
}

async function pickEnrichBatch(settings) {
  const now = Date.now();
  const cfg = settings.enrich;
  const candidates = [
    ...(await db.scanIndex('results', 'enrich', 'none', 400)),
    ...(await db.scanIndex('results', 'enrich', 'retry', 400)).filter((r) => (r.nextAt || 0) <= now),
  ];
  const batch = [];
  const hosts = new Set();
  for (const r of candidates) {
    let host;
    try { host = new URL(r.url).host; } catch { batch.push(r); continue; }
    if (hosts.has(host)) continue;
    const dom = await domainRecord(host);
    if (dom.pausedUntil > now) continue;
    const delay = Math.max(cfg.perDomainDelaySec, crawlDelay(dom.robots)) * 1000;
    if (dom.lastFetchAt + delay > now) continue;
    hosts.add(host);
    batch.push(r);
    if (batch.length >= cfg.concurrency) break;
  }
  return batch;
}

let enrichBusy = false;
async function enrichTick() {
  if (enrichBusy) return;
  enrichBusy = true;
  try {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      const s = await getSession();
      if (!s.enrichRunning) break;
      const settings = await getSettings();
      const c = await counters();
      if (c.fetches >= settings.enrich.dailyFetchLimit) {
        await log('warn', `Daily page-visit limit reached (${settings.enrich.dailyFetchLimit}). Page visits stopped.`);
        await stopEnrich();
        break;
      }
      const batch = await pickEnrichBatch(settings);
      if (!batch.length) {
        const left = (await db.count('results', 'enrich', 'none')) + (await db.count('results', 'enrich', 'retry'));
        if (!left) {
          await log('info', 'Page visits finished: every result has a final visit status.');
          await stopEnrich();
          break;
        }
        await sleep(1000);
        continue;
      }
      await Promise.all(batch.map((r) => enrichOne(r, settings).catch((e) => log('error', `Page visit failed for ${r.url}: ${e.message}`))));
      notifyUI();
    }
  } finally {
    enrichBusy = false;
  }
}

async function startEnrich() {
  const settings = await getSettings();
  const todo = (await db.count('results', 'enrich', 'none')) + (await db.count('results', 'enrich', 'retry'));
  if (!todo) {
    const pending = await db.count('dorks', 'status', 'pending');
    const msg = pending
      ? `No search results to visit yet. Page visits open the result pages that searching saved. First search: Overview → Start, then Next for each dork (${pending} dorks waiting). Then start page visits.`
      : 'No result pages left to visit: every saved result already has a visit status (see Results).';
    await log('info', msg);
    return { error: msg };
  }
  await setSession({ enrichRunning: true });
  await chrome.alarms.create('enrich', { periodInMinutes: 0.5 });
  if (settings.proxy.enabled && settings.proxy.autoConnectWithVisits) {
    try { await connectProxy(); } catch (e) { await log('error', 'Proxy auto-connect failed: ' + e.message); }
  }
  await log('info', 'Page visits started.');
  enrichTick();
  notifyUI();
  return {};
}

async function stopEnrich() {
  const settings = await getSettings();
  await setSession({ enrichRunning: false });
  await chrome.alarms.clear('enrich');
  const ses = await getSession();
  if (settings.proxy.autoConnectWithVisits && !ses.careersRunning && !ses.applyRunning) {
    const st = await chrome.storage.local.get('proxyState');
    if (st.proxyState && st.proxyState.connected) await disconnectProxy();
  }
  notifyUI();
  return {};
}

// ---------- career pages for the companies in the results ----------
// Uses the same rules as page visits: site permission, robots.txt, the delay
// between requests to one site, pauses after 401/403/429/503, the daily limit.

async function companiesRefresh() {
  const [results, dorks, existing] = await Promise.all([db.getAll('results'), db.getAll('dorks'), db.getAll('companies')]);
  const searchDorks = new Map(dorks.filter((d) => d.forCompany).map((d) => [d.id, d.forCompany]));
  const list = buildCompanyList(results, searchDorks, existing);
  const keep = new Set(list.map((c) => c.key));
  await db.withTx(['companies'], 'readwrite', async (tx) => {
    const st = tx.objectStore('companies');
    for (const c of existing) if (!keep.has(c.key)) st.delete(c.key);
    for (const c of list) st.put(c);
  });
  const by = {};
  for (const c of list) by[c.status] = (by[c.status] || 0) + 1;
  notifyUI();
  return { companies: list.length, byStatus: by };
}

async function careerStep(c, settings) {
  const cfg = settings.enrich;
  const save = async (patch) => { Object.assign(c, patch, { checkedAt: Date.now() }); await db.put('companies', c); };
  const path = (c.pathsLeft || [])[0];
  if (!path) return save({ status: 'not_found', error: 'No career link on the homepage and none of /karriere, /careers, /jobs exists.' });
  const next = async (note) => {
    const left = c.pathsLeft.slice(1);
    return save(left.length ? { pathsLeft: left, status: 'to_check', error: note || '' } : { pathsLeft: [], status: 'not_found', error: note || 'No career page found on the website.' });
  };
  let u;
  try { u = new URL(path, c.origin); } catch { return save({ status: 'not_found', error: 'Invalid website address' }); }
  if (!(await hasOriginPermission(u.origin))) return save({ status: 'no_permission', error: 'Page visits are not allowed (click "Allow page visits").' });
  try { await ensureProxyRoute(u.href); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }
  const dom = await domainRecord(u.host);
  const robots = await loadRobots(dom, u.origin, cfg.timeoutSec);
  if (!robots) {
    dom.pausedUntil = Date.now() + 15 * 60e3;
    await db.put('domains', dom);
    return save({ nextAt: Date.now() + 15 * 60e3, error: 'robots.txt not reachable, trying later' });
  }
  if (!robotsAllows(robots, u.href)) { await db.put('domains', dom); return next('Some addresses are disallowed by robots.txt'); }
  dom.lastFetchAt = Date.now();
  dom.fetches = (dom.fetches || 0) + 1;
  await db.put('domains', dom);
  await bump('fetches');
  try { await countProxiedVisit(u.hostname); } catch (e) { await log('error', 'Proxy switch failed: ' + e.message); }
  try { await ensureProxyRoute(u.href); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }
  let resp;
  try {
    ({ resp } = await timedFetch(u.href, { timeoutSec: cfg.timeoutSec }));
  } catch (e) {
    return next(e.name === 'AbortError' ? 'Timed out' : 'Network error');
  }
  if ([401, 403, 429, 503].includes(resp.status)) {
    const ra = Number(resp.headers.get('retry-after'));
    const pause = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(24 * 3600e3, 10 * 60e3 * 2 ** (dom.blocks || 0));
    dom.blocks = (dom.blocks || 0) + 1;
    dom.pausedUntil = Date.now() + pause;
    await db.put('domains', dom);
    if (resp.status === 401 || resp.status === 403) return save({ status: 'denied', error: `HTTP ${resp.status}: the website refused access` });
    return save({ nextAt: Date.now() + pause, error: `HTTP ${resp.status}: trying later` });
  }
  const ctype = resp.headers.get('content-type') || '';
  if (!resp.ok || !/text\/html|application\/xhtml/i.test(ctype)) {
    try { await resp.body.cancel(); } catch { /* ignore */ }
    return next(resp.ok ? '' : `${path} gave HTTP ${resp.status}`);
  }
  const { text } = await readLimited(resp, Math.min(cfg.maxBytes, 3 * 1024 * 1024));
  const finalUrl = resp.url || u.href;
  if (path === '/') {
    await ensureOffscreen();
    const r = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'careerLink', html: text, url: finalUrl });
    if (r && r.ok && r.url) return save({ status: 'found', careerUrl: r.url, via: 'link on homepage', error: '', pathsLeft: [] });
    return next('');
  }
  if (looksLikeCareerPage(finalUrl, titleOf(text))) return save({ status: 'found', careerUrl: finalUrl, via: 'common address (' + path + ')', error: '', pathsLeft: [] });
  return next('');
}

let careersBusy = false;
async function careersTick() {
  if (careersBusy) return;
  careersBusy = true;
  try {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (!(await getSession()).careersRunning) break;
      const settings = await getSettings();
      if ((await counters()).fetches >= settings.enrich.dailyFetchLimit) {
        await log('warn', `Daily page-visit limit reached (${settings.enrich.dailyFetchLimit}). Career-page search stopped.`);
        await stopCareers();
        break;
      }
      const now = Date.now();
      const todo = (await db.getAll('companies', 'status', 'to_check')).filter((c) => (c.nextAt || 0) <= now);
      if (!todo.length) {
        const waiting = (await db.getAll('companies', 'status', 'to_check')).length;
        if (!waiting) {
          await log('info', 'Career-page search finished: every company website has been checked.');
          await stopCareers();
          break;
        }
        await sleep(1000);
        continue;
      }
      const batch = [];
      const hosts = new Set();
      for (const c of todo) {
        let host;
        try { host = new URL(c.origin).host; } catch { continue; }
        if (hosts.has(host)) continue;
        const dom = await domainRecord(host);
        if (dom.pausedUntil > now) continue;
        if (dom.lastFetchAt + Math.max(settings.enrich.perDomainDelaySec, crawlDelay(dom.robots)) * 1000 > now) continue;
        hosts.add(host);
        batch.push(c);
        if (batch.length >= settings.enrich.concurrency) break;
      }
      if (!batch.length) { await sleep(1000); continue; }
      await Promise.all(batch.map((c) => careerStep(c, settings).catch((e) => log('error', `Career-page check failed for ${c.company}: ${e.message}`))));
      notifyUI();
    }
  } finally {
    careersBusy = false;
  }
}

async function startCareers() {
  await companiesRefresh();
  const todo = await db.count('companies', 'status', 'to_check');
  // Companies stopped earlier for missing permission get another chance.
  for (const c of await db.getAll('companies', 'status', 'no_permission')) { c.status = 'to_check'; await db.put('companies', c); }
  if (!todo && !(await db.count('companies', 'status', 'to_check'))) {
    const msg = 'No company websites left to check. Companies seen only on job boards need a search first: click "Search for the rest".';
    await log('info', msg);
    return { error: msg };
  }
  await setSession({ careersRunning: true });
  await chrome.alarms.create('careers', { periodInMinutes: 0.5 });
  const settings = await getSettings();
  if (settings.proxy.enabled && settings.proxy.autoConnectWithVisits) {
    try { await connectProxy(); } catch (e) { await log('error', 'Proxy auto-connect failed: ' + e.message); }
  }
  await log('info', 'Career-page search started.');
  careersTick();
  notifyUI();
  return {};
}

async function stopCareers() {
  await setSession({ careersRunning: false });
  await chrome.alarms.clear('careers');
  const settings = await getSettings();
  const ses = await getSession();
  if (settings.proxy.autoConnectWithVisits && !ses.enrichRunning && !ses.applyRunning) {
    const st = await chrome.storage.local.get('proxyState');
    if (st.proxyState && st.proxyState.connected) await disconnectProxy();
  }
  notifyUI();
  return {};
}

// ---------- "Apply now" links for the job pages in the results ----------
// Same rules as page visits: site permission, robots.txt, the delay between
// requests to one site, pauses after 401/403/429/503, the daily limit.

// One polite page request. -> { ok, text, finalUrl } | { skip } | { later, note } | { denied } | { noPermission }
async function politeFetch(url, cfg) {
  let u;
  try { u = new URL(url); } catch { return { skip: 'Invalid address' }; }
  if (!/^https?:$/.test(u.protocol)) return { skip: 'Not a web page' };
  if (!(await hasOriginPermission(u.origin))) return { noPermission: true };
  try { await ensureProxyRoute(u.href); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }
  const dom = await domainRecord(u.host);
  const robots = await loadRobots(dom, u.origin, cfg.timeoutSec);
  if (!robots) {
    dom.pausedUntil = Date.now() + 15 * 60e3;
    await db.put('domains', dom);
    return { later: 15 * 60e3, note: 'robots.txt not reachable, trying later' };
  }
  if (!robotsAllows(robots, u.href)) { await db.put('domains', dom); return { skip: 'robots.txt disallows this page' }; }
  dom.lastFetchAt = Date.now();
  dom.fetches = (dom.fetches || 0) + 1;
  await db.put('domains', dom);
  await bump('fetches');
  try { await countProxiedVisit(u.hostname); } catch (e) { await log('error', 'Proxy switch failed: ' + e.message); }
  try { await ensureProxyRoute(u.href); } catch (e) { await log('error', 'Proxy route update failed: ' + e.message); }
  let resp;
  try {
    ({ resp } = await timedFetch(u.href, { timeoutSec: cfg.timeoutSec }));
  } catch (e) {
    return { skip: e.name === 'AbortError' ? 'Timed out' : 'Network error' };
  }
  if ([401, 403, 429, 503].includes(resp.status)) {
    const ra = Number(resp.headers.get('retry-after'));
    const pause = Number.isFinite(ra) && ra > 0 ? ra * 1000 : Math.min(24 * 3600e3, 10 * 60e3 * 2 ** (dom.blocks || 0));
    dom.blocks = (dom.blocks || 0) + 1;
    dom.pausedUntil = Date.now() + pause;
    await db.put('domains', dom);
    if (resp.status === 401 || resp.status === 403) return { denied: `HTTP ${resp.status}: the website refused access` };
    return { later: pause, note: `HTTP ${resp.status}: trying later` };
  }
  const ctype = resp.headers.get('content-type') || '';
  if (!resp.ok || !/text\/html|application\/xhtml/i.test(ctype)) {
    try { await resp.body.cancel(); } catch { /* ignore */ }
    return { skip: resp.ok ? 'Not an HTML page' : `HTTP ${resp.status}` };
  }
  const { text } = await readLimited(resp, Math.min(cfg.maxBytes, 3 * 1024 * 1024));
  return { ok: true, text, finalUrl: resp.url || u.href };
}

async function applyRefresh() {
  const [results, existing] = await Promise.all([db.getAll('results'), db.getAll('applies')]);
  const list = buildApplyList(results, existing);
  const known = new Set(existing.map((a) => a.key));
  const fresh = list.filter((a) => !known.has(a.key));
  await db.withTx(['applies'], 'readwrite', async (tx) => {
    const st = tx.objectStore('applies');
    for (const a of fresh) st.put(a);
  });
  notifyUI();
  return { links: list.length, added: fresh.length };
}

const applyNextUrl = (a) => (a.status === 'to_check' ? a.url : (a.queue || [])[0]);

async function applyStep(a, settings) {
  const save = async (patch) => { Object.assign(a, patch, { checkedAt: Date.now() }); await db.put('applies', a); };
  const limit = Math.max(1, Math.min(20, Number(settings.apply && settings.apply.deepPages) || 6));
  const first = a.status === 'to_check';
  const url = applyNextUrl(a);
  if (!url) return save({ status: 'manual', queue: [], error: 'No apply button found. Open the page and add the apply link yourself.' });
  const nextDeep = async (note, more = []) => {
    const visited = [...(a.visited || []), url];
    const seen = new Set([a.url, ...visited, ...(a.queue || [])]);
    let queue = (a.queue || []).slice(first ? 0 : 1);
    for (const c of more) if (!seen.has(c) && visited.length + queue.length < limit) { queue.push(c); seen.add(c); }
    if (!queue.length) {
      return save({ status: 'manual', queue: [], visited, error: (first ? 'No apply button on the page' : `No apply button on the job page or ${visited.length - 1} linked page(s)`) + (note ? ` (${note})` : '') + '. Open it and add the apply link yourself.' });
    }
    return save({ status: 'deep', queue, visited, tries: 0, error: note || '' });
  };
  const r = await politeFetch(url, settings.enrich);
  if (r.noPermission) return save({ status: 'no_permission', error: 'Page visits are not allowed (click "Allow page visits").' });
  if (r.later) {
    const tries = (a.tries || 0) + 1;
    if (tries > (settings.enrich.maxRetries || 3)) return first ? save({ status: 'failed', tries, error: r.note.replace(', trying later', '') + ' (gave up after several tries)' }) : nextDeep(r.note);
    return save({ tries, nextAt: Date.now() + Math.max(r.later, backoffMs(tries)), error: r.note });
  }
  if (r.denied) return first ? save({ status: 'denied', error: r.denied }) : nextDeep(r.denied);
  if (r.skip) return first ? save({ status: 'failed', error: r.skip }) : nextDeep(r.skip);
  await ensureOffscreen();
  const scan = await chrome.runtime.sendMessage({ target: 'offscreen', cmd: 'applyScan', html: r.text, url: r.finalUrl, limit });
  if (!scan || !scan.ok) return first ? save({ status: 'failed', error: (scan && scan.error) || 'Page could not be read' }) : nextDeep('page could not be read');
  if (scan.apply) {
    return save({
      status: 'found', applyUrl: scan.apply.url, applyType: scan.apply.type, applyText: scan.apply.text, foundOn: r.finalUrl,
      via: first ? 'on the job page' : 'deep search', queue: [], visited: [...(a.visited || []), url], error: '',
    });
  }
  return nextDeep('', scan.candidates || []);
}

let applyBusy = false;
async function applyTick() {
  if (applyBusy) return;
  applyBusy = true;
  try {
    const deadline = Date.now() + 25000;
    while (Date.now() < deadline) {
      if (!(await getSession()).applyRunning) break;
      const settings = await getSettings();
      if ((await counters()).fetches >= settings.enrich.dailyFetchLimit) {
        await log('warn', `Daily page-visit limit reached (${settings.enrich.dailyFetchLimit}). Apply-link search stopped.`);
        await stopApply();
        break;
      }
      const now = Date.now();
      const open = (await db.getAll('applies', 'status', 'to_check')).concat(await db.getAll('applies', 'status', 'deep'));
      const todo = open.filter((a) => (a.nextAt || 0) <= now);
      if (!todo.length) {
        if (!open.length) {
          await log('info', 'Apply-link search finished: every job link has been checked.');
          await stopApply();
          break;
        }
        await sleep(1000);
        continue;
      }
      todo.sort((x, y) => (x.checkedAt || 0) - (y.checkedAt || 0)); // least recently checked first: every link gets its turn
      const batch = [];
      const hosts = new Set();
      for (const a of todo) {
        let host;
        try { host = new URL(applyNextUrl(a)).host; } catch { batch.push(a); continue; }
        if (hosts.has(host)) continue;
        const dom = await domainRecord(host);
        if (dom.pausedUntil > now) continue;
        if (dom.lastFetchAt + Math.max(settings.enrich.perDomainDelaySec, crawlDelay(dom.robots)) * 1000 > now) continue;
        hosts.add(host);
        batch.push(a);
        if (batch.length >= settings.enrich.concurrency) break;
      }
      if (!batch.length) { await sleep(1000); continue; }
      await Promise.all(batch.map((a) => applyStep(a, settings).catch((e) => log('error', `Apply-link check failed for ${a.url}: ${e.message}`))));
      notifyUI();
    }
  } finally {
    applyBusy = false;
  }
}

async function startApply() {
  await applyRefresh();
  for (const a of await db.getAll('applies', 'status', 'no_permission')) { a.status = a.queue && a.queue.length ? 'deep' : 'to_check'; await db.put('applies', a); }
  const todo = (await db.count('applies', 'status', 'to_check')) + (await db.count('applies', 'status', 'deep'));
  if (!todo) {
    const msg = 'No job links left to check. Run more searches, or use "Search again" in the Manual section.';
    await log('info', msg);
    return { error: msg };
  }
  await setSession({ applyRunning: true });
  await chrome.alarms.create('apply', { periodInMinutes: 0.5 });
  const settings = await getSettings();
  if (settings.proxy.enabled && settings.proxy.autoConnectWithVisits) {
    try { await connectProxy(); } catch (e) { await log('error', 'Proxy auto-connect failed: ' + e.message); }
  }
  await log('info', `Apply-link search started (${todo} job links).`);
  applyTick();
  notifyUI();
  return {};
}

async function stopApply() {
  await setSession({ applyRunning: false });
  await chrome.alarms.clear('apply');
  const settings = await getSettings();
  const s = await getSession();
  if (settings.proxy.autoConnectWithVisits && !s.enrichRunning && !s.careersRunning) {
    const st = await chrome.storage.local.get('proxyState');
    if (st.proxyState && st.proxyState.connected) await disconnectProxy();
  }
  notifyUI();
  return {};
}

async function testExtract(url) {
  const settings = await getSettings();
  let u;
  try { u = new URL(url); } catch { return { error: 'Invalid URL' }; }
  if (!/^https?:$/.test(u.protocol)) return { error: 'Only http and https URLs' };
  if (!(await hasOriginPermission(u.origin))) return { error: 'Page visits are not allowed for this site yet (click "Allow page visits").' };
  const dom = await domainRecord(u.host);
  const robots = await loadRobots(dom, u.origin, settings.enrich.timeoutSec);
  await db.put('domains', dom);
  if (robots && !robotsAllows(robots, url)) return { error: 'robots.txt disallows this page.' };
  const { resp, ms } = await timedFetch(url, { timeoutSec: settings.enrich.timeoutSec });
  const { text, bytes } = await readLimited(resp, settings.enrich.maxBytes);
  const fields = await extractViaOffscreen(text, resp.url || url, settings.extract);
  return { status: resp.status, ms, bytes, fields };
}

// ---------- proxy (optional, off by default) ----------

let proxyCache = null;
async function loadProxyCfg() {
  const s = await getSettings();
  proxyCache = s.proxy;
  setSecrets(secretsOf(s));
  return proxyCache;
}

// ---- "Use the proxy for all page visits": the PAC lists the exact sites DorkPilot visits.
let pacHosts = new Set();
async function applyPac(cfg, entry) {
  const pac = buildPac({ ...cfg, host: entry.host, port: entry.port }, cfg.allPageVisits ? [...pacHosts] : []);
  await chrome.proxy.settings.set({ value: { mode: 'pac_script', pacScript: { data: pac, mandatory: false } }, scope: 'regular' });
}
async function visitHosts() {
  const hosts = new Set();
  const add = (u) => { try { hosts.add(new URL(u).hostname.toLowerCase()); } catch { /* skip */ } };
  for (const r of await db.scanIndex('results', 'enrich', 'none', 5000)) add(r.url);
  for (const r of await db.scanIndex('results', 'enrich', 'retry', 5000)) add(r.url);
  for (const c of await db.getAll('companies', 'status', 'to_check')) add(c.origin);
  for (const a of await db.getAll('applies', 'status', 'to_check')) add(a.url);
  for (const a of await db.getAll('applies', 'status', 'deep')) (a.queue || []).forEach(add);
  return hosts;
}
// Called before each visit: adds the site to the proxy routes when needed.
async function ensureProxyRoute(url) {
  const cfg = await loadProxyCfg();
  if (!cfg.enabled || !cfg.allPageVisits) return;
  const st = (await chrome.storage.local.get('proxyState')).proxyState || {};
  if (!st.connected) return;
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return; }
  if (isNeverProxied(host) || pacHosts.has(host)) return;
  if (!pacHosts.size) pacHosts = await visitHosts();
  pacHosts.add(host);
  await applyPac(cfg, activeProxy(cfg, st.index || 0));
}

async function connectProxy(newIndex) {
  const cfg = await loadProxyCfg();
  if (!cfg.enabled) throw new Error('The proxy module is disabled. Enable it in Proxy settings first.');
  const prev = (await chrome.storage.local.get('proxyState')).proxyState || {};
  const list = cfg.list || [];
  const index = list.length ? (((newIndex !== undefined ? newIndex : prev.index || 0) % list.length) + list.length) % list.length : 0;
  const entry = activeProxy(cfg, index);
  pacHosts = cfg.allPageVisits ? await visitHosts() : new Set();
  await applyPac(cfg, entry);
  const st = await chrome.proxy.settings.get({});
  if (st.levelOfControl !== 'controlled_by_this_extension') {
    throw new Error('Another extension or a system policy controls Chrome proxy settings (' + st.levelOfControl + ').');
  }
  const rotating = list.length > 1 && Number(cfg.rotateMinutes) > 0;
  if (rotating && newIndex === undefined) await chrome.alarms.create('proxyRotate', { periodInMinutes: Math.max(1, Number(cfg.rotateMinutes)) });
  if (!rotating) await chrome.alarms.clear('proxyRotate');
  const alarm = rotating ? await chrome.alarms.get('proxyRotate') : null;
  await chrome.storage.local.set({ proxyState: { connected: true, at: Date.now(), index, count: list.length || 1, host: entry.host, port: entry.port, nextSwitchAt: alarm ? alarm.scheduledTime : null } });
  await log('info', `Proxy connected (${list.length ? `proxy ${index + 1} of ${list.length}, ` : ''}${entry.host}:${entry.port}) for ${cfg.allPageVisits ? `all page visits (${pacHosts.size} sites so far)` : `${cfg.domains.length} allow-listed domain(s)`}. Search engines always stay direct.`);
  notifyUI();
  return { connected: true };
}

async function disconnectProxy() {
  await chrome.alarms.clear('proxyRotate');
  await chrome.proxy.settings.clear({ scope: 'regular' });
  const prev = (await chrome.storage.local.get('proxyState')).proxyState || {};
  await chrome.storage.local.set({ proxyState: { connected: false, at: Date.now(), index: prev.index || 0 } });
  await log('info', 'Proxy disconnected. Chrome proxy settings restored.');
  notifyUI();
  return { connected: false };
}

async function testProxy() {
  const out = {};
  try {
    const { resp, ms } = await timedFetch('https://api.ipify.org?format=json', { timeoutSec: 10 });
    out.directIp = (await resp.json()).ip;
    out.directMs = ms;
  } catch (e) {
    out.directError = e.message;
  }
  const st = await chrome.storage.local.get('proxyState');
  const wasConnected = !!(st.proxyState && st.proxyState.connected);
  try {
    if (!wasConnected) await connectProxy();
    out.step = 'request through the proxy';
    const { resp, ms } = await timedFetch('https://ipinfo.io/json', { timeoutSec: 15 });
    const info = await resp.json();
    Object.assign(out, { proxyIp: info.ip, country: info.country, region: info.region, city: info.city, org: info.org, latencyMs: ms });
    out.ok = !!info.ip && info.ip !== out.directIp;
    if (!out.ok) out.note = 'The proxy IP equals your own IP: traffic is not going through the proxy.';
  } catch (e) {
    out.ok = false;
    out.error = (e.name === 'AbortError' ? 'No answer from the proxy within 15 s (check host, port, username and password)' : e.message) + (out.step ? ' [during ' + out.step + ']' : '');
  } finally {
    if (!wasConnected) {
      try { await disconnectProxy(); } catch { /* ignore */ }
    }
  }
  await chrome.storage.local.set({ proxyTest: { ...out, at: Date.now() } });
  await log(out.ok ? 'info' : 'warn', out.ok ? `Proxy test passed: ${out.proxyIp} (${out.country || '?'}), ${out.latencyMs} ms.` : `Proxy test failed: ${out.error || out.note}`);
  notifyUI();
  return out;
}

async function rotateProxy() {
  const st = (await chrome.storage.local.get('proxyState')).proxyState || {};
  if (!st.connected) return chrome.alarms.clear('proxyRotate');
  const r = await connectProxy((st.index || 0) + 1);
  return r;
}

const authTries = new Map();
chrome.webRequest.onAuthRequired.addListener((details, callback) => {
  (async () => {
    const cfg = proxyCache || (await loadProxyCfg());
    if (!details.isProxy || !cfg.enabled) return callback({});
    const ch = details.challenger || {};
    const entries = [...(cfg.list || []), { host: cfg.host, port: cfg.port, username: cfg.username, password: cfg.password }];
    const entry = entries.find((e) => String(e.host).toLowerCase() === String(ch.host || '').toLowerCase() && String(e.port) === String(ch.port));
    if (!entry || !entry.username) return callback({});
    const n = (authTries.get(details.requestId) || 0) + 1;
    authTries.set(details.requestId, n);
    if (authTries.size > 500) authTries.clear();
    if (n > 1) {
      await log('error', 'The proxy rejected the username or password.');
      return callback({ cancel: true });
    }
    callback({ authCredentials: { username: entry.username, password: entry.password } });
  })();
}, { urls: ['<all_urls>'] }, ['asyncBlocking']);

// ---------- "New jobs" server ----------

// One request to your own job server. The token goes only to the address in Settings.
async function serverCall({ method = 'GET', path, body }) {
  const { server } = await getSettings();
  const { origin, error } = checkServerUrl(server.url);
  if (error) throw new Error(error);
  if (!server.token) throw new Error('The server token is missing.');
  if (!/^\/[a-z/]+(\?[a-z0-9=&]*)?$/i.test(path || '')) throw new Error('Invalid server request');
  if (!(await chrome.permissions.contains({ origins: [permissionFor(origin)] }))) throw new Error('Click "Save and connect" once to allow the job server.');
  let resp;
  try {
    resp = await fetch(origin + path, {
      method, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15000),
      headers: { Authorization: 'Bearer ' + server.token, ...(body ? { 'Content-Type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new Error('The job server does not answer. Is it switched on, and is Tailscale connected on this computer?');
  }
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401) throw new Error('The job server refused the token.');
  if (!resp.ok) throw new Error(`Job server: ${data.error || 'HTTP ' + resp.status}`);
  return data;
}

// ---------- filling application forms ----------

// Tabs opened with "Open and fill": { tabId: application id (0 = details only, no files) }
const fillTabs = async () => (await chrome.storage.session.get('fillTabs')).fillTabs || {};
const setFillTab = (tabId, id) => serial(async () => {
  const tabs = await fillTabs();
  if (id === null) delete tabs[tabId]; else tabs[tabId] = id;
  await chrome.storage.session.set({ fillTabs: tabs });
});

async function fillOpen({ id, url }) {
  if (!Number.isInteger(id) || !mayFill(url)) throw new Error('This application has no form address.');
  const tab = await chrome.tabs.create({ url: 'about:blank' }); // known before its page can finish loading
  await setFillTab(tab.id, id);
  await chrome.tabs.update(tab.id, { url });
  return { tabId: tab.id };
}

// Without access to a site this fails, until you click the DorkPilot icon there.
async function fillTab(tabId) {
  try {
    await chrome.scripting.executeScript({ target: { tabId, allFrames: true }, func: fillPage });
    await chrome.action.setBadgeText({ tabId, text: '' });
  } catch {
    await chrome.action.setBadgeText({ tabId, text: 'FILL' }).catch(() => {});
    await chrome.action.setTitle({ tabId, title: 'Fill this form with your information' }).catch(() => {});
  }
}

// Asked by fillPage. Only the values for the fields it found leave this worker.
async function fillPlan({ fields, lang }, sender) {
  const id = (await fillTabs())[sender.tab.id];
  if (id === undefined || !mayFill(sender.url) || !Array.isArray(fields)) throw new Error('This tab was not opened for filling.');
  const me = await serverCall({ path: '/me' });
  const app = id ? (await serverCall({ path: '/applications' })).applications.find((a) => a.id === id) : null;
  if (app && Array.isArray(app.answers)) me.extra = [...app.answers, ...me.extra]; // written for this company only
  const plan = planFill(fields.slice(0, 300), me, { lang: /^de/i.test(lang || '') ? 'de' : 'en', files: !!(app && app.lang), message: (app && app.message) || '', why: (app && app.why) || [], whyLang: (app && app.lang) || '', heard: app && app.source === 'arbeitnow' ? 'Arbeitnow' : app ? 'Company career page' : '' });
  for (const p of plan) if (p.files) p.files = await Promise.all(p.files.map(async (name) => ({ name: name === 'enrolment' ? 'Immatrikulationsbescheinigung.pdf' : name === 'transcript' ? 'Notenspiegel.pdf' : decodeURIComponent(app[name + '_url'].split('/').pop()), pdf: (await serverCall({ path: `/applications/file?id=${id}&name=${name}` })).pdf })));
  return { plan };
}

// Your last job and your studies, for forms with an "Add" button. Only asked for when such a block is there.
async function fillHistory({ lang }, sender) {
  if ((await fillTabs())[sender.tab.id] === undefined || !mayFill(sender.url)) throw new Error('This tab was not opened for filling.');
  const { history } = await serverCall({ path: '/me' });
  return (history || {})[/^de/i.test(lang || '') ? 'de' : 'en'] || {};
}

// You chose an option by hand: kept as your answer to this question, unless your information already says the same.
async function fillLearn({ field, answer, lang }, sender) {
  if ((await fillTabs())[sender.tab.id] === undefined || !mayFill(sender.url) || !field || typeof answer !== 'string' || !answer.trim()) return;
  const question = String(field.label).slice(0, 300);
  const typed = ['text', 'combo', 'number'].includes(field.kind);
  // Typed: never secrets or numbers of documents, nor answers written for one company.
  if (typed ? answer.length > 300 || question.length < 8 || /passwor|captcha|\bcode\b|\biban\b|konto|bank|steuer|\btax\b|sozialvers|social sec|passport|reisepass|ausweis|why|warum|motivation/i.test(question) : !Array.isArray(field.options) || !field.options.includes(answer)) return;
  const me = await serverCall({ path: '/me' });
  const known = planFill([field], me, { lang: /^de/i.test(lang || '') ? 'de' : 'en' })[0];
  if (known && (typed || field.options[known.option] === answer)) return;
  const extra = [...me.extra.filter((x) => x.question !== question), { question, answer }];
  if (extra.length <= 100) await serverCall({ method: 'POST', path: '/me', body: { values: me.values, extra } });
}

// The icon or shortcut on a page: also gives access to that page for this visit.
async function fillHere(tab, evenIfUnknown) {
  const known = (await fillTabs())[tab.id] !== undefined;
  if (!known && !evenIfUnknown) return openDashboard();
  if (!known) await setFillTab(tab.id, 0);
  return fillTab(tab.id);
}

chrome.tabs.onCreated.addListener(async (tab) => { // "Apply" often opens a new tab
  const id = tab.openerTabId && (await fillTabs())[tab.openerTabId];
  if (id) await setFillTab(tab.id, id);
});

// ---------- schedule & retention ----------

async function setupSchedule() {
  const settings = await getSettings();
  await chrome.alarms.clear('schedule');
  const m = /^(\d{1,2}):(\d{2})$/.exec(settings.scheduleTime || '');
  if (!m) return;
  const next = new Date();
  next.setHours(Number(m[1]), Number(m[2]), 0, 0);
  if (next.getTime() <= Date.now()) next.setDate(next.getDate() + 1);
  await chrome.alarms.create('schedule', { when: next.getTime() });
}

async function prune() {
  const s = await getSettings();
  const day = 24 * 3600e3;
  const logs = await db.deleteBelow('logs', 'ts', Date.now() - s.retentionDays.logs * day);
  const att = await db.deleteBelow('attempts', 'ts', Date.now() - s.retentionDays.attempts * day);
  if (logs || att) await log('info', `Retention cleanup removed ${logs} log entries and ${att} history entries.`);
}

// ---------- event wiring ----------

// server/install-here.sh leaves the address and token of the server on this computer in server.local.json (never in git or the zip).
async function connectLocalServer() {
  if ((await getSettings()).server.token) return; // your own choice stays
  const found = await fetch(chrome.runtime.getURL('server.local.json')).then((r) => r.json()).catch(() => null);
  if (!found || !found.token || new URL(checkServerUrl(found.url).origin || 'http://x').hostname !== '127.0.0.1') return;
  setSecrets(secretsOf(await saveSettings({ server: { url: found.url, token: found.token } })));
  await log('info', 'Connected to the job server on this computer.');
}

chrome.runtime.onInstalled.addListener(async () => {
  const o = await chrome.storage.local.get('settings');
  if (!o.settings) await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
  await connectLocalServer();
  await chrome.alarms.create('prune', { periodInMinutes: 24 * 60 });
  await setupSchedule();
  await log('info', 'DorkPilot installed or updated.');
});

chrome.runtime.onStartup.addListener(async () => {
  const s = await getSession();
  await setSession({ running: false, tabId: null });
  if (s.running) await log('info', 'Chrome restarted. The queue is saved; press Start or Next to continue where you stopped.');
  if (s.enrichRunning) enrichTick();
  if (s.careersRunning) careersTick();
  if (s.applyRunning) applyTick();
  await setupSchedule();
});

chrome.action.onClicked.addListener((tab) => fillHere(tab, false).catch((e) => log('error', e.message)));

chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.status === 'complete') fillTabs().then((t) => { if (t[tabId] !== undefined && (!tab.url || isFormHost(tab.url))) return fillTab(tabId); }).catch(() => {});
  if (info.status === 'complete') serial(() => captureTab(tabId, tab)).catch((e) => log('error', 'Capture error: ' + e.message));
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  if ((await fillTabs())[tabId] !== undefined) await setFillTab(tabId, null);
  const s = await getSession();
  if (tabId === s.tabId) {
    await setSession({ tabId: null, running: false });
    await log('info', 'The search tab was closed. Session paused; progress is saved.');
    notifyUI();
  }
});

chrome.commands.onCommand.addListener((command, tab) => {
  if (command === 'fill-form' && tab) fillHere(tab, true).catch((e) => log('error', e.message));
  if (command === 'next-dork') serial(cmdNext).catch((e) => log('error', e.message));
});

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name === 'enrich') enrichTick();
  if (alarm.name === 'careers') careersTick();
  if (alarm.name === 'apply') applyTick();
  if (alarm.name === 'prune') prune();
  if (alarm.name === 'proxyRotate') serial(rotateProxy).catch((e) => log('error', 'Proxy switch failed: ' + e.message));
  if (alarm.name === 'schedule') {
    const settings = await getSettings();
    await log('info', 'Scheduled session time reached.');
    await openDashboard('?scheduled=1');
    if (settings.scheduleAutoEnrich) await startEnrich();
    await setupSchedule();
  }
});

const PAGE_COMMANDS = new Set(['next', 'skip', 'pause', 'fillPlan', 'fillLearn', 'pageLearn', 'fillHistory', 'fillOpenQuestions', 'fillAsk']);
const HANDLERS = {
  start: () => serial(cmdStart),
  next: () => serial(cmdNext),
  skip: () => serial(cmdSkip),
  pause: () => serial(cmdPause),
  stop: () => serial(cmdStop),
  retryFailed: () => serial(cmdRetryFailed),
  enrichStart: () => startEnrich(),
  enrichStop: () => stopEnrich(),
  enrichTick: () => enrichTick().then(() => ({})),
  companiesRefresh: () => companiesRefresh(),
  careersStart: () => startCareers(),
  careersStop: () => stopCareers(),
  careersTick: () => careersTick().then(() => ({})),
  applyRefresh: () => applyRefresh(),
  applyStart: () => startApply(),
  applyStop: () => stopApply(),
  applyTick: () => applyTick().then(() => ({})),
  testExtract: (m) => testExtract(m.url),
  server: (m) => serverCall(m),
  fillOpen: (m) => fillOpen(m),
  fillPlan: (m, sender) => fillPlan(m, sender),
  fillLearn: (m, sender) => serial(() => fillLearn(m, sender)),
  fillOpenQuestions: async (m, sender) => { const id = (await fillTabs())[sender.tab.id]; if (id === undefined || !mayFill(sender.url) || !Array.isArray(m.questions)) return {}; return serverCall({ method: 'POST', path: '/questions', body: { id, host: new URL(sender.url).hostname, questions: m.questions, done: m.done } }); },
  // New questions go to Claude on this computer (server/ask.py). Answers at once; the page asks again while it is waiting.
  fillAsk: async (m, sender) => { const id = (await fillTabs())[sender.tab.id]; if (id === undefined || !mayFill(sender.url) || !Array.isArray(m.questions)) return {}; return serverCall({ method: 'POST', path: '/ask', body: { id, host: new URL(sender.url).hostname, lang: String(m.lang || ''), questions: m.questions.slice(0, 15) } }); },
  fillHistory: (m, sender) => fillHistory(m, sender),
  pageLearn: async (m, sender) => { if (!mayFill(sender.url) || !m.page || !Array.isArray(m.page.items)) throw new Error('This page cannot be read.'); return serverCall({ method: 'POST', path: '/learn', body: m.page }); },
  proxyConnect: () => connectProxy(),
  proxyDisconnect: () => disconnectProxy(),
  ping: async () => ({ pong: true }),
  proxyTest: () => testProxy(),
  proxyNext: () => serial(async () => {
    const st = (await chrome.storage.local.get('proxyState')).proxyState || {};
    if (!st.connected) throw new Error('Connect the proxy first.');
    return connectProxy((st.index || 0) + 1);
  }),
  settingsChanged: async () => { await loadProxyCfg(); await setupSchedule(); return {}; },
  openDashboard: () => openDashboard().then(() => ({})),
};

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target === 'offscreen' || !msg.cmd) return false;
  const ownPage = typeof sender.url === 'string' && sender.url.startsWith(chrome.runtime.getURL(''));
  const fromExtension = sender.id === chrome.runtime.id && ownPage;
  const fromOverlay = sender.id === chrome.runtime.id && !ownPage && !!sender.tab && PAGE_COMMANDS.has(msg.cmd);
  const handler = HANDLERS[msg.cmd];
  if (!handler || !(fromExtension || fromOverlay)) return false;
  Promise.resolve()
    .then(() => handler(msg, sender))
    .then((r) => sendResponse(r || {}))
    .catch(async (e) => {
      await log('error', `${msg.cmd} failed: ${e.message}`);
      sendResponse({ error: e.message });
    });
  return true;
});

loadProxyCfg().catch(() => {});
