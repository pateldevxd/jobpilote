// What an application form needs next. Used by the extension (dashboard.js) and by the job server (server/live.py).
// Each function runs inside the page, so it uses nothing from outside itself. Nothing here solves a CAPTCHA.

// Ticks required privacy boxes when TICK is true; other declarations are yours to make.
export const stepPage = (TICK) => { const deep = (sel, root = document, out = []) => { for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) deep(sel, e.shadowRoot, out); } return out; };
const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 3 && r.height > 3 && s.visibility !== 'hidden' && s.display !== 'none'; };
const flat = (n) => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName) ? '' : (n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : [...(n.shadowRoot || n).childNodes]).map(flat).join(' ')); // with what a component gets through a <slot>
const letters = (s) => (/\p{L}/u.test(s || '') ? s : '');
const label = (e) => (letters([...(e.labels || [])].map((l) => l.textContent).join(' ')) || letters([...(e.labels || [])].map(flat).join(' ')) || letters((e.getAttribute('aria-labelledby') || '').split(' ').map((id) => { const x = id && e.getRootNode().getElementById(id); return x ? flat(x) : ''; }).join(' ')) || e.getAttribute('aria-label') || (e.parentElement || e).textContent).replace(/\s+/g, ' ').trim();
const need = [];
for (const e of deep('input[type=checkbox]')) {
  const t = label(e); if (e.checked || e.disabled || !(e.required || e.getAttribute('aria-required') === 'true' || /[*✱]/.test(t)) || !(seen(e) || [...(e.labels || [])].some(seen) || (e.required && e.tabIndex >= 0 && !e.closest('[aria-hidden=true]') && t && seen(e.parentElement)))) continue; // the last: a drawn box over a tiny real one
  const privacy = /datenschutz|privacy|data protection|personal data|personenbezogen|gdpr|dsgvo/i.test(t) && !/newsletter|talent|marketing|future|künftig|other (jobs|positions|roles)|weitere stellen/i.test(t.replace(/(all )?data (that|which) (will be|is|are) provided in the future/i, '')); // data you send them later, not later jobs
  if (TICK && privacy) e.click(); if (!e.checked) need.push(t.slice(0, 60)); }
// The page's own rules, as a second check besides the filler's.
for (const e of deep('input:not([type=checkbox]):not([type=hidden]),select,textarea')) if (e.willValidate && !e.checkValidity() && (seen(e) || [...(e.labels || [])].some(seen)) && !e.closest('footer')) need.push(label(e).replace(/[*✱]/g, '').trim().slice(0, 60));
const big = (e) => { const r = e.getBoundingClientRect(); return seen(e) && r.width > 60 && r.height > 30 && r.bottom > 0 && r.right > 0 && !e.closest('.grecaptcha-badge') && getComputedStyle(e).opacity !== '0'; };
const frames = [...deep('iframe')].filter((e) => /recaptcha|hcaptcha|challenges\.cloudflare|captcha-delivery\.com/.test(e.src) && big(e));
const puzzle = frames.some((e) => /bframe|frame=challenge/.test(e.src));
const boxes = [...deep('.g-recaptcha,.h-captcha,.cf-turnstile')].filter(big);
const tokens = [...deep('[name=g-recaptcha-response],[name=h-captcha-response],[name=cf-turnstile-response]')];
const captcha = puzzle || ((frames.length || boxes.length) && !tokens.some((e) => e.value)) ? 'todo' : '';
const fields = [...deep('input:not([type=hidden]),select,textarea,[role=radio]:not(input)')].filter((e) => (seen(e) || (e.type === 'file' && e.parentElement && seen(e.parentElement))) && !e.closest('footer') && !/captcha|turnstile/.test(e.name));
const buttons = [...deep('button,input[type=submit]')].filter((e) => seen(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !e.closest('footer'));
const text = (e) => { const go = (n) => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName) ? '' : (n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : [...(n.shadowRoot || n).childNodes]).map(go).join(' ')); return (e.value || go(e)).replace(/\s+/g, ' ').trim(); }; // with what a component gets through a <slot>
const send = buttons.find((e) => /^(send|submit|senden|absenden|abschicken|apply|bewerben|jetzt bewerben)( (now|application|my application|your application))?$|^bewerbung (jetzt )?(ab)?(senden|schicken|einreichen)$|^(jetzt )?absenden$|^(bestätigen|confirm) (&|und|and) (bewerben|apply)$/i.test(text(e)));
const next = buttons.find((e) => /^(weiter|continue|next|next step|nächster schritt)$/i.test(text(e)));
const review = /\/apply\/review$/.test(location.pathname); // JOIN: everything on one page, without fields
const b = fields.length || review ? send || next : null;
const refused = /(blockiert die Sicherheitsprüfung|(blocks|blocking) the security (check|verification))/i.test(document.body ? document.body.innerText : '');
return { need, captcha, refused, solved: tokens.some((e) => !!e.value), fields: location.pathname + '|' + fields.map((e) => e.name || e.id || '').join(','), count: fields.length || +review, button: b ? (b === send ? 'send' : 'next') : '',
  thanks: /thank you|thanks for (applying|your)|vielen dank|danke für|application (was |has been )?(submitted|received|sent)|bewerbung (wurde |ist )?(erfolgreich |bei uns )*(gesendet|versendet|eingegangen|übermittelt|abgeschickt)/i.test(document.body ? document.body.innerText : ''),
  text: b ? text(b) : '' }; };

