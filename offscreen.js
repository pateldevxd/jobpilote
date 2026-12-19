import { extractPage, stripBase } from './lib/extract.js';
import { pickCareerLink } from './lib/careers.js';
import { findApply, deepCandidates } from './lib/apply.js';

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
    if (msg.cmd === 'applyScan') {
      const { html, baseUrl } = stripBase(msg.html, msg.url);
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const label = (el) => el.textContent || el.getAttribute('value') || el.getAttribute('title') || el.getAttribute('aria-label') || '';
      const anchors = [...doc.querySelectorAll('a[href]')].slice(0, 3000).map((a) => ({ href: a.getAttribute('href'), text: label(a) }));
      const buttons = [...doc.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')].slice(0, 500)
        .map((b) => ({ text: label(b), formAction: b.getAttribute('formaction') || '' }));
      const forms = [...doc.querySelectorAll('form')].slice(0, 50).map((f) => ({ action: f.getAttribute('action') || '', hasFile: !!f.querySelector('input[type=file]') }));
      if (!forms.some((f) => f.hasFile) && doc.querySelector('input[type=file]')) forms.push({ action: '', hasFile: true });
      const iframes = [...doc.querySelectorAll('iframe[src]')].slice(0, 30).map((f) => f.getAttribute('src'));
      sendResponse({ ok: true, apply: findApply({ anchors, buttons, forms, iframes }, baseUrl), candidates: deepCandidates(anchors, baseUrl, msg.limit || 6) });
      return false;
    }
    sendResponse({ ok: true, fields: extractPage(msg.html, msg.url, msg.opts || {}) });
  } catch (e) {
    sendResponse({ ok: false, error: String(e && e.message ? e.message : e) });
  }
  return false;
});
