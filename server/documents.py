"""Writes a LaTeX CV and cover letter for each chosen job and compiles both to PDF.

All facts and sentences come from profile.json (your private file in ~/jobpilot-data): this program selects and
orders them for the job, it never invents any. The job ad only decides which focus, language and tools are used.
Run: documents.py   -> queues new good matches, then writes everything that is queued.
"""
import fcntl
import json
import os
import re
import subprocess
import sys
import unicodedata
from datetime import date
from pathlib import Path

import autopilot
import store

HERE = Path(__file__).parent
FILES = {"cv": "cv.pdf", "letter": "letter.pdf"}
AUTO_DAYS, AUTO_LIMIT = 14, 15

WORDS = {
    "de": {"profile": "Profil", "skills": "Kenntnisse", "projects": "Projekte", "work": "Berufserfahrung", "education": "Ausbildung",
           "goal": "Zielposition: ", "more": "Weitere Tools", "to": " auf ",
           "subject": "Bewerbung: ", "hello": "Sehr geehrte Damen und Herren,", "bye": "Mit freundlichen Grüßen", "and": " und ",
           "why": "Deshalb bewerbe ich mich auf diese Stelle bei {company}.",
           "tools": "Aus Ihrer Ausschreibung habe ich bereits mit {tools} gearbeitet.",
           "months": "Januar Februar März April Mai Juni Juli August September Oktober November Dezember".split()},
    "en": {"profile": "Profile", "skills": "Skills", "projects": "Projects", "work": "Work experience", "education": "Education",
           "goal": "Target position: ", "more": "More tools", "to": " to ",
           "subject": "Application: ", "hello": "Dear Hiring Team,", "bye": "Kind regards,", "and": " and ",
           "why": "That is why I am applying for this position at {company}.",
           "tools": "Of the tools in your ad, I have already worked with {tools}.",
           "months": "January February March April May June July August September October November December".split()},
}

SPECIAL = {"\\": r"\textbackslash{}", "{": r"\{", "}": r"\}", "$": r"\$", "&": r"\&", "#": r"\#", "%": r"\%", "_": r"\_",
           "~": r"\textasciitilde{}", "^": r"\textasciicircum{}", "→": r"$\rightarrow$", "€": r"\texteuro{}", "\u00a0": "~", "\u202f": r"\,"}


def tex(text):
    """Plain text -> LaTeX. **bold** is the only markup. Signs the font lacks (emoji) are dropped."""
    text = "".join(c for c in unicodedata.normalize("NFC", str(text)) if c in SPECIAL or c in "–—‘’“”„•…" or (ord(c) < 0x250 and c.isprintable()))
    text = "".join(SPECIAL.get(c, c) for c in text)
    text = re.sub(r"(\d) \\%", r"\1\\,\\%", text)
    return re.sub(r"\*\*(.+?)\*\*", r"\\textbf{\1}", text)


# ---------- choosing ----------

GERMAN = re.compile(r"\b(und|der|die|das|wir|dich|du|sie|mit|für|bei|eine[rnms]?|zu|ist|von|auf)\b", re.I)
ENGLISH = re.compile(r"\b(and|the|we|you|your|with|for|our|are|to|is|of|on|will)\b", re.I)


def language(job):
    text = f"{job['title']} {job['description'] or ''}"
    de, en = len(GERMAN.findall(text)), len(ENGLISH.findall(text))
    return "de" if de >= en else "en"


def choose_focus(profile, job):
    """The focus whose words appear most; a word in the title counts like eight in the text."""
    def points(f):
        rx = re.compile(f["match"], re.I)
        return 8 * len(rx.findall(job["title"])) + min(12, len({m.group(0).lower() for m in rx.finditer(job["description"] or "")}))
    return max(profile["focus"], key=lambda name: points(profile["focus"][name]))


def shared_tools(profile, job):
    """Tools the ad names and you really know, in the order of your profile."""
    text = f"{job['title']} {job['description'] or ''}"
    return [name for name, rx in profile["known"].items() if re.search(rx, text, re.I)]


