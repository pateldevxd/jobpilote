// URL helpers: unwrap search-engine redirect links, normalise for duplicate
// detection, and get the domain.

const TRACKING = /^(utm_.*|gclid|fbclid|msclkid|mc_cid|mc_eid|_hsenc|_hsmi|yclid|ref_src|srsltid|msockid)$/i;

export function isHttpUrl(value) {
  try {
    const u = new URL(value);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

function decodeBase64Url(s) {
  const b64 = s.replace(/-/g, '+').replace(/_/g, '/');
  const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
  const bin = atob(padded);
  const bytes = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  return new TextDecoder().decode(bytes);
}

// Returns the real target of Google / Bing / DuckDuckGo redirect links.
export function unwrapRedirect(href) {
  let u;
  try { u = new URL(href); } catch { return href; }
  const host = u.hostname.toLowerCase();
  if (/(^|\.)google\.[a-z.]+$/.test(host) && u.pathname === '/url') {
    return u.searchParams.get('q') || u.searchParams.get('url') || href;
  }
  if (host.endsWith('bing.com') && u.pathname.startsWith('/ck/')) {
    const p = u.searchParams.get('u');
    if (p && p.startsWith('a1')) {
      try {
        const real = decodeBase64Url(p.slice(2));
        if (isHttpUrl(real)) return real;
      } catch { /* keep original */ }
    }
  }
  if (host.endsWith('duckduckgo.com') && u.pathname.startsWith('/l/')) {
    const real = u.searchParams.get('uddg');
    if (real && isHttpUrl(real)) return real;
  }
  return href;
}

export function normalizeUrl(input) {
  let u;
  try { u = new URL(input); } catch { return null; }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
  u.hash = '';
  u.username = '';
  u.password = '';
  const params = [...u.searchParams]
    .filter(([k]) => !TRACKING.test(k))
    .sort(([a, av], [b, bv]) => (a < b ? -1 : a > b ? 1 : av < bv ? -1 : av > bv ? 1 : 0));
  u.search = '';
  for (const [k, v] of params) u.searchParams.append(k, v);
  if (u.pathname.length > 1 && u.pathname.endsWith('/')) u.pathname = u.pathname.replace(/\/+$/, '') || '/';
  return u.toString();
}

export function domainOf(url) {
  try {
    return new URL(url).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return '';
  }
}
