"""Private JSON API for the DorkPilot extension. Standard library only.

Every request except the first two lines needs "Authorization: Bearer <token>". Listen on the Tailscale address, never on a public one.
  GET  /, /icon.png                 web app to accept and send applications (holds no data, asks for the token)
  GET  /f/<id>/<cv|letter>/<until>/<signature>/<file name>    one PDF for a browser, no token: the link works for one hour
  GET  /status                      last run, running, counts
  GET  /jobs?days=2&hidden=1        jobs, newest first
  POST /jobs/status {keys, status}  new | seen | saved | applied | hidden
  GET  /feeds                       all sources with their state
  POST /feeds/add {feeds: [{system, slug, company}]}
  POST /feeds/enable {id, enabled}
  POST /run                         start the collector now
  GET  /applications                CVs and letters written for jobs
  GET  /applications/file?id=1&name=cv    one PDF (cv | letter) as base64
  POST /applications/make {keys}    write a CV and letter for these jobs
  POST /applications/decide {id, decision}    approved | skipped | sent | ready
  GET  /me                          your details for application forms, with the list of fields
  POST /me {values, extra}          save them
  POST /learn {host, path, lang, items}    keep how you filled in a form, as a private file on this computer
  GET  /questions, POST /questions {id, host, questions}    form questions DorkPilot could not answer
  POST /ask {id, host, lang, questions}    asks Claude on this computer for them; returns at once, ask again while "waiting"
  POST /live/start {id, width, height}    open and fill in the form of an accepted application in the browser here
  GET  /live, /live/shot            its state, a picture of it (JPEG)
  POST /live/do {do: tap | start | move | end | text | key, ...}, /live/stop
"""
import base64
import fcntl
import hashlib
import hmac
import json
import os
import re
import secrets
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import answers
import ask
import autopilot
import documents
import feeds as F
import live
import store

MAX_BODY = 1024 * 1024


def load_token():
    path = store.DATA / "token"
    store.DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
    if not path.exists():
        with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w") as f:
            f.write(secrets.token_urlsafe(32))
    return path.read_text().strip()


def is_running():
    try:
        with open(store.DATA / "collect.lock", "a") as f:
            fcntl.flock(f, fcntl.LOCK_EX | fcntl.LOCK_NB)
        return False
    except BlockingIOError:
        return True


def start(script, *args):
    p = subprocess.Popen([sys.executable, str(Path(__file__).parent / script), *args], start_new_session=True)
    threading.Thread(target=p.wait, daemon=True).start()


def start_run():
    if not is_running():
        start("collect.py")
    return {"started": True}


def status(db, _q, _b):
    counts = {r[0]: r[1] for r in db.execute("SELECT status, count(*) FROM jobs WHERE verdict<>'reject' GROUP BY status")}
    return {"ok": True, "running": is_running(), "lastRun": store.get_meta(db, "last_run"), "requests": store.get_meta(db, "requests"), "counts": counts}


def jobs(db, q, _b):
    try:
        days = max(0, min(365, int(q.get("days", ["0"])[0])))
    except ValueError:
        raise ValueError("days must be a number") from None
    statuses = store.STATUSES if q.get("hidden", [""])[0] == "1" else tuple(s for s in store.STATUSES if s != "hidden")
    return {"jobs": store.list_jobs(db, days, statuses)}


def jobs_status(db, _q, b):
    keys = b.get("keys")
    if not isinstance(keys, list) or len(keys) > 5000 or not all(isinstance(k, str) for k in keys):
        raise ValueError("keys must be a list of texts")
    return {"changed": store.set_status(db, keys, b.get("status"))}


def feeds(db, _q, _b):
    return {"feeds": [dict(r) for r in db.execute("SELECT * FROM feeds ORDER BY failures DESC, company COLLATE NOCASE")]}


def feeds_add(db, _q, b):
    items = b.get("feeds")
    if not isinstance(items, list) or len(items) > 2000:
        raise ValueError("feeds must be a list")
    good, bad = [], 0
    for x in items:
        try:
            good.append(F.make_feed(x.get("system"), x.get("slug"), x.get("company")))
        except (ValueError, AttributeError):
            bad += 1
    return {"added": store.add_feeds(db, good), "invalid": bad}


def feeds_enable(db, _q, b):
    with db:
        n = db.execute("UPDATE feeds SET enabled=?, next_at=0 WHERE id=?", (1 if b.get("enabled") else 0, str(b.get("id")))).rowcount
    return {"changed": n}


LINK_SECONDS = 3600


def sign(token, app_id, name, until):
    return hmac.new(token.encode(), f"{app_id}/{name}/{until}".encode(), hashlib.sha256).hexdigest()[:40]


SHOWN = {"cv": "Resume.pdf", "letter": "Cover_Letter.pdf"}  # the names companies see


