import json
import os
import tempfile
import threading
import time
import unittest
import unittest.mock
import urllib.error
import urllib.request
from pathlib import Path

os.environ["JOBPILOT_DATA"] = tempfile.mkdtemp(prefix="jobpilot-test-")
os.environ["JOBPILOT_CLAUDE"] = "off"
import answers  # noqa: E402
import api  # noqa: E402
import ask  # noqa: E402
import autopilot as A  # noqa: E402
import collect  # noqa: E402
import documents as D  # noqa: E402
import feeds as F  # noqa: E402
import jobfilter as J  # noqa: E402
import store  # noqa: E402

DAY = 86400_000
NOW = 1_798_200_000_000
GH = {"jobs": [
    {"id": 1, "title": "Working Student Data Analytics", "location": {"name": "Munich, Germany"}, "absolute_url": "https://x.io/1", "content": "&lt;p&gt;SQL &amp;amp; Python&lt;/p&gt;", "first_published": "2026-12-24T09:00:00-05:00"},
    {"id": 2, "title": "Working Student Data", "location": {"name": "London"}, "absolute_url": "https://x.io/2", "content": ""},
    {"id": 3, "title": "Senior Data Engineer", "location": {"name": "Berlin"}, "absolute_url": "https://x.io/3", "content": ""}]}
XML = """<workzag-jobs><position><id>7</id><office>Berlin</office><additionalOffices><office>Bonn</office></additionalOffices>
<name>Werkstudent Softwareentwicklung (m/w/d)</name><createdAt>2026-12-20T10:00:00+00:00</createdAt><jobDescriptions><jobDescription>
<name>A</name><value><![CDATA[<b>Python</b> Backend]]></value></jobDescription></jobDescriptions></position></workzag-jobs>"""


def j(title, location="Berlin", description="", **k):
    return {"title": title, "location": location, "description": description, **k}


class Filter(unittest.TestCase):
    def test_matches(self):
        for title, cat in [("Werkstudent Machine Learning (m/w/d)", "ml"), ("Working Student Data Analyst", "data"), ("Werkstudent*in Softwareentwicklung", "software"),
                           ("Werkstudierende Business Intelligence", "data"), ("Studentische Hilfskraft Python", "software"), ("Werkstudent KI-gestützte Prozesse", "ml"), ("Werkstudent IT-Security – ISO 27001", "security"), ("Working Student - Query Engine / Database Systems", "software"), ("Werkstudent Webentwicklung", "software"), ("Working Student - Business Analyst", "data")]:
            r = J.rate(j(title))
            self.assertEqual((r["verdict"], r["category"], r["type"]), ("match", cat, "werkstudent"), title)

    def test_unclear_and_rejected(self):
        self.assertEqual(J.rate(j("Werkstudent Datenschutz & Compliance"))["verdict"], "unclear")
        self.assertEqual(J.rate(j("Werkstudent Steuern", description="data, sql, reporting, dashboard"))["verdict"], "unclear")
        for bad in (j("Senior Software Engineer"), j("Internal Data Auditor"), j("Working Student Data", "London"), j("Lead Data Internship"), j("Data Analyst", "Remote")):
            self.assertEqual(J.rate(bad)["verdict"], "reject", bad)

    def test_types_and_places(self):
        self.assertEqual(J.rate(j("Praktikum Data Science"))["type"], "internship")
        self.assertEqual(J.rate(j("Masterarbeit KI"))["type"], "thesis")
        self.assertEqual([J.place(x) for x in ("Renningen, de", "", "Remote", "Remote - US", "Delhi")], ["yes", "maybe", "maybe", "no", "no"])


