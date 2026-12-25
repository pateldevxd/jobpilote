"""The phone view of a form: a real Chrome, a made-up form and a stand-in for a CAPTCHA. Nothing leaves this computer.

    python3 tests/e2e/live_test.py          with "serve": keeps running for a test in a phone-sized browser
"""
import json
import os
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

os.environ["JOBPILOT_DATA"] = tempfile.mkdtemp(prefix="jobpilot-live-")
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
import live  # noqa: E402

SENT = []
JOB = "<!doctype html><html lang=en><meta name=viewport content='width=device-width'><h1>Job</h1><a href='/form' target=_blank>Apply now</a>"
FORM = """<!doctype html><html lang=en><meta name=viewport content="width=device-width"><body style="margin:0;font:16px sans-serif">
<form id=f action="/sent" method=post><label>Full name * <input name=n required></label><br><label>Email <input type=email name=e></label><br>
<div><label for=u0>Resume/CV</label><div><input type=file id=u1 name=cv><label for=u1>Browse on your Device</label></div></div><br><label>Why us? * <input id=why name=why required></label>
<iframe id=cap src="http://localhost:%d/box" class=h-captcha style="position:absolute;left:20px;top:200px;width:200px;height:60px;border:0"></iframe>
<label style="position:absolute;left:20px;top:280px"><input type=checkbox id=ok required style="width:30px;height:30px"> I agree</label>
<input type=range id=r value=0 min=0 max=100 style="position:absolute;left:20px;top:340px;width:200px;margin:0">
<button style="position:absolute;left:20px;top:400px;width:200px;height:50px">Send</button></form><div style="position:absolute;top:1500px">end</div>
<script>onmessage=(e)=>{window.solved=e.data};f.onsubmit=()=>window.solved==='yes'</script><div id=ck style="position:fixed;inset:0;background:#fff">Cookies <button onclick="window.all=1">Allow all</button><button onclick="ck.remove()">Deny</button></div>"""
BOX = "<!doctype html><body style='margin:0;background:#ddd'><button style='width:200px;height:60px' onclick=\"parent.postMessage('yes','*');this.textContent='ok'\">I am human</button>"


STEP1 = "<!doctype html><html lang=en><form action=/auto><label>Email * <input type=email name=e required></label><button>Continue</button><button type=button>Continue with Google</button></form>"
AUTO = """<!doctype html><html lang=en><meta name=viewport content="width=device-width"><body style="margin:0"><form id=f action="/sent" method=post><label>Full name * <input name=n required></label><br>
<label>Why us? * <input id=why name=why required></label><br><label><input type=checkbox id=terms name=terms required> I accept the privacy policy</label><br><div><input type=checkbox id=later required style="position:absolute;width:1px;height:1px">I permit you to process the personal data of this application, as well as all data that will be provided in the future.</div><br><label><input type=checkbox id=age required> I am over 18 *</label><br>
<label><input type=checkbox id=news name=news> Newsletter and privacy</label>
<div class=h-captcha style="position:absolute;left:20px;top:300px;width:200px;height:60px"><iframe src="http://localhost:%d/box" style="width:200px;height:60px;border:0"></iframe><textarea name=h-captcha-response id=tok style="display:none"></textarea></div>
<button style="position:absolute;left:20px;top:400px" onclick="window.clicks=(window.clicks||0)+1">Submit application</button></form><script>onmessage=(e)=>{tok.value=e.data}</script>"""

# The puzzle comes after "send" and closes when nobody solves it, like a real one.
LATE = """<!doctype html><html lang=en><form id=f action="/sent" method=post><label>Full name * <input name=n required></label><button>Submit</button></form><div id=box></div>
<script>window.shown=0;f.onsubmit=(e)=>{e.preventDefault();window.shown++;box.innerHTML='<iframe src="http://localhost:%d/box?hcaptcha&frame=challenge" style="position:absolute;left:20px;top:300px;width:200px;height:60px;border:0"></iframe>';if(window.shown<2)setTimeout(()=>{box.innerHTML=''},4000)};onmessage=()=>f.submit()</script>"""