def applications(db, _q, _b):
    token, until, out, aside = load_token(), int(time.time()) + LINK_SECONDS, store.list_applications(db), autopilot.state(db)["aside"]
    for a in out:
        a["by_hand"] = a["status"] == "approved" and str(a["id"]) in aside
        # Arbeitnow forwards <job page>/apply to the company's own form.
        a["send_url"] = a["apply_url"] or (a["url"].split("?")[0].rstrip("/") + "/apply" if a["source"] == "arbeitnow" else a["url"])
        a["message"], a["answers"] = documents.message(a["id"]), documents.own_answers(a["id"])
        a["why"] = documents.why(a["id"])
        for name in documents.FILES if a["lang"] else ():
            a[name + "_url"] = f"/f/{a['id']}/{name}/{until}/{sign(token, a['id'], name, until)}/{SHOWN[name]}"
    return {"applications": out, "me": answers.to_copy(), "autopilot": {"on": autopilot.is_on(), "sent": autopilot.state(db)["sent"], "max": autopilot.PER_DAY}}


def pdf_path(app_id, name):
    if name in ("enrolment", "transcript"):  # yours, the same for every application; only sent where a form asks for it
        return store.DATA / f"{name}.pdf"
    if not re.fullmatch(r"[0-9]{1,11}", app_id) or name not in documents.FILES:
        raise ValueError("unknown file")
    return store.DATA / "applications" / str(int(app_id)) / documents.FILES[name]


def applications_file(db, q, _b):
    path = pdf_path(q.get("id", [""])[0], q.get("name", [""])[0])
    if not path.is_file():
        raise ValueError("this file has not been written yet")
    return {"name": path.name, "pdf": base64.b64encode(path.read_bytes()).decode()}


def applications_make(db, _q, b):
    keys = b.get("keys")
    if not isinstance(keys, list) or len(keys) > 50 or not all(isinstance(k, str) for k in keys):
        raise ValueError("keys must be a list of at most 50 texts")
    n = store.queue_applications(db, keys)
    if n:
        start("documents.py", "--queued")
    return {"queued": n}


def applications_decide(db, _q, b):
    if type(b.get("id")) is not int:
        raise ValueError("id must be a number")
    return {"changed": store.decide_application(db, b["id"], b.get("decision"))}


def mark_sent(app_id):
    db = store.connect()
    try:
        store.decide_application(db, app_id, "sent")
    finally:
        db.close()


def open_form(db, app_id, *size):
    a = next((x for x in applications(db, {}, {})["applications"] if x["id"] == app_id), None)
    if not a or a["status"] != "approved":
        raise ValueError("Accept this application first.")
    if not a["send_url"].startswith("https://"):
        raise ValueError("This application has no form address.")
    a["heard"] = "Arbeitnow" if a["source"] == "arbeitnow" else "Company career page"
    return live.start(a, answers.load, lambda n: (a[n + "_url"].rsplit("/", 1)[1], pdf_path(str(a["id"]), n).read_bytes()), *size, on_sent=lambda: mark_sent(a["id"]))


def live_start(db, _q, b):
    open_form(db, b.get("id"), *[b.get(k) if isinstance(b.get(k), int) else d for k, d in (("width", 390), ("height", 700))])
    return live_state()


def live_state(_db=None, q=None, _b=None):
    now = live.current()
    return now.describe(peek="peek" in (q or {})) if now else {"state": "closed"}


def live_do(_db, _q, b):
    now = live.current()
    if not now:
        raise ValueError("The form was closed. Open it again.")
    return now.do(b)


def live_stop(*_):
    live.stop()
    return {"state": "closed"}


def me_save(db, _q, b):
    answers.save(b.get("values"), b.get("extra"))
    autopilot.retry_after_answers(db)
    return answers.describe()


def learn(_db, _q, b):
    if not isinstance(b.get("items"), list) or not re.fullmatch(r"[a-z0-9.-]{1,100}", str(b.get("host") or "")):
        raise ValueError("not a form")
    folder = store.DATA / "learned"
    folder.mkdir(mode=0o700, exist_ok=True)
    path = folder / (b["host"].replace("..", ".").strip(".") + time.strftime("-%Y%m%d-%H%M%S") + ".json")
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as f:
        json.dump({k: b.get(k) for k in ("host", "path", "lang", "items")}, f, ensure_ascii=False, indent=1)
    return {"ok": True}


def questions(_db, _q, b):
    path = store.DATA / "open_questions.json"
    with ask.LOCK:
        known = json.loads(path.read_text(encoding="utf-8")) if path.exists() else []
        if b:
            for x in (b.get("questions") or [])[:40]:
                q = x.get("question") if isinstance(x, dict) else None
                if isinstance(q, str) and q.strip() and not any(k["question"] == q[:300] for k in known):
                    known.append({"question": q[:300], "kind": str(x.get("kind"))[:20], "options": [str(o)[:200] for o in (x.get("options") or [])[:40]],
                                  "host": str(b.get("host"))[:100], "application": b.get("id") if isinstance(b.get("id"), int) else 0, "at": store.now_ms()})
            done = {q[:300] for q in (b.get("done") or [])[:300] if isinstance(q, str)}
            known = [k for k in known if k["question"] not in done]
            ask.write_private(path, known[-300:])
    return {"questions": known[-300:]}


