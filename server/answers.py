"""Your details for application forms: one list of fields, saved in answers.json next to the database."""
import json
import os
import re

import store

YES_NO = ("yes", "no")
LEVELS = ("A1", "A2", "B1", "B2", "C1", "C2", "fluent", "native")
PERMITS = ("I do not need one", "I have a visa or residence permit", "I do not have one yet")
# Chosen from the questions on 28 real application forms (December 2026).
# key, label, kind (text | textarea | date | month | number | a tuple of choices), group, hint
FIELDS = [
    ("salutation", "Salutation", ("Mr", "Ms", "none"), "About you", ""),
    ("first_name", "First name", "text", "About you", ""),
    ("last_name", "Last name", "text", "About you", ""),
    ("birth_date", "Date of birth", "date", "About you", ""),
    ("birth_place", "Place of birth", "text", "About you", ""),
    ("birth_country", "Country of birth", "text", "About you", ""),
    ("nationality", "Nationality", "text", "About you", ""),
    ("gender", "Gender", ("male", "female", "non-binary", "prefer not to say"), "About you", "Some forms ask for it"),
    ("driving", "Driving licence class B?", YES_NO, "About you", ""),
    ("email", "Email", "text", "Contact", ""),
    ("phone", "Phone", "text", "Contact", "With country code, e.g. +49"),
    ("street", "Street and number", "text", "Contact", ""),
    ("zip", "Postcode", "text", "Contact", ""),
    ("city", "City", "text", "Contact", ""),
    ("country", "Country", "text", "Contact", ""),
    ("linkedin", "LinkedIn", "text", "Contact", ""),
    ("github", "GitHub", "text", "Contact", ""),
    ("website", "Website or portfolio", "text", "Contact", ""),
    ("permit", "Allowed to work in Germany?", YES_NO, "Work", ""),
    ("sponsorship", "Do you need visa sponsorship from the employer?", YES_NO, "Work", ""),
    ("permit_kind", "Which applies to you?", PERMITS, "Work", "Permission to work in Germany"),
    ("permit_note", "Kind of work or residence permit", "text", "Work", "Used when a form asks for it in words"),
    ("permit_until", "Permit valid until", "date", "Work", ""),
    ("salary_hour", "Pay you ask for, € per hour", "number", "Work", ""),
    ("salary_month", "Pay you ask for, € gross per month", "number", "Work", "For internships and full-time jobs"),
    ("salary_year", "Pay you ask for, € gross per year", "number", "Work", "Some forms only accept a yearly amount"),
    ("start", "Earliest start", "date", "Work", "Empty means immediately"),
    ("hours", "Hours per week", "number", "Work", ""),
    ("notice", "Notice period", "text", "Work", "For example: none"),
    ("duration", "How long do you want to work there?", "text", "Work", "For example: until the end of my studies"),
    ("office", "Can you be in the company's office 2–3 days a week?", YES_NO, "Work", "Depends on the city: check it on every form"),
    ("relocate", "Would you move for a job?", YES_NO, "Work", ""),
    ("background", "Agree to a background check?", YES_NO, "Work", ""),
    ("worked_before", "Have you worked for one of these companies before?", YES_NO, "Work", ""),
    ("referred", "Did an employee recommend you?", YES_NO, "Work", ""),
    ("last_employer", "Most recent employer", "text", "Work", ""),
    ("last_job", "Most recent job title", "text", "Work", ""),
    ("enrolled", "Enrolled as a student now?", YES_NO, "Studies", ""),
    ("university", "University", "text", "Studies", ""),
    ("study", "Field of study", "text", "Studies", ""),
    ("degree", "Degree you are working on", "text", "Studies", ""),
    ("study_end", "Studies end", "month", "Studies", ""),
    ("german", "German", LEVELS, "Languages", ""),
    ("english", "English", LEVELS, "Languages", ""),
    ("strength", "What makes you a strong fit? (English)", "textarea", "In your own words", "At most 3 sentences"),
    ("strength_de", "What makes you a strong fit? (German)", "textarea", "In your own words", "At most 3 sentences"),
    ("achievement", "Something impressive you built (English)", "textarea", "In your own words", ""),
    ("achievement_de", "Something impressive you built (German)", "textarea", "In your own words", ""),
    ("ai_tools", "How do you use AI tools? Give an example (English)", "textarea", "In your own words", ""),
    ("auto_apply", "Apply by itself to new jobs in your fields?", YES_NO, "Automation", "Machine learning and data first, then programming and cloud, then IT security. You only get the CAPTCHAs"),
    ("auto_send", "After the CAPTCHA: tick the required privacy box and press send for me?", YES_NO, "Automation", "Only for applications you accepted, and only when every required question is answered"),
]
KINDS = {f[0]: f[2] for f in FIELDS}
OPTIONAL = {"github", "website", "permit_note", "permit_until", "start", "birth_place", "birth_country", "gender", "salary_month", "salary_year", "notice", "duration", "office", "relocate", "last_employer", "last_job",
            "strength", "strength_de", "achievement", "achievement_de", "ai_tools", "auto_send", "auto_apply"}
