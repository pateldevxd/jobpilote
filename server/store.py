"""SQLite storage, shared by the collector and the API (two processes, WAL mode)."""
import json
import os
import re
import sqlite3
import time
from pathlib import Path

DATA = Path(os.environ.get("JOBPILOT_DATA", Path.home() / "jobpilot-data"))
STATUSES = ("new", "seen", "saved", "applied", "hidden")
APPLICATION_STATUSES = ("queued", "ready", "failed", "approved", "sent", "skipped")
KEEP_DAYS = 90

SCHEMA = """
CREATE TABLE IF NOT EXISTS feeds (id TEXT PRIMARY KEY, system TEXT, slug TEXT, company TEXT, enabled INTEGER DEFAULT 1,
  last_run INTEGER DEFAULT 0, next_at INTEGER DEFAULT 0, failures INTEGER DEFAULT 0, last_error TEXT DEFAULT '',
  last_count INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS jobs (key TEXT PRIMARY KEY, feed_id TEXT, source TEXT, company TEXT, title TEXT, location TEXT,
  remote INTEGER, url TEXT, apply_url TEXT, description TEXT, posted_at INTEGER, date_source TEXT, first_seen INTEGER,
  last_seen INTEGER, open INTEGER DEFAULT 1, type TEXT, category TEXT, score INTEGER, verdict TEXT, reasons TEXT,
  status TEXT DEFAULT 'new');
CREATE INDEX IF NOT EXISTS jobs_posted ON jobs (posted_at);
CREATE TABLE IF NOT EXISTS applications (id INTEGER PRIMARY KEY, job_key TEXT UNIQUE, status TEXT DEFAULT 'queued', lang TEXT DEFAULT '',
  focus TEXT DEFAULT '', note TEXT DEFAULT '', made_at INTEGER DEFAULT 0, decided_at INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
"""


def now_ms():
    return int(time.time() * 1000)


def connect(path=None):
    if path is None:
        DATA.mkdir(mode=0o700, parents=True, exist_ok=True)
        path = DATA / "jobpilot.db"
    db = sqlite3.connect(path, timeout=30)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript(SCHEMA)
    return db


def get_meta(db, key, default=None):
    r = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return json.loads(r[0]) if r else default


def set_meta(db, key, value):
    with db:
        db.execute("INSERT INTO meta VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value", (key, json.dumps(value)))


def add_feeds(db, feeds):
    """Adds unknown feeds, keeps the progress of known ones. -> number added"""
    with db:
        before = db.total_changes
        db.executemany("INSERT OR IGNORE INTO feeds (id, system, slug, company) VALUES (:id,:system,:slug,:company)", feeds)
        return db.total_changes - before


def save_jobs(db, feed_id, rated, now, oldest_read=None):
    """Stores one loaded feed. Jobs of this feed that are gone from it are closed.

    oldest_read: for feeds that return only recent jobs; older ones are then not closed for being absent.
    Your own status (saved, applied, hidden) is never changed. -> number of jobs not seen before
    """
    new = 0
    with db:
        for j in rated:
            if not db.execute("SELECT 1 FROM jobs WHERE key=?", (j["key"],)).fetchone():
                new += 1
            db.execute("""INSERT INTO jobs (key,feed_id,source,company,title,location,remote,url,apply_url,description,posted_at,
                  date_source,first_seen,last_seen,type,category,score,verdict,reasons)
                VALUES (:key,:feed_id,:source,:company,:title,:location,:remote,:url,:apply_url,:description,coalesce(:posted_at,:now),
                  :date_source,:now,:now,:type,:category,:score,:verdict,:reasons)
                ON CONFLICT(key) DO UPDATE SET title=:title, location=:location, remote=:remote, url=:url, apply_url=:apply_url,
                  description=:description, posted_at=coalesce(:posted_at, posted_at), last_seen=:now, open=1, type=:type,
                  category=:category, score=:score, verdict=:verdict, reasons=:reasons""",
                       {**j, "now": now, "date_source": "source" if j["posted_at"] else "first_seen", "reasons": json.dumps(j["reasons"])})
        db.execute("UPDATE jobs SET open=0 WHERE feed_id=? AND last_seen<? AND posted_at>=?", (feed_id, now, oldest_read or 0))
    return new