def order_skills(skills, tools):
    """Skill rows with the most tools from the ad first (otherwise unchanged). "Also" stays last."""
    return sorted(skills, key=lambda row: (row[0] in ("Weitere", "Also"), -sum(t.lower() in row[1].lower() or t.lower() in row[0].lower() for t in tools)))


def clean_title(title):
    title = re.sub(r"\s*[(\[][^()\[\]]{0,12}\b[mwfdx]\s*[/|,*][^()\[\]]{0,12}[)\]]", "", title, flags=re.I)
    title = re.sub(r"\s*\((all genders|alle geschlechter)\)", "", title, flags=re.I)
    title = re.sub(r"(?<=[a-zäöüß])\*(?=in)", "/", title)  # "Praktikant*in": the star looks like a mistake
    return re.sub(r"\s+", " ", title).strip(" -–|")


def company(job):
    """Company feeds give only a short name such as "BoschGroup" or "sixt"; Arbeitnow gives the real one."""
    if job["source"] == "arbeitnow":
        return job["company"]
    name = re.sub(r"(?<=[a-z])Group$", "", job["company"])
    return name.capitalize() if name.islower() and "." not in name else name


def city(location):
    first = re.split(r"[,;|/]", location or "")[0]
    return re.sub(r"^\d{5}\s*|\s+office$", "", first.strip(), flags=re.I)


# ---------- LaTeX ----------

# Classic black and white layout: section names in the left margin, dates on the right, one font, regular and bold only.
# Still plain text for application software (ATS): no icons, tables or text boxes, no hyphenated words, usual headings.
# A photo is only used with "cv_photo": true in profile.json.
HEAD = r"""\documentclass[%(size)s,a4paper]{article}
\usepackage[%(babel)s]{babel}
\usepackage[a4paper,%(margins)s]{geometry}
\usepackage{fontspec,graphicx,enumitem}
\setmainfont{texgyretermes}[Extension=.otf,UprightFont=*-regular,BoldFont=*-bold,ItalicFont=*-italic,BoldItalicFont=*-bolditalic,Ligatures=NoCommon]
\usepackage[hidelinks,pdftitle={%(title)s},pdfauthor={%(name)s}]{hyperref}
\newlength{\side}\setlength{\side}{%(side)s}
\pagestyle{empty}\setlength{\parindent}{0pt}\raggedright\hyphenpenalty=10000\exhyphenpenalty=10000
\newcommand{\full}[1]{\hspace*{-\side}\makebox[\dimexpr\linewidth+\side][c]{#1}\par}
\newcommand{\head}[1]{\par\vspace{1pt}\hspace*{-\side}\rule{\dimexpr\linewidth+\side}{0.8pt}\par\vspace{4pt}\leavevmode\llap{\makebox[\side][l]{\fontsize{9.8}{12}\selectfont\textbf{#1}}}\ignorespaces}
\newenvironment{points}{\begin{itemize}[leftmargin=13pt,labelsep=6pt,itemsep=1pt,topsep=1pt,parsep=0pt]}{\end{itemize}\vspace{4pt}}
\begin{document}
%(photo)s\full{\LARGE\textbf{%(name)s}}\vspace{4pt}
\full{\href{mailto:%(email)s}{%(email)s} · %(phone)s · %(place)s}\vspace{1pt}
\full{%(links)s}\vspace{5pt}
"""
PHOTO = r"\hfill\smash{\raisebox{-2.2cm}{\includegraphics[width=2.4cm]{photo.png}}}\par\vspace{-\baselineskip}"
MONTHS = {m: i % 12 + 1 for i, m in enumerate("jan feb mar apr may jun jul aug sep oct nov dec jan feb mär apr mai jun jul aug sep okt nov dez".split())}