class Feeds(unittest.TestCase):
    def test_greenhouse_and_personio(self):
        a = F.greenhouse(F.make_feed("greenhouse", "x"), lambda u: json.dumps(GH))[0]
        self.assertEqual((a["key"], a["description"], a["apply_url"]), ("greenhouse:x:1", "SQL & Python", "https://x.io/1"))
        self.assertEqual(a["posted_at"], F.to_ms("2026-12-24T14:00:00Z"))
        p = F.personio(F.make_feed("personio", "Acme"), lambda u: XML)[0]
        self.assertEqual((p["location"], p["url"], p["description"]), ("Berlin, Bonn", "https://acme.jobs.personio.de/job/7", "Python Backend"))

    def test_lever_ashby_recruitee(self):
        l = F.lever(F.make_feed("lever", "x"), lambda u: json.dumps([{"id": "a", "text": "T", "categories": {"location": "Berlin"}, "country": "DE", "hostedUrl": "https://l/a", "applyUrl": "https://l/a/apply", "createdAt": NOW}]))[0]
        self.assertEqual((l["location"], l["apply_url"], l["posted_at"]), ("Berlin, DE", "https://l/a/apply", NOW))
        a = F.ashby(F.make_feed("ashby", "x"), lambda u: json.dumps({"jobs": [{"id": "1", "title": "T", "jobUrl": "u", "isListed": False}, {"id": "2", "title": "T", "jobUrl": "u", "publishedAt": "2026-12-01T00:00:00.123+00:00"}]}))
        self.assertEqual([x["key"] for x in a], ["ashby:x:2"])
        self.assertTrue(a[0]["posted_at"])
        r = F.recruitee(F.make_feed("recruitee", "x"), lambda u: json.dumps({"offers": [{"id": 5, "title": "T", "city": "Ulm", "country": "Germany", "careers_url": "https://r/5", "published_at": "2026-12-01 10:00:00 UTC"}]}))[0]
        self.assertEqual((r["location"], bool(r["posted_at"])), ("Ulm, Germany", True))

    def test_arbeitnow_stops_at_old_jobs(self):
        calls = []

        def get(url):
            calls.append(url)
            at = NOW // 1000 - len(calls) * 10 * 86400
            return json.dumps({"data": [{"slug": f"s{len(calls)}", "title": "T", "company_name": "C", "url": "u", "created_at": at}], "links": {"next": "x"}})
        out = F.arbeitnow(F.make_feed("arbeitnow", ""), get, NOW)
        self.assertEqual((len(calls), [x["company"] for x in out]), (2, ["C"]))

    def test_slugs_cannot_change_the_address(self):
        for system, slug in [("personio", "evil.com/"), ("personio", "a.b"), ("greenhouse", "../x"), ("lever", "a?b"), ("ftp", "a"), ("ashby", "")]:
            with self.assertRaises(ValueError):
                F.make_feed(system, slug)


class Collect(unittest.TestCase):
    def setUp(self):
        self.db = store.connect(":memory:")
        store.add_feeds(self.db, [F.make_feed("greenhouse", "x"), F.make_feed("personio", "acme")])

    def test_run_keeps_status_and_closes_gone_jobs(self):
        get = lambda u: json.dumps(GH) if "greenhouse" in u else XML  # noqa: E731
        self.assertEqual(collect.run(self.db, get, NOW)["new"], 2)
        store.set_status(self.db, ["greenhouse:x:1"], "saved")
        r = collect.run(self.db, get, NOW + DAY)
        self.assertEqual((r["new"], r["jobs"]), (0, 2))
        gone = lambda u: '{"jobs": []}' if "greenhouse" in u else "<x/>"  # noqa: E731
        collect.run(self.db, gone, NOW + 2 * DAY)
        rows = {r["key"]: (r["status"], r["open"]) for r in self.db.execute("SELECT * FROM jobs")}
        self.assertEqual(rows, {"greenhouse:x:1": ("saved", 0), "personio:acme:7": ("new", 0)})
        self.assertEqual([x["key"] for x in store.list_jobs(self.db)], ["greenhouse:x:1"])

    def test_blocked_feed_pauses_alone(self):
        calls = []

        def get(u):
            calls.append(u)
            if "greenhouse" in u:
                raise collect.Blocked(429, 7200)
            return XML
        self.assertEqual(collect.run(self.db, get, NOW)["failed"], 1)
        f = dict(self.db.execute("SELECT * FROM feeds WHERE id='greenhouse:x'").fetchone())
        self.assertEqual((f["failures"], f["next_at"], f["last_error"]), (1, NOW + 7200_000, "HTTP 429"))
        collect.run(self.db, get, NOW + 60_000)
        self.assertEqual(len([c for c in calls if "greenhouse" in c]), 1)


