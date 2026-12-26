// End-to-end test: loads DorkPilot into a real Chrome (temporary profile)
// and runs it against a local test website and a local test proxy.
// Nothing here touches real search engines or the internet.
//
//   node tests/e2e/e2e.mjs            (headless)
//   set E2E_HEADED=1 to watch it

import { stepPage } from '../../lib/step.js';
import { pressButton } from '../../lib/autosend.js';
import { spawn } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { StringDecoder } from 'node:string_decoder';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const CHROME = process.env.CHROME_PATH || [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
  '/usr/bin/google-chrome',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
].find((p) => fs.existsSync(p));

const results = [];
function check(name, fn) {
  try { fn(); results.push([true, name]); console.log('  ✔', name); } catch (e) { results.push([false, name, e.message]); console.log('  ✖', name, '\n     ', e.message); }
}

// ---------- local test website ----------
const hits = {};
let limitedCalls = 0;
function jobPage(slug) {
  const ld = { '@context': 'https://schema.org', '@type': 'JobPosting', title: `Werkstudent ${slug}`, datePosted: '2026-12-01',
    employmentType: 'PART_TIME', hiringOrganization: { '@type': 'Organization', name: 'Test GmbH' },
    jobLocation: { '@type': 'Place', address: { addressLocality: 'München', addressCountry: 'DE' } },
    description: '<p>Python &amp; ROS2</p>' };
  return `<!doctype html><html lang="de"><head><title>Job ${slug}</title><meta name="description" content="Job ${slug} description">
<script type="application/ld+json">${JSON.stringify(ld)}</script><script>document.title='SCRIPT RAN'</script></head>
<body><h1>Job ${slug}</h1><span class="salary">Pay 18 EUR per hour</span><a href="/other">Other</a><p>We use ROS2 daily.</p></body></html>`;
}
const site = http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  hits[u.pathname] = (hits[u.pathname] || 0) + 1;
  const base = `http://127.0.0.1:${site.address().port}`;
  if (u.pathname === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }); return res.end('User-agent: *\nDisallow: /private/\n'); }
  if (u.pathname === '/search') {
    const q = u.searchParams.get('q') || '';
    const page = Number(u.searchParams.get('page') || 1);
    const slug = q.replace(/[^a-z]/gi, '').slice(0, 12).toLowerCase();
    let items = [];
    if (page === 1) {
      items = [[`${base}/job/${slug}-1?utm_source=x`, `Result ${slug} 1`], [`${base}/job/shared`, 'Shared result'], [`${base}/private/secret`, 'Private']];
      if (slug.startsWith('alpha')) items.push([`${base}/missing`, 'Missing'], [`${base}/limited`, 'Limited'], [`${base}/file.pdf`, 'PDF']);
    } else if (page === 2 && slug.startsWith('alpha')) items = [[`${base}/job/${slug}-2`, `Result ${slug} 2`]];
    const lis = items.map(([href, t]) => `<li class="r"><a href="${href}">${t}</a><p class="s">Snippet for ${t} with enough words</p></li>`).join('');
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html><body><h1>Search: ${q.replace(/</g, '&lt;')}</h1><ul>${lis}</ul></body></html>`);
  }
  if (u.pathname.startsWith('/job/')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(jobPage(u.pathname.slice(5))); }
  // Company websites for the career-page finder: 127.0.0.1 has a "Karriere"
  // link on its homepage; localhost has none but answers on /karriere.
  const onLocalhost = (req.headers.host || '').startsWith('localhost');
  if (u.pathname === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(onLocalhost
      ? '<!doctype html><html><head><title>Beta Systems</title></head><body><a href="/produkte">Produkte</a><a href="/kontakt">Kontakt</a></body></html>'
      : '<!doctype html><html><head><base href="/unternehmen/"><title>ACME Robotics</title></head><body><nav><a href="/produkte">Produkte</a><a href="https://www.linkedin.com/company/acme">Jobs on LinkedIn</a><a href="karriere">Karriere</a></nav></body></html>');
  }
  if (u.pathname === '/karriere' && onLocalhost) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end('<!doctype html><html><head><title>Karriere | Beta Systems</title></head><body>Offene Stellen</body></html>'); }
  if (u.pathname.startsWith('/bewerben-test/')) {
    const pages = {
      '/bewerben-test/direkt': '<h1>Werkstudent Vertrieb</h1><a href="/impressum">Impressum</a><a class="btn" href="/bewerben-test/formular?job=7">Jetzt bewerben</a>',
      '/bewerben-test/liste': '<h1>Werkstudent Robotik</h1><p>Mehr zu dieser Stelle:</p><a href="/datenschutz">Datenschutz</a><a href="/bewerben-test/stelle/werkstudent-robotik-123">Werkstudent Robotik (m/w/d) – Details</a>',
      '/bewerben-test/stelle/werkstudent-robotik-123': '<h1>Werkstudent Robotik (m/w/d)</h1><a href="https://www.linkedin.com/jobs/view/1">Apply on LinkedIn</a><a href="https://acme.jobs.personio.de/job/9?display=de">Apply now</a>',
      '/bewerben-test/nichts': '<h1>Werkstudent Marketing</h1><p>Schick uns deine Unterlagen.</p><a href="/produkte">Produkte</a>',
    };
    if (!pages[u.pathname]) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="de"><head><title>Test</title></head><body>${pages[u.pathname]}</body></html>`);
  }
  if (u.pathname === '/autoform') { // the token field stays empty until the test plays your part
    res.setHeader('Content-Type', 'text/html');
    return res.end(`<html lang="en"><body><h1>Job</h1><button type="button" onclick="this.remove(); f.hidden = false">Apply now</button><form id="f" hidden onsubmit="event.preventDefault(); window.sent = (window.sent || 0) + 1; fetch('/autosent'); f.remove(); document.body.append('Thank you for your application')">
      <label>First name *<input name="n" required></label><label>Last name *<input name="ln" required></label><fieldset><legend>Do you like tea in the morning? *</legend><label><input type="radio" name="tea" value="1" required> Green tea</label><label id="black"><input type="radio" name="tea" value="2"> Black tea</label></fieldset><label>Email *<input type="email" name="email" required></label>
      <label><input type="checkbox" id="ok" required> I agree to the privacy policy *</label><label><input type="checkbox" id="news"> Newsletter</label>
      <div class="cf-turnstile" style="width:300px;height:65px"><input type="hidden" name="cf-turnstile-response"></div><button>Send application</button></form></body></html>`);
  }
  if (u.pathname === '/form') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(`<!doctype html><html lang="de"><head><title>Form</title></head><body><form id="f" onsubmit="window.sent=1;return false">
<label for="n">Vor- und Nachname *</label><input id="n" required><label>E-Mail <input type="email" name="email" value="own@example.de"></label>
<label for="p">Telefon</label><input id="p" type="tel" value="+49">
<div style="position:absolute;left:-9999px"><label for="trap">Vorname</label><input id="trap"></div>
<fieldset><legend>Darfst du in Deutschland arbeiten? Arbeitserlaubnis *</legend><label><input type="radio" name="wp" value="1" required> Ja</label><label><input type="radio" name="wp" value="0"> Nein</label></fieldset>
<div class="q"><div>DEUTSCH-KENNTNISSE *</div><ul><li><label><input type="radio" name="de" value="a">A1 - A2</label></li><li><label><input type="radio" name="de" value="b">B1 - B2</label></li></ul></div>
<label for="land">Land</label><select id="land"><option value="">Bitte wählen</option><option>Dänemark</option><option>Deutschland</option></select>
<label for="cv">Lebenslauf *</label><input id="cv" type="file" accept="application/pdf" style="opacity:0"><label for="cl">Anschreiben</label><input id="cl" type="file">
<label for="why">Warum wir? *</label><textarea id="why" required></textarea>
<label><input type="checkbox" id="ok" required> Ich stimme zu</label><textarea name="g-recaptcha-response" style="display:none"></textarea>
<div id="panel" hidden><label for="late">Ort</label><input id="late"><label for="cv2">CV</label><input id="cv2" type="file"></div><div id="host"></div><section><h2>Lebenslauf</h2><div id="drop"></div></section><label for="msg">Interesse am Unternehmen bekunden</label><textarea id="msg"></textarea><div id="step2"></div><div id="combo"></div><button>Senden</button></form><footer><form><input type="email" id="news" required><button>Newsletter abonnieren</button></form></footer>
<script>drop.attachShadow({mode:'open'}).innerHTML='<div><label for="d">Eine Datei auswählen</label> oder hier ablegen<input id="d" type="file"></div>';{ const c = combo.attachShadow({mode:'open'}); c.innerHTML='<label for="c">Sind Sie nachweislich eingeschrieben im Dualstudium? *</label><input id="c" role="combobox"><div id="l"></div>'; const i=c.getElementById('c'), l=c.getElementById('l'); i.onclick=()=>{l.innerHTML='<div role="option">Ja / Yes</div><div role="option">Nein / No</div>'; for(const o of l.children) o.onclick=()=>{i.value=o.textContent; window.chosen=o.textContent; l.innerHTML='';};}; }
host.attachShadow({mode:'open'}).innerHTML='<label for="s">Nachname</label><input id="s">';
let seen=[];n.addEventListener('input',()=>{seen.push(n.value);window.seen=seen;});
window.next=()=>{step2.innerHTML='<label for="z">PLZ</label><input id="z"><label for="st">Straße</label><input id="st">';};</script></body></html>`);
  }
  if (u.pathname === '/uploads') { // like Personio: every added file is listed and the upload field is built anew
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><body><label for="v">First name *</label><input id="v"><div id="docs"></div><script>
const lists = { CV: [], 'Cover letter': [] }; window.lists = lists;
const draw = () => { docs.innerHTML = ''; for (const [k, l] of Object.entries(lists)) { const d = document.createElement('div'); d.innerHTML = '<h4>' + k + (l.length ? '' : ' *') + '</h4>' + l.map((n) => '<div>' + n + ' <button type="button">x</button></div>').join('') + '<label>Add file<input type="file" name="' + k + l.length + '" style="opacity:0"></label>';
  d.querySelector('input').onchange = (e) => { const n = [...e.target.files].map((x) => x.name); setTimeout(() => { l.push(...n); draw(); }, 300); }; docs.append(d); } };
draw();</script></body></html>`);
  }
  if (u.pathname === '/spl') { // questions built like SmartRecruiters: texts through slots, radio buttons slotted into a group, lists with several answers
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="de"><meta charset="utf-8"><body style="margin:60px"><h2>Vorabfragen</h2><script>
const part = (name, f) => customElements.define(name, class extends HTMLElement { connectedCallback() { if (!this.shadowRoot) f(this, this.attachShadow({ mode: 'open' })); } });
const L = '<label id="g-label"><slot name="label"></slot><span>*</span></label>'; window.picks = {};
part('s-radio', (h, s) => { s.innerHTML = '<label><i>o</i><slot></slot></label>'; h.setAttribute('role', 'radio'); h.setAttribute('aria-checked', 'false'); s.querySelector('label').onclick = () => { for (const x of h.parentElement.querySelectorAll('s-radio')) x.setAttribute('aria-checked', String(x === h)); picks[h.parentElement.id] = h.textContent; }; });
part('s-group', (h, s) => { s.innerHTML = L + '<fieldset role="radiogroup" aria-labelledby="g-label"><slot></slot></fieldset>'; });
part('s-check', (h, s) => { s.innerHTML = '<label id="g-label" for="i"><slot></slot><span>*</span></label><input id="i" type="checkbox" aria-required="true">'; });
part('s-autocomplete', (h, s) => { s.innerHTML = L + '<div id="chips"></div><input aria-labelledby="g-label" aria-required="true" style="width:400px"><div id="l"></div>'; const i = s.querySelector('input'); const l = s.getElementById('l'); const many = h.hasAttribute('many');
  const draw = () => { l.innerHTML = ''; for (const o of h.getAttribute('options').split('|')) if (!i.value || o.toLowerCase().includes(i.value.toLowerCase())) { const d = document.createElement('div'); d.setAttribute('role', 'option'); d.textContent = o; d.onclick = () => { picks[h.id] = many ? [...(picks[h.id] || []), o] : o; l.innerHTML = ''; if (!many) i.value = o; else s.getElementById('chips').innerHTML += '<span class="chip">' + o + '</span>'; }; l.append(d); } };
  i.onclick = i.oninput = draw; i.addEventListener('focusout', () => setTimeout(() => { l.innerHTML = ''; }, 50)); });
</script><label for="v">Vorname*</label><input id="v" required><form>
<s-group id="site"><span slot="label">Bist du in der Lage, regelmäßig vor Ort im Labor zu arbeiten?</span><s-radio>Ja</s-radio><s-radio>Nein</s-radio></s-group>
<s-group id="moon"><span slot="label">Warst du schon auf dem Mond?</span><s-radio>Ja</s-radio><s-radio>Nein</s-radio></s-group>
<s-autocomplete id="tools" many options="Windows|Linux|Python|Git / Jenkins"><span slot="label">Welche IT-Kenntnisse und Tools bringst du bereits mit? (Mehrfachauswahl möglich)</span></s-autocomplete>
<s-autocomplete id="de" options="Grundkenntnisse (A1-A2)|Gut (B1-B2)|Verhandlungssicher (C1-C2)"><span slot="label">Wie würdest du deine Deutschkenntnisse einschätzen?</span></s-autocomplete>
<s-autocomplete id="grade" options="1,0 - 1,5|1,6 - 2,5"><span slot="label">In welchem Bereich liegt dein aktueller Notendurchschnitt?</span></s-autocomplete>
<s-check id="privacy">Sie erklären, dass Sie die Datenschutzerklärung gelesen haben.</s-check></form></body></html>`);
  }
  if (u.pathname === '/other') { // like Personio at dida: no box for a letter, a required certificate; the last box already lists a file of yours
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><body><label for="v">First name*</label><input id="v" required><div id="docs"></div><script>
const lists = { 'CV*': [], 'Other (Optional)': [], 'Certificate*': ['Mine.pdf'] }; window.lists = lists;
const draw = () => { docs.innerHTML = ''; for (const [k, l] of Object.entries(lists)) { const d = document.createElement('div'); d.innerHTML = '<h4>' + k + '</h4>' + l.map((n) => '<div>' + n + ' <button type="button">x</button></div>').join('') + '<label>Add file<input type="file" name="document-upload" style="opacity:0"></label>';
  d.querySelector('input').onchange = (e) => { const n = [...e.target.files].map((x) => x.name); setTimeout(() => { l.push(...n); draw(); }, 300); }; docs.append(d); } };
draw();</script></body></html>`);
  }
  if (u.pathname === '/late') { // like Greenhouse: the uploader is ready only after a while and loses what comes earlier; ?dead: it never works
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><body><label for="v">First name*</label><input id="v" required><div id="docs"></div>
<p><label for="near">Which city is nearest to you?*</label><input id="near" required></p><p><label for="run">How many marathons did you run last year?*</label><input id="run" type="number" required></p>
<div id="rs"></div>
<fieldset><legend>Could you help at a weekend event?*</legend><label><input type="radio" name="w" value="1" required>Never</label><label><input type="radio" name="w" value="2">Now and then</label></fieldset><script>
// Lists like react-select: open on the mouse press, the choice stands beside an empty box, blur closes; the first one searches slowly.
for (const [id, q, opts, slow] of [['loc', 'Location (City)*', ['Ulm, Montana, United States', 'Ulm, Baden-Württemberg, Germany'], 1], ['kay', 'Do you own a kayak?*', ['Yes', 'No'], 0]]) {
  const d = document.createElement('div'); d.innerHTML = '<label for="' + id + '">' + q + '</label><div class="select__control" style="width:400px;height:30px"><div class="v"></div><input id="' + id + '" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-required="true"></div><div class="m"></div>'; rs.append(d);
  const i = d.querySelector('input'); const m = d.querySelector('.m'); const v = d.querySelector('.v');
  const open = () => { i.setAttribute('aria-expanded', 'true'); m.innerHTML = ''; for (const o of opts) if (o.toLowerCase().includes(i.value.toLowerCase())) { const x = document.createElement('div'); x.setAttribute('role', 'option'); x.textContent = o; x.onclick = () => { v.innerHTML = '<div class="select__single-value">' + o + '</div>'; i.value = ''; shut(); }; m.append(x); } };
  const shut = () => { m.innerHTML = ''; i.setAttribute('aria-expanded', 'false'); };
  i.parentElement.onmousedown = () => { if (!slow) open(); }; i.oninput = () => { if (i.value) setTimeout(open, slow ? 1500 : 0); }; i.addEventListener('focusout', () => { i.value = ''; shut(); });
}
window.ups = []; let ready = false; setTimeout(() => { ready = ${!u.searchParams.has('dead')}; }, 4500);
for (const k of ['Resume/CV', 'Cover Letter']) { const d = document.createElement('div'); d.innerHTML = '<label>' + k + '*<input type="file"></label><p></p>'; docs.append(d);
  d.querySelector('input').onchange = (e) => { const f = e.target.files[0]; if (!ready) { d.querySelector('p').textContent = "Cannot read properties of undefined (reading 'uploadFile')"; return; } setTimeout(() => { ups.push(f.name); d.innerHTML = '<b>' + k + '</b><div>' + f.name + ' <button type="button">x</button></div>'; }, 600); }; }
</script></body></html>`);
  }
  if (u.pathname === '/ask') { // a translated page: the label's text is cut into pieces and comes through a slot, only the star is in the label
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><body style="margin:60px"><script>
customElements.define('x-q', class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = '<label for="i"><slot></slot><span>*</span></label><br><input id="i" style="width:300px" aria-required="true">'; } });
</script><label for="v">First name*</label><input id="v" required><x-q id="tram"><font><font>Which tram do you </font></font><b><font>usually</font></b><font><font> take?</font></font></x-q></body></html>`);
  }
  if (u.pathname === '/calendar') { // one question per page, a calendar that is always open, starting two months back
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="de"><meta charset="utf-8"><body><h1>Werkstudent</h1><main><h2>Wann wäre Ihr frühestmögliches Startdatum?</h2><div id="c" style="width:700px"></div></main><div id="nav"></div><script>
const M = 'Januar Februar März April Mai Juni Juli August September Oktober November Dezember'.split(' '); const t = new Date(); let y = t.getFullYear(); let m = t.getMonth() - 2; if (m < 0) { m += 12; y--; } window.picked = [];
const draw = (sel) => { c.innerHTML = '<div><button aria-label="Zurück">‹</button><select>' + M.map((x, i) => '<option' + (i === m ? ' selected' : '') + '>' + x + '</option>').join('') + '</select><select>' + [y - 1, y, y + 1].map((x) => '<option' + (x === y ? ' selected' : '') + '>' + x + '</option>').join('') + '</select><button aria-label="Weiter">›</button></div><table role="grid"></table>'; const b = c.querySelectorAll('button'); b[0].onclick = () => { if (--m < 0) { m = 11; y--; } draw(); }; b[1].onclick = () => { if (++m > 11) { m = 0; y++; } draw(); };
  const g = c.querySelector('table'); let row; const off = (new Date(y, m, 1).getDay() + 6) % 7; for (let i = 0; i < 42; i++) { if (i % 7 === 0) row = g.insertRow(); const d = new Date(y, m, 1 - off + i); const td = row.insertCell(); const x = document.createElement('button'); x.textContent = d.getDate(); td.append(x); if (sel === +d) td.setAttribute('aria-selected', 'true'); x.onclick = () => { window.picked.push([d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-')); draw(+d); nav.innerHTML = '<button>Weiter</button>'; }; } };
draw();</script></body></html>`);
  }
  if (u.pathname === '/blocks') { // Experience and Education behind "Add", a calendar and search lists built from components; ?old: an entry is there
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="en"><meta charset="utf-8"><style>body{margin:0 60px;font:14px sans-serif}h2{font-size:24px;display:inline-block;width:500px;margin:14px 0}div{line-height:1.4}</style><body><script>
const L = window.saved = { experience: [], education: [] }; window.adds = 0; window.clicks = 0;
const part = (name, f) => customElements.define(name, class extends HTMLElement { connectedCallback() { if (!this.shadowRoot) f(this, this.attachShadow({ mode: 'open' })); } });
part('x-button', (h, s) => { s.innerHTML = '<button type="button"><slot></slot></button>'; });
part('x-text', (h, s) => { s.innerHTML = '<div>' + h.getAttribute('data-t') + '</div><input style="width:300px">'; });
part('x-check', (h, s) => { s.innerHTML = '<label><input type="checkbox"><slot></slot></label>'; });
part('x-autocomplete', (h, s) => { s.innerHTML = '<div>' + h.getAttribute('data-t') + '</div><input style="width:300px"><div id="l"></div>'; const i = s.querySelector('input'); h.ok = '';
  i.oninput = () => { h.ok = ''; setTimeout(() => { const l = s.getElementById('l'); l.innerHTML = ''; for (const c of ['Ulm, Kansas, United States', 'Ulm, Baden-Württemberg, Germany', 'Ulmen, Germany', 'Data Analyst', 'Data Analyst Intern']) if (i.value && c.toLowerCase().startsWith(i.value.toLowerCase())) { const d = document.createElement('div'); d.innerHTML = '<b>' + c.slice(0, i.value.length) + '</b>' + c.slice(i.value.length); d.onclick = () => { i.value = h.ok = c; l.innerHTML = ''; }; l.append(d); } }, 700); };
  i.addEventListener('focusout', () => { if (h.hasAttribute('strict') && !h.ok) i.value = ''; }); });
part('x-date', (h, s) => { s.innerHTML = '<div>' + h.getAttribute('data-t') + '</div><input placeholder="Pick a date" readonly><div id="c" hidden></div>'; const i = s.querySelector('input'); const c = s.getElementById('c'); let y = 2026; let m = 11;
  const draw = () => { c.innerHTML = '<button aria-label="Previous year">«</button><button aria-label="Previous month">‹</button><span>' + new Date(y, m, 1).toLocaleString('en', { month: 'long' }) + ' ' + y + '</span><button aria-label="Next month">›</button><button aria-label="Next year">»</button><div id="d"></div>'; const b = c.querySelectorAll('button'); b[1].onclick = () => { if (--m < 0) { m = 11; y--; } draw(); }; b[2].onclick = () => { if (++m > 11) { m = 0; y++; } draw(); };
    for (let d = -2; d <= 33; d++) { const t = new Date(y, m, d); const x = document.createElement('button'); x.textContent = t.getDate(); x.onclick = () => { h.iso = t.getFullYear() + '-' + (t.getMonth() + 1) + '-' + t.getDate(); i.value = String(t.getMonth() + 1).padStart(2, '0') + '/' + String(t.getDate()).padStart(2, '0') + '/' + t.getFullYear(); c.hidden = true; }; c.lastChild.append(x); } };
  i.onclick = () => { c.hidden = false; draw(); }; });
part('x-month', (h, s) => { s.innerHTML = '<div>' + h.getAttribute('data-t') + '</div><input placeholder="Pick a date"><x-panel></x-panel>'; const i = s.querySelector('input'); const p = s.querySelector('x-panel'); let c; let y = 2026; let open = false;
  const draw = () => { c = c || p.attachShadow({ mode: 'closed' }); c.innerHTML = open ? '<div style="width:240px"><div><input type="number" aria-label="Year" style="width:60px" value="' + y + '"> <span><svg width="16" height="16"><title>Previous</title><path d="M9 2 3 8l6 6"/></svg></span> <span><svg width="16" height="16"><title>Next</title><path d="M3 2l6 6-6 6"/></svg></span></div></div>' : ''; if (!open) return; const a = c.querySelectorAll('span'); a[0].onclick = () => { y--; draw(); }; a[1].onclick = () => { y++; draw(); };
    'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ').forEach((n, k) => { const x = document.createElement('div'); x.innerHTML = '<span>' + n + '</span>'; x.style.cssText = 'display:inline-block;width:50px'; x.addEventListener('pointerdown', () => { h.iso = y + '-' + (k + 1) + '-1'; i.value = String(k + 1).padStart(2, '0') + '/' + y; open = false; draw(); }); c.firstChild.append(x); }); };
  i.oninput = () => { i.value = ''; }; i.onclick = () => { open = !open; setTimeout(draw, 700); }; document.body.addEventListener('mousedown', (ev) => { if (ev.target === document.body) { open = false; draw(); } }); });
