// Functions injected into the search results tab with chrome.scripting.
// They must be self-contained (no imports, no outer variables), because
// Chrome serialises them. They only read the page; they never click,
// type or submit anything.

export async function extractSerp(engineId, custom) {
  const res = { pageUrl: location.href, captcha: false, results: [] };
  const captchaWords = /unusual traffic|not a robot|ungewöhnlichen Datenverkehr|kein Roboter|verify you are human|bestätigen Sie, dass Sie ein Mensch sind/i;
  const isCaptcha = () => {
    const bodyText = ((document.body && document.body.innerText) || '').slice(0, 20000);
    return /\/sorry\//.test(location.pathname) ||
      !!document.querySelector('form#captcha-form, iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="challenges.cloudflare"], #challenge-form') ||
      (bodyText.length < 4000 && captchaWords.test(bodyText));
  };
  // Some engines render results with scripts after the page has loaded: wait up to 5 s.
  const ready = {
    google: '#rso a h3, #search a h3', bing: '#b_results > li.b_algo', duckduckgo: 'article[data-testid="result"]',
    brave: '.result-content a[href], #results [data-type="web"]', custom: (custom && custom.resultSelector) || 'a[href]',
  }[engineId] || 'a h3';
  const has = () => { try { return !!document.querySelector(ready); } catch { return true; } };
  for (let i = 0; i < 25 && !has() && !isCaptcha(); i++) await new Promise((r) => setTimeout(r, 200));
  if (isCaptcha()) { res.captcha = true; return res; }

  const clean = (s) => (s || '').replace(/\s+/g, ' ').trim();
  const seen = new Set();
  const add = (href, title, snippet) => {
    if (!href || !/^https?:\/\//i.test(href) || seen.has(href)) return;
    seen.add(href);
    res.results.push({ url: href, title: clean(title).slice(0, 500), snippet: clean(snippet).slice(0, 1000), rank: res.results.length + 1 });
  };
  // Google and Brave link through their own redirect (/goto, /go/v1) and the
  // page holds only a shortened address: save what is visible, no full URL.
  const addPartial = (link, title, snippet, display) => {
    const t = clean(title);
    const d = clean(display);
    const host = ((d.match(/^https?:\/\/([^\s›/]+)/) || [])[1] || '').toLowerCase();
    if (!t || !host || seen.has('p:' + host + t)) return;
    seen.add('p:' + host + t);
    res.results.push({ url: null, link, display: d.slice(0, 300), host, title: t.slice(0, 500), snippet: clean(snippet).slice(0, 1000), rank: res.results.length + 1 });
    res.partial = true;
  };
  // Walks up from a link until the element holds more than the title.
  const blockOf = (el, title) => {
    let b = el;
    for (let i = 0; i < 8 && b && b.parentElement; i++) {
      b = b.parentElement;
      if (clean(b.innerText).length > clean(title).length + 60) return b;
    }
    return b;
  };
  const snippetFrom = (block, title, selector) => {
    if (!block) return '';
    const s = selector && block.querySelector(selector);
    if (s) return s.innerText;
    const t = clean(title);
    const lines = (block.innerText || '').split('\n').map(clean)
      .filter((l) => l && l !== t && l.length > 30 && !/^https?:\/\//.test(l) && !l.includes('›'));
    return lines.sort((a, b) => b.length - a.length)[0] || '';
  };
  const own = location.hostname.replace(/^www\./, '');
  const external = (href) => {
    try { return !new URL(href).hostname.endsWith(own); } catch { return false; }
  };

  if (engineId === 'google') {
    const root = document.querySelector('#rso') || document.querySelector('#search') || document.body;
    root.querySelectorAll('a h3').forEach((h3) => {
      const a = h3.closest('a');
      if (!a) return;
      let href = a.href;
      const block = a.closest('.MjjYud') || a.closest('[data-hveid]') || blockOf(a, h3.innerText);
      const snippet = snippetFrom(block, h3.innerText, '[data-sncf], .VwiC3b');
      try {
        const u = new URL(href);
        if (/(^|\.)google\./.test(u.hostname)) {
          if (u.pathname === '/url' && /^https?:/.test(u.searchParams.get('q') || '')) {
            href = u.searchParams.get('q');
          } else {
            const cite = (a.querySelector('cite') || (block && block.querySelector('cite')));
            if (cite) addPartial(href, h3.innerText, snippet, cite.innerText);
            return;
          }
        }
      } catch { return; }
      add(href, h3.innerText, snippet);
    });
  } else if (engineId === 'bing') {
    document.querySelectorAll('#b_results > li.b_algo').forEach((li) => {
      const a = li.querySelector('h2 a');
      if (a) add(a.href, a.innerText, snippetFrom(li, a.innerText, '.b_caption p, p[class*="b_lineclamp"], .b_algoSlug'));
    });
  } else if (engineId === 'duckduckgo') {
    document.querySelectorAll('article[data-testid="result"]').forEach((art) => {
      const a = art.querySelector('a[data-testid="result-title-a"]');
      if (a) add(a.href, a.innerText, snippetFrom(art, a.innerText, '[data-result="snippet"]'));
    });
  } else if (engineId === 'brave') {
    document.querySelectorAll('.result-content').forEach((block) => {
      const a = block.querySelector('a[href]');
      if (!a) return;
      const t = a.querySelector('.search-snippet-title, .title');
      const title = t ? t.innerText : a.innerText;
      const sn = block.querySelector('.generic-snippet, .snippet-description');
      const snippet = sn ? sn.innerText : '';
      if (/^https?:/.test(a.href) && external(a.href)) return add(a.href, title, snippet);
      const display = ((a.innerText || '').match(/https?:\/\/[^\n]+/) || [])[0];
      if (display) addPartial(a.href, title, snippet, display);
    });
    if (!res.results.length) document.querySelectorAll('#results [data-type="web"]').forEach((el) => {
      const a = el.querySelector('a[href^="http"]');
      if (!a || !external(a.href)) return;
      const t = el.querySelector('.title, .search-snippet-title, [class*="title"]');
      const title = t ? t.innerText : a.innerText;
      add(a.href, title, snippetFrom(el, title, '.snippet-description, .generic-snippet .content, [class*="description"]'));
    });
  } else if (engineId === 'custom' && custom && custom.resultSelector) {
    let blocks = [];
    try { blocks = document.querySelectorAll(custom.resultSelector); } catch { res.error = 'Invalid result selector'; return res; }
    blocks.forEach((b) => {
      let a = null; let t = null; let s = null;
      try {
        a = b.querySelector(custom.linkSelector || 'a[href]');
        t = custom.titleSelector ? b.querySelector(custom.titleSelector) : a;
        s = custom.snippetSelector ? b.querySelector(custom.snippetSelector) : null;
      } catch { res.error = 'Invalid selector'; }
      if (a) add(a.href, t ? t.innerText : a.innerText, s ? s.innerText : snippetFrom(b, t ? t.innerText : a.innerText));
    });
  }

  // Generic fallback: external links that carry a heading.
  if (!res.results.length && !(engineId === 'custom' && custom && custom.resultSelector)) {
    document.querySelectorAll('a[href^="http"]').forEach((a) => {
      const h = a.querySelector('h2, h3') || (a.closest('h2, h3') ? a : null);
      if (!h || !external(a.href)) return;
      const title = h.innerText || a.innerText;
      add(a.href, title, snippetFrom(blockOf(a, title), title));
    });
    if (res.results.length) res.fallback = true;
  }
  return res;
}

// Small status box shown on the results page. Text is set with textContent
// only; buttons send commands to DorkPilot.
export function showOverlay(text, tone) {
  const id = '__dorkpilot_overlay';
  let host = document.getElementById(id);
  if (!host) {
    host = document.createElement('div');
    host.id = id;
    host.style.cssText = 'position:fixed;z-index:2147483647;right:16px;bottom:16px;';
    host.attachShadow({ mode: 'open' });
    document.documentElement.appendChild(host);
  }
  const root = host.shadowRoot;
  while (root.firstChild) root.removeChild(root.firstChild);
  const colors = { ok: '#10b981', warn: '#f59e0b', error: '#ef4444', info: '#3b82f6' };
  const box = document.createElement('div');
  box.style.cssText = 'font:13px/1.45 system-ui,sans-serif;background:#111827;color:#f9fafb;border-left:4px solid ' +
    (colors[tone] || colors.info) + ';padding:10px 12px;border-radius:8px;box-shadow:0 6px 20px rgba(0,0,0,.35);max-width:360px';
  const head = document.createElement('div');
  head.style.cssText = 'font-weight:600;margin-bottom:4px';
  head.textContent = 'DorkPilot';
  const body = document.createElement('div');
  body.textContent = text;
  const row = document.createElement('div');
  row.style.cssText = 'margin-top:8px;display:flex;gap:6px;flex-wrap:wrap';
  const button = (label, cmd, primary) => {
    const b = document.createElement('button');
    b.textContent = label;
    b.style.cssText = 'font:inherit;padding:4px 10px;border-radius:6px;border:0;cursor:pointer;color:#fff;background:' + (primary ? '#2563eb' : '#374151');
    b.addEventListener('click', () => chrome.runtime.sendMessage({ cmd }));
    row.appendChild(b);
  };
  button('Next ▶  (Alt+Shift+N)', 'next', true);
  button('Skip', 'skip');
  button('Pause', 'pause');
  box.append(head, body, row);
  root.appendChild(box);
  return true;
}
