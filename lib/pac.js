// Builds the proxy auto-config (PAC) script. Only domains on the user's
// allow-list go through the proxy; search engines are always DIRECT, so the
// proxy can never be used for searches.

export const NEVER_PROXY = [
  'google.com', 'google.de', 'bing.com', 'duckduckgo.com', 'brave.com',
  'search.brave.com', 'gstatic.com', 'googleapis.com', 'api.ipify.org',
];
export const TEST_HOST = 'ipinfo.io';

const HOST_RE = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/i;

export function cleanDomain(d) {
  return String(d).trim().toLowerCase().replace(/^\*\./, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
}

export function validateProxyConfig(cfg) {
  const errors = [];
  if (!cfg || !HOST_RE.test(String(cfg.host || ''))) errors.push('Proxy host is missing or invalid.');
  const port = Number(cfg && cfg.port);
  if (!Number.isInteger(port) || port < 1 || port > 65535) errors.push('Proxy port must be 1-65535.');
  const domains = (cfg && cfg.domains) || [];
  for (const d of domains) if (!HOST_RE.test(cleanDomain(d))) errors.push(`Invalid domain in allow-list: ${d}`);
  return errors;
}

export function isNeverProxied(domain) {
  const d = cleanDomain(domain);
  return NEVER_PROXY.some((n) => d === n || d.endsWith('.' + n)) || /(^|\.)google\.[a-z.]+$/.test(d);
}

// visitHosts: exact host names of the sites DorkPilot visits ("Use the proxy
// for all page visits"). Only those hosts use the proxy, never their
// subdomains, never search engines, never your other browsing.
export function buildPac(cfg, visitHosts = []) {
  const errors = validateProxyConfig(cfg);
  if (errors.length) throw new Error(errors.join(' '));
  const domains = [...new Set((cfg.domains || []).map(cleanDomain).filter((d) => d && !isNeverProxied(d)))];
  const exact = {};
  for (const h of visitHosts) { const d = cleanDomain(h).replace(/:\d+$/, ''); if (d && HOST_RE.test(d) && !isNeverProxied(d)) exact[d] = 1; }
  domains.push(TEST_HOST);
  const target = `PROXY ${cfg.host.toLowerCase()}:${Number(cfg.port)}`;
  return [
    'function FindProxyForURL(url, host) {',
    '  host = host.toLowerCase();',
    `  var never = ${JSON.stringify(NEVER_PROXY)};`,
    '  for (var i = 0; i < never.length; i++) {',
    '    if (host === never[i] || dnsDomainIs(host, "." + never[i])) return "DIRECT";',
    '  }',
    '  if (shExpMatch(host, "google.*") || shExpMatch(host, "*.google.*")) return "DIRECT";',
    `  var exact = ${JSON.stringify(exact)};`,
    `  if (exact.hasOwnProperty(host)) return ${JSON.stringify(target)};`,
    `  var list = ${JSON.stringify(domains)};`,
    '  for (var j = 0; j < list.length; j++) {',
    `    if (host === list[j] || dnsDomainIs(host, "." + list[j])) return ${JSON.stringify(target)};`,
    '  }',
    '  return "DIRECT";',
    '}',
  ].join('\n');
}

// Parses a proxy list as Webshare downloads it: one proxy per line,
// "host:port" or "host:port:username:password". Lines without credentials
// use the default username/password. Returns { list, errors }.
export function parseProxyList(text, defaults = {}) {
  const list = []; const errors = [];
  String(text || '').split(/\r\n|\n|\r/).forEach((raw, i) => {
    const line = raw.trim();
    if (!line || line.startsWith('#')) return;
    const parts = line.split(':');
    if (parts.length !== 2 && parts.length < 4) { errors.push(`Line ${i + 1}: use host:port or host:port:username:password`); return; }
    const [host, port, username, ...rest] = parts;
    const e = { host: host.trim(), port: Number(port), username: parts.length >= 4 ? username : (defaults.username || ''), password: parts.length >= 4 ? rest.join(':') : (defaults.password || '') };
    const bad = validateProxyConfig({ host: e.host, port: e.port, domains: [] });
    if (bad.length) { errors.push(`Line ${i + 1}: ${bad.join(' ')}`); return; }
    list.push(e);
  });
  return { list, errors };
}

// The proxy in use: entry `index` of the list (wrapping), or the single host/port.
export function activeProxy(cfg, index = 0) {
  const list = (cfg && cfg.list) || [];
  if (list.length) return list[((index % list.length) + list.length) % list.length];
  return { host: cfg.host, port: Number(cfg.port), username: cfg.username, password: cfg.password };
}
