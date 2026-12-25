// Settings live in chrome.storage.local (never synced to the cloud).

export const DEFAULT_SETTINGS = {
  engine: 'bing',              // bing | duckduckgo | google | brave | custom (Google/Brave: no full URLs)
  googleDomain: 'google.com',  // google.com | google.de
  language: '',                // optional hl= value, e.g. "de" or "en"
  region: 'de',                // de | at | ch | '' (no region): asks each engine for results from that country
  customEngine: {
    urlTemplate: '',           // e.g. https://example.com/search?q={query}&page={page}
    resultSelector: '',
    linkSelector: 'a',
    titleSelector: '',
    snippetSelector: '',
    paging: true,
  },
  maxPagesPerDork: 1,
  minIntervalSec: 8,
  dailySearchLimit: 300,
  unsupportedPolicy: 'flag',   // flag = run and mark | hold = do not run until released
  scheduleTime: '',            // "HH:MM" opens the dashboard and can start page visits
  scheduleAutoEnrich: false,
  enrich: {
    concurrency: 2,
    perDomainDelaySec: 10,
    timeoutSec: 15,
    maxRetries: 3,
    maxBytes: 2 * 1024 * 1024,
    dailyFetchLimit: 2000,
  },
  apply: {
    deepPages: 6,              // "Manual" deep search: at most this many extra pages per job link
  },
  extract: {
    fields: { title: true, description: true, keywords: true, h1: true, canonical: true, language: true, links: false, jsonldTypes: true },
    maxLinks: 50,
    keywords: [],              // words to look for in the page text
    jobPreset: false,
    customRules: [],           // {name, urlPattern, selector, attribute, all, regex}
  },
  proxy: {
    enabled: false,
    host: '',
    port: '',
    username: '',
    password: '',
    domains: [],
    autoConnectWithVisits: false,
    allPageVisits: false,      // true = every site DorkPilot visits (job pages, company websites) uses the proxy
    list: [],                  // optional: several proxies {host, port, username, password}
    rotateMinutes: 0,
    rotateAfterVisits: 0,      // 0 = off; N = switch to the next proxy after every N page visits through the proxy          // 0 = keep one proxy; N = switch to the next proxy in the list every N minutes
  },
  server: { url: '', token: '' }, // "New jobs" server (server/), e.g. http://100.x.y.z:8765
  retentionDays: { logs: 30, attempts: 365 },
};

function merge(base, over) {
  if (Array.isArray(base) || typeof base !== 'object' || base === null) return over === undefined ? base : over;
  const out = { ...base };
  for (const k of Object.keys(over || {})) out[k] = k in base ? merge(base[k], over[k]) : over[k];
  return out;
}

export async function getSettings() {
  const o = await chrome.storage.local.get('settings');
  return merge(DEFAULT_SETTINGS, o.settings || {});
}

export async function saveSettings(patch) {
  const current = await getSettings();
  const next = merge(current, patch);
  await chrome.storage.local.set({ settings: next });
  return next;
}

// Everything that must never appear in logs, exports or diagnostics.
export function secretsOf(s) {
  return [s.proxy.password, s.proxy.username, ...(s.proxy.list || []).flatMap((e) => [e.password, e.username]), s.server.token];
}

// Copy of the settings that is safe to export (no credentials).
export function publicSettings(s) {
  const copy = JSON.parse(JSON.stringify(s));
  copy.proxy = { enabled: s.proxy.enabled, host: s.proxy.host ? '(set)' : '', domains: s.proxy.domains };
  copy.server = { url: s.server.url ? '(set)' : '' };
  return copy;
}
