// "Apply now" finder: pure functions (no network, no DOM).
// For every job link in the results DorkPilot looks for the way to apply:
//  1. on the page itself: an "Apply now" / "Jetzt bewerben" link or button,
//     a link into a career system (Personio, Greenhouse, Workday, ...), an
//     embedded career system, an application form with a file upload, or an
//     application email address;
//  2. if the page has none, it goes to the "Manual" section, where DorkPilot
//     searches by itself: it follows the page's most promising links (job
//     details, "Stellenangebote", career-system links) on the same site, a few
//     pages at most, and looks again;
//  3. links where nothing was found stay in "Manual" for you, with the page to
//     open and a box to paste the apply link.
import { isJobBoard, resolveCompany } from './company.js';
import { ATS_HOST, CAREER_PATH, siteOf, sourceType } from './careers.js';

export const APPLY_TYPES = {
  button: 'apply button',
  career_system: 'career system',
  embedded: 'embedded career system',
  form: 'form on the page',
  email: 'application email',
  manual: 'added by you',
};

// "Jetzt bewerben", "Apply now", "Zur Bewerbung", "Bewerbung starten", ...
const STRONG = /^(jetzt|online|direkt|hier|schnell|einfach)?\s*(online[- ])?bewerben(\s+sie\s+sich)?(\s+(jetzt|hier|online))?\s*[!»›>→]*$|^jetzt\s+(online[- ])?bewerb(en|ung)\b|^(zur|zu\s+der|direkt\s+zur)\s+(online[- ]?)?bewerbung\b|^bewerbung\s+(starten|absenden|einreichen|abschicken|beginnen)\b|^(online[- ]?)?bewerbung\s*[!»›>→]*$|^apply(\s+(now|online|here|today|for\s+(this\s+)?(job|position|role|vacancy)))?\s*[!»›>→]*$|^(i'?m|i\s+am)\s+interested\b|^ich\s+bin\s+interessiert\b|^submit\s+(your\s+)?application\b|^start\s+(your\s+)?application\b|^quick\s+apply\b|^easy\s+apply\b/i;
const WEAK = /bewerb|apply|application|candidat/i;
const UNSOLICITED = /initiativ|unsolicited|speculative|talent\s*pool|job\s*alert|jobabo|newsletter/i;
const APPLY_PATH = /\/(apply|application|applications|bewerb[a-z]*|candidat[a-z]*|job-?application)(\/|$|[?#.\-_])|[?&](apply|bewerb)/i;
const MAIL_USER = /bewerb|karriere|career|jobs?|hr|personal|recruit|talent|application/i;
const BAD = /^(tel|javascript):|\.(jpe?g|png|zip|gif|svg)(\?|$)/i;

function clean(s, max = 200) { return String(s || '').replace(/\s+/g, ' ').trim().slice(0, max); }

// page: { anchors: [{href, text}], buttons: [{text, formAction}], forms: [{action, hasFile}], iframes: [src] }
// -> { url, type, text, score } | null
export function findApply(page, baseUrl) {
  let base;
  try { base = new URL(baseUrl); } catch { return null; }
  const own = siteOf(base.hostname);
  const best = { score: 0 };
  const offer = (c) => { if (c.score > best.score) Object.assign(best, c); };

  for (const a of (page && page.anchors) || []) {
    const href = String(a.href || '').trim();
    if (!href || BAD.test(href) || href === '#') continue;
    const text = clean(a.text);
    if (/^mailto:/i.test(href)) {
      const addr = href.slice(7).split('?')[0];
      const user = addr.split('@')[0] || '';
      if (MAIL_USER.test(user) && !UNSOLICITED.test(text)) offer({ url: 'mailto:' + addr, type: 'email', text: text || addr, score: WEAK.test(text) ? 8 : 6 });
      continue;
    }
    let u;
    try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    const host = u.hostname.toLowerCase();
    if (isJobBoard(host)) continue; // "apply on LinkedIn / Indeed": not a direct application
    let score = 0;
    if (text.length <= 45 && STRONG.test(text)) score += 10;
    else if (text.length <= 60 && WEAK.test(text)) score += 4;
    if (APPLY_PATH.test(u.pathname + u.search)) score += 4;
    const ats = ATS_HOST.test(host);
    if (ats && score > 0) score += 3;
    if (score === 0) continue;
    if (UNSOLICITED.test(text) || UNSOLICITED.test(u.pathname)) score -= 6;
    if (!ats && siteOf(host) !== own) score -= 3; // another site that is no career system
    if (u.href.split('#')[0] === base.href.split('#')[0] && score < 10) continue; // the same page again
    offer({ url: u.href, type: ats && siteOf(host) !== own ? 'career_system' : 'button', text: text || u.pathname, score });
  }

  for (const b of (page && page.buttons) || []) {
    const text = clean(b.text);
    if (!(text.length <= 45 && STRONG.test(text)) || UNSOLICITED.test(text)) continue;
    let url = base.href;
    if (b.formAction) { try { url = new URL(b.formAction, base).href; } catch { /* keep the page */ } }
    offer({ url, type: 'button', text, score: 8 });
  }

  for (const f of (page && page.forms) || []) {
    if (!f.hasFile) continue;
    let url = base.href;
    if (f.action) { try { url = new URL(f.action, base).href; } catch { /* keep the page */ } }
    offer({ url: base.href, type: 'form', text: 'Form with CV upload' + (url !== base.href ? ` (sends to ${new URL(url).hostname})` : ''), score: 9 });
  }

  for (const src of (page && page.iframes) || []) {
    let u;
    try { u = new URL(src, base); } catch { continue; }
    if (/^https?:$/.test(u.protocol) && ATS_HOST.test(u.hostname)) offer({ url: u.href, type: 'embedded', text: 'Embedded ' + u.hostname, score: 8 });
  }

  return best.score >= 6 ? { url: best.url, type: best.type, text: best.text, score: best.score } : null;
}

// Links worth following when a page has no apply button (the "Manual" deep
// search): job details first, then job lists, then career systems. Same site
// or a career system only; never job portals.
const JOB_TEXT = /werkstudent|praktik|intern(ship)?\b|trainee|student|absolvent|junior|\(?[mwfd]\s*\/\s*[mwfd](\s*\/\s*[mwfd])?\)?|(zur|zum)\s+(stelle|job|angebot)|stellenanzeige|job\s*details?|view\s+(job|position)|see\s+(job|position)|mehr\s+(erfahren|lesen|infos?)|details\b|read\s+more|learn\s+more/i;
const LIST_TEXT = /stellenangebote|offene\s+stellen|alle\s+(jobs|stellen)|jobs\b|karriere|careers?|vacancies|jobbörse|stellenmarkt|open\s+positions/i;
const JOB_PATH = /\/(job|jobs|stelle|stellen|stellenangebot[e]?|position|positions|vacanc(y|ies)|karriere|careers?|ausschreibung)(\/|$|[?#.\-_])|[?&](job|jobid|id|position)=/i;
const SKIP_PATH = /\/(login|signin|anmelden|register|registrieren|impressum|imprint|datenschutz|privacy|agb|terms|cookie|kontakt|contact|presse|press|news|blog)(\/|$)/i;

export function deepCandidates(anchors, baseUrl, limit = 6) {
  let base;
  try { base = new URL(baseUrl); } catch { return []; }
  const own = siteOf(base.hostname);
  const scored = new Map();
  for (const a of anchors || []) {
    const href = String(a.href || '').trim();
    if (!href || BAD.test(href) || /^mailto:/i.test(href) || href.startsWith('#')) continue;
    let u;
    try { u = new URL(href, base); } catch { continue; }
    if (!/^https?:$/.test(u.protocol)) continue;
    u.hash = '';
    const host = u.hostname.toLowerCase();
    if (isJobBoard(host) || SKIP_PATH.test(u.pathname)) continue;
    const ats = ATS_HOST.test(host);
    if (!ats && siteOf(host) !== own) continue;
    if (u.href === base.href.split('#')[0]) continue;
    if (/\.(pdf|docx?)(\?|$)/i.test(u.pathname)) continue;
    const text = clean(a.text, 120);
    let score = 0;
    if (JOB_TEXT.test(text)) score += 5;
    if (LIST_TEXT.test(text)) score += 3;
    if (JOB_PATH.test(u.pathname + u.search) || CAREER_PATH.test(u.pathname)) score += 3;
    if (ats) score += 4;
    if (UNSOLICITED.test(text)) score -= 4;
    if (score < 3) continue;
    if (!scored.has(u.href) || scored.get(u.href) < score) scored.set(u.href, score);
  }
  return [...scored.entries()].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([url]) => url);
}

// Status order in the list (lower = shown first).
export const APPLY_STATUSES = ['found', 'to_check', 'deep', 'manual', 'denied', 'no_permission', 'failed'];

// Builds the apply list from the results, keeping progress already made.
// Job portals are left out: their apply button goes through the portal.
export function buildApplyList(results, existing) {
  const map = new Map((existing || []).map((a) => [a.key, a]));
  for (const r of results || []) {
    if (!r.url || !r.urlNorm || map.has(r.urlNorm)) continue;
    const src = sourceType(r);
    if (src === 'job_portal') continue;
    map.set(r.urlNorm, {
      key: r.urlNorm, url: r.finalUrl || r.url, title: r.title || '', company: resolveCompany(r).company || '',
      domain: r.domain || '', source: src, status: 'to_check', queue: [], visited: [], applyUrl: '', applyType: '',
      applyText: '', foundOn: '', via: '', error: '', addedAt: Date.now(),
    });
  }
  return [...map.values()];
}
