"""The real job server with a few made-up jobs, for the browser test. Prints its address."""
import json
import os
import sys
import tempfile
from datetime import datetime, timedelta, timezone
from pathlib import Path

os.environ["JOBPILOT_DATA"] = tempfile.mkdtemp(prefix="jobpilot-e2e-")
Path(os.environ["JOBPILOT_DATA"], "token").write_text(sys.argv[1])
Path(os.environ["JOBPILOT_DATA"], "profile.json").write_text('{"name": "Ada Test", "email": "ada@example.de", "phone": "+49 1", "city": "Ulm", "known": {"Python": "python", "Linux": "linux", "Git": "\\\\bgit\\\\b"}, "history": {"en": {"experience": {"title": "Data Analyst Intern", "company": "Example Ltd", "location": "Rajkot, India", "country": "India", "description": "Cleaned data.", "from": "2024-04", "to": "2024-09"}, "education": {"institution": "Ulm University", "major": "AI", "degree": "B.Sc.", "from": "2024-10", "to": "2028-02", "current": true}}}}')
fake = Path(os.environ["JOBPILOT_DATA"], "claude")  # stands in for the claude program: knows one answer, invents another, leaves the rest open
fake.write_text("""#!/usr/bin/env python3
import json, sys
q = json.loads(sys.stdin.read().rsplit("QUESTIONS", 1)[1].split("\\n", 1)[1])
def a(x):
    if "weekend" in x["question"]: return [x["options"][-1], "City: Ulm"]
    if "nearest" in x["question"]: return ["Ulm", "City: Ulm"]
    if "kayak" in x["question"]: return ["No" if x.get("options") == ["Yes", "No"] else None, "City: Ulm"]
    if "marathons" in x["question"]: return ["12", "ran twelve marathons"]
    return [None, None]
print(json.dumps({"is_error": False, "structured_output": {"answers": [{"n": x["n"], "answer": a(x)[0], "fact": a(x)[1], "general": True} for x in q]}}))
""")
fake.chmod(0o700)
os.environ["JOBPILOT_CLAUDE"] = str(fake)
sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "server"))
import api, collect, feeds, store  # noqa: E401, E402


def ad(n, title, days):
    posted = datetime.now(timezone.utc) - timedelta(days=days)
    return {"id": n, "title": title, "location": {"name": "Berlin"}, "absolute_url": f"https://jobs.example.de/{n}/apply", "content": "", "first_published": posted.isoformat()}


db = store.connect()
store.add_feeds(db, [feeds.make_feed("greenhouse", "example", "Example GmbH")])
jobs = [ad(1, "Werkstudent Data Analytics", 1), ad(2, "Praktikum Machine Learning", 1), ad(3, "Werkstudent Steuern", 1), ad(4, "Senior Data Engineer", 1), ad(5, "Werkstudent Python Old Ad", 6)]
collect.run(db, lambda url: json.dumps({"jobs": jobs}))
store.queue_applications(db, [j["key"] for j in store.list_jobs(db) if j["title"] == "Werkstudent Data Analytics"])
with db:
    db.execute("UPDATE applications SET status='ready', lang='de', focus='data', made_at=1")
folder = store.DATA / "applications" / "1"
folder.mkdir(parents=True)
(folder / "cv.pdf").write_bytes(b"%PDF-1.4 test")
(folder / "letter.pdf").write_bytes(b"%PDF-1.4 letter")
(folder / "tailored.json").write_text('{"answers": [{"question": "Why do you want to join us?", "answer": "Because of Example."}]}')
db.close()
server = api.make_server("127.0.0.1", 0, sys.argv[1])
print(f"http://127.0.0.1:{server.server_port}", flush=True)
server.serve_forever()
