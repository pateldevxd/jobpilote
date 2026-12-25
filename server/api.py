"""Private JSON API for the DorkPilot extension. Standard library only.

Every request needs "Authorization: Bearer <token>". Listen on the Tailscale address, never on a public one.
  GET  /status                      last run, running, counts
  GET  /jobs?days=2&hidden=1        jobs, newest first
  POST /jobs/status {keys, status}  new | seen | saved | applied | hidden
  GET  /feeds                       all sources with their state
  POST /feeds/add {feeds: [{system, slug, company}]}
  POST /feeds/enable {id, enabled}
  POST /run                         start the collector now
"""
import fcntl
import hmac
import json
import os
import secrets
import subprocess
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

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


def start_run():
    if not is_running():
        p = subprocess.Popen([sys.executable, str(Path(__file__).parent / "collect.py")], start_new_session=True)
        import threading
        threading.Thread(target=p.wait, daemon=True).start()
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


ROUTES = {("GET", "/status"): status, ("GET", "/jobs"): jobs, ("POST", "/jobs/status"): jobs_status, ("GET", "/feeds"): feeds,
          ("POST", "/feeds/add"): feeds_add, ("POST", "/feeds/enable"): feeds_enable, ("POST", "/run"): lambda *_: start_run()}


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

        def handle_request(self):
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
