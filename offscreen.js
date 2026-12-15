import { extractPage, stripBase } from './lib/extract.js';
import { pickCareerLink } from './lib/careers.js';

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || msg.target !== 'offscreen' || sender.id !== chrome.runtime.id) return false;
  try {
    if (msg.cmd === 'careerLink') {
      const { html, baseUrl } = stripBase(msg.html, msg.url);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const anchors = [...doc.querySelectorAll('a[href]')].slice(0, 3000).map((a) => ({ href: a.getAttribute('href'), text: a.textContent || a.getAttribute('title') || a.getAttribute('aria-label') || '' }));
      sendResponse({ ok: true, url: pickCareerLink(anchors, baseUrl) });
      return false;
    }
    sendResponse({ ok: true, fields: extractPage(msg.html, msg.url, msg.opts || {}) });
  } catch (e) {
    sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
  }
  return false;
});
