"""Works through the accepted applications by itself: opens a form, fills it in and sends it.

A CAPTCHA is never solved here: the form stays open and waits for you. A form that needs something else from
you is put aside with the reason. No form is tried again by itself after "send" was pressed on it.
"""
import re
import threading
import time

import answers
import live
import store

PER_DAY = 15
CAPTCHA_HOURS = 2  # how long one form waits for you
AGAIN_HOURS = 6  # a missed CAPTCHA is offered again after this
STUCK_SECONDS = 40
FIELDS = {"ml": 0, "data": 0, "software": 1, "security": 2}  # your order: first ML and data, then programming, then security
OTHER_WORK = re.compile(r"marketing|content|growth|\bsales\b|vertrieb|recruiting|\bhr\b|social media|buchhaltung|founder|design", re.I)



def say(*words):
    """No personal details here: only numbers, states and reasons."""
    line = " ".join(str(w) for w in words)
    print("AUTOPILOT", line, flush=True)
    with open(store.DATA / "autopilot.log", "a", encoding="utf-8") as f:
        f.write(time.strftime("%Y-%m-%d %H:%M:%S ") + line + "\n")


def is_on():
    v = answers.load()["values"]
    return v["auto_apply"] == "yes" and v["auto_send"] == "yes"


def accepts(job):
    """New jobs taken without asking you: good working-student matches in your fields."""
    return job["verdict"] == "match" and job["type"] == "werkstudent" and job["category"] in FIELDS and not OTHER_WORK.search(job["title"])


def rank(job):
    """Lower comes first."""
    return (3 if OTHER_WORK.search(job["title"]) else FIELDS.get(job["category"], 3), -(job["posted_at"] or 0))


def state(db):
    s = store.get_meta(db, "autopilot", {})
    today = time.strftime("%Y-%m-%d")
    return {"day": today, "sent": s.get("sent", 0) if s.get("day") == today else 0, "aside": s.get("aside", {})}


def put_aside(db, app_id, why, again=False):
    s = state(db)
    s["aside"][str(app_id)] = {"why": why, "again": time.time() + AGAIN_HOURS * 3600 if again else 0}
    store.set_meta(db, "autopilot", s)
    with db:
        db.execute("UPDATE applications SET note=? WHERE id=? AND status='approved'", (why, app_id))
    say(app_id, "put aside:", why)


def next_app(db, now=None):
    now, s = now or time.time(), state(db)
    if s["sent"] >= PER_DAY:
        return None
    rows = [dict(r) for r in db.execute("""SELECT a.id, j.title, j.company, j.category, j.posted_at FROM applications a JOIN jobs j ON j.key=a.job_key
        WHERE a.status='approved' AND a.lang<>'' AND j.open=1""")]
    sent = {store.same_job(a["title"], a["company"]) for a in store.list_applications(db) if a["status"] == "sent"}
    rows = [r for r in rows if store.same_job(r["title"], r["company"]) not in sent]
    free = [r for r in rows if not (x := s["aside"].get(str(r["id"]))) or (x["again"] and x["again"] < now)]
    return min(free, key=rank)["id"] if free else None


def retry_after_answers(db):
    """You changed your information: forms that lacked an answer get another try."""
    s = state(db)
    s["aside"] = {k: x for k, x in s["aside"].items() if not x["why"].startswith("Needs your answer")}
    store.set_meta(db, "autopilot", s)


def work_on(db, app_id, open_form, sleep=time.sleep, clock=time.time):
    v = open_form(db, app_id)
    since, turn = clock(), None
    while True:
        sleep(1)
        if live.current() is not v:
            if live.current() is None:
                put_aside(db, app_id, "Stopped by you. Open it yourself when you want.")
            return
        if v.sent:
            s = state(db)
            s["sent"] += 1
            store.set_meta(db, "autopilot", s)
            say(app_id, "sent")
            sleep(6)  # the phone shows "sent"
            return live.stop(v)
        now = clock()
        watched = now - v.seen < 60
        v.used = now
        if v.state == "error":
            put_aside(db, app_id, v.error)
            return live.stop(v)
        if v.turn != turn:
            turn, since = v.turn, now
            say(app_id, turn, f"taps {v.taps}" if v.taps else "", v.said)
            v.said = ""
        elif v.said:
            say(app_id, v.said)
            v.said = ""
        waited = now - since
        if watched or v.state != "ready":
            continue
        if turn in ("captcha", "google") and waited > CAPTCHA_HOURS * 3600:
            put_aside(db, app_id, "The CAPTCHA was not solved in time.", again=True)
        elif turn == "answers" and waited > STUCK_SECONDS:
            put_aside(db, app_id, "Needs your answer: " + "; ".join(v.open_questions or v.need)[:250])
        elif turn == "look" and waited > STUCK_SECONDS:
            put_aside(db, app_id, "Send was pressed, but no confirmation came. Check your email before you send it again." if v.send_pressed
                      else "The form needs you: open it and look.")
        elif turn in ("", "wait") and waited > 180:
            put_aside(db, app_id, "The form did not go on. Open it and look.")
        else:
            continue
        return live.stop(v)


def loop(open_form):
    while True:
        time.sleep(10)
        try:
            if live.current() or not is_on():
                continue
            db = store.connect()
            try:
                app_id = next_app(db)
                if app_id:
                    try:
                        work_on(db, app_id, open_form)
                    except ValueError as e:
                        put_aside(db, app_id, str(e))
            finally:
                db.close()
        except Exception as e:
            say("problem", type(e).__name__, e)
            time.sleep(60)


def start(open_form):
    threading.Thread(target=loop, args=(open_form,), daemon=True).start()
