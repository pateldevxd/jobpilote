"""One application form in a real browser on this computer, shown on your phone.

The form is filled in with lib/fill.js, the same code as in the extension. CAPTCHAs are yours: the phone
shows the page and passes on your taps. Nothing here solves a CAPTCHA or hides what the browser is.
With "auto_send" it also ticks the required privacy box and presses "next" and "send", each once per page,
and only when every required question is answered. Chrome is driven through a pipe, so no debugging port is open.
"""
import base64
import json
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import urlsplit

import store

IDLE_SECONDS = 600
WORLD = "jobpilot"
# Runs in every page, in a world of its own that the site cannot see.
BRIDGE = """(() => { if (window.top !== window) return; let n = 0; const wait = {};
window.chrome = { runtime: { sendMessage: (m) => new Promise((r) => { wait[++n] = r; jobpilotAsk(JSON.stringify({ n, m })); }) } };
globalThis.jobpilotAnswer = (i, r) => { if (wait[i]) wait[i](r); delete wait[i]; };
const go = () => (%s)(true); if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', go); else go(); })()"""
# The form is often behind an "Apply" button or tab. Never a submit button.
OPEN_FORM = """(() => { const seen = (e) => e.getClientRects().length > 0;
if ([...document.querySelectorAll('input[type=file],input[type=email]')].some((e) => (seen(e) || seen(e.parentElement)) && !e.closest('footer'))) return '';
const e = [...document.querySelectorAll('a,button,[role=tab]')].find((e) => /^(application|bewerbung|jetzt bewerben|apply( now| for this job)?|bewerben|auf diese stelle bewerben|i.m interested|ich bin interessiert)$/i.test(e.textContent.trim()) && seen(e) && !(e.form && e.type === 'submit'));
if (!e) return ''; e.removeAttribute('target'); for (const n of ['mousedown', 'mouseup']) e.dispatchEvent(new MouseEvent(n, { bubbles: true })); e.click(); return e.textContent.trim(); })()"""
CAPTCHA = """[...document.querySelectorAll('iframe,script[src],.cf-turnstile,.h-captcha,.g-recaptcha')].some((e) => /recaptcha|[hg]-?captcha|turnstile|challenges\\.cloudflare/.test((e.src || '') + ' ' + e.className))"""

