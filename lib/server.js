// "New jobs" server (server/ in this repository): pure helpers, no network.

// Checks the address you typed. The token is sent with every request, so plain
// http is accepted only for this computer, a private network or Tailscale.
// -> { origin } | { error }
export function checkServerUrl(value) {
  let u;
  try { u = new URL(String(value || '').trim()); } catch { return { error: 'Enter the server address, e.g. http://100.x.y.z:8765' }; }
  if (u.protocol === 'https:') return { origin: u.origin };
  if (u.protocol !== 'http:') return { error: 'The server address must start with http:// or https://' };
  const h = u.hostname;
  const p = /^\d+\.\d+\.\d+\.\d+$/.test(h) ? h.split('.').map(Number) : null;
  const isPrivate = p && (p[0] === 127 || p[0] === 10 || (p[0] === 192 && p[1] === 168) || (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 100 && p[1] >= 64 && p[1] <= 127));
  if (isPrivate || h === 'localhost' || h.endsWith('.ts.net')) return { origin: u.origin };
  return { error: 'Plain http is allowed only for a private or Tailscale address. Use https for this one.' };
}

// Match pattern for chrome.permissions (patterns have no port).
export const permissionFor = (origin) => { const u = new URL(origin); return `${u.protocol}//${u.hostname}/*`; };

// Companies whose career page is on a system with a public job feed.
const FEED_HOSTS = [
  ['personio', /\.jobs\.personio\.(de|com)$/, (u) => u.hostname.split('.')[0]],
  ['greenhouse', /^(boards|job-boards)(\.eu)?\.greenhouse\.io$/, (u) => u.pathname.split('/')[1]],
  ['lever', /^jobs\.lever\.co$/, (u) => u.pathname.split('/')[1]],
  ['ashby', /^jobs\.ashbyhq\.com$/, (u) => u.pathname.split('/')[1]],
  ['smartrecruiters', /^(jobs|careers)\.smartrecruiters\.com$/, (u) => u.pathname.split('/')[1]],
  ['recruitee', /\.recruitee\.com$/, (u) => u.hostname.split('.')[0]],
];
export function feedsFromCompanies(companies) {
  const out = new Map();
  for (const c of companies || []) {
    let u;
    try { u = new URL(c.careerUrl); } catch { continue; }
    for (const [system, host, pick] of FEED_HOSTS) {
      if (!host.test(u.hostname)) continue;
      let slug = '';
      try { slug = decodeURIComponent(pick(u) || ''); } catch { /* broken address */ }
      if (/^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/.test(slug)) out.set(`${system}:${slug}`, { system, slug, company: c.company || slug });
    }
  }
  return [...out.values()];
}

export function age(ms, now = Date.now()) {
  if (!ms) return '';
  const min = Math.max(0, Math.round((now - ms) / 60000));
  if (min < 60) return `${min} min ago`;
  if (min < 48 * 60) return `${Math.round(min / 60)} h ago`;
  return `${Math.round(min / 1440)} days ago`;
}

// The filters above the table. f: { type, category, source, status, verdict, text }
export function filterJobs(jobs, f = {}) {
  const q = String(f.text || '').trim().toLowerCase();
  return (jobs || []).filter((j) =>
    (!f.type || j.type === f.type) && (!f.category || j.category === f.category) && (!f.source || j.source === f.source) &&
    (!f.verdict || j.verdict === f.verdict) && (f.status ? j.status === f.status : j.status !== 'hidden') &&
    (!q || [j.title, j.company, j.location, j.description].join(' ').toLowerCase().includes(q)));
}

// A job from a career system as a record of the Apply links page. Jobs from a
// job portal have no direct apply link and are left out (null).
export function toApplyRecord(j, now = Date.now()) {
  if (!/^https:\/\//.test(j.apply_url || '') || !/^https:\/\//.test(j.url || '')) return null;
  let domain = '';
  try { domain = new URL(j.url).hostname; } catch { return null; }
  return {
    key: j.url, url: j.url, title: j.title || '', company: j.company || '', domain, source: 'career_system', status: 'found', queue: [], visited: [],
    applyUrl: j.apply_url, applyType: 'career_system', applyText: '', foundOn: j.url, via: 'New jobs', error: '', addedAt: now,
  };
}