# JOIN: the CV of the last application is still there, then one question per page with drawn radio buttons that are used again.
JOIN = """<!doctype html><html lang=de><body><form id=f><p>Example GmbH</p><div id=m></div></form><div id=menu></div><script>
const E=(h)=>{m.innerHTML=h};window.log=[];const btn='<button type=button id="menu:1:trigger" onclick="menu.innerHTML=\\'<div role=menuitem id=x/remove-file>Datei entfernen</div>\\';menu.firstChild.onclick=()=>{menu.innerHTML=\\'\\';up()}">.</button>';
const cv=(n)=>{window.cv=n;E('<h1>CV</h1><p>'+n+'</p>'+btn+'<button type=button onclick="log.push(window.cv);letter()">Weiter</button>')};const letter=()=>{history.pushState(0,'','/apply/coverLetter');E('<h1>Laden Sie Ihr Anschreiben hoch</h1><input type=file onchange="window.lt=this.files[0].name;setTimeout(()=>E(btn+lt+LN),300)">'+LN)};const LN='<button type=button onclick="log.push(window.lt||0);ask(0)">Weiter</button>';
const up=()=>{E('<h1>Laden Sie Ihren CV hoch</h1><input type=file onchange="const n=this.files[0].name;setTimeout(()=>cv(n),300)">')};
const Q=[['Welche Arbeitserlaubnis haben Sie in diesem Land (Deutschland)?','Ich habe eine uneingeschränkte Arbeitserlaubnis|Ich bin Staatsbürger:in','Ich habe eine befristete Arbeitserlaubnis|bis zu ihrem Ablauf','Ich habe eine arbeitgebergebundene Arbeitserlaubnis|x','Ich benötige eine Arbeitserlaubnis|x'],['Ab wann können Sie anfangen?','Sofort','Innerhalb von 2 Wochen','Mehr als 3 Monate'],['Wie gut sprichst du Deutsch?','Muttersprache oder verhandlungssicher (C2)','Fließend (C1)','Gut (B2)','Grundkenntnisse (A1–B1)']];
const ask=(i)=>{history.pushState(0,'','/apply/q'+i);if(i>=Q.length)return E('<h1>Wie hoch ist Ihr erwarteter Bruttostundenlohn in EUR?</h1><input name=salaryExpectationAmount placeholder="Bitte geben Sie einen Betrag ein"><button type=button onclick="log.push(f.salaryExpectationAmount.value);review()">Weiter</button>');
if(i===0||!m.querySelector('[role=radio]'))E('<h1></h1><div id=o></div>');m.querySelector('h1').textContent=Q[i][0];o.replaceChildren(...Q[i].slice(1).map((t,n)=>{const d=o.children[n]||document.createElement('div');d.setAttribute('role','radio');d.setAttribute('aria-checked','false');d.innerHTML=t.split('|').map(x=>'<p>'+x+'</p>').join('');d.onclick=()=>{d.setAttribute('aria-checked','true');log.push(t.split('|')[0]);setTimeout(()=>ask(i+1),300)};return d}))};
const review=()=>{history.pushState(0,'','/apply/review');E('<h1>Prüfen Sie Ihre Bewerbung</h1><p>'+window.cv+'</p><p onclick="tel()">'+window.ph+'</p><button type=button onclick="box()">Bestätigen & bewerben</button>');menu.innerHTML='<div style="position:fixed;inset:0;background:#000;color:#fff">Wir konnten nicht senden<button type=button onclick="menu.innerHTML=\\'\\'"></button></div>'};window.ph='+49017612345';const tel=()=>{history.pushState(0,'','/apply/personalInformation');E('<input type=tel value='+window.ph+'><input name=city placeholder=Stadt onfocus="log.push(9)" oninput="log.push(9)"><button type=button onclick="window.ph=m.firstChild.value;review()">Weiter</button>')};const box=()=>{log.push(window.ph);const d=document.createElement('div');menu.replaceChildren(d);d.attachShadow({mode:'closed'}).innerHTML='<iframe src="http://localhost:PORT/box?hidden" style="width:300px;height:65px;border:0"></iframe>'};const human=()=>{menu.innerHTML='';history.pushState(0,'','/apply/success');E('<h1>Vielen Dank</h1>')};cv('old.pdf');</script>"""


