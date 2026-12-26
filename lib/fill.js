// Fills application forms with your own details. planFill decides (pure, no DOM),
// fillPage runs inside the page. Never ticks a consent box, never touches a
// CAPTCHA and never presses send.

// Application form systems where DorkPilot may fill by itself after "Open and fill".
export const FORM_ORIGINS = ['join.com', 'recruitee.com', 'personio.de', 'personio.com', 'ashbyhq.com', 'lever.co', 'greenhouse.io', 'smartrecruiters.com', 'arbeitnow.com']
  .flatMap((h) => [`https://${h}/*`, `https://*.${h}/*`]);
export const isFormHost = (url) => {
  try { const u = new URL(url); return u.protocol === 'https:' && FORM_ORIGINS.some((o) => { const h = o.slice(8, -2); return h.startsWith('*.') ? u.hostname.endsWith(h.slice(1)) : u.hostname === h; }); } catch { return false; }
};
const NO_FILL = /(^|\.)(google\.[a-z.]+|gstatic\.com|recaptcha\.net|hcaptcha\.com|cloudflare\.com|bing\.com|duckduckgo\.com|brave\.com)$/;
export const mayFill = (url) => { try { const u = new URL(url); return /^https?:$/.test(u.protocol) && !NO_FILL.test(u.hostname); } catch { return false; } };

