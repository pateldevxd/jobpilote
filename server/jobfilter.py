"""Rule filter and score (0-100) for student jobs in Germany. Pure functions.

  student job in the title  40    field (data / AI / software / security) in the title  40
  place in Germany          20    field only in the text                     up to 9
70 or more is a match, 30 or less is rejected, anything between is "unclear".
"""
import re

MATCH, REJECT = 70, 30

WERKSTUDENT = re.compile(r"werkstud|working student|studentische[rn]? (hilfskraft|aushilfe|mitarbeiter)|student(ische)? assistant|studentenjob|\bhiwi\b", re.I)
INTERNSHIP = re.compile(r"praktik(um|ant|a\b)|\binterns?\b|\binternships?\b", re.I)
THESIS = re.compile(r"masterarbeit|bachelorarbeit|abschlussarbeit|\bthesis\b", re.I)
SENIOR = re.compile(r"\b(senior|lead|head of|principal|director|vollzeit)\b", re.I)

CATEGORIES = {
    "ml": r"machine learning|maschinelles lernen|deep learning|\bml\b|\bmlops\b|\bki\b|\bai\b|künstliche[rn]? intelligenz|artificial intelligence|\bnlp\b|\bllms?\b|\bgenai\b|generative|computer vision|data scien|robotik|robotics|\bros ?2\b",
    "data": r"data analy|datenanaly|\banalytics\b|business intelligence|\bbi\b|\bsql\b|tableau|power ?bi|data engineer|business analyst|datenanalyst|\bdata\b(?! (protection|privacy))|\bdaten(?!schutz)|reporting|dashboard",
    "security": r"security|cyber|informationssicherheit|it-sicherheit|\biso ?27001\b|penetration|pentest|\bsoc\b",
    "software": r"software|entwickler|developer|webentwickl|anwendungsentwickl|programmier|backend|frontend|full.?stack|\bweb ?(app|anwendung|dev|entwick)|\bdatabases?\b|datenbank|query engine|\breact\b|\bdevops\b|python|\bjava\b|javascript|typescript|\bcloud\b|kubernetes|\bapi\b|\bit\b|informatik|automatisierung|automation|digitalisierung",
}
CATEGORIES = {k: re.compile(v, re.I) for k, v in CATEGORIES.items()}

GERMANY = re.compile(
    r"\b(germany|deutschland|deu|de|bundesweit|berlin|m[uü]nchen|munich|hamburg|k[oö]ln|cologne|frankfurt|stuttgart|"
    r"d[uü]sseldorf|karlsruhe|leipzig|dresden|n[uü]rnberg|nuremberg|hannover|hanover|aachen|bonn|darmstadt|"
    r"heidelberg|mannheim|ulm|augsburg|bremen|essen|dortmund|regensburg|ingolstadt|renningen|leonberg|"
    r"garching|ottobrunn|l[uü]beck|stockelsdorf|konstanz|wiesbaden|mainz|m[uü]nster|braunschweig|rostock|saarbr[uü]cken|w[uü]rzburg|bielefeld|g[uü]tersloh|paderborn|osnabr[uü]ck|oldenburg|bochum|duisburg|wuppertal|kassel|magdeburg|erfurt|chemnitz|b[oö]blingen|reutlingen|g[oö]ttingen|koblenz|trier|kempten|landshut|rosenheim|bamberg|bayreuth|"
    r"unterf[oö]hring|ismaning|hohenbrunn|jena|kiel|freiburg|potsdam|t[uü]bingen|deggendorf|passau|walldorf|erlangen)\b", re.I)
REMOTE_ONLY = re.compile(r"(fully |100% )?remote( ?[-,(] ?(eu|europe|emea)\)?)?|europe|eu", re.I)


def place(location, remote=False):
    """'yes' = Germany, 'maybe' = unknown or remote without a country, 'no' = elsewhere."""
    loc = (location or "").strip()
    if GERMANY.search(loc):
        return "yes"
    return "maybe" if not loc or REMOTE_ONLY.fullmatch(loc) else "no"


def job_type(title, tags=""):
    if THESIS.search(title):
        return "thesis"
    if WERKSTUDENT.search(title):
        return "werkstudent"
    if INTERNSHIP.search(title):
        return "internship"
    return "werkstudent" if WERKSTUDENT.search(tags) else ""


def category(title, text):
    """-> (category, 'title' | 'text' | '', number of different hits in the text)"""
    for name, rx in CATEGORIES.items():
        if rx.search(title):
            return name, "title", 0
    hits = {name: len({m.group(0).lower() for m in rx.finditer(text)}) for name, rx in CATEGORIES.items()}
    best = max(hits, key=hits.get)
    return (best, "text", hits[best]) if hits[best] else ("other", "", 0)


def rate(j):
    """-> {type, category, score, verdict: 'match'|'unclear'|'reject', reasons}"""
    title, where = j["title"], place(j["location"], j.get("remote"))
    kind = job_type(title, j.get("tags", ""))
    if not kind or where == "no":  # most ads: skip the slow search through their text
        return {"type": kind, "category": "other", "score": 0, "reasons": [], "verdict": "reject"}
    cat, found_in, hits = category(title, j.get("description", ""))
    score, reasons = 0, []
    if kind:
        score += 40
        reasons.append({"werkstudent": "student job", "internship": "internship", "thesis": "thesis"}[kind])
    if found_in == "title":
        score += 40
        reasons.append(f"{cat} in the title")
    elif found_in == "text":
        score += min(9, 3 * hits)
        reasons.append(f"{cat} only in the text")
    if where == "yes":
        score += 20
        reasons.append("in Germany")
    elif where == "maybe":
        score += 10
        reasons.append("place unclear")
    if SENIOR.search(title) and kind != "werkstudent":
        score = min(score, REJECT)
    return {"type": kind, "category": cat, "score": score, "reasons": reasons,
            "verdict": "match" if score >= MATCH else "reject" if score <= REJECT else "unclear"}
