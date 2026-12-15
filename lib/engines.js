// Search engines opened in a normal Chrome tab. The query text is sent
// exactly as imported (only URL-encoded).

const enc = encodeURIComponent;

// Country codes each engine understands; '' = engine default.
export const REGIONS = { de: 'Germany', at: 'Austria', ch: 'Switzerland', '': 'No region (engine default)' };
const MARKET = { de: 'de-DE', at: 'de-AT', ch: 'de-CH' };
const regionOf = (s) => (MARKET[s && s.region] ? s.region : '');

const BUILTIN = {
  google: {
    label: 'Google (no full URLs)',
    paging: true,
    build: (q, page, s) => {
      const domain = s.googleDomain === 'google.de' ? 'google.de' : 'google.com';
      let url = `https://www.${domain}/search?q=${enc(q)}`;
      if (page > 0) url += `&start=${page * 10}`;
      if (s.language) url += `&hl=${enc(s.language)}`;
      if (regionOf(s)) url += `&gl=${regionOf(s)}`;
      return url;
    },
    isResults: (u) => /^www\.google\.(com|de)$/.test(u.hostname) && (u.pathname === '/search' || u.pathname.startsWith('/sorry')),
    queryOf: (u) => u.searchParams.get('q'),
  },
  bing: {
    label: 'Bing (full URLs, recommended)',
    paging: true,
    build: (q, page, s) => `https://www.bing.com/search?q=${enc(q)}${page > 0 ? `&first=${page * 10 + 1}` : ''}${regionOf(s) ? `&cc=${regionOf(s)}&mkt=${MARKET[regionOf(s)]}` : ''}`,
    isResults: (u) => u.hostname === 'www.bing.com' && u.pathname === '/search',
    queryOf: (u) => u.searchParams.get('q'),
  },
  duckduckgo: {
    label: 'DuckDuckGo (full URLs, first page only)',
    paging: false, // results load by scrolling; only the first page is captured
    build: (q, page, s) => `https://duckduckgo.com/?q=${enc(q)}&ia=web${regionOf(s) ? `&kl=${regionOf(s)}-de` : ''}`,
    isResults: (u) => u.hostname === 'duckduckgo.com' && u.searchParams.has('q'),
    queryOf: (u) => u.searchParams.get('q'),
  },
  brave: {
    label: 'Brave Search (no full URLs)',
    paging: true,
    build: (q, page, s) => `https://search.brave.com/search?q=${enc(q)}&source=web${page > 0 ? `&offset=${page}` : ''}${regionOf(s) ? `&country=${regionOf(s)}` : ''}`,
    isResults: (u) => u.hostname === 'search.brave.com' && u.pathname === '/search',
    queryOf: (u) => u.searchParams.get('q'),
  },
};

export const ENGINE_IDS = [...Object.keys(BUILTIN), 'custom'];

export function engineLabel(id) {
  return id === 'custom' ? 'Custom search site' : (BUILTIN[id] ? BUILTIN[id].label : id);
}

function customEngine(c) {
  const template = (c && c.urlTemplate) || '';
  let tplUrl = null;
  try { tplUrl = new URL(template.replace(/\{[a-z]+\}/g, 'x')); } catch { /* invalid */ }
  return {
    id: 'custom',
    label: 'Custom search site',
    paging: !!(c && c.paging) && /\{(page|start|offset)\}/.test(template),
    valid: !!tplUrl && /^https?:$/.test(tplUrl.protocol) && template.includes('{query}'),
    origin: tplUrl ? tplUrl.origin : null,
    build: (q, page) => template
      .replace(/\{query\}/g, enc(q))
      .replace(/\{page\}/g, String(page + 1))
      .replace(/\{start\}/g, String(page * 10))
      .replace(/\{offset\}/g, String(page)),
    isResults: (u) => !!tplUrl && u.origin === tplUrl.origin && u.pathname === tplUrl.pathname,
    queryOf: (u) => {
      if (!tplUrl) return null;
      for (const [k, v] of new URL(template.replace(/\{query\}/g, '__Q__').replace(/\{[a-z]+\}/g, '0')).searchParams) {
        if (v === '__Q__') return u.searchParams.get(k);
      }
      return null; // query is not in a parameter; cannot verify
    },
  };
}

export function getEngine(id, settings) {
  if (id === 'custom') return customEngine(settings.customEngine);
  const e = BUILTIN[id] || BUILTIN.google;
  return {
    id: BUILTIN[id] ? id : 'google',
    valid: true,
    label: e.label,
    paging: e.paging,
    build: (q, page) => e.build(q, page, settings),
    isResults: e.isResults,
    queryOf: e.queryOf,
  };
}