# What the page needs next. Ticks required privacy boxes when TICK is true; other declarations are yours to make.
STEP = """((TICK) => { const seen = (e) => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 3 && r.height > 3 && s.visibility !== 'hidden' && s.display !== 'none'; };
const label = (e) => ([...(e.labels || [])].map((l) => l.textContent).join(' ') || e.getAttribute('aria-label') || (e.parentElement || e).textContent).replace(/\\s+/g, ' ').trim();
const need = [];
for (const e of document.querySelectorAll('input[type=checkbox]')) {
  const t = label(e); if (e.checked || e.disabled || !(e.required || e.getAttribute('aria-required') === 'true' || /[*✱]/.test(t)) || !(seen(e) || [...(e.labels || [])].some(seen) || (e.required && e.tabIndex >= 0 && !e.closest('[aria-hidden=true]') && t && seen(e.parentElement)))) continue; // the last: a drawn box over a tiny real one
  const privacy = /datenschutz|privacy|data protection|personal data|personenbezogen|gdpr|dsgvo/i.test(t) && !/newsletter|talent|marketing|future|künftig|other (jobs|positions|roles)|weitere stellen/i.test(t.replace(/(all )?data (that|which) (will be|is|are) provided in the future/i, '')); // data you send them later, not later jobs
  if (TICK && privacy) e.click(); if (!e.checked) need.push(t.slice(0, 60)); }
// The page's own rules, as a second check besides the filler's.
for (const e of document.querySelectorAll('input:not([type=checkbox]):not([type=hidden]),select,textarea')) if (e.willValidate && !e.checkValidity() && (seen(e) || [...(e.labels || [])].some(seen)) && !e.closest('footer')) need.push(label(e).replace(/[*✱]/g, '').trim().slice(0, 60));
const big = (e) => { const r = e.getBoundingClientRect(); return seen(e) && r.width > 60 && r.height > 30 && r.bottom > 0 && r.right > 0 && !e.closest('.grecaptcha-badge') && getComputedStyle(e).opacity !== '0'; };
const frames = [...document.querySelectorAll('iframe')].filter((e) => /recaptcha|hcaptcha|challenges\\.cloudflare|captcha-delivery\\.com/.test(e.src) && big(e));
const puzzle = frames.some((e) => /bframe|frame=challenge/.test(e.src));
const boxes = [...document.querySelectorAll('.g-recaptcha,.h-captcha,.cf-turnstile')].filter(big);
const tokens = [...document.querySelectorAll('[name=g-recaptcha-response],[name=h-captcha-response],[name=cf-turnstile-response]')];
const captcha = puzzle || ((frames.length || boxes.length) && !tokens.some((e) => e.value)) ? 'todo' : '';
const fields = [...document.querySelectorAll('input:not([type=hidden]),select,textarea,[role=radio]:not(input)')].filter((e) => (seen(e) || (e.type === 'file' && e.parentElement && seen(e.parentElement))) && !e.closest('footer') && !/captcha|turnstile/.test(e.name));
const buttons = [...document.querySelectorAll('button,input[type=submit]')].filter((e) => seen(e) && !e.disabled && e.getAttribute('aria-disabled') !== 'true' && !e.closest('footer'));
const text = (e) => (e.value || e.textContent).replace(/\\s+/g, ' ').trim();
const send = buttons.find((e) => /^(send|submit|senden|absenden|abschicken|apply|bewerben|jetzt bewerben)( (now|application|my application|your application))?$|^bewerbung (jetzt )?(ab)?(senden|schicken|einreichen)$|^(jetzt )?absenden$|^(bestätigen|confirm) (&|und|and) (bewerben|apply)$/i.test(text(e)));
const next = buttons.find((e) => /^(weiter|continue|next|next step|nächster schritt)$/i.test(text(e)));
const review = /\\/apply\\/review$/.test(location.pathname); // JOIN: everything on one page, without fields
const b = fields.length || review ? send || next : null;
const refused = /(blockiert die Sicherheitsprüfung|(blocks|blocking) the security (check|verification))/i.test(document.body ? document.body.innerText : '');
return { need, captcha, refused, solved: tokens.some((e) => !!e.value), fields: location.pathname + '|' + fields.map((e) => e.name || e.id || '').join(','), count: fields.length || +review, button: b ? (b === send ? 'send' : 'next') : '',
  thanks: /thank you|thanks for (applying|your)|vielen dank|danke für|application (was |has been )?(submitted|received|sent)|bewerbung (wurde |ist )?(erfolgreich |bei uns )*(gesendet|versendet|eingegangen|übermittelt|abgeschickt)/i.test(document.body ? document.body.innerText : ''),
  text: b ? text(b) : '' }; })"""