const T = { experience: [['x-autocomplete', 'Title*'], ['x-text', 'Company'], ['x-text', 'Office location'], ['x-text', 'Description'], ['x-month', 'From*'], ['x-month', 'To*'], ['x-check', 'I currently work here']], education: [['x-text', 'Alma mater*'], ['x-text', 'Major'], ['x-text', 'Degree'], ['x-text', 'School location'], ['x-text', 'Description'], ['x-date', 'From'], ['x-date', 'To'], ['x-check', 'I currently attend']] };
if (location.search === '?old') L.experience.push(['Old job']);
const draw = (k) => { const p = document.getElementById(k); p.innerHTML = L[k].map((x) => '<div>' + x.join(' | ') + '</div>').join(''); };
const add = (k) => { window.adds++; const p = document.getElementById(k); const b = document.createElement('div'); b.innerHTML = T[k].map(([t, l]) => t === 'x-check' ? '<x-check>' + l + '</x-check>' : '<' + t + ' data-t="' + l + '"></' + t + '>').join('') + '<x-button>Cancel</x-button><x-button>Save</x-button>'; p.append(b);
  b.lastChild.onclick = () => { window.clicks++; const v = [...b.children].slice(0, -2).map((x) => x.iso || (x.tagName === 'X-CHECK' ? x.shadowRoot.querySelector('input').checked : x.shadowRoot.querySelector('input').value)); if (T[k].every(([, l], n) => !l.includes('*') || v[n])) { L[k].push(v); draw(k); } }; };