def header(p, lang, title, size, margins, photo, side="0pt"):
    return HEAD % {"size": size, "margins": margins, "babel": "ngerman" if lang == "de" else "british", "title": tex(title), "name": tex(p["name"]), "side": side,
                   "place": tex(p["place"][lang]), "phone": tex(p["phone"]), "email": tex(p["email"]), "links": " · ".join(f"\\href{{https://{tex(x)}}}{{{tex(x)}}}" for x in [p["linkedin"], *p.get("links", [])]), "photo": PHOTO if photo else ""}


def dates(text):
    """"Nov. 2026 – heute" -> "11/2026 – heute": the form every parser knows."""
    return re.sub(r"\b([A-Za-zä]{3})[a-zäöü]*\.? (\d{4})", lambda m: f"{MONTHS[m[1].lower()]:02d}/{m[2]}" if m[1].lower() in MONTHS else m[0], text)


def entry(name, place, when, below):
    """Name and place with the date on the right, then one full line: software then keeps the date with its entry."""
    return f"\\textbf{{{tex(name)}}}{tex(', ' + place) if place else ''}\\hfill {tex(dates(when))}\\par\n{tex(below)}\\par\n"


def points(items):
    return "\\begin{points}\n" + "".join(f"\\item {tex(i)}\n" for i in items) + "\\end{points}\n"


def kind(job):
    return "werkstudent" if job["type"] == "werkstudent" else "other"


def cv_tex(p, job, lang, focus, photo=False, size="10.5"):
    f, w, tools = p["focus"][focus][lang], WORDS[lang], shared_tools(p, job)
    rows = order_skills(f["skills"], tools)
    plain = lambda s: re.sub(r"(?<=\d) → (?=\d)", w["to"], s).replace(" → ", ", ")  # noqa: E731 - some parsers drop arrows
    title = lambda name: f"\\head{{{tex(w[name].upper())}}}"  # noqa: E731
    study = [entry(school, "" if place.split(",")[0] in school else place, when, degree) for degree, when, school, place in p["education"][lang]]
    firm, when, role, place = p["job"][lang]
    body = [title("education"), "\\vspace{8pt}".join(study), "\\vspace{4pt}", title("work"), entry(firm, place, when, role), points(plain(i) for i in f["work"]), title("projects")]
    for key, name, used, items in f["projects"]:
        when, what = p["projects"][key][lang]
        body.append(entry(name, "", when, f"{what}: {used}") + points(plain(i) for i in items))
    # Tools the ad names and you know, but which the chosen texts do not mention
    said = " ".join([f["headline"], f["profile"], "".join(body)] + [f"{a} {b}" for a, b in rows])
    missing = [t for t in tools if t.lower() not in said.lower() and not re.search(p["known"][t], said, re.I)]
    rows = rows + ([[w["more"], ", ".join(missing)]] if missing else []) + [p["languages"][lang]]
    return "".join([header(p, lang, f"{p['name']} – CV – {clean_title(job['title'])}", "10pt", "left=5.8cm,right=1.6cm,top=1.2cm,bottom=1.1cm", photo, "4.2cm"), f"\\fontsize{{{size}}}{{{float(size) * 1.2:.1f}}}\\selectfont\n",
                    title("profile"), f"\\textbf{{{tex(f['headline'])}}}\\par\n{tex(f['profile'])} {tex(p['available'][kind(job)][lang])} {tex(w['goal'] + clean_title(job['title']))}.\\par\\vspace{{4pt}}\n", *body,
                    title("skills"), "".join(f"\\textbf{{{tex(a)}:}} {tex(b)}\\par\\vspace{{1pt}}\n" for a, b in rows), "\\end{document}\n"])