# Middle of the button, or null when something lies over it.
SPOT = """((want) => { const e = [...document.querySelectorAll('button,input[type=submit]')].find((x) => (x.value || x.textContent).replace(/\\s+/g, ' ').trim() === want && !x.disabled && x.getClientRects().length && !x.closest('footer'));
if (!e) return null; e.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = e.getBoundingClientRect(), x = r.x + r.width / 2, y = r.y + r.height / 2; const top = document.elementFromPoint(x, y); return top && (e === top || e.contains(top)) ? [x, y] : null; })"""
# "Continue with Google": only with the account you logged in with, and only for name, email address and picture.
GOOGLE = """((EMAIL) => { const T = (e) => e.textContent.replace(/\\s+/g, ' ').trim(), all = (s) => [...document.querySelectorAll(s)].filter((e) => e.getClientRects().length), text = document.body ? document.body.innerText : '';
const go = (e, what) => { e.focus(); return { what }; };
if (location.hostname !== 'accounts.google.com') {
  if (!/\\/(authentication|login|sign-?in|sign-?up|register)\\b/i.test(location.pathname)) return null;
  const e = all('button,a,[role=button]').find((e) => /^(continue|weiter|sign ?(in|up)|log ?in|anmelden|registrieren|einloggen) (with|mit|über|using) google$/i.test(T(e))); return e ? go(e, 'start') : null; }
if (/\\/challenge\\//.test(location.pathname)) return { what: 'verify', number: (text.match(/^\\s*(\\d{1,3})\\s*$/m) || [])[1] || '' };
const mine = all('button,[role=link],[data-identifier]').find((e) => EMAIL && T(e).toLowerCase().includes(EMAIL.toLowerCase()));
if (/accountchooser/.test(location.pathname)) return mine ? go(mine, 'account') : { what: 'login' };
const next = all('button').find((e) => /^(continue|weiter|fortfahren)$/i.test(T(e)));
if (next && /oauth|consent/.test(location.pathname) && /email address|e-mail-adresse/i.test(text) && !/drive|calendar|kalender|contacts|kontakte|delete|löschen|manage|verwalten|send email|read, compose/i.test(text)) return go(next, 'agree');
return { what: 'other' }; })"""
# JOIN keeps the files of your last application. They are taken out, then the ones for this job go in.
JOIN_FILE = """(async (file) => { const wait = (n) => new Promise((r) => setTimeout(r, n));
if (!/^(join\\.com|127\\.0\\.0\\.1)$/.test(location.hostname) || !location.pathname.endsWith('/apply/' + file.step)) return '';
const input = () => document.querySelector('input[type=file]');
if (!input()) { const m = document.querySelector('button[id^="menu:"][id$=":trigger"]'); if (!m) return 'wait'; m.click(); await wait(1200);
  const x = document.querySelector('[role=menuitem][id$="remove-file"]'); if (!x) return 'stuck'; x.click();
  for (let n = 0; n < 20 && !input(); n++) await wait(300); if (!input()) return 'stuck'; }
const d = new DataTransfer(); d.items.add(new File([Uint8Array.from(atob(file.pdf), (c) => c.charCodeAt(0))], file.name, { type: 'application/pdf' }));
const i = input(); i.files = d.files; i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true }));
for (let n = 0; n < 28 && input(); n++) await wait(300); return input() ? 'stuck' : 'done'; })"""
JOIN_STEPS = {"cv": "cv", "coverLetter": "letter"}
JOIN_NEXT = """(() => { const b = [...document.querySelectorAll('button')].find((e) => /^(weiter|continue|next)$/i.test(e.textContent.trim()) && !e.disabled); if (!b) return false; b.click(); return true; })()"""
# A message that lies over the button ("could not send, try again"): only its own close button is pressed.
MESSAGE = """((want) => { const e = [...document.querySelectorAll('button,input[type=submit]')].find((x) => (x.value || x.textContent).replace(/\\s+/g, ' ').trim() === want && x.getClientRects().length); if (!e) return '';
const r = e.getBoundingClientRect(); let t = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); if (!t || e.contains(t)) return '';
for (; t && t !== document.body && !t.contains(e); t = t.parentElement) { const b = [...t.querySelectorAll('button')].filter((x) => !x.textContent.trim() || /^(×|x|ok|close|schließen)$/i.test(x.textContent.trim())); if (b.length === 1) { const s = t.innerText.replace(/\\s+/g, ' ').slice(0, 160); b[0].click(); return s || 'message'; } }
return ''; })"""
REFUSED = "This website does not accept the browser on the job server. Please send it from your phone: Do it by hand instead."
CLOUDFLARE = "https://challenges.cloudflare.com/"
COUNTDOWN = 5
PUZZLE_LIFE = 110  # seconds; a CAPTCHA closes by itself after about 2 minutes, solved or not
# Cookie banners lie over forms. Only the refusing button is pressed.
COOKIES = """(() => { const e = [...document.querySelectorAll('button,a[role=button],[role=button]')].find((e) => /^(deny|deny all|decline|decline all|reject|reject all|reject all cookies|refuse|only necessary|necessary only|essential only|only essential( cookies)?|use necessary cookies only|ablehnen|alle ablehnen|alles ablehnen|nur (notwendige|erforderliche|essenzielle|essentielle)( cookies)?( akzeptieren| erlauben)?)$/i.test(e.textContent.trim()) && e.getClientRects().length);
if (!e) return false; e.click(); return true; })()"""