class Site(BaseHTTPRequestHandler):
    def do_GET(self):
        page = {"/reject": "<html lang=en><form id=f><label>First name * <input name=n required></label><button>Submit</button></form><script>f.onsubmit=(e)=>{e.preventDefault();fetch('/bad',{method:'POST',body:n.value})};const n=f.n</script>", "/refused": "<form><input name=a value=1><button type=button onclick=\"window.n=1\">Bewerbung absenden</button></form>Ihr Browser oder Ihr Netzwerk blockiert die Sicherheitsprüfung.", "/apply/cv": JOIN.replace("PORT", str(self.server.server_port)), "/late": LATE % self.server.server_port, "/slow": LATE % self.server.server_port, "/token": (LATE % self.server.server_port).replace("box.innerHTML=''}", "box.innerHTML='<textarea hidden name=h-captcha-response>x</textarea>'}"), "/step1": STEP1, "/auto": AUTO % self.server.server_port, "/none": "<p>Thank you for your application", "/job": JOB, "/form": FORM % self.server.server_port, "/box": BOX}.get(self.path.split("?")[0], "")
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.end_headers()
        self.wfile.write(page.encode())

    def do_POST(self):
        body = self.rfile.read(int(self.headers["Content-Length"])).decode()
        if self.path == "/bad":
            self.send_response(422)
            self.end_headers()
            return self.wfile.write(json.dumps({"error": f"phone of {body} is invalid", "name": body}).encode())
        SENT.append(body)
        self.path = "/none"
        self.do_GET()

    def log_message(self, *a):
        pass


site = ThreadingHTTPServer(("127.0.0.1", 0), Site)
threading.Thread(target=site.serve_forever, daemon=True).start()
APP = {"id": 1, "title": "Job", "company": "Example", "send_url": f"http://127.0.0.1:{site.server_port}/job", "heard": "Arbeitnow", "lang": "en"}
ME = {"values": {"first_name": "Ada", "last_name": "Test", "email": "a@example.de"}, "extra": []}


def wait(fn, what, seconds=20):
    end = time.time() + seconds
    while time.time() < end:
        if fn():
            return
        time.sleep(0.2)
    raise SystemExit(f"FAILED: {what}")


def main():
    v = live.start(APP, lambda: ME, lambda n: (n + ".pdf", b"%PDF"), https_only=False)
    wait(lambda: v.state != "opening", "opening")
    assert v.state == "ready", v.error
    wait(lambda: v.filled == 3, "three fields filled in")
    now = v.describe()
    assert now["captcha"] and now["need"] == ["Why us?"], now
    assert v.ev("[f.n.value, f.e.value, f.cv.files[0].name, ok.checked, window.solved || '', typeof chrome.runtime, typeof jobpilotAsk]") == ["Ada Test", "a@example.de", "cv.pdf", False, "", "undefined", "undefined"]
    wait(lambda: v.ev("!document.getElementById('ck') && !window.all"), "cookie banner refused")
    assert v.shot()[:2] == b"\xff\xd8"
    x, y = v.ev("(() => { const r = why.getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; })()")
    v.do({"do": "tap", "x": x, "y": y})
    v.do({"do": "text", "text": "Because!"})
    v.do({"do": "key", "key": "Backspace"})
    wait(lambda: v.ev("why.value") == "Because", "typing")
    v.do({"do": "tap", "x": 100, "y": 425})  # send without the CAPTCHA
    time.sleep(0.5)
    assert not SENT
    v.do({"do": "tap", "x": 120, "y": 230})
    wait(lambda: v.ev("window.solved") == "yes", "tap in the frame of another site")
    v.do({"do": "tap", "x": 35, "y": 298})
    wait(lambda: v.ev("ok.checked"), "consent box")
    v.do({"do": "start", "x": 28, "y": 348})
    for x in range(40, 160, 20):
        v.do({"do": "move", "x": x, "y": 348})
        time.sleep(0.05)
    v.do({"do": "end"})
    wait(lambda: v.ev("+r.value") > 40, "slider")
    v.do({"do": "start", "x": 300, "y": 600})
    for y in range(580, 300, -40):
        v.do({"do": "move", "x": 300, "y": y})
        time.sleep(0.05)
    v.do({"do": "end"})
    wait(lambda: v.ev("scrollY") > 100, "scrolling")
    v.ev("scrollTo(0, 0)")
    time.sleep(0.5)
    v.do({"do": "tap", "x": 100, "y": 425})
    wait(lambda: SENT, "sending")
    assert "n=Ada+Test" in SENT[0] and "why=Because" in SENT[0], SENT
    for bad in ({"do": "tap", "x": -1, "y": 5}, {"do": "tap", "x": "1", "y": 5}, {"do": "key", "key": "F1"}, {"do": "eval"}, {}):
        try:
            v.do(bad)
        except ValueError:
            continue
        raise SystemExit(f"FAILED: accepted {bad}")
    assert v.plan({"fields": [{"i": 0, "kind": "email", "label": "Email", "name": ""}]}, "http://elsewhere.example/") == []
    live.stop()
    assert v.chrome.proc.poll() is not None and not (live.store.DATA / "browser").exists() and live.current() is None
    print("phone view: all checks passed")


