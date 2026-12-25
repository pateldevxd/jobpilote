"""Loads every due job feed once and stores the student jobs. Run by a timer, or by the API ("Run now")."""
import fcntl
import json
import sys
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import date
from pathlib import Path

import feeds as F
import store
from jobfilter import rate

DAILY_REQUESTS = 1500
HOST_DELAY = 0.4        # seconds between two requests to one host
USER_AGENT = "job-feed-reader/1.0"


class Blocked(Exception):
    def __init__(self, code, retry_after=0):
        super().__init__(f"HTTP {code}")
        self.code = code
        self.retry_after = retry_after


class LimitReached(Exception):
    pass


class Fetcher:
    """One request at a time per host, with a pause between them, and a daily limit."""

    def __init__(self, used=0):
        self.used, self.lock, self.hosts = used, threading.Lock(), {}

    def __call__(self, url):
        with self.lock:
            if self.used >= DAILY_REQUESTS:
                raise LimitReached("daily request limit reached")
            self.used += 1
            host = self.hosts.setdefault(urllib.parse.urlsplit(url).hostname, {"lock": threading.Lock(), "at": 0.0})
        with host["lock"]:
            time.sleep(max(0, host["at"] + HOST_DELAY - time.monotonic()))
            try:
                with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": USER_AGENT}), timeout=40) as r:
                    return r.read()
            except urllib.error.HTTPError as e:
                ra = e.headers.get("Retry-After") or ""
                raise Blocked(e.code, int(ra) if ra.isdigit() else 0) from None
            finally:
                host["at"] = time.monotonic()


def backoff_ms(failures, retry_after=0):
    return max(retry_after * 1000, min(7 * 86400_000, 30 * 60_000 * 2 ** min(failures, 12)))


def load(feed, get, known):
    """One feed -> rated student jobs. `known`: descriptions already stored, so they are not loaded again."""
    rated = []
    for j in F.ADAPTERS[feed["system"]](feed, get):
        r = rate(j)
        if r["verdict"] == "reject":
            continue
        if feed["system"] == "smartrecruiters":
            if known.get(j["key"]):
                j["description"], j["apply_url"] = known[j["key"]]
            else:
                try:
                    j["description"], j["apply_url"] = F.smartrecruiters_details(feed, j, get)
                except Blocked as e:
                    if e.code not in (404, 410):
                        raise
                    continue  # the ad was taken down in the meantime
            r = rate(j)
        rated.append({**j, **r})
    return rated


def run(db, get=None, now=None):
    now = now or store.now_ms()
    today = date.today().isoformat()
    used = store.get_meta(db, "requests", {})
    get = get or Fetcher(used.get("count", 0) if used.get("day") == today else 0)
    due = [dict(r) for r in db.execute("SELECT * FROM feeds WHERE enabled=1 AND next_at<=?", (now,))]
    known = {r["key"]: (r["description"], r["apply_url"]) for r in db.execute("SELECT key, description, apply_url FROM jobs WHERE description<>''")}
    result = {"at": now, "feeds": len(due), "failed": 0, "jobs": 0, "new": 0}

    def attempt(feed):
        try:
            return load(feed, get, known), None
        except Exception as e:
            return None, e

    with ThreadPoolExecutor(4) as pool:
        for feed, (jobs, error) in zip(due, pool.map(attempt, due)):
            if isinstance(error, LimitReached):
                result["failed"] += 1
                with db:
                    db.execute("UPDATE feeds SET last_error=? WHERE id=?", (str(error), feed["id"]))
                continue
            if error:
                result["failed"] += 1
                message = str(error) if isinstance(error, Blocked) else f"{type(error).__name__}: {error}"
                wait = backoff_ms(feed["failures"], getattr(error, "retry_after", 0))
                with db:
                    db.execute("UPDATE feeds SET failures=failures+1, last_error=?, last_run=?, next_at=? WHERE id=?", (message[:300], now, now + wait, feed["id"]))
                print("FAILED", feed["id"], message)
                continue
            oldest = now - F.ARBEITNOW_DAYS * 86400_000 if feed["system"] == "arbeitnow" else None
            result["new"] += store.save_jobs(db, feed["id"], jobs, now, oldest)
            result["jobs"] += len(jobs)
            with db:
                db.execute("UPDATE feeds SET failures=0, last_error='', last_run=?, next_at=0, last_count=? WHERE id=?", (now, len(jobs), feed["id"]))
    store.prune(db, now)
    if isinstance(get, Fetcher):
        store.set_meta(db, "requests", {"day": today, "count": get.used})
    result["seconds"] = round((store.now_ms() - now) / 1000) if get else 0
    store.set_meta(db, "last_run", result)
    return result


def seed(db):
    cfg = json.loads((Path(__file__).parent / "companies.json").read_text(encoding="utf-8"))
    store.add_feeds(db, [F.make_feed("arbeitnow", "")] + [F.make_feed(s, c) for s, names in cfg.items() for c in names])


def main():
    db = store.connect()
    with open(store.DATA / "collect.lock", "w") as lock:
        for attempt in range(5):  # the API's "is it running" check holds the lock for a moment
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                break
            except BlockingIOError:
                time.sleep(0.2)
        else:
            print("already running")
            return 0
        if not db.execute("SELECT 1 FROM feeds LIMIT 1").fetchone():
            seed(db)
        r = run(db)
    print(f"{r['feeds']} feeds ({r['failed']} failed), {r['jobs']} student jobs, {r['new']} new, {r['seconds']} s")
    return 0


if __name__ == "__main__":
    sys.exit(main())