</script><label for="v">First name*</label><input id="v" required><x-autocomplete strict id="city" data-t="City*"></x-autocomplete><label for="why">Why do you want to join us?*</label><textarea id="why" required></textarea>
<div><h2>Experience</h2><x-button onclick="add('experience')">+ Add</x-button></div><div id="experience"></div><div><h2>Education</h2><x-button onclick="add('education')">+ Add</x-button></div><div id="education"></div><h2>Your Profiles</h2><p>Fields marked with * are required.</p><script>draw('experience'); if (location.search === '?half') { add('experience'); const e = experience.querySelectorAll('x-autocomplete,x-month'); e[0].shadowRoot.querySelector('input').value = 'Data Analyst Intern'; e[1].shadowRoot.querySelector('input').click(); }</script></body></html>`);
  }
  if (u.pathname === '/parts') { // built from components: heading, upload text and button text come through slots, the heading late
    res.writeHead(200, { 'content-type': 'text/html' });
    return res.end(`<!doctype html><html lang="de"><meta charset="utf-8"><body><script>
const part = (name, html) => customElements.define(name, class extends HTMLElement { connectedCallback() { this.attachShadow({ mode: 'open' }).innerHTML = html; } });
part('x-title', '<div><slot></slot></div>'); part('x-button', '<button type="button"><slot></slot></button>');
part('x-drop', '<div style="border:1px dashed;height:80px;width:600px"><label>10MB Größenbeschränkung</label><x-link><slot></slot></x-link><span style="display:none"><input type="file" accept=".pdf,application/pdf"></span></div>');
</script><x-title>Einfach Bewerben</x-title><x-drop id="quick">Eine Datei auswählen</x-drop>
<label for="v">Vorname*</label><input id="v" required><hr><div><div id="late"></div></div><div><x-drop id="cv">Eine Datei auswählen</x-drop></div>
<x-button id="go">Weiter</x-button><script>go.onclick = () => { window.went = (window.went || 0) + 1; }; if (location.search !== '?none') setTimeout(() => { late.innerHTML = '<x-title>Lebenslauf</x-title>'; }, 1500);</script><p>Bitte laden Sie Ihren Lebenslauf hoch.</p></body></html>`);
  }
  if (u.pathname === '/limited') { limitedCalls++; res.writeHead(429, { 'retry-after': '1' }); return res.end('slow down'); }
  if (u.pathname === '/file.pdf') { res.writeHead(200, { 'content-type': 'application/pdf' }); return res.end('%PDF-1.4'); }
  res.writeHead(404); res.end('not found');
});

// ---------- local test proxy (needs username/password) ----------
const proxyLog = [];
const proxy = http.createServer((req, res) => {
  const auth = req.headers['proxy-authorization'] || '';
  const ok = auth === 'Basic ' + Buffer.from('dpuser:dppass').toString('base64');
  proxyLog.push({ url: req.url, authed: ok });
  if (!ok) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="test"' }); return res.end('auth required'); }
  res.writeHead(200, { 'content-type': 'text/html', 'access-control-allow-origin': '*' });
  res.end('<html><body>via-test-proxy ' + req.url + '</body></html>');
});
// Second test proxy with other credentials, for proxy-list switching.
const proxy2Log = [];
const proxy2 = http.createServer((req, res) => {
  const ok = (req.headers['proxy-authorization'] || '') === 'Basic ' + Buffer.from('dpuser2:dppass2').toString('base64');
  proxy2Log.push({ url: req.url, authed: ok });
  if (!ok) { res.writeHead(407, { 'proxy-authenticate': 'Basic realm="test2"' }); return res.end('auth required'); }
  res.writeHead(200, { 'content-type': 'text/html' });
  res.end('<html><body>via-test-proxy-2 ' + req.url + '</body></html>');
});

// ---------- Chrome over the DevTools pipe ----------
class Cdp {
  constructor(proc) {
    this.w = proc.stdio[3]; this.id = 0; this.pending = new Map();
    const dec = new StringDecoder('utf8'); let buf = '';
    proc.stdio[4].on('data', (d) => {
      buf += dec.write(d);
      let i;
      while ((i = buf.indexOf('\0')) >= 0) {
        const msg = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1);
        if (msg.id && this.pending.has(msg.id)) {
          const { res, rej } = this.pending.get(msg.id); this.pending.delete(msg.id);
          if (msg.error) rej(new Error(msg.error.message)); else res(msg.result);
        }
      }
    });
  }
  send(method, params = {}, sessionId) {
    const id = ++this.id;
    this.w.write(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }) + '\0');
    return new Promise((res, rej) => this.pending.set(id, { res, rej }));
  }
}

const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'dorkpilot-e2e-profile-'));
const extDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dorkpilot-e2e-ext-'));

function prepareExtension() {
  for (const f of ['manifest.json', 'background.js', 'offscreen.html', 'offscreen.js', 'dashboard.html', 'dashboard.css', 'dashboard.js']) fs.copyFileSync(path.join(ROOT, f), path.join(extDir, f));
  fs.cpSync(path.join(ROOT, 'lib'), path.join(extDir, 'lib'), { recursive: true });
  const m = JSON.parse(fs.readFileSync(path.join(extDir, 'manifest.json'), 'utf8'));
  // test-only: the local test form counts as a form system
  const fill = path.join(extDir, 'lib/fill.js');
  fs.writeFileSync(fill, fs.readFileSync(fill, 'utf8').replace("u.protocol === 'https:' &&", "u.hostname === '127.0.0.1' ||"));
  m.host_permissions.push('http://127.0.0.1/*', 'http://localhost/*', 'http://dp-test.example/*', 'https://dp-test.example/*', 'http://*.dp-test.example/*', 'https://*.dp-test.example/*', 'http://*.allvisit.test/*'); // test-only grants
  fs.writeFileSync(path.join(extDir, 'manifest.json'), JSON.stringify(m, null, 2));
}

let chrome; let cdp; let extId; let dash;
async function launch() {
  const args = ['--remote-debugging-pipe', '--enable-unsafe-extension-debugging', `--user-data-dir=${profile}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync', 'about:blank'];
  if (!process.env.E2E_HEADED) args.unshift('--headless=new');
  chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  cdp = new Cdp(chrome);
  extId = (await cdp.send('Extensions.loadUnpacked', { path: extDir })).id;
  const { targetId } = await cdp.send('Target.createTarget', { url: `chrome-extension://${extId}/dashboard.html` });
  dash = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await waitFor(async () => (await evalIn('typeof window.__dp')) === 'object', 15000, 'dashboard ready');
}
async function closeChrome() {
  try { await cdp.send('Browser.close'); } catch { /* already closing */ }
  await new Promise((r) => { if (chrome.exitCode !== null) r(); else chrome.once('exit', r); });
}

