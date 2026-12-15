// Minimal robots.txt parser and matcher (RFC 9309 rules: most specific
// user-agent group, longest matching path wins, Allow wins ties).

export const USER_AGENT_TOKEN = 'dorkpilot';

export function parseRobots(text) {
  const groups = [];
  let current = null;
  let lastWasAgent = false;
  for (const rawLine of String(text).split(/\r\n|\n|\r/)) {
    const line = rawLine.replace(/#.*/, '').trim();
    if (!line) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const value = line.slice(idx + 1).trim();
    if (key === 'user-agent') {
      if (!current || !lastWasAgent) {
        current = { agents: [], rules: [], crawlDelay: null };
        groups.push(current);
      }
      current.agents.push(value.toLowerCase());
      lastWasAgent = true;
      continue;
    }
    lastWasAgent = false;
    if (!current) continue;
    if (key === 'allow' || key === 'disallow') {
      if (value === '' && key === 'disallow') continue; // "Disallow:" = allow all
      current.rules.push({ allow: key === 'allow', path: value });
    } else if (key === 'crawl-delay') {
      const n = parseFloat(value);
      if (Number.isFinite(n) && n >= 0) current.crawlDelay = n;
    }
  }
  return { groups };
}

function groupsFor(robots, agent) {
  const a = agent.toLowerCase();
  const specific = robots.groups.filter((g) => g.agents.some((x) => x !== '*' && a.startsWith(x)));
  if (specific.length) return specific;
  return robots.groups.filter((g) => g.agents.includes('*'));
}

function patternToRegex(path) {
  const anchored = path.endsWith('$');
  const body = (anchored ? path.slice(0, -1) : path)
    .split('*')
    .map((p) => p.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp('^' + body + (anchored ? '$' : ''));
}

export function robotsAllows(robots, url, agent = USER_AGENT_TOKEN) {
  if (!robots || !robots.groups) return true;
  let u;
  try { u = new URL(url); } catch { return false; }
  const target = u.pathname + u.search;
  if (u.pathname === '/robots.txt') return true;
  let best = null;
  for (const g of groupsFor(robots, agent)) {
    for (const r of g.rules) {
      if (!patternToRegex(r.path).test(target)) continue;
      const len = r.path.length;
      if (!best || len > best.len || (len === best.len && r.allow)) best = { len, allow: r.allow };
    }
  }
  return best ? best.allow : true;
}

export function crawlDelay(robots, agent = USER_AGENT_TOKEN) {
  if (!robots || !robots.groups) return 0;
  const delays = groupsFor(robots, agent).map((g) => g.crawlDelay).filter((d) => d != null);
  return delays.length ? Math.max(...delays) : 0;
}