def ask_claude(_db, _q, b):
    return ask.ask(b["id"] if isinstance(b.get("id"), int) else 0, b.get("host") or "", b.get("lang") or "", b.get("questions"))


ROUTES = {("POST", "/ask"): ask_claude, ("GET", "/questions"): questions, ("POST", "/questions"): questions, ("POST", "/learn"): learn, ("GET", "/me"): lambda *_: answers.describe(), ("POST", "/me"): me_save,
          ("POST", "/live/start"): live_start, ("GET", "/live"): live_state, ("POST", "/live/do"): live_do, ("POST", "/live/stop"): live_stop,
          ("GET", "/status"): status, ("GET", "/jobs"): jobs, ("POST", "/jobs/status"): jobs_status, ("GET", "/feeds"): feeds,
          ("POST", "/feeds/add"): feeds_add, ("POST", "/feeds/enable"): feeds_enable, ("POST", "/run"): lambda *_: start_run(),
          ("GET", "/applications"): applications, ("GET", "/applications/file"): applications_file,
          ("POST", "/applications/make"): applications_make, ("POST", "/applications/decide"): applications_decide}


def make_server(host, port, token, connect=store.connect):
    class Handler(BaseHTTPRequestHandler):
        timeout = 30

        def reply(self, code, data):
            body = json.dumps(data, ensure_ascii=False).encode()
            self.send_response(code)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(body)

        def send_file(self, path, kind, extra=()):
            body = path.read_bytes()
            self.send_response(200)
            for k, v in (("Content-Type", kind), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"), ("X-Content-Type-Options", "nosniff"), ("Referrer-Policy", "no-referrer"), *extra):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def public(self):
            """The empty web app, its icon and signed PDF links. -> True when answered"""
            here = Path(__file__).parent
            if self.path == "/":
                self.send_file(here / "review.html", "text/html; charset=utf-8", (("X-Frame-Options", "DENY"), ("Content-Security-Policy",
                    "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; img-src 'self' blob:; base-uri 'none'; form-action 'none'")))
                return True
            if self.path == "/icon.png":
                self.send_file(here / "icon.png", "image/png")
                return True
            m = re.fullmatch(r"/f/([0-9]{1,11})/(cv|letter)/([0-9]{1,12})/([0-9a-f]{40})/([A-Za-z0-9_]{1,80}\.pdf)", self.path)
            if not m:
                return False
            app_id, name, until, given, shown = m.groups()
            path = pdf_path(app_id, name)
            if not hmac.compare_digest(given, sign(token, app_id, name, until)) or int(until) < time.time() or not path.is_file():
                self.reply(403, {"error": "This link has expired. Open the app again."})
            else:
                self.send_file(path, "application/pdf", (("Content-Disposition", f'inline; filename="{shown}"'),))
            return True

        def send_picture(self):
            try:
                now = live.current()
                if not now:
                    raise ValueError("The form was closed. Open it again.")
                body = now.shot()
            except ValueError as e:
                return self.reply(400, {"error": str(e)})
            self.send_response(200)
            for k, v in (("Content-Type", "image/jpeg"), ("Content-Length", str(len(body))), ("Cache-Control", "no-store")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def handle_request(self):
            if self.command == "GET" and self.public():
                return
            given = self.headers.get("Authorization") or ""
            if not hmac.compare_digest(given.encode(), ("Bearer " + token).encode()):
                self.close_connection = True
                return self.reply(401, {"error": "wrong or missing token"})
            url = urlsplit(self.path)
            if self.command == "GET" and url.path == "/live/shot":
                return self.send_picture()
            route = ROUTES.get((self.command, url.path))
            if not route:
                return self.reply(404, {"error": "not found"})
            try:
                body = {}
                if self.command == "POST":
                    size = int(self.headers.get("Content-Length") or 0)
                    if not 0 <= size <= MAX_BODY:
                        raise ValueError("request too large")
                    body = json.loads(self.rfile.read(size) or b"{}")
                    if not isinstance(body, dict):
                        raise ValueError("body must be a JSON object")
                db = connect()
                try:
                    result = route(db, parse_qs(url.query), body)
                finally:
                    db.close()
            except ValueError as e:
                return self.reply(400, {"error": str(e)})
            except Exception as e:
                print("ERROR", self.command, url.path, type(e).__name__, e, file=sys.stderr)
                return self.reply(500, {"error": "server error, see its log"})
            self.reply(200, result)

        do_GET = do_POST = handle_request

        def log_message(self, *args):
            pass

    return ThreadingHTTPServer((host, port), Handler)


if __name__ == "__main__":
    host, port = os.environ.get("JOBPILOT_HOST", "127.0.0.1"), int(os.environ.get("JOBPILOT_PORT", "8765"))
    server = make_server(host, port, load_token())
    autopilot.start(open_form)
    print(f"listening on {host}:{server.server_port}", flush=True)
    server.serve_forever()