const CHOICE = ['select', 'radio'];
// Checked from top to bottom; the first match wins. key null: known, but left to you.
// only / not: kinds of field the rule is for.
const RULES = [
  [/sponsor/, 'sponsorship', { only: CHOICE }],
  [/(need|require|benötig|brauch).{0,40}(permit|visa|visum|erlaubnis|genehmigung)/, null],
  [/(which|what|welche).{0,20}(work (permit|authori)|arbeitserlaubnis)|which (applies|of these).{0,20}you\b|visa (status|situation)|aufenthaltsstatus|work authori[sz]ation status/, 'permit_kind', { only: CHOICE }],
  [/(permit|visa|visum|aufenthalt\S*|erlaubnis).{0,30}(until|expir|gültig|bis\b|ablauf)/, 'permit_until'],
  // The answer is about Germany only.
  [/(work|arbeit).*(\beu\b|europ|\buk\b|united kingdom|\busa\b|united states|switzerland|schweiz|austria|österreich|unrestricted|unlimited|unbeschränkt|uneingeschränkt|unbefristet)/, null],
  [/(authori[sz]ed|eligible|permission|permitted|allowed|right|entitled) to work|work (permit|authori)|arbeitserlaubnis|arbeitsgenehmigung/, 'permit', { only: CHOICE }],
  [/work (permit|authori)|arbeitserlaubnis|arbeitsgenehmigung|aufenthaltstitel|residence permit|visa (status|situation)|aufenthaltsstatus/, 'permit_note', { not: CHOICE }],
  [/(jahr|annual|year).{0,20}(gehalt|salary|lohn|pay)|(gehalt|salary|lohn).{0,25}(jahr|annual|year)/, 'salary_year', { not: CHOICE }],
  [/(monat|month).{0,20}(gehalt|salary|lohn|pay)|(gehalt|salary|lohn).{0,25}(monat|month)/, 'salary_month', { not: CHOICE }],
  [/gehalt|salary|stundenlohn|hourly (rate|wage|pay)|vergütung|lohnvorstellung|compensation|pay expectation/, 'salary_hour', { not: CHOICE }],
  [/(stunden|hours).{0,25}(woche|week)|wochenstunden|weekly hours/, 'hours', { not: CHOICE }],
  [/\bph\.? ?d\b|doctora|promotion|doktorand/, null],
  [/(until when|wie lange|bis wann|how long).{0,50}(stud|enrol|immatrik|eingeschrieben|register)|graduation date|expected graduation|abschlussdatum|voraussichtlicher (studien)?abschluss|studienende|wann.{0,30}studium.{0,12}(beende|abschlie)|end of (your )?stud/, 'study_end', { not: CHOICE }],
  [/(studiengang|course|field).{0,30}(eingeschrieben|enrol|stud)/, 'study', { not: CHOICE }],
  [/(are you|bist du|sind sie).{0,40}(enrol|immatrikuliert|eingeschrieben|registered as a student)/, 'enrolled', { only: CHOICE }],
  [/(start|entry|eintritts?|beginn).{0,12}(date|datum|termin)|earliest|früh(est|stmöglich)|available from|verfügbar ab|when (can|could) you start|when you (can|could) start|(ab )?wann (kannst|könn)/, 'start'],
  [/notice period|kündigungsfrist/, 'notice', { not: CHOICE }],
  [/duration|(how long|wie lange).{0,40}(work|stay|available|arbeiten|bleiben|verfügbar)/, 'duration', { not: CHOICE }],
  [/(driving|driver'?s) licen[cs]e|führerschein/, 'driving'],
  [/background check/, 'background', { only: CHOICE }],
  [/(willing|able|bereit).{0,60}(day|tag).{0,40}(office|büro)|(willing|able|bereit).{0,60}(office|büro).{0,60}(day|tag)/, 'office', { only: CHOICE }],
  [/(willing|ready|open) to relocate|umzugsbereit/, 'relocate', { only: CHOICE }],
  [/(recommend|referr|empfohlen).{0,30}(employee|mitarbeite)|(employee|mitarbeite).{0,30}(recommend|referr|empfohlen)/, 'referred', { only: CHOICE }],
  [/already an employee|(previously|ever|already) (been )?(worked|employed)|(bereits|schon|früher).{0,30}(gearbeitet|beschäftigt|angestellt)/, 'worked_before', { only: CHOICE }],
  [/(most recent|last|previous) employer|letzter arbeitgeber/, 'last_employer', { not: CHOICE }],
  [/(most recent|last|previous) (job title|position|role)/, 'last_job', { not: CHOICE }],
  [/strong fit|good fit|what makes you.{0,40}(fit|suitable|right)|was macht dich.{0,40}(passend|geeignet|richtig)|warum passt du/, 'strength', { only: ['textarea', 'text'] }],
  [/something impressive|(worauf|what).{0,40}(proud|stolz)|proudest/, 'achievement', { only: ['textarea', 'text'] }],
  [/(use|used|integrated|using).{0,20}\bai\b.{0,20}(tools?|workflow)/, 'ai_tools', { only: ['textarea', 'text'] }],
  [/geburtsland|country of birth/, 'birth_country'],
  [/geburtsort|place of birth|birth ?place/, 'birth_place'],
  [/geburts(datum|tag)|date of birth|birth ?da(te|y)/, 'birth_date'],
  [/nationalit|staatsangeh|staatsbürger|citizenship/, 'nationality', { not: ['radio'] }],
  [/^(deutsch|german)$|(deutsch|german).{0,25}(kenntnis|level|niveau|skill|proficien|sprach|language)|(level|niveau|kenntnis|proficien).{0,25}(deutsch|german)/, 'german'],
  [/^(englisch|english)$|(englisch|english).{0,25}(kenntnis|level|niveau|skill|proficien|sprach|language)|(level|niveau|kenntnis|proficien).{0,25}(englisch|english)/, 'english'],
  [/^(?!.*(englisch|english)).*(how (good|well)|wie gut|sprichst|sprechen|speak).{0,30}(deutsch|german)/, 'german'],
  [/^(?!.*(deutsch|german)).*(how (good|well)|wie gut|sprichst|sprechen|speak).{0,30}(englisch|english)/, 'english'],
  [/linked ?in/, 'linkedin', { not: CHOICE }],
  [/git ?hub/, 'github', { not: CHOICE }],
  [/portfolio|(personal|own|eigene) (web|home)|^(web ?site|webseite|homepage)/, 'website', { not: CHOICE }],
  [/(how|where).{0,30}(hear|heard|find|found|learn).{0,40}|aufmerksam geworden|(wie|wo) (hast|haben).{0,40}(gehört|gefunden|erfahren)/, 'heard'],
  [/^(anrede|salutation)/, 'salutation'],
  [/^(gender|geschlecht)|gender identity/, 'gender'],
  // From here on: your identity. A question about somebody or something else must not get it.
  [/employee|mitarbeiter|empfohlen|recommend|\breferr|referen[cz]|emergency|notfall|parent|eltern|company|firma|unternehmen|arbeitgeber|employer|password|passwort|user ?name|benutzername|captcha|manager|vorgesetzt/, null],
  [/(vor|first).{0,12}(nach|last|zu)[- ]?name|full ?name|vollständiger name|^(your |dein |ihr |candidate )?name$/, 'full_name'],
  [/preferred (first )?name|rufname|^first$/, 'first_name'],
  [/^last$/, 'last_name'],
  [/vorname|(first|given|fore) ?name/, 'first_name'],
  [/nachname|familienname|(last|sur|family) ?name/, 'last_name'],
  [/e-?mail/, 'email', { not: CHOICE }],
  [/(country|länder) ?(code|vorwahl)|vorwahl/, null],
  [/phone|telefon|mobil|handy|^tel\b/, 'phone', { not: CHOICE }],
  [/^(hausnummer|haus-?nr|house (no|num))/, 'house'],
  [/stra(ß|ss)e|street|address ?line ?1/, 'street'],
  [/address ?line ?2|adresszusatz/, null],
  [/(plz|postleitzahl|zip|code).{1,8}(ort|stadt|city)|(ort|stadt|city).{1,8}(plz|zip)/, null],
  [/postleitzahl|\bplz\b|post(al)? ?code|\bzip\b/, 'zip'],
  [/^(land|country)$|wohnsitzland|country of residence/, 'country'],
  [/^(stadt|ort|city|town|location)$|wohnort|(current|your) (location|city)|(where are you|you are) (currently )?(living|based|located)|aktueller standort|place of residence/, 'city'],
  [/^(your |deine |ihre |current )?(adresse|address|anschrift)$/, 'address'],
  [/^(universität|hochschule|university|college|school)\b|name (of|der) (your )?(universit|hochschule)/, 'university'],
  [/studiengang|studienfach|field of study|course of study|^(major|discipline)$/, 'study'],
];
const AUTOCOMPLETE = { 'given-name': 'first_name', 'family-name': 'last_name', name: 'full_name', email: 'email', tel: 'phone', 'street-address': 'street', 'address-line1': 'street', 'postal-code': 'zip', 'address-level2': 'city', country: 'country', 'country-name': 'country', bday: 'birth_date' };

const norm = (s) => String(s || '').toLowerCase().replace(/([a-z])\[|[_[\].]+/g, '$1 ').replace(/[*✱:?]|\((required|optional|pflichtfeld|erforderlich)\)/g, ' ').replace(/\s+/g, ' ').trim();
// "candidate.firstName" -> "candidate first name"
const normName = (s) => norm(String(s || '').replace(/([a-z])([A-Z])/g, '$1 $2'));

function ruleFor(text, kind) {
  for (const [re, key, o = {}] of RULES) if (re.test(text) && !(o.only && !o.only.includes(kind)) && !(o.not && o.not.includes(kind))) return { key };
  return null;
}
// -> key of your details, null when the field is left to you
export function keyFor(f) {
  const label = norm(f.label);
  const byLabel = label && ruleFor(label, f.kind);
  if (byLabel) return byLabel.key;
  const auto = String(f.auto || '').split(' ').pop();
  if (Object.hasOwn(AUTOCOMPLETE, auto)) return AUTOCOMPLETE[auto];
  if (f.kind === 'email' && !label) return 'email';
  if (f.kind === 'tel') return 'phone';
  // A label nobody knows means an unknown question: its technical name must not decide.
  if (label) return null;
  const byName = ruleFor(norm(f.placeholder), f.kind) || ruleFor(normName(f.name).split(' ').slice(-2).join(' '), f.kind) || ruleFor(normName(f.name).split(' ').pop() || '', f.kind);
  return byName ? byName.key : null;
}

const LEVELS = ['A1', 'A2', 'B1', 'B2', 'C1', 'C2'];
const LANGUAGE_AT = /\b[ABC][12]\b/;
const SAME = [['germany', 'deutschland', 'de'], ['india', 'indien', 'in'], ['indian', 'indisch', 'inder', 'inderin'], ['mr', 'herr'], ['ms', 'mrs', 'frau'], ['none', 'keine angabe', 'keine', 'divers'],
  ['male', 'männlich', 'man'], ['female', 'weiblich', 'woman'], ['non-binary', 'divers', 'nicht-binär'], ['prefer not to say', 'keine angabe', 'unbestimmt'],
  ['arbeitnow', 'other job portal', 'other job board', 'job board', 'jobbörse', 'jobportal', 'andere jobbörse'], ['company career page', 'career page', 'careers page', 'karriereseite', 'company website', 'unternehmenswebsite', 'website']];
// -> index of the only option that says this, or -1. Two that could fit: your choice.
export function pickOption(key, value, options) {
  const v = norm(value);
  let fits;
  if (['yes', 'no'].includes(v)) { const re = v === 'yes' ? /^(yes|ja|true)\b/ : /^(no|nein|false)\b/; fits = (o) => re.test(o); }
  else if (key === 'german' || key === 'english') {
    const n = LEVELS.indexOf(value);
    fits = (o) => {
      const c = [...o.toUpperCase().matchAll(/\b[ABC][12]\b/g)].map((m) => LEVELS.indexOf(m[0]));
      if (n >= 0) return c.length > 0 && n >= Math.min(...c) && n <= Math.max(...c);
      return (!c.length || v === 'fluent') && (v === 'native' ? /native|mutterspr/ : /flie(ß|ss)end|fluent/).test(o) && !/nicht|not /.test(o);
    };
  } else if (key === 'permit_kind') {
    fits = { 'i do not need one': (o) => /(don'?t|do not) (need|require)|no permit|eu citizen|eu-bürger|benötige kein/.test(o), 'i have a visa or residence permit': (o) => /(hold|have) a.{0,20}(visa|permit)|habe (ein|eine).{0,30}(visum|erlaubnis|titel)/.test(o) && !/not|unbefrist|uneingeschr|unrestricted|unlimited|permanent|gebunden|employer|sponsor/.test(o), 'i do not have one yet': (o) => /(don'?t|do not).{0,15}(hold|have)|habe kein/.test(o) }[v];
  } else if (key === 'start') fits = (o) => v === 'now' && /^(immediate|sofort|ab sofort)/.test(o);
  else {
    const words = SAME.find((s) => s.includes(v)) || [v];
    fits = (o) => words.includes(o);
  }
  const hits = (options || []).map((o, i) => (v && fits(norm(o)) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

function textFor(key, v, f, ctx) {
  const de = ctx.lang === 'de' || /[äöüß]|\b(dein|deine|ihre?|wann|wie|welche|bitte|gehalt|startdatum|starttermin)\b/.test(norm(f.label)); // the question decides if the page names no language
  const now = new Date(ctx.now);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [, road, number] = /^(.*?)\s+(\d+\s*[a-z]?)$/i.exec(v.street || '') || [null, v.street, ''];
  if (key === 'full_name') return [v.first_name, v.last_name].filter(Boolean).join(' ');
  if (key === 'house') return number;
  if (key === 'street') return ctx.hasHouse ? road : v.street;
  if (key === 'address') return v.street && v.city ? `${v.street}, ${[v.zip, v.city].filter(Boolean).join(' ')}` : '';
  if (key === 'heard') return ctx.heard || '';
  if (key === 'phone') return (v.phone || '').replace(/[\s/-]/g, '');
  let x = key === 'start' ? (v.start && v.start > iso(now) ? v.start : iso(now)) : v[key] || '';
  if (!x && !(de && v[key + '_de'])) return '';
  if (key === 'study_end' && f.kind === 'date') { const [y, m] = x.split('-').map(Number); return iso(new Date(y, m, 0)); }
  if (['birth_date', 'start', 'permit_until', 'study_end'].includes(key)) {
    if (f.kind === 'date') return x;
    if (f.kind === 'month') return x.slice(0, 7);
    if (key === 'start') {
      const when = x === iso(now) ? (de ? 'ab sofort' : 'immediately') : x.split('-').reverse().join('.');
      return v.notice && /notice|kündigungsfrist/.test(norm(f.label)) ? `${when} (${de ? 'Kündigungsfrist' : 'notice period'}: ${v.notice})` : when;
    }
    return x.split('-').reverse().join(key === 'study_end' ? '/' : '.');
  }
  if (key === 'salary_hour') return f.kind === 'number' || /amount|betrag/.test(norm(`${f.placeholder || ''} ${normName(f.name)}`)) ? x.replace(',', '.') : de ? `${x} € pro Stunde` : `€${x} per hour`;
  if (['salary_month', 'salary_year'].includes(key)) { const n = { salary_month: ['month', 'Monat'], salary_year: ['year', 'Jahr'] }[key]; return f.kind === 'number' ? x.replace(',', '.') : de ? `${x} € brutto pro ${n[1]}` : `€${x} gross per ${n[0]}`; }
  if (['yes', 'no'].includes(x)) return de ? { yes: 'Ja', no: 'Nein' }[x] : { yes: 'Yes', no: 'No' }[x];
  if (['strength', 'achievement'].includes(key)) return de ? v[key + '_de'] : x;
  if (key === 'ai_tools' && de) return '';
  if (key === 'hours') return x;
  if (key === 'country' && de && norm(x) === 'germany') return 'Deutschland';
  if (['german', 'english'].includes(key) && !LEVELS.includes(x)) return de ? { fluent: 'fließend', native: 'Muttersprache' }[x] : x;
  return x;
}

// fields: [{ i, kind, label, name, auto, placeholder, options, multiple, accept }]
// me: { values, extra } from the job server. ctx: { lang, heard, files, now }
// -> [{ i, value } | { i, option } | { i, files: ['cv', 'letter'] }]; fields left to you are not in it.
export function planFill(fields, me, ctx = {}) {
  const c = { now: Date.now(), lang: 'en', files: false, ...ctx, hasHouse: fields.some((f) => keyFor(f) === 'house') };
  const extra = (me.extra || []).map((x) => ({ q: norm(x.question), a: x.answer })).filter((x) => x.q.length >= 4);
  const period = fields.some((f) => /^(end|bis|ende)\b|end ?dat/.test(norm(f.label))); // "start" and "end" of a job or study, not of this one
  const out = [];
  for (const f of fields) {
    if (f.kind === 'file') {
      const t = norm(f.label) + ' ' + normName(f.name);
      if (/autofill|automatisch ausfüllen/.test(t)) continue; // the site would write over the fields
      const cv = /lebenslauf|resume|résumé|\bcv\b|curriculum/.test(t);
      const letter = /anschreiben|cover ?letter|motivation/.test(t);
      const files = cv && letter ? (f.multiple ? ['cv', 'letter'] : ['cv']) : cv ? ['cv'] : letter ? ['letter'] : [];
      if (!files.length && f.enrolment && /zusätzliche (anhänge|unterlagen|dokumente)|weitere (anhänge|unterlagen|dokumente)|additional (attachments|documents|files)/.test(t)) {
        const more = ['letter', (me.documents || []).includes('enrolment') && 'enrolment'].filter(Boolean);
        files.push(...(f.multiple ? more : more.slice(-1)));
      }
      if (c.files && files.length && (!f.accept || /pdf|\*\/\*|application\/\*/i.test(f.accept))) out.push({ i: f.i, files });
      continue;
    }
    const label = norm(f.label);
    const own = label && extra.find((x) => label === x.q || (x.q.length >= 12 && label.includes(x.q)));
    if (f.kind === 'textarea' && c.message && /interesse am unternehmen bekunden|let the company know about your interest|(message|nachricht).{0,12}hiring|hiring.?team/.test(label) && !own) { out.push({ i: f.i, value: c.message }); continue; }
    const key = own ? 'extra' : keyFor(f);
    if (!key || (key === 'start' && period && /^(start|beginn)/.test(label))) continue;
    if (CHOICE.includes(f.kind)) {
      let value = own ? own.a : key === 'heard' ? c.heard : me.values[key];
      if (key === 'start') value = textFor('start', { ...me.values, notice: '' }, { kind: 'date' }, c) === textFor('start', {}, { kind: 'date' }, c) ? 'now' : '';
      const asked = LANGUAGE_AT.exec(f.label || ''); // "German at B2 level or higher?" yes / no
      if (['german', 'english'].includes(key) && asked && LEVELS.includes(value) && f.options.some((o) => /^(yes|ja)\b/.test(norm(o)))) value = LEVELS.indexOf(value) >= LEVELS.indexOf(asked[0]) ? 'yes' : 'no';
      const option = pickOption(key, value, f.options);
      if (option >= 0) out.push({ i: f.i, option });
    } else {
      const value = own ? own.a : textFor(key, me.values, f, c);
      if (value && !(f.kind === 'number' && !/^\d+([.,]\d+)?$/.test(value)) && !(f.kind === 'date' && !/^\d{4}-\d\d-\d\d$/.test(value))) out.push({ i: f.i, value });
    }
  }
  return out;
}

// ---------- runs inside the page (self-contained: it is injected) ----------
// Reports new empty fields to the background and writes what comes back. It
// keeps watching for 15 minutes, because many forms have several steps.
// quiet: no box on the page, the open questions are reported instead (phone view).
export function fillPage(quiet = false) {
  if (window.dorkpilotFill) return window.dorkpilotFill();
  const known = new WeakMap(); // element -> times filled
  const touched = new WeakSet(); // changed by you: never written again
  const filesDone = new Set();
  const given = new Set(); // names of the documents put into this form: each goes in once, also when the page rebuilds its upload field
  let filled = 0; let busy = false; let again = false; let timer; let closed = false; let box; let failed = '';
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const all = (sel, root = document, out = []) => {
    for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) all(sel, e.shadowRoot, out); }
    return out;
  };
  // Text as shown: also what a component gets from outside through a <slot>.
  const said = (e) => { const go = (n) => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName) ? '' : (n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : [...(n.shadowRoot || n).childNodes]).map(go).join(' ')); return clean(go(e)); };
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 3 && r.height > 3 && r.right > 0 && r.bottom + scrollY > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; };
  const byId = (e, ids) => clean(String(ids || '').split(/\s+/).map((id) => { const x = id && e.getRootNode().getElementById(id); return x ? x.textContent : ''; }).join(' '));
  const inputs = 'input:not([type=hidden]),select,textarea';
  const near = (els) => { // text next to the field, as long as no other field shares it
    let p = els[0].parentElement;
    for (let n = 0; p && n < 6; n++, p = p.parentElement) {
      if (!els.every((x) => p.contains(x))) continue;
      if ([...p.querySelectorAll(inputs)].some((x) => !els.includes(x))) return '';
      const c = p.cloneNode(true);
      c.querySelectorAll('select,script,style,button,[role=alert],[role=listbox]').forEach((x) => x.remove());
      if (els[0].type === 'radio') c.querySelectorAll('input').forEach((x) => { const l = x.closest('label') || (x.id && c.querySelector(`label[for="${CSS.escape(x.id)}"]`)); (l || x).remove(); });
      if (clean(c.textContent)) return clean(c.textContent);
    }
    return '';
  };
  const isCombo = (e) => e.tagName === 'INPUT' && (e.getAttribute('role') === 'combobox' || /^(list|both)$/.test(e.getAttribute('aria-autocomplete') || '') || e.getAttribute('aria-haspopup') === 'listbox');
  const pause = (n) => new Promise((ok) => setTimeout(ok, n));
  const pageText = () => { let t = document.body.innerText; for (const e of document.querySelectorAll('*')) if (e.shadowRoot) t += ' ' + all('p,span,div,label,li', e.shadowRoot).map((x) => x.textContent).join(' ').slice(0, 5000); return t; };
  // A text box with a list to choose from. Only an option that says the answer is taken; without a list the text stays.
  async function choose(e, value) {
    const v = clean(value).toLowerCase();
    const words = [['ja', 'yes'], ['nein', 'no'], ['vollzeit', 'full-time', 'full time']].find((w) => w.includes(v)) || [v];
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    const type = (t) => { setter.call(e, t); e.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: t })); };
    const shown = () => all('[role=option]').filter(visible);
    const hit = (list) => { const h = list.filter((o) => { const t = clean(o.textContent).toLowerCase(); return words.some((w) => t === w || (t.startsWith(w) && !/[a-zäöüß]/.test(t[w.length]))); }); return h.length === 1 ? h[0] : null; };
    e.focus(); e.click();
    await pause(500);
    let list = shown(); let o = hit(list);
    if (!o) { type(value); await pause(1200); list = shown(); o = hit(list); }
    if (o) { for (const n of ['mousedown', 'mouseup']) o.dispatchEvent(new MouseEvent(n, { bubbles: true, composed: true, cancelable: true })); o.click(); await pause(300); } else if (list.length) type('');
    e.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    e.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }
  const labelOf = (e) => clean([...(e.labels || [])].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('select,textarea,script,style').forEach((x) => x.remove()); return c.textContent; }).join(' '))
    || byId(e, e.getAttribute('aria-labelledby')) || clean(e.getAttribute('aria-label')) || (e.getRootNode().host && clean(e.getRootNode().host.getAttribute('label'))) || near([e]);
  const heading = (els) => { let p = els[0].parentElement; while (p && !(els.every((x) => p.contains(x)) && p.querySelector('h1,h2,h3,legend'))) p = p.parentElement; return p ? clean(p.querySelector('h1,h2,h3,legend').textContent) : ''; };
  const asked = new Map(); // drawn radio buttons: a page reuses them for its next question
  const groupLabel = (els) => {
    const g = els[0].closest('fieldset,[role=radiogroup]');
    const legend = g && els.every((x) => g.contains(x)) && (g.querySelector('legend') ? clean(g.querySelector('legend').textContent) : byId(g, g.getAttribute('aria-labelledby')) || clean(g.getAttribute('aria-label')));
    return legend || near(els);
  };
  const empty = (e) => (e.type === 'file' ? !e.files.length : e.tagName === 'SELECT' ? !e.value || e.selectedIndex <= 0 : !e.value.trim() || (e.type === 'tel' && /^\+\d{0,3}$/.test(e.value.trim())));

  // The nearest text standing above an upload box, however the page is built.
  const above = (e, plain) => {
    let b = e; while (b && !(b.getBoundingClientRect().width > 100)) b = b.parentElement || b.getRootNode().host;
    if (!b) return '';
    const r = b.getBoundingClientRect(); let best = ''; let gap = 160;
    for (const x of all('*')) {
      if (/^(SCRIPT|STYLE|OPTION)$/.test(x.tagName) || ![...x.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
      const q = x.getBoundingClientRect(); const d = r.top - q.bottom;
      if (q.width > 3 && d > -4 && d < gap && q.right > r.left && q.left < r.right && !mine(x) && !plain(clean(x.textContent))) { best = clean(x.textContent); gap = d; }
    }
    return best;
  };

  function collect() {
    const out = []; const groups = new Map();
    if (quiet && location.pathname.endsWith('/apply/personalInformation')) return out; // JOIN: your saved profile; only the phone number is corrected
    for (const e of all(inputs)) {
      const type = e.tagName === 'SELECT' ? 'select' : e.tagName === 'TEXTAREA' ? 'textarea' : isCombo(e) && ['text', 'search'].includes(e.type) ? 'combo' : e.type;
      if (e.disabled || e.readOnly || ['checkbox', 'submit', 'button', 'reset', 'image', 'password', 'search', 'range', 'color'].includes(type)) continue;
      if (type === 'radio') {
        const k = e.name || e.closest('fieldset,[role=radiogroup]');
        if (k) groups.set(k, [...(groups.get(k) || []), e]);
        continue;
      }
      if (e.closest('footer') || (e.form && e.form.querySelectorAll('input:not([type=hidden]):not([type=submit]):not([type=checkbox]),select,textarea').length <= 2 && /newsletter|subscribe|abonnier|job ?alert/i.test(`${e.form.id} ${e.form.className} ${e.form.getAttribute('action')} ${e.form.getAttribute('onsubmit')} ${e.form.textContent.length < 400 ? e.form.textContent : ''}`))) continue;
      if (type === 'file' && quiet && /\/apply\/(cv|coverLetter)$/.test(location.pathname)) continue; // JOIN: the job server swaps these files itself
      // File inputs are often invisible behind a button, but not inside a part of the page that is closed.
      if (type === 'file' && ![e, e.parentElement, e.getRootNode().host, ...(e.labels || [])].some((x) => x && x.getClientRects().length)) continue;
      if (type !== 'file' && (!visible(e) || e.tabIndex < 0 || e.closest('[aria-hidden=true]'))) continue; // hidden fields are traps for robots
      let label = labelOf(e) || heading([e]);
      const plain = (s) => /^\W*$|^\W*(?:eine |a )?(browse|choose|select|upload|attach|drop|drag|datei|dokument|durchsuchen|hochladen|(?:\+ ?)?add (?:a )?(?:file|document))(?!.*(cv|resume|lebenslauf|cover|letter|anschreiben|transcript|zeugnis))|^(oder|or)\b|\d ?[mk]b\b/i.test(s);
      if (type === 'file' && plain(label)) { // the button's text; the question stands above it
        const up = (x) => x.parentElement || x.getRootNode().host; // also out of a component's own part of the page
        let p = up(e);
        for (let n = 0; p && n < 14 && all('input[type=file]', p).length <= 1; n++, p = up(p)) { const t = all('label,legend,h2,h3,h4,h5', p).map(said).find((x) => x && !label.includes(x) && !plain(x)); if (t) { label = t; break; } }
        if (plain(label)) label = above(e, plain) || label;
      }
      out.push({ els: [e], f: { kind: type, label, name: e.name || e.id, auto: e.autocomplete, placeholder: e.placeholder || '', multiple: !!e.multiple, accept: e.accept || '', enrolment: type === 'file' && /immatrikulationsbescheinigung|certificate of enrol/i.test(pageText()) || undefined, options: type === 'select' ? [...e.options].map((o) => clean(o.textContent)) : undefined },
        required: e.required || e.getAttribute('aria-required') === 'true' || /[*✱]/.test(label) });
    }
    for (const els of groups.values()) {
      if (!els.some((e) => visible(e) || [...(e.labels || [])].some(visible))) continue;
      const label = groupLabel(els);
      out.push({ els, f: { kind: 'radio', label, name: els[0].name, options: els.map((e) => clean([...(e.labels || [])].map((l) => l.textContent).join(' ')) || clean(e.getAttribute('aria-label')) || e.value) }, required: els.some((e) => e.required) || /[*✱]/.test(label) });
    }
    const drawn = new Map(); // <div role=radio>
    for (const e of all('[role=radio]:not(input)')) if (visible(e) && !e.querySelector('input')) { const g = e.closest('[role=radiogroup],fieldset') || e.closest('form') || document.body; drawn.set(g, [...(drawn.get(g) || []), e]); }
    for (const [g, els] of drawn) {
      const label = byId(g, g.getAttribute('aria-labelledby')) || clean(g.getAttribute('aria-label')) || heading(els);
      out.push({ els, drawn: true, f: { kind: 'radio', label, name: '', options: els.map((e) => clean((e.querySelector('p') || e).textContent)) }, required: true });
    }
    return out;
  }
  const times = (x) => (x.drawn ? asked.get(x.f.label) : known.get(x.els[0])) || 0;
  const count = (x) => (x.drawn ? asked.set(x.f.label, times(x) + 1) : known.set(x.els[0], times(x) + 1));
  const isEmpty = (x) => (x.drawn ? !x.els.some((e) => e.getAttribute('aria-checked') === 'true') : x.f.kind === 'radio' ? !x.els.some((e) => e.checked) : empty(x.els[0]));
  const fileKey = (x) => x.f.label + '|' + x.f.name;

  function write(x, p) {
    const e = x.els[0];
    if (p.files) {
      const shown = pageText();
      p.files = p.files.filter((f) => !given.has(f.name) && !shown.includes(f.name)); // a page that lists its uploads shows the name
      if (!p.files.length) { filesDone.add(fileKey(x)); return false; }
      const d = new DataTransfer();
      for (const f of p.files) d.items.add(new File([Uint8Array.from(atob(f.pdf), (c) => c.charCodeAt(0))], f.name, { type: 'application/pdf' }));
      e.files = d.files;
      filesDone.add(fileKey(x));
      for (const f of p.files) given.add(f.name);
    } else if (x.f.kind === 'radio') { x.els[p.option].click(); return; } else if (x.f.kind === 'select') e.selectedIndex = p.option;
    else {
      // The original setter, so that React and Vue notice the change.
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, p.value);
    }
    e.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    e.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    if (!p.files) e.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  function show(fields) {
    const open = fields.filter((x) => x.required && isEmpty(x) && !(x.f.kind === 'file' && filesDone.has(fileKey(x))));
    const noCv = !quiet && !filesDone.size && location.hostname !== 'join.com' && !/\/apply\/(cv|coverLetter)$/.test(location.pathname) && fields.find((x) => x.f.kind === 'file' && isEmpty(x) && /lebenslauf|resume|résumé|\bcv\b|curriculum/i.test(x.f.label + ' ' + pageText()));
    if (noCv && !open.includes(noCv)) open.push(noCv); // never go on without the CV
    for (const x of fields) { const t = x.f.kind === 'radio' || x.f.kind === 'file' ? x.els[0].parentElement : x.els[0]; const o = open.includes(x) ? '2px solid #d97706' : ''; if (t && !!o !== !!t.dataset.dorkpilotOpen) { if (o) t.dataset.dorkpilotOpen = '1'; else delete t.dataset.dorkpilotOpen; t.style.outline = o; } }
    const names = open.map((x) => (x === noCv ? { f: { label: 'CV (Lebenslauf): please add it' } } : x)).map((x) => (x.f.label || x.f.name).replace(/[*✱]/g, '').trim().slice(0, 60));
    if (quiet) { chrome.runtime.sendMessage({ cmd: 'fillState', open: names, filled }); return; }
    if (closed || (!fields.length && !filled && !failed)) return;
    if (!box && failed && document.querySelector('#dorkpilot-fill')) return; // DorkPilot was reloaded and already runs here again
    if (!box) {
      for (const old of document.querySelectorAll('#dorkpilot-fill')) old.remove(); // left over from before DorkPilot was reloaded
      box = document.createElement('div');
      box.id = 'dorkpilot-fill';
      box.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:12px 14px;border-radius:10px;background:#111827;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 4px 18px #0006';
      document.documentElement.append(box);
    }
    const line = (t, bold) => { const d = document.createElement('div'); d.textContent = t; if (bold) d.style.fontWeight = '600'; return d; };
    const b = document.createElement('button');
    b.textContent = 'Close'; b.type = 'button';
    b.style.cssText = 'margin-top:8px;padding:4px 10px;border:0;border-radius:6px;background:#374151;color:#fff;font:inherit;cursor:pointer';
    b.onclick = () => { closed = true; box.remove(); };
    const learnBtn = document.createElement('button');
    learnBtn.textContent = learned || 'Learn from this page'; learnBtn.type = 'button';
    learnBtn.style.cssText = b.style.cssText + ';margin-left:8px;background:#1d4ed8';
    learnBtn.onclick = async () => { let r; try { r = await chrome.runtime.sendMessage({ cmd: 'pageLearn', page: outline() }); } catch (e) { r = { error: e.message }; } learned = r && r.ok ? 'Saved on this computer' : 'Not saved: ' + ((r && r.error) || 'try again'); learnBtn.textContent = learned; };
    box.replaceChildren(...[line(failed || `${filled} fields filled in`, true), names.length ? line('Still yours: ' + names.slice(0, 6).join(' · ') + (names.length > 6 ? ` and ${names.length - 6} more` : '')) : null,
      line('Check everything, tick the consent boxes and press send yourself.'), b, learnBtn].filter(Boolean));
  }

  // The form from top to bottom as you filled it in, only when you press the button. No passwords, hidden fields or CAPTCHA answers.
  let learned = '';
  const outline = () => {
    const out = [];
    const attrs = (e) => Object.fromEntries([...e.attributes].filter((a) => /^(id|name|type|role|placeholder|autocomplete|required|readonly|disabled|min|max|pattern|slot|lang|locale|format|formcontrolname|data-test|data-testid|aria-(label|labelledby|expanded|haspopup|autocomplete|required|invalid|checked|controls))$/.test(a.name)).map((a) => [a.name, a.value.slice(0, 120)]));
    const walk = (n, path) => {
      if (out.length >= 1500 || mine(n)) return;
      if (n.nodeType === 3) { const t = clean(n.data); if (t && n.parentElement && n.parentElement.getClientRects().length) out.push({ text: t.slice(0, 200), in: path.slice(-3).join('>') }); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|SVG|IFRAME|FOOTER)$/i.test(n.tagName) || n.id === 'dorkpilot-bar') return;
      const tag = n.tagName.toLowerCase(); const here = [...path, tag];
      if (/^(input|select|textarea)$/.test(tag)) {
        if (/^(hidden|password)$/.test(n.type) || /captcha|turnstile|token|csrf/i.test(n.name + n.id)) return;
        out.push({ field: tag, ...attrs(n), value: n.type === 'file' ? [...n.files].map((f) => f.name).join() : /checkbox|radio/.test(n.type) ? n.checked : n.value.slice(0, 300), seen: visible(n), in: here.slice(-6).join('>') });
        return;
      }
      if (tag === 'button' || tag.includes('-') || n.getAttribute('role')) out.push({ part: tag, ...attrs(n), in: here.slice(-4).join('>') });
      for (const c of tag === 'slot' && n.assignedNodes().length ? n.assignedNodes() : (n.shadowRoot || n).childNodes) walk(c, here);
    };
    walk(document.body, []);
    return { host: location.hostname, path: location.pathname, lang: document.documentElement.lang, items: out };
  };

  async function run() {
    if (busy) { again = true; return; }
    busy = true;
    try {
      const fields = collect();
      // A field is written at most twice: some pages reset their form once while loading.
      const fresh = fields.filter((x) => isEmpty(x) && !x.els.some((e) => touched.has(e)) && times(x) < (x.f.kind === 'file' ? 1 : 2) && !(x.f.kind === 'file' && filesDone.has(fileKey(x))));
      if (fresh.length) {
        const r = await chrome.runtime.sendMessage({ cmd: 'fillPlan', lang: document.documentElement.lang, fields: fresh.map((x, i) => ({ ...x.f, i })) });
        failed = (r && r.error) || '';
        const got = new Set(((r && r.plan) || []).map((p) => p.i));
        // An upload box not recognised yet gets a few more looks: its heading may appear later.
        fresh.forEach((x, i) => { if (failed) return; if (x.f.kind === 'file') known.set(x.els[0], got.has(i) ? 1 : times(x) + 0.2); else count(x); });
        const slow = (p) => fresh[p.i] && fresh[p.i].f.kind === 'combo';
        for (const p of ((r && r.plan) || []).sort((a, b) => slow(a) - slow(b))) { // lists that must open first come last
          const x = fresh[p.i];
          if (!x || !x.els[0].isConnected || !isEmpty(x) || x.els.some((e) => touched.has(e))) continue;
          if (x.f.kind === 'combo') await choose(x.els[0], p.value); else if (write(x, p) === false) continue;
          if (times(x) === 1) filled++;
        }
      }
      show(collect());
    } catch (e) { failed = 'Reload this page to fill it in again.'; observer.disconnect(); show([]); }
    busy = false;
    if (again) { again = false; later(); }
  }
  const later = () => { timer = timer || setTimeout(() => { timer = 0; run(); }, 500); }; // a page that never stops moving must not hold this up
  const mine = (n) => box && (n === box || box.contains(n));
  const observer = new MutationObserver((list) => { if (list.some((m) => !mine(m.target) && (m.type === 'attributes' ? m.target.childElementCount > 0 : [...m.addedNodes].some((n) => n.nodeType === 1 && !mine(n))))) later(); });
  observer.observe(document.documentElement, { childList: true, subtree: true, attributes: true, attributeFilter: ['hidden', 'class', 'style', 'aria-hidden'] }); // tabs and steps that open
  setTimeout(() => observer.disconnect(), 15 * 60000);
  for (const t of ['input', 'change']) document.addEventListener(t, (e) => { if (e.isTrusted) { touched.add(e.composedPath()[0]); later(); } }, true);
  // An option you choose yourself is remembered for the same question on the next form.
  const learn = (e) => {
    if (!e.isTrusted || quiet) return;
    const t = e.composedPath()[0];
    const has = (el) => el === t || el.contains(t) || [...(el.labels || [])].some((l) => l.contains(t));
    const x = collect().find((y) => y.f.kind === (e.type === 'click' ? 'radio' : 'select') && y.els.some(has));
    const answer = x && x.f.options[x.f.kind === 'radio' ? x.els.findIndex(has) : x.els[0].selectedIndex];
    if (!answer || x.f.label.length < 8 || (x.f.kind === 'select' && x.els[0].selectedIndex === 0) || told.get(x.f.label) === answer) return;
    told.set(x.f.label, answer);
    chrome.runtime.sendMessage({ cmd: 'fillLearn', lang: document.documentElement.lang, field: { ...x.f, i: 0 }, answer }).catch(() => {});
  };
  const told = new Map();
  for (const t of ['click', 'change']) document.addEventListener(t, learn, true);
  window.dorkpilotFill = () => { closed = false; if (box) document.documentElement.append(box); run(); };
  setTimeout(run, 800); // lets the page's own scripts take over its form first
  setTimeout(later, 3000);
}
