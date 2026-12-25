"""Private JSON API for the DorkPilot extension. Standard library only.

Every request except the empty page at / needs "Authorization: Bearer <token>". Listen on the Tailscale address, never on a public one.
  GET  /                            page to read and accept applications (holds no data, asks for the token)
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
"""
import base64
import fcntl
import hmac
import json
import os
import secrets
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

import documents
import feeds as F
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


def applications(db, _q, _b):
    return {"applications": store.list_applications(db)}


def applications_file(db, q, _b):
    app_id, name = q.get("id", [""])[0], q.get("name", [""])[0]
    if not (app_id.isascii() and app_id.isdigit() and len(app_id) < 12) or name not in documents.FILES:
        raise ValueError("unknown file")
    path = store.DATA / "applications" / str(int(app_id)) / documents.FILES[name]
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


ROUTES = {("GET", "/status"): status, ("GET", "/jobs"): jobs, ("POST", "/jobs/status"): jobs_status, ("GET", "/feeds"): feeds,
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

        def page(self):
            body = (Path(__file__).parent / "review.html").read_bytes()
            self.send_response(200)
            for k, v in (("Content-Type", "text/html; charset=utf-8"), ("Content-Length", str(len(body))), ("Cache-Control", "no-store"), ("X-Frame-Options", "DENY"),
                         ("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; form-action 'none'")):
                self.send_header(k, v)
            self.end_headers()
            self.wfile.write(body)

        def handle_request(self):
            if self.command == "GET" and self.path == "/":
                return self.page()
            given = self.headers.get("Authorization") or ""
            if not hmac.compare_digest(given.encode(), ("Bearer " + token).encode()):
                self.close_connection = True
                return self.reply(401, {"error": "wrong or missing token"})
            url = urlsplit(self.path)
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
    print(f"listening on {host}:{server.server_port}", flush=True)
    server.serve_forever()