// The form is often behind an "Apply" button or tab. Never a submit button.
export const openForm = () => { const seen = (e) => e.getClientRects().length > 0;
if ([...document.querySelectorAll('input[type=file],input[type=email]')].some((e) => (seen(e) || seen(e.parentElement)) && !e.closest('footer'))) return '';
const e = [...document.querySelectorAll('a,button,[role=tab]')].find((e) => /^(application|bewerbung|jetzt bewerben|apply( now| for this job)?|bewerben|auf diese stelle bewerben|i.m interested|ich bin interessiert)$/i.test(e.textContent.trim()) && seen(e) && !(e.form && e.type === 'submit'));
if (!e) return ''; e.removeAttribute('target'); for (const n of ['mousedown', 'mouseup']) e.dispatchEvent(new MouseEvent(n, { bubbles: true })); e.click(); return e.textContent.trim(); };

// Cookie banners lie over forms. Only the refusing button is pressed.
export const refuseCookies = () => { const e = [...document.querySelectorAll('button,a[role=button],[role=button]')].find((e) => /^(deny|deny all|decline|decline all|reject|reject all|reject all cookies|refuse|only necessary|necessary only|essential only|only essential( cookies)?|use necessary cookies only|ablehnen|alle ablehnen|alles ablehnen|nur (notwendige|erforderliche|essenzielle|essentielle)( cookies)?( akzeptieren| erlauben)?)$/i.test(e.textContent.trim()) && e.getClientRects().length);
if (!e) return false; e.click(); return true; };

// JOIN keeps the files of your last application. They are taken out, then the ones for this job go in. file: { step, name, pdf }
export const joinFile = async (file) => { const wait = (n) => new Promise((r) => setTimeout(r, n));
if (!/^(join\.com|127\.0\.0\.1)$/.test(location.hostname) || !location.pathname.endsWith('/apply/' + file.step)) return '';
const input = () => document.querySelector('input[type=file]');
if (!input()) { const m = document.querySelector('button[id^="menu:"][id$=":trigger"]'); if (!m) return 'wait'; m.click(); await wait(1200);
  const x = document.querySelector('[role=menuitem][id$="remove-file"]'); if (!x) return 'stuck'; x.click();
  for (let n = 0; n < 20 && !input(); n++) await wait(300); if (!input()) return 'stuck'; }
const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(file.pdf), (c) => c.charCodeAt(0))], file.name, { type: 'application/pdf' }));
const i = input(); i.files = d.files; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
for (let n = 0; n < 28 && input(); n++) await wait(300); return input() ? 'stuck' : 'done'; };

export const joinNext = () => { const b = [...document.querySelectorAll('button')].find((e) => /^(weiter|continue|next)$/i.test(e.textContent.trim()) && !e.disabled); if (!b) return false; b.click(); return true; };