class Chrome:
    """Chrome's DevTools protocol over a pipe."""

    def __init__(self, folder, on_event, keep=False):
        """keep: the profile with your Google login. It is never emptied."""
        path = os.environ.get("CHROME_PATH") or shutil.which("google-chrome") or shutil.which("chromium")
        if not path:
            raise ValueError("Chrome is not installed on the job server")
        if not keep:
            shutil.rmtree(folder, ignore_errors=True)
        folder.mkdir(mode=0o700, parents=True, exist_ok=keep)
        to_r, to_w = os.pipe()
        from_r, from_w = os.pipe()
        for fd in (to_r, from_w):
            os.set_inheritable(fd, True)
        self.proc = subprocess.Popen(["bash", "-c", f'exec "$@" 3<&{to_r} 4>&{from_w}', "chrome", path, "--headless=new", "--remote-debugging-pipe", f"--user-data-dir={folder}",
                                      "--no-first-run", "--no-default-browser-check", "--disable-sync", "--password-store=basic", "--disable-gpu", "--force-device-scale-factor=2", "--renderer-process-limit=4", "about:blank"],
                                     pass_fds=(to_r, from_w), stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        os.close(to_r)
        os.close(from_w)
        self.w, self.r = os.fdopen(to_w, "wb", buffering=0), os.fdopen(from_r, "rb")
        self.folder, self.on_event, self.keep = folder, on_event, keep
        self.lock, self.n, self.waiting, self.closed = threading.Lock(), 0, {}, False
        threading.Thread(target=self._read, daemon=True).start()

    def _read(self):
        buf = b""
        while True:
            try:
                data = self.r.read1(1 << 20)
            except (OSError, ValueError):
                data = b""
            if not data:
                break
            *full, buf = (buf + data).split(b"\0")
            for raw in full:
                m = json.loads(raw)
                if "id" in m:
                    w = self.waiting.pop(m["id"], None)
                    if w:
                        w[1] = m
                        w[0].set()
                else:
                    self.on_event(m)
        self.closed = True
        for w in list(self.waiting.values()):
            w[0].set()

    def send(self, method, params=None, session=None, timeout=20):
        w = [threading.Event(), None]
        with self.lock:
            if self.closed:
                raise ValueError("The browser was closed. Open the form again.")
            self.n += 1
            n = self.n
            self.waiting[n] = w
            data = json.dumps({"id": n, "method": method, "params": params or {}, **({"sessionId": session} if session else {})}).encode() + b"\0"
            try:
                while data:
                    data = data[self.w.write(data):]
            except OSError:
                self.closed = True
                raise ValueError("The browser was closed. Open the form again.") from None
        w[0].wait(timeout)
        self.waiting.pop(n, None)
        if w[1] is None:
            raise ValueError("The browser does not answer.")
        if "error" in w[1]:
            raise ValueError("Browser: " + w[1]["error"].get("message", ""))
        return w[1]["result"]

    def close(self):
        self.closed = True
        self.proc.terminate()
        try:
            self.proc.wait(8)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait()
        for f in (self.w, self.r):
            try:
                f.close()
            except OSError:
                pass
        if not self.keep:
            shutil.rmtree(self.folder, ignore_errors=True)


def fill_js():
    here = Path(__file__).resolve().parent
    path = here / "fill.js"
    return (path if path.exists() else here.parent / "lib" / "fill.js").read_text(encoding="utf-8").replace("export ", "")


class Live:
    """app: {id, title, company, send_url, heard, lang}. me() -> your details. file(name) -> (file name, bytes)"""

    def __init__(self, app, me, file, width=390, height=700, https_only=True, on_sent=lambda: None):
        self.app, self.me, self.file, self.https_only = app, me, file, https_only
        self.width, self.height = max(320, min(900, width)), max(400, min(1200, height))
        self.state, self.error, self.need, self.filled, self.message = "opening", "", [], 0, ""
        self.auto, self.on_sent, self.turn, self.sent, self.open_questions, self.send_pressed, self.seen, self.touched = me()["values"].get("auto_send") == "yes", on_sent, "", False, [], False, 0, 0
        self.hosts, self.used, self.page, self.brain = set(), time.time(), None, None
        self.input, self.mouse, self.at = threading.Lock(), False, (0, 0)
        google = store.DATA / "google-profile"  # you logged in there once yourself
        self.google, self.join_done, self.said, self.taps, self.posts = google.exists(), {}, "", 0, {}
        self.chrome = Chrome(google if self.google else store.DATA / "browser", self.event, keep=self.google)
        threading.Thread(target=self.open, daemon=True).start()

    def ev(self, code, session=None, **k):
        r = self.chrome.send("Runtime.evaluate", {"expression": code, "returnByValue": True, "awaitPromise": True, **k}, session or self.page)
        if "exceptionDetails" in r:
            raise ValueError("The page could not be filled in.")
        return r["result"].get("value")

    def tab(self):
        t = self.chrome.send("Target.createTarget", {"url": "about:blank"})["targetId"]
        return self.chrome.send("Target.attachToTarget", {"targetId": t, "flatten": True})["sessionId"]

    def open(self):
        try:
            send = self.chrome.send
            js = fill_js()
            self.brain = self.tab()  # decides what goes where, away from the site
            self.ev(js + "\n;globalThis.plan = planFill; globalThis.known = isFormHost; globalThis.may = mayFill; 1", self.brain)
            page_code = self.ev("String(fillPage)", self.brain)
            self.page = self.tab()
            send("Page.enable", session=self.page)
            send("Runtime.enable", session=self.page)
            send("Network.enable", {"maxPostDataSize": 0}, self.page)
            send("Emulation.setDeviceMetricsOverride", {"width": self.width, "height": self.height, "deviceScaleFactor": 0, "mobile": True}, self.page)
            send("Emulation.setTouchEmulationEnabled", {"enabled": True}, self.page)
            send("Runtime.addBinding", {"name": "jobpilotAsk", "executionContextName": WORLD}, self.page)
            send("Page.addScriptToEvaluateOnNewDocument", {"source": BRIDGE % page_code, "worldName": WORLD}, self.page)
            r = send("Page.navigate", {"url": self.app["send_url"]}, self.page, 40)
            if r.get("errorText"):
                raise ValueError("The form page did not load: " + r["errorText"])
            for _ in range(2):  # job page -> form; some forwarders need one more step
                time.sleep(4)
                self.ev(COOKIES)
                if not self.ev(OPEN_FORM):
                    break
            time.sleep(2)
            self.state = "ready"
            self.finish()
        except Exception as e:
            self.state, self.error = "error", str(e) if isinstance(e, ValueError) else "The form could not be opened."
            print("LIVE", type(e).__name__, file=sys.stderr)

    def account(self):
        """Logs in with your Google account where a site wants one. -> True while that is going on"""
        g = self.ev(f"{GOOGLE}({json.dumps(self.me()['values'].get('email', ''))})") if self.google else None
        if not g:
            return False
        if g["what"] in ("start", "account", "agree"):
            for kind in ("keyDown", "keyUp"):
                self.chrome.send("Input.dispatchKeyEvent", {"type": kind, "key": "Enter", "code": "Enter", "windowsVirtualKeyCode": 13, **({"text": "\r"} if kind == "keyDown" else {})}, self.page)
            self.turn = "wait"
            time.sleep(4)
        else:
            self.turn, self.need = "google", []
            self.message = f"Tap Yes in your Gmail app, then {g['number']}." if g.get("number") else ""
        return True

    def join_file(self):
        """-> True while JOIN's page for the CV or the letter is open"""
        step = self.ev("(/\\/apply\\/(cv|coverLetter)$/.exec(location.pathname) || [])[1] || ''")
        if not step or step in self.join_done or not self.app["lang"]:
            return False
        name, pdf = self.file(JOIN_STEPS[step])
        r = self.ev(f"{JOIN_FILE}({json.dumps({'step': step, 'name': name, 'pdf': base64.b64encode(pdf).decode()})})")
        if r == "done":
            self.join_done[step], self.filled = name, self.filled + 1
            time.sleep(1)
            self.ev(JOIN_NEXT)
        elif r == "stuck":
            self.turn = "look"
        return bool(r)

    def click(self, x, y):
        for kind in ("mousePressed", "mouseReleased"):
            self.chrome.send("Input.dispatchMouseEvent", {"type": kind, "x": x, "y": y, "button": "left", "clickCount": 1}, self.page)

    def hidden_captcha(self):
        """Cloudflare puts its box where scripts of the page cannot see it. The browser itself knows. -> True when it is on the screen"""
        try:
            if not any(t["url"].startswith(CLOUDFLARE) for t in self.chrome.send("Target.getTargets", {"filter": [{}]})["targetInfos"]):
                return False
            nodes = [self.chrome.send("DOM.getDocument", {"depth": -1, "pierce": True}, self.page)["root"]]
            while nodes:
                n = nodes.pop()
                nodes += n.get("children", []) + n.get("shadowRoots", []) + ([n["contentDocument"]] if "contentDocument" in n else [])
                a = n.get("attributes", [])
                if n["nodeName"] == "IFRAME" and dict(zip(a[::2], a[1::2])).get("src", "").startswith(CLOUDFLARE):
                    try:
                        box = self.chrome.send("DOM.getBoxModel", {"backendNodeId": n["backendNodeId"]}, self.page)["model"]
                    except ValueError:
                        continue  # not shown
                    if box["width"] > 60 and box["height"] > 30:
                        return True
        except ValueError:
            pass
        return False

    def finish(self):
        """After filling in: waits for you where you are needed, presses the button when nothing is left. Runs until the form is sent."""
        pressed, had_form, last, still, go = {}, False, None, 0, 0  # pressed: page with these fields -> when, button
        puzzle, expired, solved, opened, closed = False, False, False, 0, 0  # a puzzle that ran out of time: the form was then not sent
        while not self.chrome.closed and not self.sent:
            time.sleep(1)
            try:
                self.ev(COOKIES)
                if self.account() or self.join_file():
                    continue
                s = self.ev(f"{STEP}({json.dumps(self.auto)})")
            except ValueError:
                last = None  # between two pages
                continue
            if s["refused"]:  # their decision: no second try, no way around it
                raise ValueError(REFUSED)
            if not s["captcha"] and not s["solved"] and self.hidden_captcha():
                s["captcha"] = "todo"
            need = list(dict.fromkeys(self.need + s["need"])) if s["count"] else []
            self.open_questions = need
            now = (s["fields"], need, s["captcha"], s["button"], self.filled)
            still, last = (still + 1 if now == last else 0), now
            if had_form and s["thanks"] and not s["count"]:
                self.sent, self.turn = True, "sent"
                self.on_sent()
                return
            had_form = had_form or s["count"] > 0
            done = pressed.get(s["fields"])
            if s["captcha"]:
                opened = opened or time.time()
                expired, puzzle, solved, closed = False, bool(done), False, 0
            elif puzzle:
                closed, solved = closed or time.time(), solved or s["solved"]
                if time.time() - closed >= 5:  # a solved one sends the form within this time
                    untouched, late = closed - self.touched > 20, closed - opened >= PUZZLE_LIFE
                    puzzle, expired, opened = False, bool(done) and not solved and (untouched or late), 0
            if expired and done:
                self.turn = "captcha"
                if time.time() - self.seen > 5:
                    continue  # a new puzzle comes when you are there
                expired, done = False, None
                del pressed[s["fields"]]
                go = time.time() - 1
            if need:
                self.turn, go = "answers", 0
            elif s["captcha"]:
                self.turn, go = "captcha", 0
            elif done:
                self.turn = "wait" if puzzle or time.time() - done < 15 else "look"
            elif not self.auto:
                self.turn = "send"
            elif still < 2:
                self.turn = "wait"
            elif not s["button"]:
                self.turn = "look" if still > 8 else "wait"
            else:
                go = go or time.time() + (COUNTDOWN if s["button"] == "send" else 0)
                self.turn = "sending" if s["button"] == "send" else "wait"
                if time.time() < go:
                    continue
                go = 0
                if self.join_done and s["button"] == "send" and not self.ev(f"document.body.innerText.includes({json.dumps(self.join_done.get('cv', '?'))})"):
                    self.turn, self.message = "look", "This page does not show the CV for this job."
                    continue
                with self.input:
                    spot = self.ev(f"{SPOT}({json.dumps(s['text'])})")
                    if not spot:
                        said = self.ev(f"{MESSAGE}({json.dumps(s['text'])})")
                        if said:
                            self.said = said
                            time.sleep(1)
                            continue
                        self.turn = "look"
                        continue
                    pressed[s["fields"]] = time.time()  # never twice on the same page
                    self.send_pressed = self.send_pressed or s["button"] == "send"
                    self.click(*spot)

    def event(self, m):
        p, kind = m.get("params", {}), m.get("method")
        if m.get("sessionId") != self.page:
            return
        if kind == "Runtime.bindingCalled" and p["name"] == "jobpilotAsk":
            threading.Thread(target=self.answer, args=(p["payload"], p["executionContextId"]), daemon=True).start()
        elif kind == "Page.frameNavigated" and not p["frame"].get("parentId"):
            self.need = []
            if self.state == "opening":
                self.hosts.add(urlsplit(p["frame"]["url"]).hostname)
        elif kind == "Network.requestWillBeSent" and self.send_pressed and p["request"]["method"] in ("POST", "PUT", "PATCH"):
            self.posts[p["requestId"]] = [urlsplit(p["request"]["url"]), 0]
        elif kind == "Network.responseReceived" and p["requestId"] in self.posts:
            self.posts[p["requestId"]][1] = p["response"]["status"]
        elif kind in ("Network.loadingFinished", "Network.loadingFailed") and p["requestId"] in self.posts:
            url, status = self.posts.pop(p["requestId"])
            if (status >= 400 or not status) and not re.search(r"captcha|cloudflare|sentry|analytics|google|datadog", url.netloc + url.path):
                threading.Thread(target=self.refusal, args=(p["requestId"], url, status), daemon=True).start()
        elif kind == "Page.javascriptDialogOpening":
            self.message = p.get("message", "")[:300]
            threading.Thread(target=self.quiet, args=("Page.handleJavaScriptDialog", {"accept": p.get("type") in ("alert", "beforeunload")}), daemon=True).start()

    def refusal(self, request, url, status):
        """Why the site did not take the form: for the log, without your details."""
        try:
            r = self.chrome.send("Network.getResponseBody", {"requestId": request}, self.page)
            text = base64.b64decode(r["body"]).decode("utf-8", "replace") if r.get("base64Encoded") else r["body"]
        except ValueError:
            text = ""
        me = self.me()
        for x in [*me["values"].values(), *[e["answer"] for e in me["extra"]]]:
            if len(str(x)) > 3:
                text = text.replace(str(x), "...")
        self.said = f"{url.netloc}{url.path[:80]} HTTP {status} " + re.sub(r"\s+", " ", re.sub(r"<[^>]*>", " ", text))[:300]

    def quiet(self, method, params):
        try:
            self.chrome.send(method, params, self.page)
        except ValueError:
            pass

    def answer(self, payload, ctx):
        """fillPage asks which of its fields we know. Only those values go to the page."""
        try:
            ask = json.loads(payload)
            m, reply = ask["m"], {}
            if m.get("cmd") == "fillState":
                self.need, self.filled = [str(x)[:80] for x in m.get("open", [])][:20], int(m.get("filled", 0))
            elif m.get("cmd") == "fillPlan":
                reply = {"plan": self.plan(m, self.ev("location.href", contextId=ctx))}
            self.ev(f"jobpilotAnswer({int(ask['n'])}, {json.dumps(reply)})", contextId=ctx)
        except Exception as e:
            print("LIVE", type(e).__name__, file=sys.stderr)

    def plan(self, m, url):
        u = urlsplit(url)
        if self.https_only and u.scheme != "https" or not self.ev(f"may({json.dumps(url)})", self.brain):
            return []
        if u.hostname not in self.hosts and not self.ev(f"known({json.dumps(url)})", self.brain):
            return []  # you followed a link to another site
        ctx = {"lang": "de" if re.match("de", m.get("lang") or "", re.I) else "en", "files": bool(self.app["lang"]), "heard": self.app["heard"]}
        plan = self.ev(f"plan({json.dumps(m['fields'][:300])}, {json.dumps(self.me())}, {json.dumps(ctx)})", self.brain)
        for p in plan:
            if "files" in p:
                p["files"] = [{"name": n, "pdf": base64.b64encode(b).decode()} for n, b in map(self.file, p["files"])]
        return plan

    # ---------- the phone ----------

    def describe(self, peek=False):
        """peek: the app only asks whether it is your turn, nobody looks at the form."""
        if not peek:
            self.used = self.seen = time.time()
        captcha = False
        if self.state == "ready":
            if self.chrome.closed:
                self.state, self.error = "error", "The browser was closed. Open the form again."
            else:
                try:
                    captcha = bool(self.ev(CAPTCHA))
                except ValueError:
                    pass  # between two pages
        return {"id": self.app["id"], "title": self.app["title"], "company": self.app["company"], "state": self.state, "error": self.error, "need": self.open_questions or self.need,
                "filled": self.filled, "captcha": captcha, "message": self.message, "turn": self.turn, "sent": self.sent, "auto": self.auto, "width": self.width, "height": self.height}

    def shot(self):
        self.used = time.time()
        if not self.page:
            raise ValueError("The form is still opening.")
        return base64.b64decode(self.chrome.send("Page.captureScreenshot", {"format": "jpeg", "quality": 60}, self.page)["data"])

    def do(self, b):
        """One action from the phone: tap, drag (start | move | end), text or key."""
        self.used = self.touched = time.time()
        self.taps += b.get("do") == "tap"
        if self.state != "ready":
            raise ValueError("The form is still opening.")
        kind = b.get("do")
        send = lambda method, params: self.chrome.send(method, params, self.page)  # noqa: E731
        with self.input:
            if kind in ("tap", "start", "move", "end"):
                point = []
                if kind != "end":
                    x, y = b.get("x"), b.get("y")
                    if not all(isinstance(v, (int, float)) for v in (x, y)) or not (0 <= x <= self.width and 0 <= y <= self.height):
                        raise ValueError("wrong position")
                    point = [{"x": x, "y": y}]
                # Frames of other sites (CAPTCHAs) take the mouse only; so do sliders. The rest is a finger, which scrolls.
                if kind == "start":
                    self.mouse = self.ev(f"(() => {{ const e = document.elementFromPoint({float(x)}, {float(y)}); return !!e && (e.tagName === 'IFRAME' || e.type === 'range'); }})()")
                if kind == "tap" or self.mouse:
                    self.at = (x, y) if point else self.at
                    move = {"x": self.at[0], "y": self.at[1], "button": "left", "clickCount": 1}
                    if kind in ("tap", "start"):
                        send("Input.dispatchMouseEvent", {**move, "type": "mouseMoved", "button": "none", "clickCount": 0})
                    for name in {"tap": ("mousePressed", "mouseReleased"), "start": ("mousePressed",), "move": ("mouseMoved",), "end": ("mouseReleased",)}[kind]:
                        send("Input.dispatchMouseEvent", {**move, "type": name, "buttons": 0 if name == "mouseReleased" else 1})
                else:
                    send("Input.dispatchTouchEvent", {"type": {"start": "touchStart", "move": "touchMove", "end": "touchEnd"}[kind], "touchPoints": point})
            elif kind == "text" and isinstance(b.get("text"), str) and len(b["text"]) <= 3000:
                send("Input.insertText", {"text": b["text"]})
            elif kind == "key" and b.get("key") in ("Enter", "Backspace", "Tab"):
                code = {"Enter": 13, "Backspace": 8, "Tab": 9}[b["key"]]
                k = {"key": b["key"], "code": b["key"], "windowsVirtualKeyCode": code}
                send("Input.dispatchKeyEvent", {"type": "keyDown", **k, **({"text": "\r"} if code == 13 else {})})
                send("Input.dispatchKeyEvent", {"type": "keyUp", **k})
            else:
                raise ValueError("unknown action")
        return {}

    def close(self):
        self.chrome.close()


_lock = threading.Lock()
_live = None


def current():
    return _live


def start(*args, **k):
    """Opens a form. Only one at a time: the one before is closed."""
    global _live
    with _lock:
        if _live:
            _live.close()
            _live = None
        _live = Live(*args, **k)
        threading.Thread(target=_watch, args=(_live,), daemon=True).start()
        return _live


def stop(only=None):
    global _live
    with _lock:
        if _live and only in (None, _live):
            _live.close()
            _live = None


def _watch(live):
    while _live is live:
        if time.time() - live.used > IDLE_SECONDS:
            return stop(live)
        time.sleep(5)