def prune(db, now):
    """Old ads you did nothing with are deleted; saved and applied ones stay."""
    limit = now - KEEP_DAYS * 86400_000
    with db:
        db.execute("DELETE FROM jobs WHERE status NOT IN ('saved','applied') AND last_seen<? AND key NOT IN (SELECT job_key FROM applications)", (limit,))
        db.execute("UPDATE jobs SET open=0 WHERE last_seen<?", (now - 30 * 86400_000,))


def list_jobs(db, days=0, statuses=("new", "seen", "saved", "applied"), include_closed=False):
    sql = "SELECT * FROM jobs WHERE verdict<>'reject' AND status IN (%s)" % ",".join("?" * len(statuses))
    args = list(statuses)
    if days:
        sql += " AND posted_at>=?"
        args.append(now_ms() - days * 86400_000)
    if not include_closed:
        sql += " AND (open=1 OR status IN ('saved','applied'))"
    out = []
    for r in db.execute(sql + " ORDER BY posted_at DESC LIMIT 5000", args):
        d = dict(r)
        d["reasons"] = json.loads(d["reasons"] or "[]")
        d["description"] = d["description"][:600]
        out.append(d)
    return out


def set_status(db, keys, status):
    if status not in STATUSES:
        raise ValueError("unknown status")
    with db:
        return sum(db.execute("UPDATE jobs SET status=? WHERE key=?", (status, k)).rowcount for k in keys)


def same_job(title, company):
    """One key for the same ad from two sources."""
    flat = lambda s: re.sub(r"[^a-z0-9äöüß]+", " ", s.lower()).strip()  # noqa: E731
    title = re.sub(r"[(\[][^()\[\]]{0,14}[)\]]", " ", title or "")
    company = re.sub(r"\b(gmbh|ag|se|kg|co|ug|mbh|inc|ltd|group|gruppe)\b", " ", flat(company or ""))
    return company.replace(" ", "") + "|" + flat(title)


def queue_applications(db, keys):
    """Asks for a CV and letter for each known job. A failed or skipped one is written again. -> number queued"""
    n = 0
    with db:
        for k in keys:
            if db.execute("SELECT 1 FROM jobs WHERE key=?", (k,)).fetchone():
                n += db.execute("""INSERT INTO applications (job_key) VALUES (?) ON CONFLICT(job_key) DO UPDATE SET status='queued', note=''
                    WHERE status IN ('failed','skipped','ready')""", (k,)).rowcount
    return n


def list_applications(db):
    return [dict(r) for r in db.execute("""SELECT a.id, a.job_key, a.status, a.lang, a.focus, a.note, a.made_at, j.title, j.company, j.location,
        j.source, j.url, j.apply_url, j.open, j.posted_at FROM applications a JOIN jobs j ON j.key=a.job_key ORDER BY a.id DESC LIMIT 1000""")]


def decide_application(db, app_id, decision):
    """approved | skipped for a written one, sent for an approved one, ready to undo, unsent when "sent" was a mistake. "sent" also marks the job as applied."""
    allowed = {"approved": ("ready",), "skipped": ("ready", "failed", "approved"), "sent": ("approved",), "ready": ("approved", "skipped"), "unsent": ("sent",)}
    if decision not in allowed:
        raise ValueError("unknown decision")
    with db:
        marks = ",".join("?" * len(allowed[decision]))
        extra = " AND made_at>0" if decision == "ready" else ""
        n = db.execute(f"UPDATE applications SET status=?, decided_at=? WHERE id=? AND status IN ({marks}){extra}", ({"unsent": "approved"}.get(decision, decision), now_ms(), app_id, *allowed[decision])).rowcount
        if n and decision == "sent":
            db.execute("UPDATE jobs SET status='applied' WHERE key=(SELECT job_key FROM applications WHERE id=?)", (app_id,))
        if n and decision == "unsent":
            db.execute("UPDATE jobs SET status='seen' WHERE status='applied' AND key=(SELECT job_key FROM applications WHERE id=?)", (app_id,))
    return n
