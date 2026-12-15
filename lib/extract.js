// Extracts configured public fields from a fetched HTML page.
// Runs in the offscreen document. DOMParser never runs scripts, and page
// content is only ever read as text.

const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();

function abs(href, base) {
  try {
    const u = new URL(href, base);
    return u.protocol === 'http:' || u.protocol === 'https:' ? u.toString() : '';
  } catch {
    return '';
  }
}

function hostMatches(pattern, url) {
  if (!pattern || pattern === '*') return true;
  let host;
  try { host = new URL(url).hostname.toLowerCase(); } catch { return false; }
  const p = pattern.toLowerCase().replace(/^\*\./, '');
  return host === p || host.endsWith('.' + p);
}

function htmlToText(html) {
  if (!html) return '';
  if (!/[<&]/.test(html)) return clean(html);
  const d = new DOMParser().parseFromString(String(html), 'text/html');
  return clean(d.body ? d.body.textContent : '');
}

function jsonLdItems(doc) {
  const items = [];
  doc.querySelectorAll('script[type="application/ld+json"]').forEach((s) => {
    try {
      const data = JSON.parse(s.textContent);
      const walk = (x) => {
        if (!x || typeof x !== 'object') return;
        if (Array.isArray(x)) return x.forEach(walk);
        items.push(x);
        if (x['@graph']) walk(x['@graph']);
      };
      walk(data);
    } catch { /* invalid JSON-LD is ignored */ }
  });
  return items;
}

const typeOf = (x) => [].concat(x['@type'] || []).map(String);

function jobFields(doc, items, pageUrl) {
  const job = items.find((x) => typeOf(x).includes('JobPosting'));
  const out = {};
  if (job) {
    const org = [].concat(job.hiringOrganization || [])[0] || {};
    const locs = [].concat(job.jobLocation || []).map((l) => {
      const a = (l && l.address) || {};
      return typeof a === 'string' ? a : [a.addressLocality, a.addressRegion, a.addressCountry && (a.addressCountry.name || a.addressCountry)].filter(Boolean).join(', ');
    }).filter(Boolean);
    out.job_title = clean(job.title);
    out.job_company = clean(typeof org === 'string' ? org : org.name);
    out.job_location = locs.join(' | ');
    out.job_remote = job.jobLocationType ? clean(job.jobLocationType) : '';
    out.job_employmentType = [].concat(job.employmentType || []).join(', ');
    out.job_datePosted = clean(job.datePosted);
    out.job_validThrough = clean(job.validThrough);
    out.job_description = htmlToText(job.description).slice(0, 5000);
    out.job_applyUrl = abs(job.url || (job.directApply && pageUrl) || '', pageUrl);
    out.job_source = 'json-ld';
  } else {
    const h1 = doc.querySelector('h1');
    out.job_title = h1 ? clean(h1.textContent) : '';
    const site = doc.querySelector('meta[property="og:site_name"]');
    out.job_company = site ? clean(site.getAttribute('content')) : '';
    out.job_source = 'page-heuristic';
  }
  return out;
}

export function extractFromDocument(doc, pageUrl, opts = {}) {
  const linkBase = opts.baseUrl || pageUrl;
  const f = opts.fields || {};
  const out = {};
  const meta = (sel) => {
    const el = doc.querySelector(sel);
    return el ? clean(el.getAttribute('content')) : '';
  };
  const items = jsonLdItems(doc);

  if (f.title) out.title = clean(doc.title) || meta('meta[property="og:title"]');
  if (f.description) out.description = meta('meta[name="description" i]') || meta('meta[property="og:description"]');
  if (f.keywords) out.metaKeywords = meta('meta[name="keywords" i]');
  if (f.h1) { const h = doc.querySelector('h1'); out.h1 = h ? clean(h.textContent).slice(0, 300) : ''; }
  if (f.canonical) { const c = doc.querySelector('link[rel="canonical"]'); out.canonical = c ? abs(c.getAttribute('href'), linkBase) : ''; }
  if (f.language) out.language = clean(doc.documentElement && doc.documentElement.getAttribute('lang'));
  if (f.jsonldTypes) out.jsonldTypes = [...new Set(items.flatMap(typeOf))].join(', ');
  if (f.links) {
    const links = [];
    for (const a of doc.querySelectorAll('a[href]')) {
      const u = abs(a.getAttribute('href'), linkBase);
      if (u && !links.includes(u)) links.push(u);
      if (links.length >= (opts.maxLinks || 50)) break;
    }
    out.links = links;
    out.linkCount = doc.querySelectorAll('a[href]').length;
  }
  if (opts.keywords && opts.keywords.length) {
    const text = clean(doc.body ? doc.body.textContent : '').toLowerCase();
    out.matchedKeywords = opts.keywords.filter((k) => k && text.includes(String(k).toLowerCase()));
  }
  for (const rule of opts.customRules || []) {
    if (!rule || !rule.name || !rule.selector || !hostMatches(rule.urlPattern, pageUrl)) continue;
    const key = 'custom_' + rule.name;
    let els;
    try {
      els = rule.all ? [...doc.querySelectorAll(rule.selector)] : [doc.querySelector(rule.selector)].filter(Boolean);
    } catch {
      out[key] = '(invalid selector)';
      continue;
    }
    let values = els.map((el) => {
      if (!rule.attribute) return clean(el.textContent);
      const v = el.getAttribute(rule.attribute) || '';
      return /^(href|src)$/i.test(rule.attribute) ? abs(v, linkBase) : clean(v);
    });
    if (rule.regex) {
      let re;
      try { re = new RegExp(rule.regex, 'i'); } catch { out[key] = '(invalid regex)'; continue; }
      values = values.map((v) => { const m = v.match(re); return m ? (m[1] !== undefined ? m[1] : m[0]) : ''; }).filter(Boolean);
    }
    out[key] = rule.all ? values : (values[0] || '');
  }
  if (opts.jobPreset) Object.assign(out, jobFields(doc, items, pageUrl));
  return out;
}

// Removes <base> tags before parsing (the extension's security policy blocks
// them and Chrome reports an error) and returns their address, so relative
// links still resolve the way the page meant them to.
export function stripBase(html, pageUrl) {
  let baseUrl = pageUrl;
  const text = String(html).replace(/<base\b[^>]*>/gi, (tag) => {
    const m = /\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(tag);
    const href = m ? (m[1] ?? m[2] ?? m[3]) : '';
    if (href && baseUrl === pageUrl) {
      try { const u = new URL(href, pageUrl); if (/^https?:$/.test(u.protocol)) baseUrl = u.href; } catch { /* keep page URL */ }
    }
    return '';
  });
  return { html: text, baseUrl };
}

export function extractPage(html, pageUrl, opts) {
  const { html: clean, baseUrl } = stripBase(html, pageUrl);
  const doc = new DOMParser().parseFromString(clean, 'text/html');
  return extractFromDocument(doc, pageUrl, { ...(opts || {}), baseUrl });
}