class Api(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        db = store.connect()
        store.add_feeds(db, [F.make_feed("greenhouse", "x")])
        collect.run(db, lambda u: json.dumps(GH))
        db.close()
        cls.server = api.make_server("127.0.0.1", 0, "secret")
        threading.Thread(target=cls.server.serve_forever, daemon=True).start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()

    def call(self, method, path, body=None, token="secret"):
        req = urllib.request.Request(f"http://127.0.0.1:{self.server.server_port}{path}", method=method, headers={"Authorization": "Bearer " + token},
                                     data=json.dumps(body).encode() if body is not None else None)
        try:
            with urllib.request.urlopen(req, timeout=5) as r:
                return r.status, json.load(r)
        except urllib.error.HTTPError as e:
            return e.code, json.load(e)

    def test_token_needed(self):
        self.assertEqual(self.call("GET", "/jobs", token="wrong")[0], 401)
        self.assertEqual(self.call("POST", "/run", {}, token="")[0], 401)

    def test_jobs_and_status(self):
        jobs = self.call("GET", "/jobs")[1]["jobs"]
        self.assertEqual([x["title"] for x in jobs], ["Working Student Data Analytics"])
        self.assertEqual(self.call("POST", "/jobs/status", {"keys": [jobs[0]["key"]], "status": "hidden"})[1], {"changed": 1})
        self.assertEqual(self.call("GET", "/jobs")[1]["jobs"], [])
        self.assertEqual(len(self.call("GET", "/jobs?hidden=1")[1]["jobs"]), 1)
        self.call("POST", "/jobs/status", {"keys": [jobs[0]["key"]], "status": "new"})
        self.assertEqual(self.call("POST", "/jobs/status", {"keys": [], "status": "bogus"})[0], 400)
        self.assertEqual(self.call("GET", "/jobs?days=abc")[0], 400)
        self.assertFalse(self.call("GET", "/status")[1]["running"])

    def test_feeds(self):
        r = self.call("POST", "/feeds/add", {"feeds": [{"system": "personio", "slug": "acme", "company": "ACME"}, {"system": "personio", "slug": "a/b"}, 5]})[1]
        self.assertEqual(r, {"added": 1, "invalid": 2})
        self.assertEqual(self.call("POST", "/feeds/enable", {"id": "personio:acme", "enabled": False})[1], {"changed": 1})
        f = {x["id"]: x["enabled"] for x in self.call("GET", "/feeds")[1]["feeds"]}
        self.assertEqual(f, {"greenhouse:x": 1, "personio:acme": 0})

    def test_open_questions_are_kept_once(self):
        ask = {"id": 7, "host": "jobs.example.com", "questions": [{"question": "Which tram?", "kind": "text"}, {"question": " "}, 5]}
        self.call("POST", "/questions", ask)
        got = self.call("POST", "/questions", ask)[1]["questions"]
        self.assertEqual([(q["question"], q["application"]) for q in got], [("Which tram?", 7)])
        self.assertEqual(self.call("GET", "/questions")[1]["questions"], got)

    def test_learned_form_is_private(self):
        self.assertEqual(self.call("POST", "/learn", {"host": "../x", "items": []})[0], 400)
        self.assertEqual(self.call("POST", "/learn", {"host": "jobs.example.com", "items": [{"field": "input", "value": "Ada"}], "x": 1})[0], 200)
        (f,) = (store.DATA / "learned").glob("jobs.example.com-*.json")
        self.assertEqual((f.stat().st_mode & 0o777, sorted(json.loads(f.read_text()))), (0o600, ["host", "items", "lang", "path"]))

    def test_token_file_is_private(self):
        self.assertEqual(api.load_token(), api.load_token())
        self.assertEqual(Path(store.DATA / "token").stat().st_mode & 0o777, 0o600)


PROFILE = {
    "name": "Ada Test", "phone": "+49 1", "email": "a@example.de", "linkedin": "linkedin.com/in/x", "city": "Ulm", "place": {"de": "Ulm", "en": "Ulm, Germany"},
    "available": {k: {"de": f"frei {k}", "en": f"free {k}"} for k in ("werkstudent", "other")}, "study": {k: {"de": "S.", "en": "S."} for k in ("werkstudent", "other")},
    "closing": {"de": "Ende.", "en": "End."}, "languages": {"de": ["Sprachen", "Deutsch"], "en": ["Languages", "German"]},
    "education": {"de": [["BSc", "2024", "TH", "Ulm"]], "en": [["BSc", "2024", "TH", "Ulm"]]}, "job": {"de": ["Firma", "2024", "Praktikum", "Ulm"], "en": ["Co", "2024", "Intern", "Ulm"]},
    "projects": {"p": {"de": ["2026", "Eigenes"], "en": ["2026", "Own"]}}, "known": {"Python": r"\bpython\b", "SQL": r"\bsql\b"},
    "focus": {name: {"match": rx, **{lang: {"headline": name, "profile": "P", "skills": [["A", "Excel"], ["B", "Python, SQL"]], "projects": [["p", "Titel", "SQL", ["**x:** 5 %"]]],
                                             "work": ["w"], "opener": "O.", "letter": [["H.", "T."]]} for lang in ("de", "en")}} for name, rx in (("data", "daten|data"), ("ai", r"\bki\b"))}}


class PhoneApp(unittest.TestCase):
    def test_links(self):
        db = store.connect()
        store.add_feeds(db, [F.make_feed("greenhouse", "phone")])
        collect.run(db, lambda u: json.dumps(GH if "phone" in u else {"jobs": []}), NOW)
        key = "greenhouse:phone:1"
        store.queue_applications(db, [key])
        with db:
            db.execute("UPDATE applications SET lang='de', status='ready', made_at=1 WHERE job_key=?", (key,))
        a = next(x for x in api.applications(db, {}, {})["applications"] if x["job_key"] == key)
        folder = store.DATA / "applications" / str(a["id"])
        folder.mkdir(parents=True)
        (folder / "cv.pdf").write_bytes(b"%PDF")
        s = api.make_server("127.0.0.1", 0, api.load_token())
        threading.Thread(target=s.serve_forever, daemon=True).start()

        def code(path):
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{s.server_port}{path}") as r:
                    return r.status, r.read()
            except urllib.error.HTTPError as e:
                with e:
                    return e.code, b""
        self.assertEqual(code(a["cv_url"]), (200, b"%PDF"))
        self.assertEqual(code("/")[0], 200)
        parts = a["cv_url"].split("/")
        for n, bad in ((2, "999"), (3, "letter"), (4, "9999999999"), (5, "0" * 40)):
            self.assertEqual(code("/".join(parts[:n] + [bad] + parts[n + 1:]))[0], 403)
        old = "1000000000"
        self.assertEqual(code(f"/f/{a['id']}/cv/{old}/{api.sign(api.load_token(), a['id'], 'cv', old)}/x.pdf")[0], 403)
        self.assertEqual((code("/applications")[0], code("/f/1/../../token")[0]), (401, 401))
        self.assertEqual((parts[-1], a["letter_url"].split("/")[-1], a["by_hand"]), ("Resume.pdf", "Cover_Letter.pdf", False))
        s.shutdown(); s.server_close(); db.close()


class Answers(unittest.TestCase):
    def test_save_and_check(self):
        (store.DATA / "profile.json").write_text(json.dumps(PROFILE))
        answers._path().unlink(missing_ok=True)
        self.assertEqual((answers.load()["values"]["first_name"], answers.load()["values"]["linkedin"]), ("Ada", "https://linkedin.com/in/x"))
        self.assertIn("Nationality", answers.describe()["missing"])
        answers.save({"birth_date": "2000-02-01", "permit": "yes", "city": ""}, [{"question": "Why us? ", "answer": "Because"}, {"question": "", "answer": ""}])
        answers.save({"zip": "89073"}, answers.load()["extra"])
        me = answers.load()
        self.assertEqual([me["values"][k] for k in ("birth_date", "permit", "city", "zip", "first_name")], ["2000-02-01", "yes", "", "89073", "Ada"])
        self.assertEqual(answers.to_copy()["Why us?"], "Because")
        self.assertEqual(answers._path().stat().st_mode & 0o777, 0o600)
        for values, extra in (({"birth_date": "1.2.2000"}, []), ({"permit": "maybe"}, []), ({"other": "x"}, []), ({"city": 5}, []), (None, []), ({}, None), ({}, ["x"]), ({}, [{"question": "ab", "answer": "x"}])):
            with self.assertRaises(ValueError):
                answers.save(values, extra)
        self.assertEqual(answers.load(), me)
        answers._path().unlink()


class Ask(unittest.TestCase):
    KNOWN = "City: Ulm\nGerman: B2\nBuilt a chatbot with FastAPI and Qdrant."

    def test_only_what_the_facts_say(self):
        q = {"question": "Which level?", "kind": "select", "options": ["B1 / B2", "C1"], "max": 0}
        self.assertEqual(ask.checked(q, "b1 / b2", "German: B2", self.KNOWN), "B1 / B2")
        self.assertIsNone(ask.checked(q, "B2", "German: B2", self.KNOWN))  # no such option
        self.assertIsNone(ask.checked(q, "C1", "German: C1", self.KNOWN))  # no such fact
        self.assertIsNone(ask.checked(q, None, None, self.KNOWN))
        n = {"question": "How many?", "kind": "number", "options": [], "max": 0}
        self.assertIsNone(ask.checked(n, "about 3", "City: Ulm", self.KNOWN))
        self.assertIsNone(ask.checked({**n, "kind": "textarea", "max": 5}, "Too long", "City: Ulm", self.KNOWN))

    def test_private_matters_are_never_asked(self):
        for q in ("Do you have a disability?", "Your IBAN please", "I consent to the privacy policy", "Steuer-ID", "Welche Konfession haben Sie?"):
            self.assertTrue(ask.NEVER.search(q), q)
        for q in ("Do you have a work permit for the European Union?", "Have you written source code in Java?", "Which city do you live in?"):
            self.assertFalse(ask.NEVER.search(q), q)

    def test_asked_once_and_kept(self):
        calls = []

        def run(prompt):
            calls.append(prompt)
            return [{"n": 0, "answer": "Ulm", "fact": "City: Ulm", "general": True}, {"n": 1, "answer": "Seven", "fact": "seven cats", "general": True}]
        old = ask._run, ask.program, ask.facts
        ask._run, ask.program, ask.facts = run, lambda: "claude", lambda _id: self.KNOWN
        try:
            qs = [{"question": "Which town is home?", "kind": "text"}, {"question": "How many cats?", "kind": "text"}, {"question": "Your health insurance?", "kind": "text"}]
            self.assertEqual(ask.ask(0, "x.de", "en", qs), {"answers": [], "waiting": True})
            for _ in range(100):
                r = ask.ask(0, "x.de", "en", qs)
                if not r["waiting"]:
                    break
                time.sleep(.02)
            self.assertEqual(r, {"answers": [{"question": "Which town is home?", "answer": "Ulm"}], "waiting": False})
            self.assertEqual(ask.ask(7, "y.de", "en", qs[:1])["answers"][0]["answer"], "Ulm")  # general: also for another job
            self.assertEqual(len(calls), 1)
            self.assertNotIn("health", calls[0])
            ask.facts = lambda _id: "City: Bonn"  # you moved: the old answer no longer counts
            self.assertEqual(ask.ask(0, "x.de", "en", qs[:1])["answers"], [])
        finally:
            ask._run, ask.program, ask.facts = old


class Autopilot(unittest.TestCase):
    def setUp(self):
        self.db = store.connect(":memory:")
        with self.db:
            for n, (title, cat) in enumerate([("Werkstudent IT-Security", "security"), ("Werkstudent Java", "software"), ("Werkstudent Marketing AI", "ml"), ("Werkstudent Data", "data"), ("Werkstudent ML", "ml")], 1):
                self.db.execute("INSERT INTO jobs (key,title,category,posted_at,verdict,type,source) VALUES (?,?,?,?,'match','werkstudent','personio')", (str(n), title, cat, n))
                self.db.execute("INSERT INTO applications (id,job_key,status,lang) VALUES (?,?,'approved','de')", (n, str(n)))

    def test_order_and_limits(self):
        order = []
        while (n := A.next_app(self.db)):
            order.append(n)
            A.put_aside(self.db, n, "Needs your answer: x")
        self.assertEqual(order, [5, 4, 2, 1, 3])
        A.retry_after_answers(self.db)
        self.assertEqual(A.next_app(self.db), 5)
        A.put_aside(self.db, 5, "captcha", again=True)
        self.assertEqual((A.next_app(self.db), A.next_app(self.db, time.time() + 7 * 3600)), (4, 5))
        store.set_meta(self.db, "autopilot", {**A.state(self.db), "sent": A.PER_DAY})
        self.assertIsNone(A.next_app(self.db))
        rows = [dict(r) for r in self.db.execute("SELECT * FROM jobs ORDER BY key")]
        self.assertEqual([A.accepts(r) for r in rows], [True, True, False, True, True])

    def test_only_company_career_pages(self):
        with self.db:
            self.db.execute("UPDATE jobs SET source='arbeitnow' WHERE key='4'")
            self.db.execute("UPDATE jobs SET source='smartrecruiters' WHERE key='5'")
            self.db.execute("DELETE FROM applications WHERE id=4")
        self.assertFalse(A.accepts(dict(self.db.execute("SELECT * FROM jobs WHERE key='4'").fetchone())))
        self.assertEqual(D.auto_queue(self.db, 10), 0)
        with unittest.mock.patch("builtins.print"):
            A.hand_over(self.db)
        self.assertEqual((list(A.state(self.db)["aside"]), A.next_app(self.db)), (["5"], 2))

    def test_same_job_from_two_sources(self):
        self.assertEqual(store.same_job("Werkstudent Data (m/w/d)", "Celonis GmbH"), store.same_job("Werkstudent  Data", "celonis"))
        self.assertNotEqual(store.same_job("Werkstudent Data", "A"), store.same_job("Werkstudent ML", "A"))
        with self.db:
            self.db.execute("UPDATE jobs SET title='Werkstudent ML (m/w/d)' WHERE key='4'")
            self.db.execute("UPDATE applications SET status='sent' WHERE id=5")
            self.db.execute("INSERT INTO jobs (key,title,verdict,type,posted_at,status) VALUES ('9','Werkstudent Java','match','werkstudent',9,'new')")
        self.assertEqual(A.next_app(self.db), 2)
        self.assertEqual(D.auto_queue(self.db, 10), 0)

    def run_form(self, steps):
        """steps: seconds -> changes of the form. Returns the note and how long it ran."""
        class Form:
            state, error, turn, sent, seen, used, need, open_questions, send_pressed = "ready", "", "wait", False, 0, 0, [], ["Why us?"], False
            taps, said = 0, ""
        v, t = Form(), [1000.0]

        def sleep(s):
            t[0] += s
            for at, change in steps.items():
                if t[0] - 1000 >= at:
                    v.__dict__.update(change)
        with unittest.mock.patch.object(A.live, "_live", v), unittest.mock.patch.object(A.live, "stop", lambda only=None: None), unittest.mock.patch("builtins.print"):
            A.work_on(self.db, 5, lambda *_: v, sleep, lambda: t[0])
        return self.db.execute("SELECT note FROM applications WHERE id=5").fetchone()[0], t[0] - 1000

    def test_captcha_goes_to_by_hand(self):
        self.assertEqual(self.run_form({5: {"turn": "captcha"}, 7: {"turn": "wait"}, 9: {"sent": True}})[0], "")  # passed by itself
        self.assertEqual(A.state(self.db)["sent"], 1)
        note, seconds = self.run_form({5: {"turn": "captcha"}})
        self.assertEqual((note, seconds < 15), (A.CAPTCHA, True))
        self.assertIn("in time", self.run_form({5: {"turn": "google"}})[0])
        note, seconds = self.run_form({5: {"turn": "answers"}})
        self.assertEqual((note, seconds < 60), ("Needs your answer: Why us?", True))
        self.assertIn("Check your email", self.run_form({5: {"turn": "look", "send_pressed": True}})[0])
        self.assertIsNot(A.next_app(self.db), 5)


class Documents(unittest.TestCase):
    def ad(self, title, text, **k):
        return {"title": title, "description": text, "company": "A & B_GmbH", "location": "50667 Köln, Deutschland", "type": "werkstudent", "source": "arbeitnow", **k}

    def test_choices(self):
        ad = self.ad("Werkstudent KI (m/w/d)", "Wir suchen dich für das Team mit Python und SQL und Daten")
        self.assertEqual((D.language(ad), D.choose_focus(PROFILE, ad), D.shared_tools(PROFILE, ad)), ("de", "ai", ["Python", "SQL"]))
        self.assertEqual(D.language(self.ad("Working Student Data", "You will work with the team and our data")), "en")
        self.assertEqual(D.clean_title("Werkstudent IT (w/m/div.) – Data"), "Werkstudent IT – Data")
        self.assertEqual([D.clean_title(t) for t in ("Working Student (m/f/d)", "Werkstudent:in X (m/w/x)", "Praktikum (AI, Content)")], ["Working Student", "Werkstudent:in X", "Praktikum (AI, Content)"])
        self.assertEqual([D.company({"company": c, "source": "lever"}) for c in ("BoschGroup", "sixt", "acemate.ai", "SAP SE")], ["Bosch", "Sixt", "acemate.ai", "SAP SE"])
        self.assertEqual(D.company({"company": "twomynds", "source": "arbeitnow"}), "twomynds")
        self.assertEqual(D.order_skills([["Weitere", "SQL, Git"], ["A", "x"], ["B", "SQL"]], ["SQL", "Git"]), [["B", "SQL"], ["A", "x"], ["Weitere", "SQL, Git"]])
        self.assertEqual([D.city(x) for x in ("50667 Köln, NRW", "Berlin Office", "", "Lohr am Main, de")], ["Köln", "Berlin", "", "Lohr am Main"])

    def test_texts_written_for_one_ad(self):
        with tempfile.TemporaryDirectory() as d:
            self.assertIsNone(D.tailored(PROFILE, Path(d)))
            Path(d, "tailored.json").write_text(json.dumps({"lang": "de", "focus": "data", "text": {"headline": "Nur für diese Anzeige"}}))
            mine, lang, focus = D.tailored(PROFILE, Path(d))
        ad = self.ad("Werkstudent Daten", "Python")
        self.assertIn("Nur für diese Anzeige", D.cv_tex(mine, ad, lang, focus))
        self.assertNotIn("Nur für diese Anzeige", D.cv_tex(PROFILE, ad, "de", "data"))

    def test_job_text_cannot_run_latex(self):
        out = D.letter_tex(PROFILE, self.ad(r"Data \input{/etc/passwd} $x$ 🚀 50 %", ""), "de", "data")
        self.assertNotIn(r"\input", out)
        self.assertIn(r"\textbackslash{}input\{/etc/passwd\} \$x\$", out)
        self.assertIn(r"A \& B\_GmbH", out)
        self.assertNotIn("🚀", out)

    def test_only_true_tools_and_right_availability(self):
        ad = self.ad("Werkstudent Daten", "Python, SQL, Kafka")
        letter = D.letter_tex(PROFILE, ad, "de", "data")
        self.assertIn("Python und SQL", letter)
        self.assertNotIn("Kafka", letter)
        cv = D.cv_tex(PROFILE, ad, "de", "data")
        self.assertLess(cv.index(r"\textbf{B:} Python"), cv.index(r"\textbf{A:} Excel"))
        for bad in (r"\fa", "tabular", "includegraphics"):  # application software must be able to read it
            self.assertNotIn(bad, cv)
        self.assertEqual(D.clean_title("Praktikant*in Data (m/w/d) (all genders)"), "Praktikant/in Data")
        self.assertEqual(D.dates("Nov. 2026 – heute"), "11/2026 – heute")
        self.assertEqual(D.dates("April 2024 – März 2025"), "04/2024 – 03/2025")
        self.assertIn("frei werkstudent", cv)
        self.assertIn("frei other", D.cv_tex(PROFILE, {**ad, "type": "internship"}, "de", "data"))

    def test_queue_and_decisions(self):
        db = store.connect(":memory:")
        store.add_feeds(db, [F.make_feed("greenhouse", "x")])
        collect.run(db, lambda u: json.dumps(GH), NOW)
        self.assertEqual((D.auto_queue(db, NOW), D.auto_queue(db, NOW)), (1, 0))
        app = store.list_applications(db)[0]
        self.assertEqual(store.decide_application(db, app["id"], "sent"), 0)  # not written, not approved
        (store.DATA / "profile.json").write_text(json.dumps(PROFILE))
        self.assertEqual(D.work(db, lambda *a: ("en", "data", "")), 1)
        self.assertEqual(store.decide_application(db, app["id"], "sent"), 0)  # must be approved first
        self.assertEqual((store.decide_application(db, app["id"], "approved"), store.queue_applications(db, [app["job_key"]])), (1, 0))
        self.assertEqual(store.decide_application(db, app["id"], "sent"), 1)
        self.assertEqual(store.list_jobs(db)[0]["status"], "applied")
        self.assertEqual(store.decide_application(db, app["id"], "unsent"), 1)  # marked by mistake
        self.assertEqual((store.list_applications(db)[0]["status"], store.list_jobs(db)[0]["status"]), ("approved", "seen"))
        self.assertEqual(store.decide_application(db, app["id"], "unsent"), 0)
        self.assertEqual(store.decide_application(db, app["id"], "sent"), 1)
        self.assertEqual(store.decide_application(db, app["id"], "skipped"), 0)

    def test_failure_is_kept(self):
        db = store.connect(":memory:")
        store.add_feeds(db, [F.make_feed("greenhouse", "x")])
        collect.run(db, lambda u: json.dumps(GH), NOW)
        D.auto_queue(db, NOW)
        (store.DATA / "profile.json").write_text(json.dumps(PROFILE))
        self.assertEqual(D.work(db, lambda *a: 1 / 0), 0)
        a = store.list_applications(db)[0]
        self.assertEqual((a["status"], a["note"].split(":")[0]), ("failed", "ZeroDivisionError"))


if __name__ == "__main__":
    unittest.main()