def automatic():
    """You only solve the CAPTCHA (and answer what is unknown). The rest happens alone, once."""
    SENT.clear()
    marked = []
    me = {"values": {**ME["values"], "auto_send": "yes"}, "extra": []}
    v = live.start({**APP, "send_url": APP["send_url"].replace("/job", "/step1")}, lambda: me, lambda n: (n + ".pdf", b"%PDF"), https_only=False, on_sent=lambda: marked.append(1))
    wait(lambda: v.turn == "answers", "unknown required question stops it")
    assert v.ev("location.pathname") == "/auto" and v.ev("[terms.checked, later.checked, news.checked]") == [True, True, False], "privacy box only"
    assert "I am over 18 *" in v.describe()["need"] + v.ev(live.STEP + "(true)")["need"]
    time.sleep(3)
    assert not SENT and not v.ev("window.clicks || 0")
    v.ev("age.click()")
    x, y = v.ev("(() => { const r = why.getBoundingClientRect(); return [r.x + 20, r.y + r.height / 2]; })()")
    v.do({"do": "tap", "x": x, "y": y})
    v.do({"do": "text", "text": "Because"})
    wait(lambda: v.turn == "captcha", "waits for the CAPTCHA")
    time.sleep(7)
    assert not SENT and not v.ev("window.clicks || 0"), "sent without the CAPTCHA"
    v.do({"do": "tap", "x": 120, "y": 330})
    wait(lambda: v.turn == "sending", "countdown")
    assert not SENT
    wait(lambda: v.sent, "sent and recognised")
    assert len(SENT) == 1 and marked == [1] and "why=Because" in SENT[0] and "news" not in SENT[0], SENT
    live.stop()
    print("automatic round: all checks passed")


def late():
    """A puzzle that closed while you were away comes back when you look, and the form is sent once."""
    SENT.clear()
    me = {"values": {**ME["values"], "auto_send": "yes"}, "extra": []}
    v = live.start({**APP, "send_url": APP["send_url"].replace("/job", "/late")}, lambda: me, lambda n: (n + ".pdf", b"%PDF"), https_only=False)
    wait(lambda: v.state != "opening", "opening")
    wait(lambda: v.ev("window.shown") == 1 and v.turn == "captcha", "puzzle after send", 30)
    time.sleep(9)
    assert v.turn == "captcha" and v.ev("window.shown") == 1 and not v.ev("box.innerHTML"), "stays quiet while you are away"
    v.describe()
    wait(lambda: v.ev("window.shown") == 2, "new puzzle when you look")
    time.sleep(1)
    v.do({"do": "tap", "x": 120, "y": 330})
    wait(lambda: v.sent, "sent")
    assert len(SENT) == 1
    live.stop()
    print("late puzzle: all checks passed")


def slow():
    """You were tapping when time ran out: a new puzzle. You solved it: never press again."""
    me = {"values": {**ME["values"], "auto_send": "yes"}, "extra": []}
    live.PUZZLE_LIFE = 3
    for path, times in (("/slow", 2), ("/token", 1)):
        SENT.clear()
        v = live.start({**APP, "send_url": APP["send_url"].replace("/job", path)}, lambda: me, lambda n: (n + ".pdf", b"%PDF"), https_only=False)
        wait(lambda: v.state != "opening", "opening")
        wait(lambda: v.ev("window.shown") == 1 and v.turn == "captcha", "puzzle after send", 30)
        for _ in range(14):
            v.describe()
            if v.ev("window.shown") == 1:
                v.do({"do": "tap", "x": 300, "y": 600})
            time.sleep(1)
        assert v.ev("window.shown") == times, f"{path}: pressed {v.ev('window.shown')} times"
        assert not v.sent
        if times == 2:
            v.do({"do": "tap", "x": 120, "y": 330})
            wait(lambda: v.sent, "sent after the second puzzle")
        live.stop()
    print("slow puzzle: all checks passed")