def letter_tex(p, job, lang, focus, photo=False, today=None):
    f, w, today = p["focus"][focus][lang], WORDS[lang], today or date.today()
    title, tools = clean_title(job["title"]), shared_tools(p, job)[:5]
    if lang == "en":
        tools = [t.replace("REST-APIs", "REST APIs") for t in tools]
    month = w["months"][today.month - 1]
    day = f"{today.day}. {month} {today.year}" if lang == "de" else f"{today.day} {month} {today.year}"
    intro = " ".join([f["opener"], w["why"].format(company=company(job)), p["study"][kind(job)][lang]])
    paragraphs = [tex(intro)] + [f"\\textbf{{{tex(a)}}} {tex(b)}" for a, b in f["letter"]]
    if len(tools) > 1:
        paragraphs[-1] += " " + tex(w["tools"].format(tools=", ".join(tools[:-1]) + w["and"] + tools[-1]))
    paragraphs.append(tex(p["closing"][lang]))
    to = [tex(x) for x in (company(job), city(p.get("letter_place") or job["location"])) if x]
    return "".join([header(p, lang, f"{p['name']} – {w['subject']}{title}", "11pt", "left=2.4cm,right=2.4cm,top=1.6cm,bottom=1.6cm", photo),
                    "\\rule{\\linewidth}{0.8pt}\\par\\vspace{12pt}\n",
                    f"\\begin{{minipage}}[t]{{0.6\\linewidth}}\\raggedright {(chr(92)*2).join(to)}\\end{{minipage}}\\hfill {tex(p['city'])}, {day}\\par\\vspace{{18pt}}\n",
                    f"{{\\bfseries\\raggedright {tex(w['subject'] + title)}\\par}}\\vspace{{8pt}}\n{tex(w['hello'])}\\par\\vspace{{7pt}}\n",
                    "\\par\\vspace{7pt}\n".join(paragraphs), f"\\par\\vspace{{9pt}}\n{tex(w['bye'])}\\par\\vspace{{14pt}}\n",
                    f"{{\\bfseries {tex(p['name'])}}}\n\\end{{document}}\n"])


def compile_pdf(folder, name, source, tectonic=None):
    """-> list of problems. The PDF is only accepted when it is exactly one page."""
    (folder / f"{name}.tex").write_text(source, encoding="utf-8")
    exe = tectonic or os.environ.get("TECTONIC") or str(HERE / "bin" / "tectonic")
    r = subprocess.run([exe, "-X", "compile", "--untrusted", "--keep-logs", f"{name}.tex"], cwd=folder, capture_output=True, text=True, timeout=300)
    log = (folder / f"{name}.log").read_text(errors="replace") if (folder / f"{name}.log").exists() else ""
    if r.returncode:
        raise RuntimeError(f"{name}: LaTeX failed: " + " ".join(r.stderr.split())[-300:])
    m = re.search(r"\((\d+) pages?", log)
    problems = [] if m and m.group(1) == "1" else [f"{name} is {m.group(1) if m else 'an unknown number of'} pages, not 1"]
    wide = [float(x) for x in re.findall(r"Overfull \\hbox \(([\d.]+)pt", log)]
    if wide and max(wide) > 3:
        problems.append(f"{name}: a line is too wide")
    return problems


# ---------- queue ----------

def auto_queue(db, now=None):
    """Good, recent working-student jobs from company career pages and everything you saved. -> number added"""
    now = now or store.now_ms()
    rows = db.execute("""SELECT key, title, company FROM jobs WHERE open=1 AND key NOT IN (SELECT job_key FROM applications) AND
        (status='saved' OR (status IN ('new','seen') AND verdict='match' AND type='werkstudent' AND source NOT IN (SELECT value FROM json_each(?)) AND posted_at>=?))
        ORDER BY status='saved' DESC, CASE category WHEN 'ml' THEN 0 WHEN 'data' THEN 0 WHEN 'software' THEN 1 ELSE 2 END, score DESC, posted_at DESC""", (json.dumps(sorted(autopilot.PORTALS)), now - AUTO_DAYS * 86400_000)).fetchall()
    have = {store.same_job(a["title"], a["company"]) for a in store.list_applications(db)}
    keys = []
    for r in rows:  # the same ad often comes from two sources
        same = store.same_job(r["title"], r["company"])
        if same not in have:
            have.add(same)
            keys.append(r["key"])
    return store.queue_applications(db, keys[:AUTO_LIMIT])