SHAPES = {"date": r"\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])", "month": r"\d{4}-(0[1-9]|1[0-2])", "number": r"\d{1,6}([.,]\d{1,2})?"}


def _path():
    return store.DATA / "answers.json"


def load():
    """-> {values, extra}. Name and contact come from the CV profile until you save your own."""
    path = store.DATA / "profile.json"
    p = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    first, _, last = p.get("name", "").rpartition(" ")
    values = {"first_name": first, "last_name": last, "email": p.get("email"), "phone": p.get("phone"), "city": p.get("city"),
              "linkedin": "https://" + p["linkedin"] if p.get("linkedin") else ""}
    saved = json.loads(_path().read_text(encoding="utf-8")) if _path().exists() else {}
    values.update(saved.get("values", {}))
    return {"values": {k: values.get(k) or "" for k in KINDS}, "extra": saved.get("extra", [])}


def check(values, extra):
    if not isinstance(values, dict) or not isinstance(extra, list) or len(extra) > 100:
        raise ValueError("values must be an object and extra a list of at most 100")
    out = {}
    labels = {f[0]: f[1] for f in FIELDS}
    for k, v in values.items():
        if k not in KINDS or not isinstance(v, str) or len(v) > (3000 if KINDS[k] == "textarea" else 300):
            raise ValueError("unknown field or text too long")
        v, kind = v.strip(), KINDS[k]
        if v and (v not in kind if isinstance(kind, tuple) else kind in SHAPES and not re.fullmatch(SHAPES[kind], v)):
            raise ValueError(f"{labels[k]}: this value does not fit")
        out[k] = v
    pairs = []
    for x in extra:
        q, a = (x.get("question"), x.get("answer")) if isinstance(x, dict) else (None, None)
        if not isinstance(q, str) or not isinstance(a, str) or len(q) > 300 or len(a) > 3000:
            raise ValueError("a question or answer is too long")
        if q.strip() and a.strip():
            if len(q.strip()) < 4:
                raise ValueError("a question needs at least 4 letters")
            pairs.append({"question": q.strip(), "answer": a.strip()})
    return out, pairs


def save(values, extra):
    values, extra = check(values, extra)
    tmp = _path().with_suffix(".tmp")
    tmp.unlink(missing_ok=True)
    with open(os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as f:
        json.dump({"values": {**load()["values"], **values}, "extra": extra}, f, ensure_ascii=False, indent=1)
    os.replace(tmp, _path())


def describe():
    """Everything a page needs to draw the form."""
    me = load()
    fields = [{"key": k, "label": label, "kind": "choice" if isinstance(kind, tuple) else kind, "options": list(kind) if isinstance(kind, tuple) else [],
               "group": group, "hint": hint, "optional": k in OPTIONAL} for k, label, kind, group, hint in FIELDS]
    path = store.DATA / "profile.json"
    profile = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    history = profile.get("history", {})  # {lang: {experience, education}}
    return {"fields": fields, **me, "history": history, "skills": list(profile.get("known", {}).items()), "documents": [n for n in ("enrolment", "transcript") if (store.DATA / f"{n}.pdf").is_file()], "missing": [f["label"] for f in fields if not f["optional"] and not me["values"][f["key"]]]}


def to_copy():
    """-> {label: value} for the copy buttons on the phone."""
    me = load()
    return {**{label: me["values"][k] for k, label, *_ in FIELDS if me["values"][k] and k not in ("auto_send", "auto_apply")}, **{x["question"]: x["answer"] for x in me["extra"]}}