def serve():
    import api
    import store
    import collect
    import feeds
    db = store.connect()
    store.add_feeds(db, [feeds.make_feed("greenhouse", "example", "Example GmbH")])
    collect.run(db, lambda url: json.dumps({"jobs": [{"id": 1, "title": "Werkstudent Data", "location": {"name": "Berlin"}, "absolute_url": "https://x.example/1", "content": "", "first_published": "2099-01-01T00:00:00Z"}]}))
    store.queue_applications(db, [j["key"] for j in store.list_jobs(db)])
    with db:
        db.execute("UPDATE applications SET status='approved', lang='en', made_at=1")
    real = live.start
    live.start = lambda a, me, file, *size, **k: real({**APP, "send_url": APP["send_url"].replace("/job", os.environ.get("FORM", "/job")), "id": a["id"]}, lambda: {**ME, "values": {**ME["values"], "auto_send": os.environ.get("AUTO", "")}}, lambda n: (n + ".pdf", b"%PDF"), *size, https_only=False, **k)
    if os.environ.get("PILOT"):  # the autopilot, with a form it can answer completely
        global AUTO
        AUTO = AUTO.replace("id=age required", "id=age").replace("18 *", "18")
        ME["extra"].append({"question": "Why us?", "answer": "Because"})
        api.answers.save({"auto_apply": "yes", "auto_send": "yes"}, [])
        api.autopilot.start(api.open_form)
    server = api.make_server("127.0.0.1", 0, "tok")
    print(f"http://127.0.0.1:{server.server_port}", flush=True)
    threading.Thread(target=lambda: (wait(lambda: SENT, "sending", 60), print("SENT", SENT, flush=True)), daemon=True).start()
    server.serve_forever()


def join():
    """JOIN: your old CV is replaced and the questions are answered, once each."""
    me = {"values": {**ME["values"], "auto_send": "yes", "permit": "yes", "permit_kind": "I have a visa or residence permit", "german": "B2", "salary_hour": "16", "phone": "+49 176 12345"}, "extra": []}
    live.CLOUDFLARE = f"http://localhost:{site.server_port}/box?hidden"
    v = live.start({**APP, "send_url": APP["send_url"].replace("/job", "/apply/cv")}, lambda: me, lambda n: (n + "_new.pdf", b"%PDF"), https_only=False)
    wait(lambda: v.turn == "captcha", "Cloudflare box recognised", 60)
    assert not v.sent
    v.ev("human()")
    wait(lambda: v.sent, "JOIN sent", 20)
    got = v.ev("window.log")
    assert got == ["cv_new.pdf", "letter_new.pdf", "Ich habe eine befristete Arbeitserlaubnis", "Sofort", "Gut (B2)", "16", "+49017612345"], got
    live.stop()
    v = live.start({**APP, "send_url": APP["send_url"].replace("/job", "/refused")}, lambda: me, lambda n: (n + ".pdf", b"%PDF"), https_only=False)
    wait(lambda: v.state == "error", "a refusal ends it")
    assert v.error == live.REFUSED and not v.ev("window.n || 0")
    live.stop()
    print("JOIN: all checks passed")


def refused():
    """The site's reason for not taking the form goes to the log, without personal details."""
    me = {"values": {**ME["values"], "first_name": "Adalbert", "auto_send": "yes"}, "extra": []}
    v = live.start({**APP, "send_url": APP["send_url"].replace("/job", "/reject")}, lambda: me, lambda n: (n + ".pdf", b"%PDF"), https_only=False)
    wait(lambda: v.said, "reason", 40)
    assert "HTTP 422" in v.said and "is invalid" in v.said and "Adalbert" not in v.said, v.said
    live.stop()
    print("refusal: all checks passed")


def everything():
    """Each part in its own process with its own browser, all at once: they mostly wait."""
    import subprocess
    parts = [subprocess.Popen([sys.executable, "-B", __file__, name]) for name in ("view", "automatic", "late", "slow", "join", "refused")]
    sys.exit(1 if sum(p.wait() != 0 for p in parts) else 0)


{"serve": serve, "view": main, "automatic": automatic, "late": late, "slow": slow, "join": join, "refused": refused}.get((sys.argv + [""])[1], everything)()