def tailored(profile, folder):
    """tailored.json in the application's folder: texts written for this one ad, in place of those of a focus.
    {"lang": "de", "focus": "ai", "text": {headline, profile, skills, projects, work, opener, letter}} -> profile, lang, focus | None"""
    path = folder / "tailored.json"
    if not path.is_file():
        return None
    own = json.loads(path.read_text(encoding="utf-8"))
    lang, focus = own["lang"], own["focus"]
    text = {**profile["focus"][focus][lang], **own["text"]}
    return {**profile, "letter_place": own.get("place", ""), "focus": {**profile["focus"], focus: {**profile["focus"][focus], lang: text}}}, lang, focus


def message(app_id):
    """The short text for a "message to the hiring team" field, when one was written for this ad."""
    path = store.DATA / "applications" / str(app_id) / "tailored.json"
    return json.loads(path.read_text(encoding="utf-8")).get("message", "") if path.is_file() else ""


def own_answers(app_id):
    """Answers written for this company's own questions: [{question, answer}]."""
    path = store.DATA / "applications" / str(app_id) / "tailored.json"
    return json.loads(path.read_text(encoding="utf-8")).get("answers", []) if path.is_file() else []


def why(app_id):
    """The letter written for this ad as paragraphs, for "Why do you want to work here?"."""
    path = store.DATA / "applications" / str(app_id) / "tailored.json"
    text = json.loads(path.read_text(encoding="utf-8")).get("text", {}) if path.is_file() else {}
    parts = [text.get("opener", ""), *(p[1] for p in text.get("letter", []))]
    return [p[0].upper() + p[1:] for p in parts if p] if text.get("opener") else []


def make(db, app, profile, root):
    job = dict(db.execute("SELECT * FROM jobs WHERE key=?", (app["job_key"],)).fetchone())
    lang, focus = language(job), choose_focus(profile, job)
    folder = root / str(app["id"])
    root.mkdir(mode=0o700, exist_ok=True)
    folder.mkdir(mode=0o700, exist_ok=True)
    profile, lang, focus = tailored(profile, folder) or (profile, lang, focus)
    photo = (store.DATA / profile["photo"]) if profile.get("cv_photo") and profile.get("photo") else None
    has_photo = bool(photo and photo.is_file())
    if has_photo:
        (folder / "photo.png").write_bytes(photo.read_bytes())
    problems = compile_pdf(folder, "cv", cv_tex(profile, job, lang, focus, has_photo))
    if problems:  # a longer text gets slightly smaller letters
        problems = compile_pdf(folder, "cv", cv_tex(profile, job, lang, focus, has_photo, "10"))
    problems += compile_pdf(folder, "letter", letter_tex(profile, job, lang, focus, has_photo))
    return lang, focus, "; ".join(problems)


def work(db, make=make):
    path = store.DATA / "profile.json"
    if not path.exists():
        print("no profile.json: CVs are not written")
        return 0
    profile, done = json.loads(path.read_text(encoding="utf-8")), 0
    while True:
        app = db.execute("SELECT * FROM applications WHERE status='queued' ORDER BY id LIMIT 1").fetchone()
        if not app:
            return done
        try:
            lang, focus, note = make(db, app, profile, store.DATA / "applications")
            job = db.execute("SELECT * FROM jobs WHERE key=?", (app["job_key"],)).fetchone()
            values = ("failed" if note else "approved" if autopilot.is_on() and autopilot.accepts(job) else "ready", lang, focus, note)
        except Exception as e:
            values = ("failed", "", "", f"{type(e).__name__}: {e}"[:400])
            print("FAILED application", app["id"], values[3], file=sys.stderr)
        with db:
            db.execute("UPDATE applications SET status=?, lang=?, focus=?, note=?, made_at=? WHERE id=?", (*values, store.now_ms(), app["id"]))
        done += values[0] in ("ready", "approved")


def main():
    db = store.connect()
    if "--queued" not in sys.argv:
        print(auto_queue(db), "new applications queued")
    with open(store.DATA / "documents.lock", "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)  # a second run waits, then finds what is left
        print(work(db), "applications written")
    return 0


if __name__ == "__main__":
    sys.exit(main())
