// Sends one accepted application from your own Chrome, when "press send for me" is on in My information.
// The CAPTCHA is always yours: nothing here solves it or clicks on it. The page functions use nothing from outside themselves.

export const COUNTDOWN_MS = 5000;
const NEXT_MS = 2500; // long enough for the filler to see a new page

// What the filler and the page say besides stepPage: open questions, whether filling is done, a CAPTCHA box not solved yet.
export function lookPage() {
  const box = document.getElementById('dorkpilot-fill');
  const deep = (sel, root = document, out = []) => { for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) deep(sel, e.shadowRoot, out); } return out; };
  const asked = deep('p,span,div,label,li').some((e) => e.childElementCount < 4 && e.textContent.length < 600 && /notenspiegel|transcript of records/i.test(e.textContent));
  const boxes = [...document.querySelectorAll('[name=cf-turnstile-response]')];
  let hidden = false; // Cloudflare draws its box in a closed part of the page; extensions may look into it
  if (!boxes.length && chrome.dom) for (const e of document.querySelectorAll('div,span')) { let r = null; try { r = chrome.dom.openOrClosedShadowRoot(e); } catch { /* not possible for this one */ } if (r && r.querySelector('iframe[src^="https://challenges.cloudflare.com/"]')) { hidden = true; break; } }
  return { busy: !!document.documentElement.dataset.dorkpilotBusy, open: deep('[data-dorkpilot-open]').length, transcript: asked && deep('input[type=file]').length > 0, filled: location.hostname === 'join.com' || (!!box && /^[1-9]/.test(box.textContent)), // JOIN keeps your details, so often nothing is left to fill in
    box: box ? box.innerText.split('\n')[1] || '' : '', turnstile: hidden || (boxes.length > 0 && !boxes.some((e) => e.value)) };
}

// The line at the top of the form. It also wakes the dashboard once a second: timers of a tab behind others are slowed down.
export function showBar(text, yours) {
  let bar = document.getElementById('dorkpilot-bar');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'dorkpilot-bar';
    const stop = document.createElement('button');
    stop.type = 'button'; stop.textContent = 'Stop'; stop.style.cssText = 'margin-left:14px;padding:3px 10px;border:0;border-radius:6px;background:#fff;color:#111;font:inherit;cursor:pointer';
    stop.onclick = () => { clearInterval(tick); bar.remove(); chrome.runtime.sendMessage({ cmd: 'autoStop' }); };
    bar.append(document.createElement('span'), stop);
    document.documentElement.append(bar);
    const tick = setInterval(() => { try { chrome.runtime.sendMessage({ cmd: 'autoTick' }).catch(() => {}); } catch { clearInterval(tick); } }, 1000);
  }
  const look = `position:fixed;left:0;right:0;top:0;z-index:2147483647;padding:9px 16px;text-align:center;color:#fff;font:600 15px/1.4 system-ui,sans-serif;background:${yours ? '#b45309' : '#1d4ed8'}`;
  if (bar.dataset.look !== look) { bar.dataset.look = look; bar.style.cssText = look; } // no needless change: the filler watches the page
  if (bar.firstChild.textContent !== text) bar.firstChild.textContent = text;
}

// Presses the button with this text, once. false when it is gone or switched off.
export function pressButton(want) {
  const deep = (sel, root = document, out = []) => { for (const e of root.querySelectorAll('*')) { if (e.matches(sel)) out.push(e); if (e.shadowRoot) deep(sel, e.shadowRoot, out); } return out; };
  const text = (e) => { const go = (n) => (n.nodeType === 3 ? n.data : n.nodeType !== 1 || /^(SCRIPT|STYLE)$/.test(n.tagName) ? '' : (n.tagName === 'SLOT' && n.assignedNodes().length ? n.assignedNodes() : [...(n.shadowRoot || n).childNodes]).map(go).join(' ')); return (e.value || go(e)).replace(/\s+/g, ' ').trim(); };
  const e = deep('button,input[type=submit]').find((x) => text(x) === want && !x.disabled && x.getClientRects().length && !x.closest('footer'));
  if (!e) return false;
  e.click();
  return true;
}

// Decides from what the page shows. run: { hadForm, pressed: {fields: time}, last, still, since } is kept between calls.
// -> { do: 'wait' | 'yours' | 'press' | 'sent' | 'stop', text }
export function decide(run, s, look, now) {
  if (s.refused) return { do: 'stop', text: 'This website does not accept this browser. Nothing was sent.' };
  if (run.hadForm && s.thanks && !s.count) return Object.keys(run.pressed).length ? { do: 'sent', text: 'Sent.' } : { do: 'stop', text: 'This looks sent. If you sent it yourself, click "Mark as sent" in DorkPilot.' };
  run.hadForm = run.hadForm || s.count > 0;
  if (!s.count) return { do: 'wait', text: 'Opening the form ...' };
  const need = [...new Set(s.need)];
  const state = JSON.stringify([s.fields, need, s.captcha, s.button, look]);
  if (state !== run.last) { run.last = state; run.since = now; }
  const pressed = run.pressed[s.fields];
  if (pressed) {
    if (s.captcha) return { do: 'yours', text: 'Your turn: solve the CAPTCHA.' };
    if (s.button === 'next') return now - pressed < 12000 ? { do: 'wait', text: 'Next page ...' } : { do: 'yours', text: 'Your turn: this page does not go on. Please check it and continue.' };
    return now - pressed < 15000 ? { do: 'wait', text: 'Sending ...' } : { do: 'stop', text: 'Send was pressed, but the site shows no confirmation. Please look at the page. It is not pressed again.' };
  }
  if (look.busy) return { do: 'wait', text: 'Filling in ...' };
  if (!look.filled) return now - run.since < 30000 ? { do: 'wait', text: 'Filling in ...' } : { do: 'yours', text: 'The form was not filled in. Click the DorkPilot icon.' };
  if (look.open || need.length) return { do: 'yours', text: 'Your turn: ' + ((look.open && look.box.replace('Still yours: ', '')) || need.join(' · ') || 'answer the marked questions').slice(0, 160) };
  if (s.captcha || look.turnstile) return { do: 'yours', text: 'Your turn: solve the CAPTCHA. The rest goes by itself.' };
  if (look.transcript) return { do: 'yours', text: 'Your turn: add your transcript of records (Notenspiegel), check the page, then continue yourself.' };
  if (!s.button) return now - run.since < 10000 ? { do: 'wait', text: 'Waiting for the send button ...' } : { do: 'yours', text: 'The send button is not active yet. Is something missing?' };
  const left = (s.button === 'send' ? COUNTDOWN_MS : NEXT_MS) - (now - run.since);
  if (left > 0) return { do: 'wait', text: s.button === 'send' ? `Everything is complete. Sending in ${Math.ceil(left / 1000)} seconds ...` : 'Next page ...' };
  return { do: 'press', text: s.button === 'send' ? 'Sending ...' : 'Next page ...' };
}
