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
  [/^(?!.*(abroad|ausland|abgeschlossen|abgeschlossene|completed|abschlie|beendet|ferien|break)).*((welche\w*|aktuelle\w*|which|what|current).{0,20}semester|fachsemester)|^semester$/, 'semester'],
  [/(at least|über|mindestens|over) 18\b|\b18 (years|jahre)|volljährig/, 'adult', { only: CHOICE }],
  [/^(?!.*(permit|visa|visum|erlaubnis|\boder\b|\bor\b)).*(\beu[- ]?(bürger|citizen|national)|citizen of (the eu|an eu|the european))/, 'eu', { only: CHOICE }],
  [/^(?!.*(\b(two|three|2|3|18|24)\b.{0,12}(year|jahr|month|monat))).*((confirm|bestätig).{0,80}(enrol|immatrikul)|(remain|stay) enrolled|weiterhin (immatrikuliert|eingeschrieben))/, 'enrolled', { only: CHOICE }],
  [/^(?!.*(\b(5|five|fünf)\b.{0,8}(day|tag)|full.?time|vollzeit)).*((aware|commit|confirm|bestätig|einverstanden|can you|could you|kannst du|können sie|feasible|possible|möglich).{0,140}(on.?site|presence|\boffice\b|büro|vor ort|präsenz)|(days?|tage?) (per|a|pro|die|in der) (week|woche).{0,30}(in|at|from|bei) (our|the|unser).{0,60}(commit|feasible|possible|okay|möglich))/, 'office', { only: CHOICE }],
  [/^(?!.*(support|assist|unterstütz|paket|package|cost|kosten)).*(umzuziehen|umzug|relocate|willing to move)/, 'relocate', { only: CHOICE }],
  [/(communicate|converse|verständig\w*|kommunizier\w*).{0,20}\b(german|deutsch)\b|\b(auf )?deutsch.{0,20}(kommunizier|verständig)/, 'german', { only: CHOICE }],
  [/^(?!.*(before we|partner|friend)).*have you (ever )?worked (for|at|with|in).{0,80}(before|subsidiar|past|previously)/, 'worked_before', { only: CHOICE }],
  [/^(?!.*(break|ferien|semesterfrei)).*(stunden|hours).{0,25}(woche|week)/, 'hours', { only: CHOICE }],
  [/\b(it|edv|tech\w*|software|programmier\w*)\b.{0,20}(kenntnis|skill|tools)|(which|welche).{0,30}\b(tools|technologies|technologien|programming languages|programmiersprachen)\b/, 'skills', { only: CHOICE }],
  [/sponsor/, 'sponsorship', { only: CHOICE }],
  [/(need|require|benötig|brauch).{0,40}(permit|visa|visum|erlaubnis|genehmigung)/, null],
  [/(which|what|welche).{0,20}(work (permit|authori)|arbeitserlaubnis)|which (applies|of these).{0,20}you\b|visa (status|situation)|aufenthaltsstatus|work authori[sz]ation status/, 'permit_kind', { only: CHOICE }],
  [/(type|kind|art).{0,30}(expir|valid|gültig|ablauf)/, 'permit_full', { not: CHOICE }],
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
  [/(in der lage|bereit|möglich|\bable\b|willing|can you).{0,80}(vor ort|on.?site|in person|präsenz)/, 'office', { only: CHOICE }],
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
  [/^(stadt|ort|city|town|location)$|^location \(?city\)?|^(city|stadt) \((location|ort|wohnort)\)|wohnort|(current|your) (location|city)|(where are you|you are) (currently )?(living|based|located)|aktueller standort|place of residence/, 'city'],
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
      if (n >= 0 && !(options || []).some((x) => LANGUAGE_AT.test(x.toUpperCase()))) return value === 'B2' && /^(gut|gute|good)\b/.test(o); // a list in words only
      if (n >= 0) return c.length > 0 && n >= Math.min(...c) && n <= Math.max(...c);
      return (!c.length || v === 'fluent') && (v === 'native' ? /native|mutterspr/ : (options || []).some((x) => /flie(ß|ss)end|fluent/i.test(x)) ? /flie(ß|ss)end|fluent/ : /verhandlungssicher/).test(o) && !/nicht|not /.test(o);
    };
  } else if (key === 'permit_kind') {
    fits = { 'i do not need one': (o) => /(don'?t|do not) (need|require)|no permit|eu citizen|eu-bürger|benötige kein/.test(o), 'i have a visa or residence permit': (o) => /(hold|have) a.{0,20}(visa|permit)|habe (ein|eine).{0,30}(visum|erlaubnis|titel)/.test(o) && !/not|unbefrist|uneingeschr|unrestricted|unlimited|permanent|gebunden|employer|sponsor/.test(o), 'i do not have one yet': (o) => /(don'?t|do not).{0,15}(hold|have)|habe kein/.test(o) }[v];
  } else if (key === 'hours' || key === 'semester') { // "20", "16-20 Stunden", "5. Semester"; never "more than 20"
    const n = Number(v);
    fits = (o) => { const x = (o.match(/\d+/g) || []).map(Number); return n > 0 && !/mehr|more|über|over|less|weniger|unter|under|>|</.test(o) && (x.length === 1 ? x[0] === n : x.length === 2 && x[0] <= n && x[1] >= n); };
  } else if (key === 'heard') { const words = SAME.find((s) => s.includes(v)) || [v]; fits = (o) => words.some((w) => o === w || o.startsWith(w + ' ')); }
  else if (key === 'start') fits = (o) => v === 'now' && /^(immediate|sofort|ab sofort)/.test(o);
  else {
    const words = SAME.find((s) => s.includes(v)) || [v];
    fits = (o) => words.includes(o);
  }
  const hits = (options || []).map((o, i) => (v && fits(norm(o)) ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0] : -1;
}

// "Immediately" on a weekend or public holiday means the next working day.
function workday(d) { while ([0, 6].includes(d.getDay()) || ['1-1', '5-1', '10-3', '12-25', '12-26'].includes(`${d.getMonth() + 1}-${d.getDate()}`)) d.setDate(d.getDate() + 1); return d; }

const isGerman = (f, ctx) => ctx.lang === 'de' || /[äöüß]|\b(dein|deine|ihre?|wann|wie|welche|bitte|gehalt|startdatum|starttermin|warum|wieso|uns)\b/.test(norm(f.label));

// What follows from your details, so that you need not enter it. Your own entry always wins.
function withDerived(me, now) {
  const v = me.values || {}; const d = new Date(now); const add = {};
  const [hour, hours] = [Number(String(v.salary_hour || '').replace(',', '.')), Number(v.hours)];
  if (hour > 0 && hours > 0) { add.salary_year = String(Math.round(hour * hours * 52)); add.salary_month = String(Math.round(hour * hours * 52 / 12)); } // for your hours per week
  const from = /^(\d{4})-(\d\d)/.exec(((((me.history || {}).en || {}).education) || {}).from || '');
  const half = (y, m) => y * 2 + (m >= 10 ? 1 : m >= 3 ? 0 : -1); // terms begin in March and October
  if (from && v.enrolled === 'yes') { const n = half(d.getFullYear(), d.getMonth() + 1) - half(+from[1], +from[2]) + 1; if (n > 0 && n < 20) add.semester = String(n); }
  if (/^\d{4}-\d\d-\d\d$/.test(v.birth_date || '')) add.adult = `${d.getFullYear() - 18}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` >= v.birth_date ? 'yes' : 'no';
  if (/^(indian|indisch|indien|india)$/i.test(v.nationality || '')) add.eu = 'no'; else if (/^(german|deutsch)$/i.test(v.nationality || '')) add.eu = 'yes';
  return { ...me, values: { ...v, ...Object.fromEntries(Object.entries(add).filter(([k]) => !v[k])) }, derived: add };
}

function textFor(key, v, f, ctx) {
  const de = isGerman(f, ctx); // the question decides if the page names no language
  const now = new Date(ctx.now);
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const [, road, number] = /^(.*?)\s+(\d+\s*[a-z]?)$/i.exec(v.street || '') || [null, v.street, ''];
  if (f.kind === 'calendar') { // a day must be chosen, so only details that are a day
    if (key === 'start') return v.start && v.start > iso(now) ? v.start : iso(workday(new Date(now)));
    return ['birth_date', 'permit_until'].includes(key) ? v[key] || '' : '';
  }
  if (key === 'permit_full') return /permit|visa|visum|aufenthalt|erlaubnis/.test(norm(f.label)) && v.permit_note && v.permit_until ? `${v.permit_note}, ${de ? 'gültig bis' : 'valid until'} ${v.permit_until.split('-').reverse().join('.')}` : ''; // only with both parts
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
  if (['salary_month', 'salary_year'].includes(key)) { const n = { salary_month: ['month', 'Monat'], salary_year: ['year', 'Jahr'] }[key]; return f.kind === 'number' ? x.replace(',', '.') : de ? `${x} € brutto pro ${n[1]}${ctx.derived && ctx.derived[key] === x ? ` (bei ${v.hours} Stunden pro Woche)` : ''}` : `€${x} gross per ${n[0]}${ctx.derived && ctx.derived[key] === x ? ` (${v.hours} hours per week)` : ''}`; }
  if (['yes', 'no'].includes(x)) return de ? { yes: 'Ja', no: 'Nein' }[x] : { yes: 'Yes', no: 'No' }[x];
  if (['strength', 'achievement'].includes(key)) return de ? v[key + '_de'] : x;
  if (key === 'ai_tools' && de) return '';
  if (key === 'hours') return x;
  if (key === 'country' && de && norm(x) === 'germany') return 'Deutschland';
  if (['german', 'english'].includes(key) && !LEVELS.includes(x)) return de ? { fluent: 'fließend', native: 'Muttersprache' }[x] : x;
  return x;
}