async function evalIn(expression, session = dash) {
  const r = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true }, session);
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception ? r.exceptionDetails.exception.description : r.exceptionDetails.text);
  return r.result.value;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn, ms, what) {
  const end = Date.now() + ms;
  for (;;) {
    try { if (await fn()) return; } catch { /* retry */ }
    if (Date.now() > end) throw new Error('Timed out waiting for ' + what);
    await sleep(200);
  }
}
const db = (store, op = 'getAll', arg) => evalIn(`import('./lib/db.js').then(m => m.${op}(${JSON.stringify(store)}${arg !== undefined ? ', ' + JSON.stringify(arg) : ''}))`);
const cmd = (c, extra = {}) => evalIn(`chrome.runtime.sendMessage(${JSON.stringify({ cmd: c, ...extra })})`);
const session = () => evalIn('chrome.storage.local.get("session").then(o => o.session || {})');
const captures = async () => (await db('attempts')).filter((a) => a.status === 'ok' || a.status === 'empty').length;

async function nextAndWait() {
  const before = await captures();
  await cmd('next');
  await waitFor(async () => (await captures()) > before || (await session()).finished, 15000, 'page capture');
}

async function main() {
  if (!CHROME) throw new Error('Chrome not found; set CHROME_PATH.');
  await new Promise((r) => site.listen(0, '127.0.0.1', r));
  await new Promise((r) => proxy.listen(0, '127.0.0.1', r));
  await new Promise((r) => proxy2.listen(0, '127.0.0.1', r));
  const P1 = site.address().port; const P2 = proxy.address().port;
  prepareExtension();
  await launch();
  console.log('Chrome started, extension', extId);

  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings(${JSON.stringify({
    engine: 'custom', maxPagesPerDork: 2, minIntervalSec: 0, dailySearchLimit: 100,
    customEngine: { urlTemplate: `http://127.0.0.1:${P1}/search?q={query}&page={page}`, resultSelector: 'li.r', linkSelector: 'a', titleSelector: 'a', snippetSelector: '.s', paging: true },
    enrich: { concurrency: 2, perDomainDelaySec: 0, timeoutSec: 10, maxRetries: 2, maxBytes: 1048576, dailyFetchLimit: 1000 },
    extract: { fields: { title: true, description: true, links: true, language: true }, jobPreset: true, keywords: ['ROS2', 'Java'],
      customRules: [{ name: 'salary', urlPattern: '*', selector: '.salary', attribute: '', all: false, regex: '(\\d+) EUR' }] },
  })})).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);

  // E2E_PART=jobs or rest runs one half, so that both can run at the same time.
  if (process.env.E2E_PART !== 'jobs') {
  console.log('Import');
  const dorkText = 'alpha jobs\r\n\r\nsite:127.0.0.1 "beta" -gamma\nalpha   JOBS\ninurl:x delta\n';
  const imp = await evalIn(`window.__dp.previewImport(${JSON.stringify(dorkText)}, 'test.txt').then(p => window.__dp.commitImport(p))`);
  const dorks = await db('dorks');
  check('TXT import: 4 queries, empty line counted, nothing dropped', () => { assert.equal(imp.added, 4); assert.equal(dorks.length, 4); });
  check('Duplicate kept with status "duplicate"', () => assert.deepEqual(dorks.map((d) => d.status), ['pending', 'pending', 'duplicate', 'pending']));
  check('Original syntax preserved', () => assert.equal(dorks[1].raw, 'site:127.0.0.1 "beta" -gamma'));

  console.log('Search queue');
  await cmd('start');
  await waitFor(async () => (await captures()) >= 1, 15000, 'first capture');
  await nextAndWait(); // alpha page 2
  let d1 = await db('dorks', 'get', 1);
  check('Dork 1: two pages saved', () => assert.equal(d1.pagesDone, 2));
  await nextAndWait(); // finishes dork 1, opens dork 2 page 1
  d1 = await db('dorks', 'get', 1);
  check('Dork 1 marked done', () => assert.equal(d1.status, 'done'));

  console.log('Restart Chrome mid-queue');
  await closeChrome();
  await launch();
  const afterRestart = await db('dorks');
  check('After restart: queue and statuses kept', () => { assert.equal(afterRestart.length, 4); assert.equal(afterRestart[0].status, 'done'); });
  const resultsBefore = await db('results', 'count');
  check('After restart: results kept', () => assert.ok(resultsBefore >= 6));
  await cmd('start');
  await waitFor(async () => { const s = await session(); return s.dorkId === 2 && s.currentCaptured; }, 15000, 'resume on dork 2');
  check('Resumes with dork 2 (not from the start)', () => assert.ok(true));
  for (let i = 0; i < 6 && !(await session()).finished; i++) await nextAndWait();
  const finalDorks = await db('dorks');
  check('Queue finished; every dork has a final status', () => assert.deepEqual(finalDorks.map((d) => d.status), ['done', 'done', 'duplicate', 'done']));
  const results = await db('results');
  const shared = results.find((r) => r.url.endsWith('/job/shared'));
  check('Duplicate results merged across dorks', () => { assert.deepEqual(shared.dorkIds, [1, 2, 4]); assert.equal(shared.seenCount, 3); });
  check('Tracking parameters removed from saved URLs', () => assert.ok(results.some((r) => r.urlNorm.endsWith('/job/alphajobs-1'))));

  console.log('Page visits');
  await cmd('enrichStart');
  await waitFor(async () => {
    await cmd('enrichTick');
    const r = await db('results');
    return r.every((x) => !['none', 'retry'].includes(x.enrich));
  }, 40000, 'page visits to finish');
  const visited = await db('results');
  const by = (p) => visited.find((r) => new URL(r.url).pathname === p);
  const job = by('/job/alphajobs-1');
  check('Job page extracted (JSON-LD preset)', () => { assert.equal(job.enrich, 'done'); assert.equal(job.extracted.job_title, 'Werkstudent alphajobs-1'); assert.equal(job.extracted.job_company, 'Test GmbH'); assert.equal(job.extracted.job_location, 'München, DE'); assert.equal(job.extracted.job_description, 'Python & ROS2'); });
  check('Custom CSS+regex rule extracted', () => assert.equal(job.extracted.custom_salary, '18'));
  check('Keywords matched, links collected, language read', () => { assert.deepEqual(job.extracted.matchedKeywords, ['ROS2']); assert.ok(job.extracted.links.length >= 1); assert.equal(job.extracted.language, 'de'); });
  check('Page scripts never ran', () => assert.equal(job.extracted.title, 'Job alphajobs-1'));
  check('robots.txt respected: /private never requested', () => { assert.equal(by('/private/secret').enrich, 'blocked_robots'); assert.equal(hits['/private/secret'] || 0, 0); });
  check('404 recorded as failed', () => assert.equal(by('/missing').enrich, 'failed'));
  check('429 retried with backoff, then failed (no endless retry)', () => { assert.equal(by('/limited').enrich, 'failed'); assert.equal(limitedCalls, 3); });
  check('Non-HTML page skipped', () => assert.equal(by('/file.pdf').enrich, 'not_html'));
  let stoppedByItself = true;
  try { await waitFor(async () => (await session()).enrichRunning === false, 15000, 'page visits to stop'); } catch { stoppedByItself = false; }
  check('Page visits stopped by themselves when done', () => assert.ok(stoppedByItself));

  console.log('Exports');
  const ex = await evalIn('window.__dp.exportData("all", "excel")');
  check('Excel CSV: BOM, semicolons, extracted columns', () => { assert.ok(ex.content.startsWith('\uFEFFURL;Visible address (when no URL);Title;')); assert.ok(ex.content.includes('job_title')); assert.ok(ex.content.includes('München')); });
  const comp = await evalIn('window.__dp.exportData("companies", "csv")');
  check('Companies export lists the company from the job ad', () => { assert.ok(comp.content.startsWith('Company,Ads found,')); assert.ok(comp.content.includes('Test GmbH')); });
  check('Excel export has a Company column filled from the job ad', () => { assert.ok(ex.content.includes(';Company;')); assert.ok(ex.content.includes('Test GmbH')); });
  const uniq = await evalIn('window.__dp.exportData("unique", "txt")');
  check('Unique URL export', () => assert.equal(uniq.content.trim().split('\r\n').length, results.length));
  const grouped = await evalIn('window.__dp.exportData("byDork", "json")');
  check('Grouped-by-dork export', () => { const g = JSON.parse(grouped.content); assert.equal(g.length, 3); assert.equal(g[0].dork, 'alpha jobs'); });
  const rep = await evalIn('window.__dp.exportData("report", "json")');
  check('Execution report (no proxy credentials)', () => { const r = JSON.parse(rep.content); assert.equal(r.summary.done, 3); assert.ok(!rep.content.includes('dppass')); });
  await evalIn('import("./lib/db.js").then(m => m.get("dorks", 4)).then(d => { d.status = "failed"; d.error = "test"; return import("./lib/db.js").then(m => m.put("dorks", d)); })');
  const failed = await evalIn('window.__dp.exportData("failedDorks", "txt")');
  check('Failed dorks export is re-importable TXT', () => assert.equal(failed.content, 'inurl:x delta\r\n'));
  const retry = await cmd('retryFailed');
  check('Retry failed moves them back to pending', () => assert.equal(retry.count, 1));

  console.log('Proxy');
  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ proxy: { enabled: true, host: '127.0.0.1', port: ${P2}, username: 'dpuser', password: 'dppass', domains: ['dp-test.example'] } })).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);
  const con = await cmd('proxyConnect');
  check('Proxy connects', () => assert.equal(con.connected, true));
  const { targetId } = await cdp.send('Target.createTarget', { url: 'http://dp-test.example/hello' });
  const tab = (await cdp.send('Target.attachToTarget', { targetId, flatten: true })).sessionId;
  await waitFor(async () => (await evalIn('document.body ? document.body.innerText : ""', tab)).includes('via-test-proxy'), 15000, 'page through proxy');
  check('Allow-listed site loads through the proxy with username/password', () => assert.ok(proxyLog.some((p) => p.authed && p.url.includes('dp-test.example/hello'))));
  check('Search site never sent through the proxy', () => assert.ok(!proxyLog.some((p) => p.url.includes('/search'))));
  await cmd('proxyDisconnect');
  const ps = await evalIn('chrome.proxy.settings.get({})');
  check('Disconnect restores Chrome proxy settings', () => assert.equal(ps.levelOfControl, 'controllable_by_this_extension'));
  console.log('Proxy list switching');
  const P3 = proxy2.address().port;
  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ proxy: { enabled: true, host: '', port: '', username: 'dpuser', password: 'dppass', rotateMinutes: 1, domains: ['dp-test.example'], list: [{ host: '127.0.0.1', port: ${P2}, username: 'dpuser', password: 'dppass' }, { host: '127.0.0.1', port: ${P3}, username: 'dpuser2', password: 'dppass2' }] } })).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);
  await cmd('proxyConnect');
  const alarm = await evalIn('chrome.alarms.get("proxyRotate")');
  check('Timed switching schedules a switch every N minutes', () => assert.ok(alarm && alarm.periodInMinutes === 1));
  const sw = await cmd('proxyNext');
  check('Switch moves to proxy 2 of 2', () => assert.equal(sw.connected, true));
  const st2 = await evalIn('chrome.storage.local.get("proxyState").then(o => o.proxyState)');
  check('Status reports the proxy in use', () => { assert.equal(st2.index, 1); assert.equal(st2.count, 2); assert.equal(st2.port, P3); });
  await evalIn('location.href = "http://dp-test.example/second"', tab).catch(() => {});
  await waitFor(async () => (await evalIn('document.body ? document.body.innerText : ""', tab)).includes('via-test-proxy-2'), 15000, 'page through proxy 2');
  check('After switching, traffic goes through proxy 2 with its own credentials', () => assert.ok(proxy2Log.some((p) => p.authed && p.url.includes('dp-test.example/second'))));
  await cmd('proxyDisconnect');
  const alarmAfter = await evalIn('chrome.alarms.get("proxyRotate").then(a => a || null)');
  check('No switch timer after disconnect', () => assert.equal(alarmAfter, null));

  console.log('Proxy page display');
  await evalIn(`document.querySelector('#nav a[data-page=proxy]').click()`);
  await waitFor(async () => (await evalIn('document.getElementById("pxCards").children.length')) >= 8, 5000, 'proxy status cards');
  const listText = await evalIn('document.getElementById("pxList").value');
  await evalIn(`(() => { pxEnabled.checked = true; pxList.value = ''; pxHost.value = '127.0.0.1'; pxPort.value = '${P2}'; pxUser.value = 'formuser'; pxPass.value = 'formpass'; pxDomains.value = 'dp-test.example'; btnPxTest.click(); })()`);
  await waitFor(async () => (await evalIn('import("./lib/settings.js").then(m => m.getSettings()).then(s => s.proxy.username)')) === 'formuser', 10000, 'form saved by Test').catch(async (e) => { console.log('   pxMsg:', await evalIn('pxMsg.textContent'), '| toast:', await evalIn('document.getElementById("toast").textContent'), '| perms:', JSON.stringify(await evalIn('chrome.permissions.getAll()'))); throw e; });
  const saved = await evalIn('import("./lib/settings.js").then(m => m.getSettings()).then(s => ({ enabled: s.proxy.enabled, domains: s.proxy.domains, list: s.proxy.list.length }))');
  check('Test saves what is on screen before testing', () => { assert.equal(saved.enabled, true); assert.deepEqual(saved.domains, ['dp-test.example']); assert.equal(saved.list, 0); });
  await waitFor(async () => /Test (passed|failed)/.test(await evalIn('pxMsg.textContent')), 40000, 'test result shown');
  check('Proxy page shows status cards and the saved list', () => assert.equal(listText.split('\n').length, 2));

  console.log('Switch after N page visits');
  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ enrich: { perDomainDelaySec: 1 }, proxy: { enabled: true, host: '', port: '', username: '', password: '', rotateMinutes: 0, rotateAfterVisits: 2, autoConnectWithVisits: true, domains: ['dp-test.example'], list: [{ host: '127.0.0.1', port: ${P2}, username: 'dpuser', password: 'dppass' }, { host: '127.0.0.1', port: ${P3}, username: 'dpuser2', password: 'dppass2' }] } })).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);
  await evalIn('chrome.storage.local.set({ proxyState: { connected: false, index: 0 } })');
  for (const sub of ['va', 'vb', 'vc']) {
    const url = `http://${sub}.dp-test.example/job`;
    await evalIn(`import('./lib/db.js').then(m => m.put('results', { urlNorm: '${url}', url: '${url}', title: 't', snippet: '', domain: '${sub}.dp-test.example', dorkIds: [1], seenCount: 1, enrich: 'none', capturedAt: Date.now() }))`);
  }
  const p1Before = proxyLog.length; const p2Before = proxy2Log.length;
  await cmd('enrichStart');
  await waitFor(async () => (await db('results')).filter((r) => /v[abc]\.dp-test/.test(r.url) && r.enrich === 'none').length === 0, 60000, 'three page visits');
  await cmd('enrichStop');
  const pages1 = proxyLog.slice(p1Before).filter((p) => p.authed && /v[abc]\.dp-test\.example\/job/.test(p.url)).length;
  const pages2 = proxy2Log.slice(p2Before).filter((p) => p.authed && /v[abc]\.dp-test\.example\/job/.test(p.url)).length;
  check('After 2 page visits through proxy 1, the next visit goes through proxy 2', () => { assert.equal(pages1, 2); assert.equal(pages2, 1); });

  console.log('Proxy for all page visits');
  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ proxy: { allPageVisits: true, domains: [], rotateAfterVisits: 2 } })).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);
  await evalIn('chrome.storage.local.set({ proxyState: { connected: false, index: 0 } })');
  for (const sub of ['xa', 'xb', 'xc']) {
    const url = `http://${sub}.allvisit.test/stellen`;
    await evalIn(`import('./lib/db.js').then(m => m.put('results', { urlNorm: '${url}', url: '${url}', title: 't', snippet: '', domain: '${sub}.allvisit.test', dorkIds: [1], seenCount: 1, enrich: 'none', capturedAt: Date.now() }))`);
  }
  const a1 = proxyLog.length; const a2 = proxy2Log.length;
  await cmd('enrichStart');
  await waitFor(async () => (await db('results')).filter((r) => /allvisit\.test/.test(r.url) && r.enrich === 'none').length === 0, 60000, 'three visits to unlisted sites');
  await cmd('enrichStop');
  const all1 = proxyLog.slice(a1).filter((p) => p.authed && /allvisit\.test\/stellen/.test(p.url)).length;
  const all2 = proxy2Log.slice(a2).filter((p) => p.authed && /allvisit\.test\/stellen/.test(p.url)).length;
  const allDone = (await db('results')).filter((r) => /allvisit\.test/.test(r.url) && r.enrich === 'done').length;
  check('All page visits: sites not on the domain list use the proxy', () => { assert.equal(all1 + all2, 3); assert.equal(allDone, 3); });
  check('All page visits: proxy switches after 2 visits', () => { assert.equal(all1, 2); assert.equal(all2, 1); });
  check('All page visits: no search-engine request went through a proxy', () => assert.ok(![...proxyLog, ...proxy2Log].some((p) => /bing\.com|google\.|duckduckgo/.test(p.url))));
  await evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ proxy: { allPageVisits: false, domains: ['dp-test.example'] } })).then(() => chrome.runtime.sendMessage({cmd: 'settingsChanged'}))`);

  console.log('Diagnostics');
  await evalIn(`document.querySelector('#nav a[data-page=logs]').click()`);
  await waitFor(async () => (await evalIn('document.getElementById("diagText").textContent')).includes('Latest log lines'), 10000, 'diagnostics');
  const diag = await evalIn('document.getElementById("diagText").textContent');
  check('Diagnostics show background status, proxy setup and logs', () => { assert.ok(diag.includes('answers (')); assert.ok(diag.includes('Proxy list entries')); assert.ok(diag.includes('127.0.0.1:')); });
  check('Diagnostics contain no proxy password or full username', () => { assert.ok(!diag.includes('dppass')); assert.ok(!diag.includes('dpuser')); });

  console.log('Companies & career pages');
  const B = `http://127.0.0.1:${site.address().port}`;
  const L = `http://localhost:${site.address().port}`;
  const addResult = (url, company) => evalIn(`window.__dp.db.put('results', { urlNorm: '${url}', url: '${url}', title: 'Werkstudent', snippet: '', domain: new URL('${url}').host, dorkIds: [1], seenCount: 1, enrich: 'done', capturedAt: Date.now(), extracted: { job_source: 'json-ld', job_company: '${company}' } })`);
  await addResult(`${B}/produkte/roboter`, 'ACME Robotics GmbH');
  await addResult(`${L}/news/werkstudent`, 'Beta Systems AG');
  await addResult('https://de.indeed.com/viewjob?jk=77', 'Krones AG');
  await addResult('https://join.com/companies/betterdoc/17032539-working-student', 'BetterDoc GmbH');
  const homeBefore = hits['/'] || 0;
  const ref = await cmd('companiesRefresh');
  let cos = await db('companies');
  const co = (k) => cos.find((x) => x.key === k) || {};
  check('Company list built from results', () => { assert.ok(ref.companies >= 4); assert.equal(co('betterdoc').status, 'found'); assert.equal(co('betterdoc').careerUrl, 'https://join.com/companies/betterdoc'); assert.equal(co('acme robotics').status, 'to_check'); assert.equal(co('krones').status, 'needs_search'); });
  await cmd('careersStart');
  await waitFor(async () => { await cmd('careersTick'); cos = await db('companies'); return ['acme robotics', 'beta systems'].every((k) => co(k).status !== 'to_check'); }, 60000, 'career pages of the two test websites');
  await cmd('careersStop');
  check('Career page found from the homepage link (LinkedIn link ignored)', () => { assert.equal(co('acme robotics').status, 'found'); assert.equal(co('acme robotics').careerUrl, `${B}/unternehmen/karriere`); assert.equal(co('acme robotics').via, 'link on homepage'); assert.ok((hits['/'] || 0) > homeBefore); });
  check('Career page found at /karriere when the homepage has no link', () => { assert.equal(co('beta systems').status, 'found'); assert.equal(co('beta systems').careerUrl, `${L}/karriere`); assert.ok(co('beta systems').via.includes('/karriere')); });
  check('Job-board companies are not visited, private paths never requested', () => { assert.equal(co('krones').status, 'needs_search'); assert.equal(hits['/private/secret'] || 0, 0); });
  const q = await evalIn('window.__dp.queueCareerSearches()');
  const searchDork = (await db('dorks')).find((d) => d.forCompany === 'krones');
  cos = await db('companies');
  check('"Search for the rest" queues one search per company without a website', () => { assert.ok(q.added >= 1); assert.ok(searchDork); assert.equal(searchDork.query, '"Krones AG" Karriere Stellenangebote'); assert.equal(searchDork.status, 'pending'); assert.equal(co('krones').status, 'search_queued'); });
  await evalIn(`window.__dp.db.put('results', { urlNorm: 'https://www.krones.com/de/karriere/stellenangebote.php', url: 'https://www.krones.com/de/karriere/stellenangebote.php', title: 'Karriere', snippet: '', domain: 'www.krones.com', dorkIds: [${searchDork.id}], seenCount: 1, rank: 1, enrich: 'none', capturedAt: Date.now() })`);
  await cmd('companiesRefresh');
  cos = await db('companies');
  check('A queued search\'s result becomes the career page', () => { assert.equal(co('krones').status, 'found'); assert.equal(co('krones').careerUrl, 'https://www.krones.com/de/karriere/'); assert.equal(co('krones').via, 'search result'); });
  await evalIn(`document.querySelector('#nav a[data-page=companies]').click()`);
  await waitFor(async () => (await evalIn('document.getElementById("coRows").textContent')).includes('ACME Robotics'), 10000, 'companies page');
  const coText = await evalIn('document.getElementById("coRows").textContent');
  const coExp = await evalIn("window.__dp.exportCompanies('excel')");
  check('Companies page and export show the career pages', () => { assert.ok(coText.includes('/unternehmen/karriere')); assert.ok(coExp.content.startsWith('\uFEFFCompany;Career page;Status;')); assert.ok(coExp.content.includes('https://join.com/companies/betterdoc')); assert.ok(coExp.content.includes(`${L}/karriere`)); });

  await evalIn('window.__dp.clearCompanies()');
  const afterClear = await db('companies');
  const resultsKept = (await db('results')).length;
  check('Clear list empties the company list but keeps the results', () => { assert.equal(afterClear.length, 0); assert.ok(resultsKept > 0); });

  console.log('Direct apply');
  const direct = await evalIn("window.__dp.exportData('direct', 'csv')");
  check('Direct-apply export keeps company sites and career systems, drops job portals', () => {
    assert.ok(direct.content.includes('https://join.com/companies/betterdoc/17032539-working-student'));
    assert.ok(direct.content.includes('/job/'));
    assert.ok(!direct.content.includes('indeed.com/viewjob'));
    assert.ok(direct.content.includes('career system'));
  });
  await evalIn(`document.querySelector('#nav a[data-page=results]').click()`);
  await evalIn(`(() => { const s = document.getElementById('resSource'); s.value = 'job_portal'; s.dispatchEvent(new Event('change')); })()`);
  await waitFor(async () => (await evalIn('document.getElementById("resRows").textContent')).includes('indeed.com'), 10000, 'job-portal filter');
  const portalRows = await evalIn('document.getElementById("resRows").textContent');
  check('Results filter by source', () => { assert.ok(portalRows.includes('job portal')); assert.ok(!portalRows.includes('join.com')); });
  await evalIn("document.getElementById('impNoPortals').checked = true");
  const portalText = JSON.stringify('"Werkstudent" DevOps zzportal\nsite:jobs.example.de Werkstudent zzportal');
  await evalIn(`window.__dp.previewImport(${portalText}, 'portal test').then(p => window.__dp.commitImport(p))`);
  const pd = (await db('dorks')).filter((d) => d.query.includes('zzportal'));
  check('Import can keep job portals out of searches (raw line unchanged)', () => {
    const one = pd.find((d) => d.raw.startsWith('"Werkstudent"'));
    assert.ok(one.query.endsWith('-site:monster.de -site:kimeta.de'));
    assert.ok(one.query.includes('-site:indeed.com -site:stepstone.de'));
    assert.equal(one.raw, '"Werkstudent" DevOps zzportal');
    assert.equal(pd.find((d) => d.raw.startsWith('site:')).query, 'site:jobs.example.de Werkstudent zzportal');
  });

  console.log('Apply links');
  const addJob = (pathName, title) => evalIn(`window.__dp.db.put('results', { urlNorm: '${B}${pathName}', url: '${B}${pathName}', title: '${title}', snippet: '', domain: '127.0.0.1:${site.address().port}', dorkIds: [1], seenCount: 1, enrich: 'done', capturedAt: Date.now(), extracted: { job_source: 'json-ld', job_company: 'Apply Test GmbH' } })`);
  await addJob('/bewerben-test/direkt', 'Werkstudent Vertrieb');
  await addJob('/bewerben-test/liste', 'Werkstudent Robotik');
  await addJob('/bewerben-test/nichts', 'Werkstudent Marketing');
  const apRef = await cmd('applyRefresh');
  let aps = await db('applies');
  const ap = (p) => aps.find((x) => x.key === B + p) || {};
  check('Apply list built from results, job portals left out', () => { assert.ok(apRef.links >= 3); assert.equal(ap('/bewerben-test/direkt').status, 'to_check'); assert.ok(!aps.some((x) => /indeed\.com/.test(x.url))); });
  await cmd('applyStart');
  await waitFor(async () => { await cmd('applyTick'); aps = await db('applies'); return ['/bewerben-test/direkt', '/bewerben-test/liste', '/bewerben-test/nichts'].every((p) => ['found', 'manual'].includes(ap(p).status)); }, 90000, 'apply links of the three test pages').catch(async (e) => { console.log(JSON.stringify((await db('applies')).map((x) => [x.url, x.status, x.error, x.nextAt, x.queue])), JSON.stringify(await evalIn("chrome.storage.local.get('session')")), JSON.stringify((await db('logs')).slice(-6))); throw e; });
  await cmd('applyStop');
  check('"Jetzt bewerben" button found on the job page', () => { const x = ap('/bewerben-test/direkt'); assert.equal(x.status, 'found'); assert.equal(x.applyUrl, `${B}/bewerben-test/formular?job=7`); assert.equal(x.applyType, 'button'); assert.equal(x.via, 'on the job page'); });
  check('Manual deep search follows the job link and finds the career-system button (LinkedIn ignored)', () => { const x = ap('/bewerben-test/liste'); assert.equal(x.status, 'found'); assert.equal(x.applyUrl, 'https://acme.jobs.personio.de/job/9?display=de'); assert.equal(x.applyType, 'career_system'); assert.equal(x.via, 'deep search'); assert.equal(x.foundOn, `${B}/bewerben-test/stelle/werkstudent-robotik-123`); assert.equal(hits['/datenschutz'] || 0, 0); });
  check('Nothing found: the link waits in Manual for you', () => { const x = ap('/bewerben-test/nichts'); assert.equal(x.status, 'manual'); assert.ok(/add the apply link yourself/.test(x.error)); });
  const apSaved = await evalIn(`window.__dp.saveManualApply('${B}/bewerben-test/nichts', 'mailto:jobs@apply-test.de')`);
  aps = await db('applies');
  check('An apply link you paste in Manual is saved as found', () => { assert.equal(apSaved, true); assert.equal(ap('/bewerben-test/nichts').status, 'found'); assert.equal(ap('/bewerben-test/nichts').applyType, 'manual'); });
  await evalIn(`document.querySelector('#nav a[data-page=apply]').click()`);
  await waitFor(async () => (await evalIn('document.getElementById("apRows").textContent')).includes('Apply Test GmbH'), 10000, 'apply page');
  const apText = await evalIn('document.getElementById("apRows").textContent');
  const apExp = await evalIn("window.__dp.exportApply('excel')");
  check('Apply links page and export show the apply links', () => { assert.ok(apText.includes('Jetzt bewerben')); assert.ok(apExp.content.startsWith('\uFEFFCompany;Job;Job page;Apply link;')); assert.ok(apExp.content.includes('https://acme.jobs.personio.de/job/9?display=de')); assert.ok(apExp.content.includes('jobs@apply-test.de')); });

  }
  if (process.env.E2E_PART !== 'rest') {
  console.log('New jobs');
  const T = 'e2e-secret-token';
  const jobServer = spawn('python3', ['-B', path.join(ROOT, 'tests/e2e/job_server.py'), T], { stdio: ['ignore', 'pipe', 'inherit'] });
  try {
    const srv = await new Promise((ok, fail) => { jobServer.stdout.once('data', (d) => ok(String(d).trim())); jobServer.once('exit', () => fail(new Error('job server did not start'))); });
    const setServer = (token) => evalIn(`import('./lib/settings.js').then(m => m.saveSettings({ server: { url: '${srv}', token: '${token}' } }))`);
    const njText = () => evalIn('document.getElementById("njRows").textContent');
    await setServer('wrong');
    await evalIn(`document.querySelector('#nav a[data-page=newjobs]').click()`);
    await waitFor(async () => (await evalIn('document.getElementById("njMsg").textContent')).includes('refused the token'), 10000, 'token error');
    await setServer(T);
    await cmd('settingsChanged');
    await evalIn(`window.__dp.show('newjobs')`);
    await waitFor(async () => (await njText()).includes('Data Analytics'), 10000, 'new jobs');
    const njFirst = await njText();
    const setSel = (id, v) => evalIn(`(() => { const s = document.getElementById('${id}'); s.value = '${v}'; s.onchange(); })()`);
    await setSel('njType', '');
    const njAll = await njText();
    check('New jobs: wrong token refused, good Werkstudent matches of the last 2 days shown first', () => { assert.ok(!/Old Ad|Praktikum|Steuern|Senior/.test(njFirst)); assert.ok(njAll.includes('Praktikum')); });
    await evalIn(`[...document.querySelectorAll('#njRows tr')].find((r) => r.textContent.includes('Data Analytics')).querySelectorAll('button')[0].click()`);
    await waitFor(async () => (await njText()).includes('Undo save'), 10000, 'saved job');
    const sent = await evalIn('window.__dp.newJobsToApply()');
    const again = await evalIn('window.__dp.newJobsToApply()');
    const njAp = (await db('applies')).find((a) => a.via === 'New jobs');
    check('Saved job handed to Apply links once, with its apply link', () => { assert.deepEqual([sent.added, again.added], [1, 0]); assert.equal(njAp.status, 'found'); assert.equal(njAp.applyUrl, 'https://jobs.example.de/1/apply'); });
    await evalIn(`window.__dp.db.put('companies', { key: 'feedtest', company: 'Feed Test', status: 'found', careerUrl: 'https://feedtest.jobs.personio.de/', ads: 1, sampleUrls: [], domains: [] })`);
    await evalIn(`document.getElementById('btnNjFeeds').click()`);
    await waitFor(async () => (await evalIn('document.getElementById("njFeeds").textContent')).includes('feedtest') || (await evalIn('document.getElementById("njFeeds").textContent')).includes('Feed Test'), 10000, 'feed from company').then(() => check('Company on Personio becomes a job feed', () => {}));
    const njExp = await evalIn('window.__dp.exportNewJobs()');
    check('New jobs export', () => { assert.ok(njExp.content.startsWith('\uFEFFCompany;Job;Location;Posted;')); assert.ok(njExp.content.includes('Data Analytics')); });
    const aq = () => evalIn('document.getElementById("aqRows").textContent');
    const aqClick = (label) => evalIn(`[...document.querySelectorAll('#aqRows button')].find((b) => b.textContent === '${label}').click()`);
    const aqBefore = await aq();
    const pdf = await cmd('server', { path: '/applications/file?id=1&name=cv' });
    await aqClick('Approve');
    await waitFor(async () => (await aq()).includes('approved, not sent'), 10000, 'approved application');
    const aqApproved = await aq();
    await evalIn(`document.getElementById('meBox').open = true`);
    await waitFor(async () => (await evalIn('document.querySelectorAll("#meFields [data-key]").length')) > 20, 10000, 'my information');
    const meBefore = await evalIn('document.getElementById("meHint").textContent');
    await evalIn(`(() => { const set = { permit: 'yes', german: 'B2', country: 'Germany', zip: '89073', street: 'Weg 5' }; for (const [k, v] of Object.entries(set)) document.querySelector('#meFields [data-key=' + k + ']').value = v;
      document.getElementById('btnMeAdd').click(); document.querySelector('.me-extra .q').value = 'Warum wir?'; document.querySelector('.me-extra .a').value = 'Darum.'; document.getElementById('btnMeAdd').click(); [...document.querySelectorAll('.me-extra .q')].pop().value = 'nachweislich eingeschrieben im Dualstudium'; [...document.querySelectorAll('.me-extra .a')].pop().value = 'Nein'; document.getElementById('btnMeSave').click(); })()`);
    await waitFor(async () => (await cmd('server', { path: '/me' })).extra.length === 2, 10000, 'saved information');
    check('My information: name comes from the CV, empty fields are named, saving works', () => assert.ok(meBefore.includes('Nationality') && !meBefore.includes('First name')));
    await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/form` });
    let form;
    await waitFor(async () => { const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.url.endsWith('/form')); if (!t) return false; form = (await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId; return true; }, 10000, 'form tab');
    const read = () => evalIn(`({ n: n.value, seen: window.seen, email: f.email.value, p: p.value, trap: trap.value, wp: f.wp.value, de: f.de.value, land: land.value, cv: [...cv.files].map((x) => x.name + x.size), cl: [...cl.files].map((x) => x.name), why: why.value, ok: ok.checked, captcha: f['g-recaptcha-response'].value, shadow: host.shadowRoot.getElementById('s').value, sent: window.sent || 0, z: document.getElementById('z')?.value, st: document.getElementById('st')?.value, news: news.value, late: late.value, drop: drop.shadowRoot.getElementById('d').files.length, msg: msg.value, chosen: window.chosen, cv2: cv2.files.length, box: document.getElementById('dorkpilot-fill')?.textContent })`, form);
    await waitFor(async () => { const r = await read(); return r.cl.length === 1 && r.chosen; }, 15000, 'filled form').catch(async (e) => { console.log('   form:', JSON.stringify(await read())); throw e; });
    const got = await read();
    check('Form: text, phone, radio, select, own answer, shadow DOM, CV and letter filled in', () => assert.deepEqual([got.n, got.p, got.wp, got.de, got.land, got.why, got.shadow, got.cv, got.cl, got.seen], ['Ada Test', '+491', '1', 'b', 'Deutschland', 'Darum.', 'Test', ['Resume.pdf13'], ['Cover_Letter.pdf'], ['Ada Test']]));
    check('Form: the right option of a search dropdown is chosen', () => assert.equal(got.chosen, 'Nein / No'));
    check('Form: a second CV box stays empty, the CV goes in once; a message only when one was written', () => assert.deepEqual([got.drop, got.msg], [0, '']));
    check('Form: your own text, hidden trap, closed tab, newsletter, consent box, CAPTCHA and send button left alone', () => assert.deepEqual([got.email, got.trap, got.ok, got.captcha, got.sent, got.news, got.late, got.cv2], ['own@example.de', '', false, '', 0, '', '', 0]));
    await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/uploads` });
    let up; let lateDead;
    await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/uploads')); if (!x) return false; up = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'uploads tab');
    await waitFor(async () => { const l = await evalIn('window.lists', up); return l && l.CV.length && l['Cover letter'].length; }, 12000, 'listed uploads').catch(async (e) => { console.log('   uploads:', JSON.stringify(await evalIn('window.lists', up)), await evalIn(`document.getElementById('dorkpilot-fill')?.innerText`, up)); throw e; });
    await new Promise((r) => setTimeout(r, 4000)); // time for a second look at the rebuilt fields
    const lists = await evalIn('window.lists', up);
    check('Form that rebuilds its upload fields: one CV and one letter, never twice', () => assert.deepEqual(lists, { CV: ['Resume.pdf'], 'Cover letter': ['Cover_Letter.pdf'] }));
    {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/other` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/other')); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'other tab');
      await waitFor(async () => (await evalIn(`lists['CV*'].length && lists['Other (Optional)'].length`, tab)), 25000, 'letter in Other');
      await sleep(4000);
      const got = await evalIn('lists', tab); const t = await evalIn(`document.getElementById('dorkpilot-fill').innerText`, tab);
      check('No box for a letter: it goes to "Other" once; a box that lists your own file is not open', () => { assert.deepEqual(got, { 'CV*': ['Resume.pdf'], 'Other (Optional)': ['Cover_Letter.pdf'], 'Certificate*': ['Mine.pdf'] }); assert.ok(!t.includes('Still yours'), t); });
    }
    for (const q of ['', '?dead']) {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/late${q}` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/late' + q)); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'late tab');
      const said = () => evalIn(`document.getElementById('dorkpilot-fill')?.innerText || ''`, tab);
      const boxes = () => evalIn(`({ ups, near: near.value, run: run.value, w: document.querySelector('[name=w]:checked')?.value || '', lists: [...document.querySelectorAll('.v')].map((x) => x.textContent) })`, tab);
      if (q) lateDead = { said, tab }; else {
        await waitFor(async () => { const b = await boxes(); return b.ups.length === 2 && b.near && b.w && b.lists.every(Boolean); }, 40000, 'late uploads and new questions').catch(async (e) => { console.log('   late:', JSON.stringify(await boxes()), await said()); throw e; });
        await new Promise((r) => setTimeout(r, 3500));
        const b = await boxes(); const t = await said();
        check('An upload that the page lost is put in again until it is there, once', () => assert.deepEqual(b.ups, ['Resume.pdf', 'Cover_Letter.pdf']));
        check('Lists like those on Greenhouse: opened, searched, chosen and not asked again', () => assert.deepEqual(b.lists, ['Ulm, Baden-Württemberg, Germany', 'No']));
        check('A new question is answered from your details by itself; an invented answer is refused and stays yours', () => { assert.equal(b.near, 'Ulm'); assert.equal(b.w, '2'); assert.equal(b.run, ''); assert.ok(!/Location|kayak/.test(t.split('Answered')[0]), t); assert.ok(t.includes('Answered by Claude') && /Still yours: How many marathons/.test(t), t); });
      }
    }
    await waitFor(async () => /upload failed/.test(await lateDead.said()), 45000, 'failed upload named').catch(async (e) => { console.log('   dead:', await lateDead.said()); throw e; });
    const held = await evalIn(`document.querySelectorAll('[data-dorkpilot-open]').length`, lateDead.tab);
    check('An upload that never works is named and holds back sending', () => assert.ok(held > 0));
    for (const q of ['', '?none']) {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/parts${q}` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/parts' + q)); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'parts tab');
      const files = () => evalIn(`['quick', 'cv'].map((x) => [...document.getElementById(x).shadowRoot.querySelector('input').files].map((y) => y.name).join())`, tab);
      if (q) {
        await waitFor(async () => (await evalIn(`document.getElementById('dorkpilot-fill')?.innerText || ''`, tab)).includes('please add it'), 10000, 'missing CV named');
        check('Form of components: a CV box that is not recognised is left to you, never passed over', () => {});
      } else {
        await waitFor(async () => (await files())[1], 12000, 'CV in the component').catch(async (e) => { console.log('   parts:', JSON.stringify(await files()), await evalIn(`document.getElementById('dorkpilot-fill')?.innerText`, tab)); throw e; });
        await evalIn(`(() => { const p = Object.assign(document.createElement('input'), { type: 'password', name: 'pw', value: 'never-this' }); document.body.append(p); [...document.querySelectorAll('#dorkpilot-fill button')].find((b) => b.textContent === 'Learn from this page').click(); })()`, tab);
        await waitFor(async () => (await evalIn(`document.getElementById('dorkpilot-fill').innerText`, tab)).includes('Saved on this computer'), 8000, 'learned page');
        const data = fs.readdirSync(os.tmpdir()).filter((d) => d.startsWith('jobpilot-e2e-')).map((d) => path.join(os.tmpdir(), d, 'learned')).filter((d) => fs.existsSync(d)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
        const kept = fs.readFileSync(path.join(data, fs.readdirSync(data)[0]), 'utf8');
        check('Learn from this page: the form as filled in is kept, inside components too, without passwords', () => { assert.ok(kept.includes('Resume.pdf')); assert.ok(!kept.includes('never-this')); });
        const got = [await files(), (await evalIn(`(${stepPage})(false)`, tab)).button, await evalIn(`(${pressButton})('Weiter')`, tab), await evalIn('window.went', tab)];
        check('Form of components: CV under its late heading, the Next button is found and pressed', () => assert.deepEqual(got, [['', 'Resume.pdf'], 'next', true, 1]));
      }
    }
    {
      const old = await cmd('server', { path: '/me' });
      await cmd('server', { path: '/me', method: 'POST', body: { values: { ...old.values, german: 'B2', office: 'yes' }, extra: old.extra } });
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/spl` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/spl')); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'question tab');
      const box = () => evalIn("(document.getElementById('dorkpilot-fill') || {}).innerText || ''", tab);
      await waitFor(async () => (await evalIn('!!picks.de && !!picks.tools && !!picks.site && !document.documentElement.dataset.dorkpilotBusy', tab)) && /Still yours/.test(await box()), 30000, 'questions answered').catch(async (e) => { console.log('   questions:', JSON.stringify(await evalIn('picks', tab)), await box()); throw e; });
      await sleep(2500);
      await waitFor(async () => (await box()).includes('Mond') && !(await evalIn('document.documentElement.dataset.dorkpilotBusy', tab)), 20000, 'open questions named'); // Claude was asked first
      const picks = await evalIn('picks', tab); const text = await box(); const step = await evalIn(`(${stepPage})(true)`, tab);
      const noted = (await cmd('server', { path: '/questions' })).questions.find((x) => x.question.includes('Notendurchschnitt'));
      await cmd('server', { path: '/me', method: 'POST', body: { values: { ...old.values, office: old.values.office || '' }, extra: old.extra } });
      check('Questions in nested components: yes/no, language level and known tools chosen, privacy box ticked, the unknown ones named', () => {
        assert.deepEqual(picks, { site: 'Ja', tools: ['Linux', 'Python'], de: 'Gut (B1-B2)' }); assert.ok(text.includes('Mond') && text.includes('Notendurchschnitt') && !text.includes('IT-Kenntnisse'), text);
        assert.deepEqual(noted.options, ['1,0 - 1,5', '1,6 - 2,5']); assert.ok(!step.need.some((x) => x.includes('Datenschutz')), JSON.stringify(step.need));
      });
    }
    for (const q of ['', '?again']) {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/ask${q}` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/ask' + q)); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'ask tab');
      const value = () => evalIn("tram.shadowRoot.querySelector('input').value", tab);
      if (q) { await waitFor(async () => (await value()) === 'Line 5', 10000, 'answer used again'); check('A new question on a translated page is named, noted, and your answer is used the next time', () => {}); continue; }
      await waitFor(async () => (await evalIn("(document.getElementById('dorkpilot-fill') || {}).innerText || ''", tab)).includes('Which tram do you usually take?'), 10000, 'question named').catch(async (e) => { console.log('   ask:', await evalIn("(document.getElementById('dorkpilot-fill') || {}).innerText", tab)); throw e; });
      await waitFor(async () => (await cmd('server', { path: '/questions' })).questions.some((x) => x.question.startsWith('Which tram')), 5000, 'question noted');
      await evalIn("tram.shadowRoot.querySelector('input').focus()", tab);
      await cdp.send('Input.insertText', { text: 'Line 5' }, tab);
      await sleep(900);
      const early = (await cmd('server', { path: '/me' })).extra.some((x) => x.answer.startsWith('Line'));
      await evalIn("tram.shadowRoot.querySelector('input').blur()", tab);
      await waitFor(async () => (await cmd('server', { path: '/me' })).extra.some((x) => x.answer === 'Line 5'), 8000, 'typed answer remembered');
      assert.equal(early, false); // not while you are still typing
    }
    {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/calendar` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/calendar')); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'calendar tab');
      await waitFor(async () => (await evalIn('window.picked', tab)).length, 12000, 'day chosen').catch(async (e) => { console.log('   calendar:', await evalIn("(document.getElementById('dorkpilot-fill') || {}).innerText", tab)); throw e; });
      await sleep(1500);
      const d = new Date(); while ([0, 6].includes(d.getDay()) || ['1-1', '5-1', '10-3', '12-25', '12-26'].includes(`${d.getMonth() + 1}-${d.getDate()}`)) d.setDate(d.getDate() + 1);
      const got = [await evalIn('window.picked', tab), await evalIn("document.getElementById('dorkpilot-fill').innerText.includes('Still yours')", tab)];
      check('Form with an open calendar: the next working day is chosen once', () => assert.deepEqual(got, [[[d.getFullYear(), d.getMonth() + 1, d.getDate()].join('-')], false]));
    }
    for (const q of ['', '?old', '?half']) {
      await cmd('fillOpen', { id: 1, url: `http://127.0.0.1:${P1}/blocks${q}` });
      let tab;
      await waitFor(async () => { const x = (await cdp.send('Target.getTargets')).targetInfos.find((y) => y.url.endsWith('/blocks' + q)); if (!x) return false; tab = (await cdp.send('Target.attachToTarget', { targetId: x.targetId, flatten: true })).sessionId; return true; }, 10000, 'blocks tab');
      const look = () => evalIn(`({ ...saved, adds, clicks, city: city.shadowRoot.querySelector('input').value, why: why.value, box: (document.getElementById('dorkpilot-fill') || {}).innerText, busy: document.documentElement.dataset.dorkpilotBusy })`, tab);
      await waitFor(async () => { const l = await look(); return l.education.length && !l.busy; }, 40000, 'saved blocks').catch(async (e) => { console.log('   blocks:', JSON.stringify(await look())); throw e; });
      await sleep(1500);
      const l = await look();
      const job = ['Data Analyst Intern', 'Example Ltd', 'Rajkot, India', 'Cleaned data.', '2024-4-1', '2024-9-1', false];
      check(q === '?half' ? 'Form with blocks: a block left half filled in, with its calendar open, is finished' : q ? 'Form with blocks: an entry that is there already is left alone' : 'Form with blocks: Add, right dates from the calendar, Save, once each; city from its list; own answer for this company', () => {
        assert.deepEqual(l.experience, q === '?old' ? [['Old job']] : [job]); assert.deepEqual(l.education, [['Ulm University', 'AI', 'B.Sc.', '', '', '2024-10-1', '', true]]);
        assert.deepEqual([l.adds, l.clicks], q === '?old' ? [1, 1] : [2, 2]); assert.equal(l.city, 'Ulm, Baden-Württemberg, Germany'); assert.equal(l.why, 'Because of Example.'); assert.ok(!l.box.includes('Still yours'));
      });
    }
    await evalIn('panel.hidden = false', form);
    await waitFor(async () => { const r = await read(); return r.late === 'Ulm' && r.cv2 === 0; }, 10000, 'opened tab');
    await evalIn('window.next()', form);
    await waitFor(async () => (await read()).z === '89073', 10000, 'second step');
    const got2 = await read();
    check('Form: a later step is filled in too, files are attached once', () => { assert.equal(got2.st, 'Weg 5'); assert.equal(got2.cv.length, 1); assert.ok(got2.box.includes('fields filled in')); });
    if (process.env.FORM_SHOT) fs.writeFileSync(process.env.FORM_SHOT, Buffer.from((await cdp.send('Page.captureScreenshot', {}, form)).data, 'base64'));
    await aqClick('Mark as sent');
    await waitFor(async () => (await aq()).includes('Nothing here yet'), 10000, 'sent application');
    check('Application: PDF loads, approve comes before "sent"', () => { assert.ok(aqBefore.includes('to check') && !aqBefore.includes('Mark as sent')); assert.ok(aqApproved.includes('Open apply page')); assert.ok(atob(pdf.pdf).startsWith('%PDF')); });
    // Sending by itself: only after you solved the CAPTCHA, once, and then marked as sent.
    await cmd('server', { path: '/applications/decide', method: 'POST', body: { id: 1, decision: 'unsent' } });
    const me = await cmd('server', { path: '/me' });
    await cmd('server', { path: '/me', method: 'POST', body: { values: { ...me.values, auto_send: 'yes' }, extra: me.extra } });
    await evalIn(`window.__dp.startForm({ id: 1, company: 'Example', apply_url: 'http://127.0.0.1:${P1}/autoform' }, true)`);
    let auto;
    await waitFor(async () => { const t = (await cdp.send('Target.getTargets')).targetInfos.find((x) => x.url.endsWith('/autoform')); if (!t) return false; auto = (await cdp.send('Target.attachToTarget', { targetId: t.targetId, flatten: true })).sessionId; return true; }, 10000, 'form to send');
    const bar = () => evalIn(`document.getElementById('dorkpilot-bar')?.textContent || ''`, auto);
    await waitFor(async () => (await bar()).includes('tea in the morning'), 45000, 'open question').catch(async (e) => { console.log('   tea:', await bar(), await evalIn("document.getElementById('dorkpilot-fill')?.innerText + '|busy ' + document.documentElement.dataset.dorkpilotBusy + '|' + document.body.innerText", auto)); throw e; });
    const at = await evalIn(`(() => { const r = black.getBoundingClientRect(); return [r.x + r.width - 8, r.y + r.height / 2]; })()`, auto);
    for (const type of ['mousePressed', 'mouseReleased']) await cdp.send('Input.dispatchMouseEvent', { type, x: at[0], y: at[1], button: 'left', clickCount: 1 }, auto);
    await waitFor(async () => (await cmd('server', { path: '/me' })).extra.some((x) => x.question.includes('tea') && x.answer === 'Black tea'), 8000, 'remembered option');
    check('An option you choose is asked for first, then remembered', () => {});
    await waitFor(async () => (await bar()).includes('solve the CAPTCHA'), 25000, 'waiting for the CAPTCHA').catch(async (e) => { console.log('   bar:', await bar(), await evalIn("(document.getElementById('dorkpilot-fill')||{}).innerText + '|' + document.body.innerText + '|' + f.email.value", auto), JSON.stringify((await db('logs')).slice(-4))); throw e; });
    await sleep(7000);
    const before = await evalIn(`({ sent: window.sent || 0, email: f.email.value, ok: ok.checked, news: news.checked, token: document.querySelector('[name=cf-turnstile-response]').value })`, auto);
    check('Automatic sending: filled in, privacy box ticked, then waits for your CAPTCHA', () => assert.deepEqual(before, { sent: 0, email: 'ada@example.de', ok: true, news: false, token: '' }));
    await evalIn(`document.querySelector('[name=cf-turnstile-response]').value = 'x'`, auto);
    await waitFor(async () => (await cmd('server', { path: '/applications' })).applications.find((a) => a.id === 1).status === 'sent', 20000, 'sent by itself').catch(async (e) => { console.log('   bar:', await bar()); throw e; });
    const times = await evalIn('window.sent', auto);
    check('Automatic sending: sent once after the CAPTCHA and marked as sent', () => assert.equal(times, 1));
    const leak = JSON.stringify([await db('logs'), await evalIn('window.__dp.buildDiagnostics()'), await evalIn("window.__dp.exportData('report', 'json')")]);
    check('Server token is in no log, diagnostics or report', () => assert.ok(!leak.includes(T) && !leak.includes('Darum.') && !leak.includes('Weg 5')));
    if (process.env.E2E_SHOT) {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1400, height: 900, deviceScaleFactor: 1, mobile: false }, dash);
      fs.writeFileSync(process.env.E2E_SHOT, Buffer.from((await cdp.send('Page.captureScreenshot', {}, dash)).data, 'base64'));
    }
  } finally { jobServer.kill(); }

  }
  const logs = await db('logs');
  check('Logs contain no proxy password', () => assert.ok(!JSON.stringify(logs).includes('dppass')));

  await closeChrome();
}

main()
  .catch((e) => { results.push([false, 'run', e.stack || e.message]); console.error(e); })
  .finally(async () => {
    try { if (chrome && chrome.exitCode === null) chrome.kill(); } catch { /* ignore */ }
    site.close(); proxy.close(); proxy2.close();
    await sleep(500);
    for (const d of [profile, extDir]) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* locked */ } }
    const failedChecks = results.filter((r) => !r[0]);
    console.log(`\n${results.length - failedChecks.length}/${results.length} checks passed`);
    process.exit(failedChecks.length ? 1 : 0);
  });
