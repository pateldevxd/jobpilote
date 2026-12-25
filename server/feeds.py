"""Job sources: public, official job feeds only. Each adapter turns one feed into a list of jobs.

`get(url)` is passed in, so the adapters can be tested without a network.
"""
import html
import json
import re
import urllib.parse
import xml.etree.ElementTree as ET
from datetime import datetime, timezone

SLUG = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,79}")
HOST_SLUG = re.compile(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?")
ARBEITNOW_DAYS = 14
ARBEITNOW_PAGES = 10


def text_of(value):
    s = re.sub(r"<[^>]+>", " ", html.unescape(html.unescape(value or "")))
    return re.sub(r"\s+", " ", s).strip()


def to_ms(value):
    """ISO text, seconds or milliseconds -> milliseconds, or None when unknown."""
    if value in (None, ""):
        return None
    if isinstance(value, (int, float)):
        return int(value if value > 1e11 else value * 1000)
    s = str(value).strip().replace(" UTC", "+00:00").replace("Z", "+00:00")
    s = re.sub(r"([+-]\d\d)(\d\d)$", r"\1:\2", s)
    s = re.sub(r"\.\d+", "", s)
    try:
        d = datetime.fromisoformat(s)
    except ValueError:
        return None
    return int((d if d.tzinfo else d.replace(tzinfo=timezone.utc)).timestamp() * 1000)


def job(feed, id_, title, location, url, description="", posted=None, apply_url="", remote=False, tags=""):
    return {"key": f"{feed['id']}:{id_}", "feed_id": feed["id"], "source": feed["system"], "company": feed["company"],
            "title": text_of(title), "location": text_of(location), "remote": bool(remote), "url": url or "",
            "apply_url": apply_url or "", "description": text_of(description)[:12000], "posted_at": to_ms(posted), "tags": tags}


def greenhouse(feed, get):
    data = json.loads(get(f"https://boards-api.greenhouse.io/v1/boards/{feed['slug']}/jobs?content=true"))
    return [job(feed, j["id"], j["title"], (j.get("location") or {}).get("name"), j["absolute_url"], j.get("content"),
                j.get("first_published"), j["absolute_url"]) for j in data["jobs"]]


def lever(feed, get):
    out = []
    for j in json.loads(get(f"https://api.lever.co/v0/postings/{feed['slug']}?mode=json")):
        cat = j.get("categories") or {}
        places = [*(cat.get("allLocations") or [cat.get("location") or ""]), j.get("country") or ""]
        lists = " ".join(x.get("content", "") for x in j.get("lists") or [])
        out.append(job(feed, j["id"], j["text"], ", ".join(p for p in places if p), j["hostedUrl"],
                       (j.get("descriptionPlain") or "") + " " + lists, j.get("createdAt"), j.get("applyUrl"),
                       j.get("workplaceType") == "remote"))
    return out


def ashby(feed, get):
    out = []
    for j in json.loads(get(f"https://api.ashbyhq.com/posting-api/job-board/{feed['slug']}"))["jobs"]:
        if j.get("isListed") is False:
            continue
        country = ((j.get("address") or {}).get("postalAddress") or {}).get("addressCountry") or ""
        places = [j.get("location") or "", *[s.get("location", "") for s in j.get("secondaryLocations") or []], country]
        out.append(job(feed, j["id"], j["title"], ", ".join(p for p in places if p), j["jobUrl"],
                       j.get("descriptionPlain") or j.get("descriptionHtml"), j.get("publishedAt"), j.get("applyUrl"), j.get("isRemote")))
    return out


def personio(feed, get):
    base = f"https://{feed['slug']}.jobs.personio.de"
    out = []
    for p in ET.fromstring(get(base + "/xml")).iter("position"):
        offices = [p.findtext("office") or "", *[o.text or "" for o in p.iterfind("additionalOffices/office")]]
        desc = " ".join(v.text or "" for v in p.iterfind("jobDescriptions/jobDescription/value"))
        url = f"{base}/job/{p.findtext('id')}"
        out.append(job(feed, p.findtext("id"), p.findtext("name"), ", ".join(o for o in offices if o), url, desc, p.findtext("createdAt"), url))
    return out


def recruitee(feed, get):
    return [job(feed, j["id"], j["title"], ", ".join(filter(None, [j.get("city"), j.get("country")])) or j.get("location"),
                j.get("careers_url"), (j.get("description") or "") + " " + (j.get("requirements") or ""), j.get("published_at"),
                j.get("careers_apply_url"), j.get("remote"))
            for j in json.loads(get(f"https://{feed['slug']}.recruitee.com/api/offers/"))["offers"]]


def _smart(feed):
    return f"https://api.smartrecruiters.com/v1/companies/{urllib.parse.quote(feed['slug'])}/postings"


def smartrecruiters(feed, get):
    out, offset = [], 0
    while True:
        page = json.loads(get(f"{_smart(feed)}?country=de&limit=100&offset={offset}"))
        for j in page["content"]:
            loc = j.get("location") or {}
            url = f"https://jobs.smartrecruiters.com/{feed['slug']}/{j['id']}"
            out.append(job(feed, j["id"], j["name"], ", ".join(filter(None, [loc.get("city"), loc.get("country")])), url,
                           posted=j.get("releasedDate"), apply_url=url, remote=loc.get("remote")))
        offset += 100
        if offset >= page["totalFound"] or not page["content"]:
            return out


def smartrecruiters_details(feed, j, get):
    """The list has no text: this loads one ad. -> (description, apply link)"""
    data = json.loads(get(f"{_smart(feed)}/{j['key'].rsplit(':', 1)[1]}"))
    sections = (data.get("jobAd") or {}).get("sections") or {}
    text = " ".join((sections.get(k) or {}).get("text") or "" for k in ("jobDescription", "qualifications"))
    return text_of(text)[:12000], data.get("applyUrl") or j["apply_url"]


def arbeitnow(feed, get, now_ms=None):
    """Newest first; reads back ARBEITNOW_DAYS at most. Terms: free for personal use, link back to arbeitnow.com."""
    now_ms = now_ms or int(datetime.now().timestamp() * 1000)
    oldest = now_ms - ARBEITNOW_DAYS * 86400_000
    out = []
    for page in range(1, ARBEITNOW_PAGES + 1):
        data = json.loads(get(f"https://www.arbeitnow.com/api/job-board-api?page={page}"))
        for j in data["data"]:
            item = job(feed, j["slug"], j["title"], j.get("location"), j["url"], j.get("description"), j.get("created_at"),
                       remote=j.get("remote"), tags=" ".join([*(j.get("tags") or []), *(j.get("job_types") or [])]))
            item["company"] = text_of(j.get("company_name"))
            out.append(item)
        if not data["data"] or not (data.get("links") or {}).get("next") or (out[-1]["posted_at"] or now_ms) < oldest:
            break
    return [j for j in out if (j["posted_at"] or now_ms) >= oldest]


ADAPTERS = {"greenhouse": greenhouse, "lever": lever, "ashby": ashby, "personio": personio, "recruitee": recruitee,
            "smartrecruiters": smartrecruiters, "arbeitnow": arbeitnow}
COMPANY_SYSTEMS = [s for s in ADAPTERS if s != "arbeitnow"]


def make_feed(system, slug, company=""):
    """Validated feed record, or ValueError. The slug becomes part of a web address."""
    slug = str(slug or "")
    if system == "arbeitnow":
        return {"id": "api:arbeitnow", "system": system, "slug": "", "company": ""}
    if system not in COMPANY_SYSTEMS:
        raise ValueError(f"unknown system: {system}")
    if system in ("personio", "recruitee"):
        slug = slug.lower()
        ok = HOST_SLUG.fullmatch(slug)
    else:
        ok = SLUG.fullmatch(slug)
    if not ok:
        raise ValueError("invalid company id")
    return {"id": f"{system}:{slug}", "system": system, "slug": slug, "company": text_of(str(company or ""))[:120] or slug}