// -> places of the options that name only tools you know. "Git / Jenkins" is not taken when you know only one of them.
export function pickSkills(skills, options) {
  const known = (s) => /^(skript\w*|scripting|scripts?|grundkenntnisse|basics?|kenntnisse|programmierung|programming|administration)$/.test(s) || skills.some(([name, rx]) => s === name.toLowerCase() || new RegExp(rx, 'i').test(s));
  return (options || []).map((o, i) => {
    const s = norm(o).replace(/\(.*?\)/g, ' ').trim();
    if (!s || /^(kein|no\b|none|other|andere|sonstige)|expert|advanced|fortgeschritten|sehr gut|mehrj/.test(s)) return -1;
    return s.split(/[/,;&+]|\b(?:und|and|oder|or)\b/).map((x) => x.trim()).filter(Boolean).every(known) ? i : -1;
  }).filter((i) => i >= 0);
}

// fields: [{ i, kind, label, name, auto, placeholder, options, multiple, accept }]
// me: { values, extra } from the job server. ctx: { lang, heard, files, now }
// -> [{ i, value } | { i, option } | { i, files: ['cv', 'letter'] }]; fields left to you are not in it.
export function planFill(fields, about, ctx = {}) {
  const c = { now: Date.now(), lang: 'en', files: false, ...ctx, hasHouse: fields.some((f) => keyFor(f) === 'house') };
  const me = withDerived(about, c.now);
  c.derived = me.derived;
  const extra = (me.extra || []).map((x) => ({ q: norm(x.question), a: x.answer })).filter((x) => x.q.length >= 4);
  const period = fields.some((f) => /^(end|bis|ende)\b|end ?dat/.test(norm(f.label))); // "start" and "end" of a job or study, not of this one
  const out = [];
  for (const f of fields) {
    if (f.kind === 'file') {
      const t = norm(f.label) + ' ' + normName(f.name);
      if (/autofill|automatisch ausfüllen/.test(t)) continue; // the site would write over the fields
      const cv = /lebenslauf|resume|résumé|\bcv\b|curriculum/.test(t);
      const letter = /anschreiben|cover ?letter|motivation/.test(t);
      const marks = !cv && !letter && /notenspiegel|notenübersicht|leistungs(übersicht|nachweis)|transcript|zeugnis/.test(t) && (me.documents || []).includes('transcript');
      const files = marks ? ['transcript'] : cv && letter ? (f.multiple ? ['cv', 'letter'] : ['cv']) : cv ? ['cv'] : letter ? ['letter'] : [];
      const has = (n) => (me.documents || []).includes(n);
      // No box for a cover letter: it goes to "Other". A required box only called "Certificate" gets your grades, else the enrolment certificate.
      if (!files.length && f.noLetter && /^\W*(others?|other (documents?|files?|attachments?)|sonstiges?|sonstige (dokumente|unterlagen|dateien|anhänge)|andere (dokumente|unterlagen)|weitere (dokumente|unterlagen|dateien|anhänge)|additional (documents?|files?|attachments?))\W*(\(?(optional|freiwillig|required|erforderlich)\)?)?\W*$/.test(norm(f.label))) files.push('letter');
      if (!files.length && f.needed && /^\W*(recent |aktuelle )?(certificates?|bescheinigung(en)?|nachweise?)\W*(\(?(required|erforderlich|pflichtfeld)\)?)?\W*$/.test(norm(f.label))) { const n = ['transcript', 'enrolment'].find(has); if (n) files.push(n); }
      if (!files.length && f.enrolment && /zusätzliche (anhänge|unterlagen|dokumente)|weitere (anhänge|unterlagen|dokumente)|additional (attachments|documents|files)/.test(t)) {
        const more = ['letter', (me.documents || []).includes('enrolment') && 'enrolment', (me.documents || []).includes('transcript') && 'transcript'].filter(Boolean);
        files.push(...(f.multiple ? more : more.slice(-1)));
      }
      if (c.files && files.length && (!f.accept || /pdf|\*\/\*|application\/\*/i.test(f.accept))) out.push({ i: f.i, files });
      continue;
    }
    const label = norm(f.label);
    const own = label && extra.find((x) => (label === x.q || (x.q.length >= 12 && label.includes(x.q))) && (!CHOICE.includes(f.kind) || pickOption('extra', x.a, f.options) >= 0)); // an answer that is no option belongs to another question
    if (f.kind === 'textarea' && c.message && /interesse am unternehmen bekunden|let the company know about your interest|(message|nachricht).{0,12}hiring|hiring.?team/.test(label) && !own) { out.push({ i: f.i, value: c.message }); continue; }
    // "Why do you want to work here?": the text of the letter written for this ad, when it is in the same language.
    if (!own && f.kind === 'textarea' && Array.isArray(c.why) && c.why.length && (c.whyLang === 'de') === isGerman(f, c) && !/leave|leaving|verlassen|gap|lücke|hire you|dich einstellen/.test(label)
      && /(warum|wieso|why).{0,80}(\bus\b|\buns\b|bewirb|bewerb|arbeiten|interess|join|apply|role|rolle|stelle|position|company|unternehmen|work)|^(deine |ihre |your )?motivation\b|was reizt|what (excites|interests|attracts|motivates) you/.test(label)) {
      const parts = [...c.why]; while (parts.length > 1 && parts.join('\n\n').length > (f.max || 1500)) parts.pop();
      const value = parts.join('\n\n'); if (value.length <= (f.max || 1500)) { out.push({ i: f.i, value }); continue; }
    }
    const key = own ? 'extra' : keyFor(f);
    if (!key || (key === 'start' && period && /^(start|beginn)/.test(label))) continue;
    if (key === 'skills') { const options = f.many && f.kind === 'select' ? pickSkills(me.skills || [], f.options) : []; if (options.length) out.push({ i: f.i, options }); continue; }
    if (CHOICE.includes(f.kind)) {
      let value = own ? own.a : key === 'heard' ? c.heard : me.values[key];
      if (key === 'start') value = textFor('start', { ...me.values, notice: '' }, { kind: 'date' }, c) === textFor('start', {}, { kind: 'date' }, c) ? 'now' : '';
      const asked = LANGUAGE_AT.exec(f.label || ''); // "German at B2 level or higher?" yes / no
      const wanted = key === 'hours' && f.options.some((o) => /^(yes|ja)\b/.test(norm(o))) && /(\d+)(?!.*\d)/.exec(label); // "Can you work 20 hours per week?" yes / no
      if (wanted) value = Number(wanted[1]) <= Number(value) ? 'yes' : '';
      if (['german', 'english'].includes(key) && asked && LEVELS.includes(value) && f.options.some((o) => /^(yes|ja)\b/.test(norm(o)))) value = LEVELS.indexOf(value) >= LEVELS.indexOf(asked[0]) ? 'yes' : 'no';
      // A list with an own entry for students: that one, not the general "I hold a permit".
      const student = key === 'permit_kind' && /student|studi/i.test(me.values.permit_note || '') ? f.options.map((o, i) => (/student (residence permit|visa)|(residence permit|visa) for (students|study)|currently enrolled at a university in germany|studierendenvisum|studentenvisum|zu studienzwecken|zum studium/.test(norm(o)) && !/\b(not|kein|keine|post-study)\b/.test(norm(o)) ? i : -1)).filter((i) => i >= 0) : [];
      const option = student.length === 1 ? student[0] : pickOption(key, value, f.options);
      if (option >= 0) out.push({ i: f.i, option });
    } else {
      const value = own ? own.a : textFor(key, me.values, f, c);
      if (value && !(f.kind === 'number' && !/^\d+([.,]\d+)?$/.test(value)) && !(['date', 'calendar'].includes(f.kind) && !/^\d{4}-\d\d-\d\d$/.test(value))) out.push({ i: f.i, value });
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
  const planned = new Set(); // questions a rule had an answer for
  const given = new Set(); // names of the documents put into this form: each goes in once, also when the page rebuilds its upload field
  let filled = 0; let busy = false; let again = false; let timer; let closed = false; let box; let failed = '';
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, 300);
  const all = (sel, root = document, out = []) => {
    for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) all(sel, e.shadowRoot, out); }
    return out;
  };
  const within = (sel, h) => [...all(sel, h), ...(h.shadowRoot ? all(sel, h.shadowRoot) : [])]; // also in its own component
  // Text as shown: also what a component gets from outside through a <slot>.
  const said = (e) => { const go = (n) => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName) ? '' : (n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : [...(n.shadowRoot || n).childNodes]).map(go).join(' ')); return clean(go(e)); };
  const visible = (e) => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 3 && r.height > 3 && r.right > 0 && r.bottom + scrollY > 0 && s.visibility !== 'hidden' && s.opacity !== '0'; };
  const byId = (e, ids) => clean(String(ids || '').split(/\s+/).map((id) => { const x = id && e.getRootNode().getElementById(id); return x ? clean(x.textContent) + (/\p{L}/u.test(x.textContent) ? '' : said(x)) : ''; }).join(' '));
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
  const press = (e) => { for (const n of ['pointerdown', 'mousedown', 'pointerup', 'mouseup']) e.dispatchEvent(new (n[0] === 'p' ? PointerEvent : MouseEvent)(n, { bubbles: true, composed: true, cancelable: true, button: 0, ...(n[0] === 'p' ? { pointerType: 'mouse', isPrimary: true } : {}) })); if (e.click) e.click(); else e.dispatchEvent(new MouseEvent('click', { bubbles: true, composed: true, cancelable: true })); };
  const leave = (e) => { e.dispatchEvent(new Event('change', { bubbles: true, composed: true })); e.dispatchEvent(new FocusEvent('blur', { composed: true })); e.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true })); };
  const type = (e, t) => { Object.getOwnPropertyDescriptor(e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(e, t); e.dispatchEvent(new InputEvent('input', { bubbles: true, composed: true, data: t })); };
  // A search box built as a component often says so only in its name.
  const searches = (e) => { let h = e.getRootNode().host; for (let n = 0; h && n < 12 && within(inputs, h).length === 1; n++, h = h.parentElement || h.getRootNode().host) if (/autocomplete|typeahead|combobox|multi-?select|field-(multi-?)?select/i.test(h.tagName)) return true; return false; };
  // A text box with a list to choose from. Only an option that says the answer is taken; without a list the text stays.
  // o.hint: decides between places of the same name. o.free: your own text may stay when the list does not have it.
  const seenOptions = new Map(); const manyDone = new Set(); const looked = new Set();
  const planFor = async (f) => { const r = await chrome.runtime.sendMessage({ cmd: 'fillPlan', lang: document.documentElement.lang, fields: [{ ...f, i: 0 }] }); return ((r && r.plan) || [])[0]; };
  // What you chose in a list for several answers stands beside the empty box, as small labels.
  const hasChips = (e) => { let h = e.getRootNode().host || e.parentElement; for (let n = 0; h && n < 8 && within(inputs, h).length === 1; n++, h = h.parentElement || h.getRootNode().host) if (within('*', h).some((x) => /(^|[-_\s])(chip|tag|token|pill)s?([-_\s]|$)/i.test(x.tagName + ' ' + (x.getAttribute('class') || '')) && visible(x) && said(x))) return true; return false; };
  // Some lists (react-select, as on Greenhouse) show the choice beside the box, which stays empty.
  const picked = (e) => { let h = e.parentElement; for (let n = 0; h && n < 6 && within(inputs, h).filter((x) => x.tabIndex >= 0).length === 1; n++, h = h.parentElement) if (all('[class*="single-value"],[class*="singleValue"],[class*="multi-value"],[class*="multiValue"]', h).some((x) => visible(x) && said(x))) return true; return false; };
  const PLACE = /^\W*(location|city|stadt|ort|wohnort|standort|where do you live)\b/i;
  async function choose(e, value, o = {}) {
    const v = clean(value).toLowerCase();
    const words = [['ja', 'yes'], ['nein', 'no'], ['vollzeit', 'full-time', 'full time']].find((w) => w.includes(v)) || [v];
    const word = (x) => clean(x.textContent) || said(x); // letters marked in the middle of a word do not split it
    const says = (x) => { const t = word(x).toLowerCase(); return words.some((w) => t === w || (t.startsWith(w) && !/[a-zäöüß]/.test(t[w.length]))); };
    const before = new Set(all('*').filter(visible));
    const shown = () => {
      const list = all('[role=option]').filter(visible);
      if (list.length) return list;
      const r = e.getBoundingClientRect(); // a list without roles: what newly appeared under the box and says the answer
      const fresh = all('*').filter((x) => !before.has(x) && visible(x) && !mine(x) && (() => { const q = x.getBoundingClientRect(); return q.top > r.bottom - 8 && q.top < r.bottom + 420 && q.right > r.left && q.left < r.right; })() && word(x).length < 120 && says(x));
      return [...new Map(fresh.map((x) => [word(x), x])).values()]; // the innermost of each
    };
    const hit = (list) => {
      let h = list.filter(says);
      if (h.length > 1 && o.hint) { h = h.filter((x) => new RegExp(o.hint, 'i').test(word(x))).sort((a, b) => word(a).length - word(b).length); return h[0] || null; }
      return h.length === 1 ? h[0] : null;
    };
    e.focus(); e.click();
    await pause(500);
    if (isCombo(e) && !shown().length && e.getAttribute('aria-expanded') !== 'true') { e.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true, cancelable: true, button: 0 })); await pause(400); } // opens on the press, not on the click
    let list = shown(); let x = hit(list);
    if (o.ask && list.length && list.length <= 60) { // the planner sees the options of the opened list
      seenOptions.set(o.ask.label, list.map(word));
      if (!x) {
        const p = await planFor({ ...o.ask, kind: 'select', options: list.map(word) });
        if (p && p.options) { // several may be chosen
          const want = p.options.map((i) => word(list[i])); let n = 0;
          for (const w of want) {
            let y = shown().find((z) => word(z) === w); if (!y) { e.focus(); e.click(); await pause(500); y = shown().find((z) => word(z) === w); }
            if (y && y.getAttribute('aria-selected') !== 'true') { press(y); n++; await pause(300); } else if (y) n++;
          }
          if (n) manyDone.add(o.ask.label);
          e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })); leave(e); return;
        }
        if (p && p.option >= 0) x = list[p.option];
      }
    }
    if (!x && o.look) { e.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true })); leave(e); return; }
    if (!x) { type(e, value); for (let n = 0; n < (searches(e) || isCombo(e) ? 14 : 5) && !x; n++) { await pause(250); list = shown(); if (n > 1) x = hit(list); } }
    if (x) { press(x); await pause(300); } else if (list.length && !o.free) type(e, '');
    leave(e);
  }
  const words = (s) => (/\p{L}/u.test(s || '') ? s : ''); // a label of only "*" says nothing: its text then stands in a slot or beside it
  const labelOf = (e) => words(clean([...(e.labels || [])].map((l) => { const c = l.cloneNode(true); c.querySelectorAll('select,textarea,script,style').forEach((x) => x.remove()); return c.textContent; }).join(' ')))
    || words(clean([...(e.labels || [])].map((l) => (l.contains(e) ? '' : said(l))).join(' '))) || words(byId(e, e.getAttribute('aria-labelledby'))) || words(clean(e.getAttribute('aria-label'))) || words(e.getRootNode().host && clean(e.getRootNode().host.getAttribute('label'))) || words(near([e]))
    || (!/file|radio|checkbox/.test(e.type) ? beside(e) : '');
  // The line of text right above a field, whole, also when a translated page has cut it into pieces.
  const beside = (e) => {
    let x = above(e, (s) => !words(s), 30, true); if (!x) return '';
    for (let n = 0; n < 8; n++) { const p = x.parentElement || x.getRootNode().host; if (!p || p.getBoundingClientRect().height > 90 || all(inputs, p).length) break; x = p; }
    return words(said(x));
  };
  const isPlace = (e) => !!e.getRootNode().host && /^(city|stadt|ort|wohnort)\b/i.test(labelOf(e)); // in a component: nearly always a search
  const heading = (els) => { let p = els[0].parentElement; while (p && !(els.every((x) => p.contains(x)) && p.querySelector('h1,h2,h3,legend'))) p = p.parentElement; return p ? clean(p.querySelector('h1,h2,h3,legend').textContent) : ''; };
  const asked = new Map(); // drawn radio buttons: a page reuses them for its next question
  const groupLabel = (els) => {
    const g = els[0].closest('fieldset,[role=radiogroup]');
    const legend = g && els.every((x) => g.contains(x)) && (g.querySelector('legend') ? clean(g.querySelector('legend').textContent) : byId(g, g.getAttribute('aria-labelledby')) || clean(g.getAttribute('aria-label')));
    return words(legend) || words(near(els)) || beside(els[0]);
  };
  const empty = (e) => (e.type === 'file' ? !e.files.length : e.tagName === 'SELECT' ? !e.value || e.selectedIndex <= 0 : !e.value.trim() || (e.type === 'tel' && /^\+\d{0,3}$/.test(e.value.trim())));

  // The nearest text standing above an upload box, however the page is built.
  const above = (e, plain, far = 160, element = false) => {
    let b = e; while (b && !(b.getBoundingClientRect().width > 100)) b = b.parentElement || b.getRootNode().host;
    if (!b) return '';
    const r = b.getBoundingClientRect(); let best = ''; let from = null; let gap = far;
    for (const x of all('*')) {
      if (/^(SCRIPT|STYLE|OPTION)$/.test(x.tagName) || ![...x.childNodes].some((n) => n.nodeType === 3 && n.data.trim())) continue;
      const q = x.getBoundingClientRect(); const d = r.top - q.bottom;
      if (q.width > 3 && d > -4 && d < gap && q.right > r.left && q.left < r.right && !mine(x) && !plain(clean(x.textContent))) { best = clean(x.textContent); from = x; gap = d; }
    }
    return element ? from : best;
  };

  // A calendar that is always open, without a field: a question of its own. -> { box, month, days } or null
  const days = (g) => all('button,[role=gridcell],td', g).filter((x) => visible(x) && /^\d{1,2}$/.test(said(x)) && !x.querySelector('button'));
  const calendar = (g) => {
    if (!visible(g) || g.closest('[role=dialog],[data-radix-popper-content-wrapper]') || days(g).length < 28) return null;
    for (let p = g; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/fixed|absolute/.test(s.position) && p.getBoundingClientRect().width < 420) return null; } // a picker that pops up belongs to its field
    let box = g;
    for (let n = 0; box && n < 6; n++, box = box.parentElement) {
      const parts = all('*', box).filter((x) => visible(x) && x.tagName !== 'OPTION').map((x) => (x.tagName === 'SELECT' ? clean((x.selectedOptions[0] || {}).textContent) : x.querySelector('select') ? '' : said(x)));
      const whole = [clean(g.getAttribute('aria-label')), ...parts].map(monthOf).find((m) => m !== null);
      const name = parts.find((s) => monthOf(s + ' 2000') !== null && !/\d/.test(s) && s.length > 2); const year = parts.find((s) => /^(19|20)\d\d$/.test(s));
      const month = name && year ? monthOf(`${name} ${year}`) : whole;
      if (month !== undefined && month !== null) return { box, month };
    }
    return null;
  };
  const calendars = () => all('[role=grid],table').filter((g) => !g.querySelector('[role=grid],table')).map((g) => ({ g, ...calendar(g) })).filter((c) => c.box);
  const chosen = (g) => all('[aria-selected=true],[aria-pressed=true],[aria-checked=true],[data-selected=true]', g).some((x) => /^\d{1,2}$/.test(said(x)));
  async function pickDay(label, iso) {
    const [y, m, d] = iso.split('-').map(Number); const want = y * 12 + m - 1;
    const find = () => calendars().find((c) => heading([c.box]) === label);
    for (let n = 0; n < 1300; n++) {
      const c = find(); if (!c) return;
      if (c.month === want) {
        const list = days(c.g); const first = list.findIndex((x) => said(x) === '1'); // before it: the end of the last month
        const day = list[first + d - 1];
        if (first < 0 || !day || said(day) !== String(d) || day.disabled || day.getAttribute('aria-disabled') === 'true') return;
        press(day); await pause(400); return;
      }
      const top = days(c.g)[0].getBoundingClientRect().top;
      const bs = all('button,[role=button]', c.box).filter((x) => visible(x) && !x.disabled && x.getBoundingClientRect().bottom < top && !/\d/.test(said(x)) && monthOf(said(x) + ' 2000') === null).sort((a, b) => a.getBoundingClientRect().left - b.getBoundingClientRect().left);
      if (bs.length < 2) return;
      press(c.month > want ? bs[0] : bs[bs.length - 1]);
      for (let k = 0; k < 20; k++) { await pause(50); const x = find(); if (x && x.month !== c.month) break; if (k === 19) return; }
    }
  }

  // Also when the group stands in a component and its buttons come in through a slot.
  const around = (e, sel) => { for (let p = e, n = 0; p && n < 20; n++) { p = p.assignedSlot || p.parentElement || p.getRootNode().host; if (p && p.matches(sel)) return p; } return null; };
  function collect() {
    const out = []; const groups = new Map(); const cals = calendars();
    if (quiet && location.pathname.endsWith('/apply/personalInformation')) return out; // JOIN: your saved profile; only the phone number is corrected
    for (const e of all(inputs)) {
      const type = e.tagName === 'SELECT' ? 'select' : e.tagName === 'TEXTAREA' ? 'textarea' : (isCombo(e) || searches(e) || isPlace(e)) && ['text', 'search'].includes(e.type) ? 'combo' : e.type;
      if (e.disabled || e.readOnly || ['checkbox', 'submit', 'button', 'reset', 'image', 'password', 'search', 'range', 'color'].includes(type)) continue;
      if (cals.some((c) => c.box.contains(e))) continue; // its month and year lists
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
      out.push({ els: [e], f: { many: /mehrfach|multiple|(select|check) all|all that apply|alle zutreffenden/i.test(label) || undefined, kind: type, label, max: e.maxLength > 0 ? e.maxLength : undefined, name: e.name || e.id, auto: e.autocomplete, placeholder: e.placeholder || '', multiple: !!e.multiple, accept: e.accept || '', enrolment: type === 'file' && /immatrikulationsbescheinigung|certificate of enrol/i.test(pageText()) || undefined, options: type === 'select' ? [...e.options].map((o) => clean(o.textContent)) : undefined },
        required: e.required || e.getAttribute('aria-required') === 'true' || /[*✱]/.test(label) });
    }
    const noLetter = !out.some((x) => ['file', 'textarea'].includes(x.f.kind) && /cover|anschreiben|motivation/i.test(x.f.label));
    for (const x of out) if (x.f.kind === 'file') { x.f.noLetter = noLetter || undefined; x.f.needed = x.required || /\((required|erforderlich)\)/i.test(x.f.label) || undefined; }
    for (const els of groups.values()) {
      if (!els.some((e) => visible(e) || [...(e.labels || [])].some(visible))) continue;
      const label = groupLabel(els);
      out.push({ els, f: { kind: 'radio', label, name: els[0].name, options: els.map((e) => clean([...(e.labels || [])].map((l) => l.textContent).join(' ')) || said({ nodeType: 1, tagName: 'X', childNodes: [...(e.labels || [])] }) || clean(e.getAttribute('aria-label')) || e.value) }, required: els.some((e) => e.required) || /[*✱]/.test(label) });
    }
    for (const c of cals) { const label = heading([c.box]); if (label) out.push({ els: [c.g], drawn: true, calendar: true, f: { kind: 'calendar', label, name: '' }, required: true }); }
    const drawn = new Map(); // <div role=radio>
    for (const e of all('[role=radio]:not(input)')) if (visible(e) && !e.querySelector('input')) { const g = e.closest('[role=radiogroup],fieldset') || around(e, '[role=radiogroup],fieldset') || e.closest('form') || document.body; drawn.set(g, [...(drawn.get(g) || []), e]); }
    for (const [g, els] of drawn) {
      const label = words(byId(g, g.getAttribute('aria-labelledby'))) || words(clean(g.getAttribute('aria-label'))) || heading(els);
      out.push({ els, drawn: true, f: { kind: 'radio', label, name: '', options: els.map((e) => clean((e.querySelector('p') || e).textContent) || said(e)) }, required: true });
    }
    return out;
  }
  const times = (x) => (x.drawn ? asked.get(x.f.label) : known.get(x.els[0])) || 0;
  const count = (x) => (x.drawn ? asked.set(x.f.label, times(x) + 1) : known.set(x.els[0], times(x) + 1));
  // Pages that build their upload box anew list the files beside it. That box is filled, also when you added the file yourself.
  const listed = (x) => {
    const e = x.els[0]; const own = clean(x.f.label).slice(0, 60); let h = e.parentElement;
    for (let n = 0; h && n < 6 && within('input[type=file]', h).length === 1; n++, h = h.parentElement || h.getRootNode().host) {
      const t = said(h);
      if (/[\p{L}\d_)-]\.(pdf|docx?|odt|jpe?g|png)\b/iu.test(t) && within('button,[role=button],svg,a', h).length > 0) return true;
      if (!own || t.includes(own)) return false; // with its title the box ends: what stands further out belongs to other boxes
    }
    return false;
  };
  const isEmpty = (x) => (x.f.kind === 'file' && !x.els[0].files.length && listed(x) ? false : x.f.kind === 'combo' && x.f.many && (manyDone.has(x.f.label) || hasChips(x.els[0])) ? false : x.f.kind === 'combo' && picked(x.els[0]) ? false : x.calendar ? !chosen(x.els[0]) : x.drawn ? !x.els.some((e) => e.getAttribute('aria-checked') === 'true') : x.f.kind === 'radio' ? !x.els.some((e) => e.checked) : empty(x.els[0]));
  const fileKey = (x) => x.f.label + '|' + x.f.name;

  // ---------- Uploads ----------
  // A page may lose a file: its uploader was not ready yet, or the upload failed. So every file is looked for afterwards and put in again when it is not there.
  const uploads = new Map(); // fileKey -> { files, names, tries, first: the page before, text: before the last try, old: its messages, at, bad }
  const UPLOAD_ERROR = /cannot read propert|is not a function|uploadfile|(failed|error|unable|could ?n.t|problem|went wrong).{0,40}(upload|attach|file)|(upload|attach|file)\w*.{0,30}(failed|error|unsuccessful|went wrong)|(hochladen|upload|datei).{0,40}(fehlgeschlagen|fehler|nicht (möglich|hochgeladen))|fehler.{0,30}(hochladen|upload|datei)/i;
  const uploadErrors = () => all('*').filter((e) => e.childElementCount < 3 && !/^(SCRIPT|STYLE|OPTION)$/.test(e.tagName) && e.textContent.length < 300 && UPLOAD_ERROR.test(e.textContent) && visible(e) && !mine(e)).map((e) => clean(e.textContent));
  const uploadError = (u) => uploadErrors().some((t) => !u.old.includes(t)); // help texts that stood there before do not count
  const nameShown = (u) => { const t = pageText(); return u.names.every((n) => { const stem = n.replace(/\.pdf$/i, ''); return t.includes(n) || (!u.first.includes(stem) && t.includes(stem)); }); }; // "Resume" alone may be the question
  // -> 'yes' | 'no' | 'wait'
  function attached(u, x) {
    if (nameShown(u)) return 'yes';
    const age = Date.now() - u.at; const input = x && x.els[0];
    if (uploadError(u)) return age > 700 ? 'no' : 'wait';
    if (input && input.files.length) return age > 2500 ? 'yes' : 'wait'; // an ordinary form keeps the file in its box until it is sent
    if (!x || pageText() !== u.text) return age > 2500 ? 'yes' : 'wait'; // the box made room for something else
    return age > 6000 ? 'no' : 'wait'; // the box is empty again and nothing on the page has changed
  }
  const boxOf = (key) => { const list = collect().filter((x) => x.f.kind === 'file'); return list.find((x) => fileKey(x) === key) || list.find((x) => x.f.label && x.f.label === key.split('|')[0]); };
  function putFiles(e, files) {
    const d = new DataTransfer();
    for (const f of files) d.items.add(new File([Uint8Array.from(atob(f.pdf), (c) => c.charCodeAt(0))], f.name, { type: 'application/pdf' }));
    e.files = d.files;
    e.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    e.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
  }
  async function checkUpload(key) {
    const u = uploads.get(key); if (!u) return;
    for (;;) {
      let x; let state;
      do { await pause(300); x = boxOf(key); state = attached(u, x); } while (state === 'wait');
      if (state === 'yes') { u.bad = false; return; }
      if (!x || u.tries >= 5 || x.els.some((e) => touched.has(e))) { u.bad = true; return; } // named in the box: yours
      await pause(1000 * u.tries); // the uploader gets more time before each new try
      x = boxOf(key); if (attached(u, x) === 'yes') { u.bad = false; return; }
      if (!x) continue;
      u.tries++; u.at = Date.now(); u.text = pageText();
      putFiles(x.els[0], u.files);
    }
  }

  function write(x, p) {
    const e = x.els[0];
    if (p.files) {
      const shown = pageText();
      p.files = p.files.filter((f) => !given.has(f.name) && !shown.includes(f.name)); // a page that lists its uploads shows the name
      if (!p.files.length) { filesDone.add(fileKey(x)); return false; }
      filesDone.add(fileKey(x));
      for (const f of p.files) given.add(f.name);
      uploads.set(fileKey(x), { files: p.files, names: p.files.map((f) => f.name), tries: 1, first: shown, text: shown, old: uploadErrors(), at: Date.now(), bad: false });
      putFiles(e, p.files); return;
    } else if (x.f.kind === 'radio') { x.els[p.option].click(); return; } else if (x.f.kind === 'select') e.selectedIndex = p.option;
    else {
      // The original setter, so that React and Vue notice the change.
      const proto = e.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
      const v = /(^|\.)smartrecruiters\.com$/.test(location.hostname) && /^https?:/.test(p.value) ? p.value.replace(/@/g, '%40') : p.value; // it refuses the character @ in a link; %40 leads to the same page
      Object.getOwnPropertyDescriptor(proto, 'value').set.call(e, v);
    }
    e.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
    e.dispatchEvent(new Event('change', { bubbles: true, composed: true }));
    e.dispatchEvent(new FocusEvent('focusout', { bubbles: true, composed: true }));
  }

  // ---------- Experience and Education: blocks that open with an "Add" button ----------
  const SECTIONS = { experience: /^((work|professional) )?experience$|^(berufs|arbeits)erfahrung(en)?$/i, education: /^education$|^(aus)?bildung$|^bildungsweg$/i };
  const PARTS = {
    experience: [['current', /currently|present|aktuell|derzeit|gegenwärtig/], ['title', /^(job ?)?title|^position|^(job)?titel|bezeichnung/], ['company', /^(company|employer|organi[sz]ation|unternehmen|firma|arbeitgeber|betrieb|name (of (the )?(company|employer)|des (unternehmens|arbeitgebers)))/], ['location', /location|standort|^ort\b/], ['description', /description|beschreibung/], ['from', /^(from|start|von|beginn)\b/], ['to', /^(to|end|until|bis|ende)\b/]],
    education: [['current', /currently|present|aktuell|derzeit|gegenwärtig/], ['location', /location|standort|^ort\b/], ['institution', /^(institution|school|university|college|hochschule|universität|schule|bildungs(einrichtung|stätte|institut)|ausbildungs(stätte|ort)|lehranstalt|lehrinstitut|einrichtung|name (of (the )?(school|university|institution)|der (schule|hochschule|universität|einrichtung)))/], ['major', /^(major|field of study|fachrichtung|studienfach|studiengang|hauptfach)/], ['degree', /^(degree|abschluss)/], ['description', /description|beschreibung/], ['from', /^(from|start|von|beginn)\b/], ['to', /^(to|end|until|bis|ende)\b/]],
  };
  const sectionsDone = new Set(); const inBlock = new WeakSet(); const todo = new Map(); let passes = 0;
  const texts = () => all('*').filter((x) => !/^(SCRIPT|STYLE|OPTION|TITLE)$/.test(x.tagName) && !mine(x)).flatMap((x) => [...x.childNodes].filter((n) => n.nodeType === 3 && n.data.trim()).map((n) => { const g = document.createRange(); g.selectNodeContents(n); return { x, t: clean(n.data), r: g.getBoundingClientRect() }; })).filter((i) => i.r.width > 1 && i.r.height > 1);
  const pinned = (x) => { for (; x; x = x.parentElement || x.getRootNode().host) if (/fixed|sticky/.test(getComputedStyle(x).position)) return true; return false; };
  const buttons = () => all('button,[role=button]').filter((b) => visible(b) && !mine(b));
  const typed = () => all(inputs).filter((e) => !['file', 'radio', 'search', 'password'].includes(e.type) && (visible(e) || e.type === 'checkbox'));
  // What stands between a section's title, which has "Add" in its row, and the next title.
  const region = (name) => {
    const list = texts(); const middle = (r) => (r.top + r.bottom) / 2;
    for (const h of list.filter((i) => SECTIONS[name].test(i.t))) {
      const add = buttons().find((b) => { const r = b.getBoundingClientRect(); return r.left > h.r.left && Math.abs(middle(r) - middle(h.r)) < 30 && /^\W*(add|hinzufügen)(?!.*(file|datei))\b.{0,25}$/i.test(said(b) || clean(b.getAttribute('aria-label'))); });
      if (!add) continue;
      const size = getComputedStyle(h.x).fontSize; const top = Math.max(h.r.bottom, add.getBoundingClientRect().bottom) - 2;
      const end = Math.min(...list.filter((i) => i.r.top > top && getComputedStyle(i.x).fontSize === size && Math.abs(i.r.left - h.r.left) < 40).map((i) => i.r.top), Infinity);
      const inside = (r) => r.top > top && r.top < end;
      return { add, fields: typed().filter((e) => inside(e.getBoundingClientRect()) && e.getClientRects().length), filled: list.some((i) => inside(i.r) && !pinned(i.x) && !/^(no|noch keine?|keine)\b/i.test(i.t)) };
    }
    return null;
  };
  const wrong = (e) => { let h = e; for (let n = 0; h && n < 4; n++, h = h.parentElement || h.getRootNode().host) if (h.getAttribute('aria-invalid') === 'true' || (h.hasAttribute('invalid') && h.getAttribute('invalid') !== 'false')) return true; return false; };
  const MONTHS = ['jan', 'feb', 'mar|mär|mrz', 'apr', 'may|mai', 'jun', 'jul', 'aug', 'sep', 'oct|okt', 'nov', 'dec|dez'];
  const monthOf = (t) => { const m = /^\W*([a-zä]{3,9})\W{1,3}(\d{4})\W*$/i.exec(t); const i = m ? MONTHS.findIndex((x) => new RegExp('^(' + x + ')', 'i').test(m[1])) : -1; return i < 0 ? null : +m[2] * 12 + i; };
  // A picker for whole months: the year above, twelve months below. -> { year, title, cell } or null
  const monthGrid = (els, m) => {
    if (els.length < 13) return null;
    const said1 = els.map((x) => [x, x.tagName === 'INPUT' ? x.value : said(x)]); // the year may stand in a box of its own
    const cells = MONTHS.map((k) => said1.filter(([, s]) => new RegExp('^(' + k + ')[a-zä]{0,6}\\.?$', 'i').test(s)).map(([x]) => x));
    const title = said1.filter(([, s]) => /^(19|20)\d\d$/.test(s)).pop();
    return title && cells.every((c) => c.length) ? { year: +title[1], title: title[0], cell: cells[m - 1].pop() } : null;
  };
  // The first day of a month, chosen in the page's own calendar: so day and month cannot be mixed up.
  // Also looks into closed components, as a date picker may be one.
  const inside = (e) => { if (e.shadowRoot) return e.shadowRoot; if (!e.tagName.includes('-')) return null; try { return chrome.dom.openOrClosedShadowRoot(e); } catch { return null; } };
  const allIn = (root = document, out = []) => { for (const e of root.querySelectorAll('*')) { out.push(e); const s = inside(e); if (s) allIn(s, out); } return out; };
  const trail = []; // what was tried for a date, kept on this computer when it fails
  async function pickDate(e, y, m) {
    const note = (s) => { trail.push(s); return false; };
    trail.push(`date ${y}-${m}`);
    e.scrollIntoView({ block: 'center' }); await pause(200); // some pickers close or hide when their field is out of view
    const seen = () => allIn().filter((x) => visible(x) && !mine(x));
    if (monthGrid(seen(), m)) { // one is still open from before
      document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); press(document.body); await pause(400);
      if (monthGrid(seen(), m)) { press(e); await pause(400); }
      note(monthGrid(seen(), m) ? 'an open picker did not close' : 'an open picker was closed');
    }
    const want = y * 12 + m - 1; const before = new Set(seen());
    const now = () => seen().filter((x) => !before.has(x));
    const months = () => now().map((x) => [x, monthOf(said(x))]).filter((x) => x[1] !== null);
    const opened = async () => { for (let k = 0; k < 8; k++) { if (monthGrid(now(), m) || months().length) return true; await pause(200); } return false; };
    const root = e.getRootNode().host ? e.getRootNode() : e.parentElement;
    const ways = [() => { e.focus(); press(e); }, () => { const b = all('button,[role=button]', root).find(visible) || all('svg', root).find(visible); if (b) press(b); }, () => { for (const key of ['ArrowDown', 'Enter']) e.dispatchEvent(new KeyboardEvent('keydown', { key, code: key, bubbles: true, composed: true, cancelable: true })); }, () => press(e.parentElement || e)];
    let open = false;
    for (let k = 0; k < ways.length && !open; k++) { ways[k](); open = await opened(); note(`way ${k + 1}: ${open ? 'open' : 'nothing opened'}, ${now().length} new parts`); }
    if (!open) return false;
    const has = async () => { for (let k = 0; k < 10 && !e.value; k++) await pause(150); note(`value "${e.value}"`); return e.value.includes(String(y)) || new RegExp(`\\b${String(y).slice(2)}$`).test(e.value); };
    // Buttons without a name count by their place in the title's row; a component and its inner button are one.
    const inRow = (title, list) => [...new Map(list.filter((x) => { const q = x.getBoundingClientRect(); return q.top < title.bottom + 8 && q.bottom > title.top - 8 && q.width < 80 && !/\d/.test(said(x)) && monthOf(said(x) + ' 2000') === null; }).map((x) => { const q = x.getBoundingClientRect(); return [Math.round((q.left + q.right) / 16), x]; })).values()].sort((p, q) => p.getBoundingClientRect().left - q.getBoundingClientRect().left);
    for (let n = 0; n < 80; n++) {
      const g = monthGrid(now(), m); if (!g) { if (n) note('the year view is gone'); break; }
      if (g.year === y) {
        // The text itself first, then the parts around it, in case only those listen.
        for (let c = g.cell, k = 0; c && k < 4; k++, c = c.parentElement || c.getRootNode().host) { press(c); await pause(500); if (e.value) break; if (!monthGrid(now(), m)) break; }
        if (await has()) return true;
        note('the month was pressed'); break;
      }
      const title = g.title.getBoundingClientRect();
      let row = inRow(title, now().filter((x) => x.matches('button,[role=button],a') && !x.disabled));
      if (row.length < 2) row = inRow(title, now().filter((x) => { const q = x.getBoundingClientRect(); return q.left >= title.right && (x.tagName.toLowerCase() === 'svg' || getComputedStyle(x).cursor === 'pointer'); }));
      if (row.length >= 2) press(row[g.year > y ? row.length - 2 : row.length - 1]);
      else if (g.title.tagName === 'INPUT') { type(g.title, String(y)); leave(g.title); } else return note(`year ${g.year}: ${row.length} arrows`);
      for (let k = 0; k < 20; k++) { await pause(60); const x = monthGrid(now(), m); if (x && x.year !== g.year) break; if (k === 19) {
          if (g.title.tagName === 'INPUT' && row.length >= 2) { type(g.title, String(y)); leave(g.title); await pause(400); const z = monthGrid(now(), m); if (z && z.year === y) break; }
          return note(`year ${g.year} did not change, ${row.length} arrows`);
        } }
    }
    for (let n = 0; n < 300; n++) {
      const list = months(); if (!list.length) return false;
      const at = list[0][1]; const title = list.filter((x) => x[1] === at).pop()[0].getBoundingClientRect();
      if (at === want) {
        const ones = now().filter((x) => said(x) === '1' && x.getAttribute('aria-disabled') !== 'true' && !x.disabled && x.getBoundingClientRect().top > title.top + 5);
        const day = ones.filter((x) => { const a = ones[0].getBoundingClientRect(); const b = x.getBoundingClientRect(); return b.left >= a.left - 1 && b.right <= a.right + 1 && b.top >= a.top - 1 && b.bottom <= a.bottom + 1; }).pop();
        if (!day) return false;
        press(day); await pause(400);
        return has();
      }
      const bs = now().filter((x) => x.matches('button,[role=button]') && !x.disabled);
      const name = (b) => `${b.getAttribute('aria-label') || ''} ${b.title || ''} ${said(b)}`.toLowerCase();
      const way = at > want ? /prev|back|zurück|vorherig|vorig/ : /next|forward|nächst|weiter/;
      let b = bs.filter((x) => way.test(name(x)) && !/year|jahr/.test(name(x)))[0];
      if (!b) { const row = inRow(title, bs); b = row.length === 2 ? row[at > want ? 0 : 1] : row.length === 4 ? row[at > want ? 1 : 2] : null; }
      if (!b) return false;
      press(b);
      for (let k = 0; k < 12; k++) { await pause(40); const x = months(); if (x.length && x[0][1] !== at) break; if (k === 11) return false; }
    }
    return false;
  }
  // Typed only when the page itself shows which order it reads.
  async function typeDate(e, y, m) {
    if (e.readOnly) return false;
    const mm = String(m).padStart(2, '0');
    if (e.type === 'month' || e.type === 'date') { type(e, `${y}-${mm}` + (e.type === 'date' ? '-01' : '')); leave(e); return !!e.value; }
    const put = async (t) => { type(e, t); for (const n of ['keydown', 'keyup']) e.dispatchEvent(new KeyboardEvent(n, { key: 'Enter', bubbles: true, composed: true, cancelable: true })); leave(e); await pause(350); return e.value.includes(String(y)) && !wrong(e); };
    const p = /^\W*(dd?|tt?|mm?)([./-])(mm?|dd?|tt?)[./-](y{4}|j{4})\W*$/i.exec(e.placeholder) || null; const short = /^\W*mm?([./-])(y{4}|j{4})\W*$/i.exec(e.placeholder);
    if (short) return put(`${mm}${short[1]}${y}`);
    let format = p ? (/^m/i.test(p[1]) ? (d) => `${mm}${p[2]}${d}${p[2]}${y}` : (d) => `${d}${p[2]}${mm}${p[2]}${y}`) : null;
    if (!format) { const dayFirst = await put(`28/${mm}/${y}`); const monthFirst = await put(`${mm}/28/${y}`); if (dayFirst !== monthFirst) format = dayFirst ? (d) => `${d}/${mm}/${y}` : (d) => `${mm}/${d}/${y}`; }
    if (format && await put(format('01'))) return true;
    type(e, ''); leave(e); return false;
  }
  async function fillSection(name, data) {
    let s = region(name);
    if (!s || sectionsDone.has(name)) return;
    sectionsDone.add(name); // Add is pressed once at most
    const was = new Set(typed());
    if (!s.fields.length) {
      if (s.filled) return; // an entry is there already
      s.add.scrollIntoView({ block: 'center' }); press(s.add);
      for (let n = 0; n < 20 && !typed().some((e) => !was.has(e)); n++) await pause(250);
      await pause(500);
    } else if (s.fields.some((e) => e.type !== 'checkbox' && e.value.trim()) && !s.fields.some((e) => [data.title, data.institution].includes(e.value.trim()))) return; // you are writing there; a block with your own entry half filled in is finished
    const fields = s.fields.length ? s.fields : typed().filter((e) => !was.has(e));
    if (!fields.length) { todo.set(name, []); return; }
    for (const e of fields) inBlock.add(e);
    todo.set(name, fields);
    const got = {};
    for (const e of fields) {
      const own = e.type === 'checkbox' ? [labelOf(e), said(e.getRootNode().host || e.parentElement)] : [labelOf(e), above(e, () => false)];
      for (const l of own.map((x) => x.toLowerCase().replace(/[*✱]/g, '').trim())) { const k = (PARTS[name].find(([key, re]) => !got[key] && (key === 'current') === (e.type === 'checkbox') && re.test(l)) || [])[0]; if (k) { got[k] = e; e.dorkpilotNeeded = /[*✱]/.test(own.join(' ')) || e.required; break; } }
    }
    // The one required text field left over must be the one main part still missing, whatever the page calls it.
    const main = (name === 'education' ? ['institution'] : ['title', 'company']).filter((k) => !got[k] && data[k]);
    const rest = fields.filter((e) => !Object.values(got).includes(e) && e.tagName === 'INPUT' && e.type === 'text' && !e.value.trim() && (e.required || e.getAttribute('aria-required') === 'true' || /[*✱]/.test(labelOf(e) + above(e, () => false))));
    if (main.length === 1 && rest.length === 1) { got[main[0]] = rest[0]; rest[0].dorkpilotNeeded = true; }
    let ok = true; let n = 0;
    if (got.current && data.current && !got.current.checked) { got.current.click(); await pause(400); if (!got.current.checked) ok = false; }
    for (const [k] of PARTS[name]) {
      const e = got[k]; const v = data[k];
      if (!e || !v || k === 'current' || !e.isConnected || !visible(e) || e.disabled || touched.has(e) || (e.tagName !== 'SELECT' && e.value.trim())) { if (e && e.value) n++; continue; }
      if (k === 'from' || k === 'to') {
        if (k === 'to' && data.current && got.current && got.current.checked && !e.dorkpilotNeeded) continue;
        const [y, m] = v.split('-').map(Number);
        if (!(await pickDate(e, y, m))) {
          chrome.runtime.sendMessage({ cmd: 'pageLearn', page: outline() }).catch(() => {}); // while the picker is still there: shows what to correct
          if (!(await typeDate(e, y, m))) { ok = false; continue; }
        }
      } else if (e.tagName === 'SELECT') { const i = [...e.options].findIndex((x) => clean(x.textContent).toLowerCase().includes(String(v).toLowerCase())); if (i < 0) continue; e.selectedIndex = i; leave(e); } else if (isCombo(e) || searches(e)) await choose(e, k === 'location' ? v.split(',')[0] : v, { free: true, hint: k === 'location' ? data.country : '' });
      else { type(e, v); leave(e); }
      if (e.value) n++;
    }
    await pause(400);
    if (Object.values(got).some((e) => e.dorkpilotNeeded && e.isConnected && visible(e) && !e.disabled && e.type !== 'checkbox' && !e.value.trim()) || !n) ok = false;
    filled += n;
    if (!ok) return; // stays open and is named in the box
    const first = fields[0].getBoundingClientRect().top;
    const save = buttons().filter((b) => /^(save|speichern|sichern)$/i.test(said(b)) && !b.disabled && b.getBoundingClientRect().top > first).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    if (!save) return;
    press(save); // once
    for (let k = 0; k < 20 && fields.some((e) => e.isConnected && visible(e)); k++) await pause(250);
  }

  // Questions left to you are noted on this computer. What you then answer in a short field is used the next time it is asked.
  const wasOpen = new Set(); const solved = new Set(); let noted = '';
  function remember(fields, open) {
    let focus = document.activeElement; while (focus && focus.shadowRoot && focus.shadowRoot.activeElement) focus = focus.shadowRoot.activeElement;
    const send = (m) => { try { chrome.runtime.sendMessage(m).catch(() => {}); } catch { /* DorkPilot was reloaded */ } };
    for (const x of fields) {
      const e = x.els[0]; const k = x.f.label;
      if (!wasOpen.has(k) || inBlock.has(e) || !['text', 'combo', 'number'].includes(x.f.kind) || isEmpty(x) || e === focus || told.get(k) === e.value) continue;
      told.set(k, e.value);
      send({ cmd: 'fillLearn', lang: document.documentElement.lang, field: { ...x.f, i: 0 }, answer: e.value.trim() });
    }
    const done = fields.filter((x) => wasOpen.has(x.f.label) && !solved.has(x.f.label) && !isEmpty(x)).map((x) => x.f.label);
    for (const l of done) solved.add(l);
    if (done.length) send({ cmd: 'fillOpenQuestions', questions: [], done });
    const list = open.filter((x) => x.f.kind !== 'file' && !inBlock.has(x.els[0]) && words(x.f.label));
    for (const x of list) wasOpen.add(x.f.label);
    const key = list.map((x) => x.f.label).join('|');
    if (key && key !== noted) { noted = key; send({ cmd: 'fillOpenQuestions', questions: list.slice(0, 40).map((x) => ({ question: x.f.label, kind: x.f.kind, options: (x.f.options || seenOptions.get(x.f.label) || []).slice(0, 40) })) }); }
  }

  function show(fields) {
    const open = fields.filter((x) => x.required && isEmpty(x) && !(x.f.kind === 'file' && filesDone.has(fileKey(x))));
    const lost = new Set(); // an upload that did not work is never passed over
    const gone = []; // the same, when its box has disappeared
    for (const [key, u] of uploads) {
      if (!u.bad) continue;
      const x = fields.find((y) => y.f.kind === 'file' && fileKey(y) === key) || fields.find((y) => y.f.kind === 'file' && y.f.label && y.f.label === key.split('|')[0]);
      if (nameShown(u) || (x ? x.els.some((e) => touched.has(e) && e.files.length) : !uploadError(u))) u.bad = false;
      else if (x) { lost.add(x); if (!open.includes(x)) open.push(x); } else gone.push(u.names.join(', ') + ': the upload failed, please add the file');
    }
    const noCv = !quiet && !filesDone.size && location.hostname !== 'join.com' && !/\/apply\/(cv|coverLetter)$/.test(location.pathname) && fields.find((x) => x.f.kind === 'file' && isEmpty(x) && /lebenslauf|resume|résumé|\bcv\b|curriculum/i.test(x.f.label + ' ' + pageText()));
    if (noCv && !open.includes(noCv)) open.push(noCv); // never go on without the CV
    for (const x of fields) { const t = x.f.kind === 'radio' || x.f.kind === 'file' ? x.els[0].parentElement : x.els[0]; const o = open.includes(x) ? '2px solid #d97706' : ''; if (t && !!o !== !!t.dataset.dorkpilotOpen) { if (o) t.dataset.dorkpilotOpen = '1'; else delete t.dataset.dorkpilotOpen; t.style.outline = o; } }
    const names = open.map((x) => (lost.has(x) ? { f: { label: x.f.label.replace(/[*✱]/g, '').trim().slice(0, 30) + ': the upload failed, please add the file' } } : x === noCv ? { f: { label: 'CV (Lebenslauf): please add it' } } : x)).map((x) => (x.f.label || x.f.name).replace(/[*✱]/g, '').trim().slice(0, 60) || 'a marked field');
    for (const [name, list] of todo) { // a block still open is yours
      if (list.length && !list.some((e) => e.isConnected && visible(e))) todo.delete(name);
      else names.unshift(`${name === 'experience' ? 'Experience' : 'Education'}: ${list.length ? 'check it and press Save' : 'press Add'}`);
    }
    names.unshift(...gone);
    if (gone.length || [...todo.values()].some((l) => l.length)) document.documentElement.dataset.dorkpilotOpen = '1'; else delete document.documentElement.dataset.dorkpilotOpen;
    if (!quiet) remember(fields, open);
    if (quiet) { chrome.runtime.sendMessage({ cmd: 'fillState', open: names, filled }); return; }
    if (closed || (!fields.length && !filled && !failed)) return;
    if (!box && failed && document.querySelector('#dorkpilot-fill')) return; // DorkPilot was reloaded and already runs here again
    if (!box) {
      for (const old of document.querySelectorAll('#dorkpilot-fill')) old.remove(); // left over from before DorkPilot was reloaded
      box = document.createElement('div');
      box.id = 'dorkpilot-fill';
      box.style.cssText = 'all:initial;display:block;box-sizing:border-box;position:fixed;right:16px;bottom:16px;z-index:2147483647;max-width:320px;padding:12px 14px;border-radius:10px;background:#111827;color:#fff;font:14px/1.45 system-ui,sans-serif;box-shadow:0 4px 18px #0006';
      document.documentElement.append(box);
    }
    const line = (t, bold) => { const d = document.createElement('div'); d.textContent = t; d.style.cssText = `all:initial;display:block;color:#fff;font:${bold ? 600 : 400} 14px/1.45 system-ui,sans-serif`; return d; };
    const b = document.createElement('button');
    b.textContent = 'Close'; b.type = 'button';
    b.style.cssText = 'all:initial;margin-top:8px;padding:4px 10px;border:0;border-radius:6px;background:#374151;color:#fff;font:14px/1.45 system-ui,sans-serif;cursor:pointer';
    b.onclick = () => { closed = true; box.remove(); };
    const learnBtn = document.createElement('button');
    learnBtn.textContent = learned || 'Learn from this page'; learnBtn.type = 'button';
    learnBtn.style.cssText = b.style.cssText + ';margin-left:8px;background:#1d4ed8';
    learnBtn.onclick = async () => { let r; try { r = await chrome.runtime.sendMessage({ cmd: 'pageLearn', page: outline() }); } catch (e) { r = { error: e.message }; } learned = r && r.ok ? 'Saved on this computer' : 'Not saved: ' + ((r && r.error) || 'try again'); learnBtn.textContent = learned; };
    box.replaceChildren(...[line(failed || `${filled} fields filled in (DorkPilot ${chrome.runtime.getManifest().version})`, true), thinking ? line('A new question. Claude on your computer is looking for the answer in your details ...') : names.length ? line('Still yours: ' + names.slice(0, 6).join(' · ') + (names.length > 6 ? ` and ${names.length - 6} more` : '')) : null,
      answeredByClaude.size ? line('Answered by Claude, please check: ' + [...answeredByClaude].slice(-4).map(([q, a]) => `${q.replace(/[*✱]/g, '').trim().slice(0, 50)}: ${a.slice(0, 60)}`).join(' · ')) : null,
      line('Check everything, tick the consent boxes and press send yourself.'), b, learnBtn].filter(Boolean));
  }

  // The form from top to bottom as you filled it in, only when you press the button. No passwords, hidden fields or CAPTCHA answers.
  let learned = '';
  const outline = () => {
    const out = [{ dates: trail.slice(-60) }];
    const attrs = (e) => Object.fromEntries([...e.attributes].filter((a) => /^(id|name|type|role|placeholder|autocomplete|required|readonly|disabled|min|max|pattern|slot|lang|locale|format|formcontrolname|data-test|data-testid|aria-(label|labelledby|expanded|haspopup|autocomplete|required|invalid|checked|controls))$/.test(a.name)).map((a) => [a.name, a.value.slice(0, 120)]));
    const walk = (n, path) => {
      if (out.length >= 1500 || mine(n)) return;
      if (n.nodeType === 3) { const t = clean(n.data); if (t && n.parentElement && n.parentElement.getClientRects().length) out.push({ text: t.slice(0, 200), in: path.slice(-3).join('>') }); return; }
      if (n.nodeType !== 1 || /^(SCRIPT|STYLE|NOSCRIPT|IFRAME|FOOTER)$/i.test(n.tagName) || n.id === 'dorkpilot-bar' || n.getAttribute('role') === 'option' || /-option$/i.test(n.tagName)) return; // a list of all countries says nothing
      const tag = n.tagName.toLowerCase(); const here = [...path, tag];
      if (/^(input|select|textarea)$/.test(tag)) {
        if (/^(hidden|password)$/.test(n.type) || /captcha|turnstile|token|csrf/i.test(n.name + n.id)) return;
        out.push({ field: tag, ...attrs(n), value: n.type === 'file' ? [...n.files].map((f) => f.name).join() : /checkbox|radio/.test(n.type) ? n.checked : n.value.slice(0, 300), seen: visible(n), in: here.slice(-6).join('>') });
        return;
      }
      if (tag === 'button' || tag === 'svg' || tag.includes('-') || n.getAttribute('role')) out.push({ part: tag, ...attrs(n), in: here.slice(-4).join('>') });
      for (const c of tag === 'slot' && n.assignedNodes().length ? n.assignedNodes() : (inside(n) || n).childNodes) walk(c, here);
    };
    walk(document.body, []);
    return { host: location.hostname, path: location.pathname, lang: document.documentElement.lang, items: out };
  };

  // ---------- New questions ----------
  // What no rule knows is asked once: Claude on your computer answers from your details, or not at all.
  const asking = new Map(); const answeredByClaude = new Map(); let thinking = false;
  async function askClaude() {
    const wanted = () => collect().filter((x) => x.required && isEmpty(x) && !x.calendar && ['text', 'textarea', 'number', 'select', 'radio', 'combo'].includes(x.f.kind) && words(x.f.label) && !(['text', 'textarea', 'number'].includes(x.f.kind) && planned.has(x.f.label))
      && !inBlock.has(x.els[0]) && !x.els.some((e) => touched.has(e)) && (asking.get(x.f.label) || 0) < 2);
    let list = wanted(); if (!list.length) return;
    for (const x of list) asking.set(x.f.label, (asking.get(x.f.label) || 0) + 1);
    const labels = new Set(list.map((x) => x.f.label));
    const options = (x) => (x.f.options || seenOptions.get(x.f.label) || []).filter((o) => (words(o) || /\d/.test(o)) && !/^\W*(bitte|please|select|choose|(aus)?wählen|keine auswahl)\b/i.test(o));
    const questions = list.slice(0, 15).map((x) => ({ question: x.f.label, kind: x.f.kind, options: options(x).slice(0, 60), max: x.f.max }));
    const got = new Map(); const until = Date.now() + 90000;
    try {
      for (;;) {
        const r = await chrome.runtime.sendMessage({ cmd: 'fillAsk', lang: document.documentElement.lang, questions });
        for (const a of (r && r.answers) || []) got.set(a.question, a.answer);
        if (!r || !r.waiting || Date.now() > until) break;
        if (!thinking) { thinking = true; show(collect()); }
        await pause(2500);
      }
    } catch { /* the job server is not there: the questions stay yours */ }
    thinking = false;
    for (const x of collect()) {
      const a = got.get(x.f.label); if (!a || !labels.has(x.f.label) || !isEmpty(x) || x.els.some((e) => touched.has(e))) continue;
      if (x.f.kind === 'combo') await choose(x.els[0], a, {});
      else if (x.f.options) { const option = x.f.options.indexOf(a); if (option < 0) continue; write(x, { option }); if (x.drawn) { await pause(250); if (isEmpty(x)) press(within('label,input', x.els[option])[0] || x.els[option]); } } else write(x, { value: a });
      if (!isEmpty(x)) { filled++; answeredByClaude.set(x.f.label, a); told.set(x.f.label, a); }
    }
  }

  async function run() {
    if (busy) { again = true; return; }
    busy = true;
    document.documentElement.dataset.dorkpilotBusy = '1'; // Next and Send wait for this
    try {
      if (!quiet) for (const name of Object.keys(SECTIONS)) for (const e of (region(name) || { fields: [] }).fields) inBlock.add(e);
      const fields = collect();
      // A field is written at most three times: some pages reset their form while loading.
      const fresh = fields.filter((x) => isEmpty(x) && !x.els.some((e) => touched.has(e) || inBlock.has(e)) && times(x) < (x.f.kind === 'file' ? 1 : 3) && !(x.f.kind === 'file' && filesDone.has(fileKey(x))));
      if (fresh.length) {
        const r = await chrome.runtime.sendMessage({ cmd: 'fillPlan', lang: document.documentElement.lang, fields: fresh.map((x, i) => ({ ...x.f, i })) });
        failed = (r && r.error) || '';
        const got = new Set(((r && r.plan) || []).map((p) => p.i));
        for (const i of got) if (fresh[i]) planned.add(fresh[i].f.label);
        if (((r && r.plan) || []).some((p) => p.files)) for (let n = 0; n < 40 && document.readyState !== 'complete'; n++) await pause(250); // an uploader starts last
        // An upload box not recognised yet gets a few more looks: its heading may appear later.
        fresh.forEach((x, i) => { if (failed) return; if (x.f.kind === 'file') known.set(x.els[0], got.has(i) ? 1 : times(x) + 0.2); else count(x); });
        const slow = (p) => fresh[p.i] && fresh[p.i].f.kind === 'combo';
        for (const p of ((r && r.plan) || []).sort((a, b) => slow(a) - slow(b))) { // lists that must open first come last
          const x = fresh[p.i];
          if (!x || !x.els[0].isConnected || !isEmpty(x) || x.els.some((e) => touched.has(e))) continue;
          if (x.calendar) await pickDay(x.f.label, p.value); else if (x.f.kind === 'combo') await choose(x.els[0], p.value, isPlace(x.els[0]) ? { hint: 'germany|deutschland' } : { ask: x.f, hint: PLACE.test(x.f.label) ? 'germany|deutschland' : '' }); else if (write(x, p) === false) continue;
          if (x.drawn && !x.calendar) { await pause(250); if (isEmpty(x)) press(within('label,input', x.els[p.option])[0] || x.els[p.option]); }
          if (times(x) === 1) filled++;
          if (p.files) { show(collect()); await checkUpload(fileKey(x)); }
        }
        // A required list not recognised by its question: its options may tell, and they are noted for later.
        for (const [i, x] of fresh.entries()) {
          if (quiet || failed || got.has(i) || x.f.kind !== 'combo' || !x.required || looked.has(x.f.label) || !x.els[0].isConnected || !isEmpty(x) || touched.has(x.els[0])) continue;
          looked.add(x.f.label); await choose(x.els[0], '\u0000', { ask: x.f, look: true });
          if (!isEmpty(x)) filled++;
        }
      }
      if (!quiet && !failed && passes++ === 0) later(); // the blocks come after everything else
      else if (!quiet && !failed) {
        const open = Object.keys(SECTIONS).filter((n) => !sectionsDone.has(n) && region(n));
        if (open.length) {
          if (given.size) await pause(2500); // the site may read entries out of the CV itself
          const h = await chrome.runtime.sendMessage({ cmd: 'fillHistory', lang: document.documentElement.lang });
          for (const n of open) if (h && h[n]) await fillSection(n, h[n]);
        }
      }
      // An error that shows up later, or a page that built its upload box anew.
      for (const [key, u] of uploads) if (!u.bad && u.tries < 5 && uploadError(u) && boxOf(key) && !nameShown(u)) await checkUpload(key);
      if (!failed && (quiet || passes > 1)) await askClaude();
      show(collect());
    } catch (e) { failed = 'Reload this page to fill it in again.'; observer.disconnect(); show([]); }
    busy = false; delete document.documentElement.dataset.dorkpilotBusy;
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
