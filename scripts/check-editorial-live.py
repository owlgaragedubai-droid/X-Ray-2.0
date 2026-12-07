#!/usr/bin/env python3
"""Verify the public BX article, listing, RSS and sitemap against this checkout."""
import json
import re
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from html.parser import HTMLParser
from http.client import HTTPException
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urljoin, urlsplit
from urllib.request import Request, urlopen
from xml.etree import ElementTree as ET


ORIGIN = "https://bx-ray.com"
ARTICLES = Path(__file__).resolve().parents[1] / "content" / "articles.json"
VOID = set("area base br col embed hr img input link meta param source track wbr".split())
SKIP = {"script", "style", "template", "noscript"}


def normalized(text):
    return " ".join(text.split())


class Element:
    def __init__(self, tag, attrs=()):
        self.tag = tag
        self.attrs = dict(attrs)
        self.children = []

    def visible(self):
        return (self.tag not in SKIP and "hidden" not in self.attrs
                and self.attrs.get("aria-hidden", "").lower() != "true")

    def find(self, tag, css_class=None):
        for child in self.children:
            if isinstance(child, Element) and child.visible():
                if child.tag == tag and (not css_class or css_class in child.attrs.get("class", "").split()):
                    yield child
                yield from child.find(tag, css_class)

    def text(self):
        return "".join(child if isinstance(child, str) else child.text()
                       for child in self.children if isinstance(child, str) or child.visible())


class Document(HTMLParser):
    def __init__(self, body):
        super().__init__(convert_charrefs=True)
        self.root = Element("document")
        self.stack = [self.root]
        self.feed(body.decode("utf-8"))
        self.close()

    def handle_starttag(self, tag, attrs):
        element = Element(tag, attrs)
        self.stack[-1].children.append(element)
        if tag not in VOID:
            self.stack.append(element)

    def handle_endtag(self, tag):
        for i in range(len(self.stack) - 1, 0, -1):
            if self.stack[i].tag == tag:
                del self.stack[i:]
                break

    def handle_data(self, data):
        self.stack[-1].children.append(data)


def one(elements, field):
    items = list(elements)
    if len(items) != 1:
        raise ValueError(f"{field}: expected 1, found {len(items)}")
    return items[0]


def check_html(name, body, article, canonical):
    doc = Document(body).root
    main = one(doc.find("main"), "main")
    title = normalized(article["title"])
    if name == "listing":
        cards = [a for a in main.find("a", "articleCard")
                 if urljoin(ORIGIN + "/intelligence", a.attrs.get("href", "")) == canonical]
        if not cards:
            return {"status": "missing", "field": "article_card"}
        card = one(cards, "article_card")
        if normalized(one(card.find("h3"), "card heading").text()) != title:
            raise ValueError("card title mismatch")
        return {"status": "ok", "cards": 1}

    head = one(doc.find("head"), "head")
    canon = one((link for link in head.find("link")
                 if "canonical" in link.attrs.get("rel", "").lower().split()), "canonical")
    if canon.attrs.get("href") != canonical:
        raise ValueError("canonical URL mismatch")
    article_element = one(main.find("article", "editorialArticle"), "article")
    if normalized(one(article_element.find("h1"), "article h1").text()) != title:
        raise ValueError("article h1 mismatch")
    sections = list(article_element.find("section", "articleSection"))
    expected = article["sections"]
    if not expected or len(sections) < len(expected):
        raise ValueError("article sections missing")
    for target, section in zip(expected, sections):
        heading = normalized(target["heading"])
        if normalized(one(section.find("h2"), "section heading").text()) != heading:
            raise ValueError("section heading mismatch: " + heading)
        table = target.get("table") or {}
        content = {"p": target.get("paragraphs", []), "li": target.get("bullets", []),
                   "th": table.get("headers", []), "td": [cell for row in table.get("rows", []) for cell in row]}
        for tag, values in content.items():
            if [normalized(node.text()) for node in section.find(tag)] != [normalized(v) for v in values]:
                raise ValueError("section text mismatch: " + heading + " (" + tag + ")")
    return {"status": "ok", "sections": len(expected)}


def check_xml(name, body, article, canonical):
    root = ET.fromstring(body)
    if name == "rss":
        if root.tag != "rss" or root.find("channel") is None:
            raise ValueError("invalid RSS root")
        matches = [item for item in root.findall("./channel/item")
                   if (item.findtext("link") or "").strip() == canonical]
        if not matches:
            return {"status": "missing", "field": "rss_item"}
        item = one(matches, "rss_item")
        if normalized(item.findtext("title") or "") != normalized(article["title"]):
            raise ValueError("RSS title mismatch")
    else:
        ns = "{http://www.sitemaps.org/schemas/sitemap/0.9}"
        if root.tag != ns + "urlset":
            raise ValueError("invalid sitemap root")
        locs = [loc for loc in root.findall(f"{ns}url/{ns}loc") if (loc.text or "").strip() == canonical]
        if not locs:
            return {"status": "missing", "field": "sitemap_url"}
        one(locs, "sitemap_url")
    return {"status": "ok", "entries": 1}


def get_result(name, url, article, canonical, fresh=False):
    target = url + ("?bx_publication_check=" + str(time.time_ns()) if fresh else "")
    request = Request(target, headers={"User-Agent": "BX-Editorial-Verification/1.0",
                                       "Cache-Control": "no-cache", "Accept-Encoding": "identity"})
    try:
        with urlopen(request, timeout=15) as response:
            status = response.status
            cache = response.headers.get("Cache-Control")
            end = urlsplit(response.geturl())
            if (end.scheme, end.netloc, end.path) != ("https", "bx-ray.com", urlsplit(url).path):
                return {"status": "mismatch", "http": status, "reason": "unexpected redirect"}
            if status != 200:
                return {"status": "unavailable", "http": status}
            body = response.read(8_000_001)
    except HTTPError as exc:
        return {"status": "missing" if name == "article" and exc.code in (404, 410) else "unavailable",
                "http": exc.code, "cache_control": exc.headers.get("Cache-Control")}
    except (URLError, OSError, EOFError, HTTPException) as exc:
        return {"status": "unavailable", "reason": str(exc)}
    try:
        if len(body) > 8_000_000:
            raise ValueError("response too large for verification")
        check = check_html if name in ("article", "listing") else check_xml
        result = check(name, body, article, canonical)
    except (ValueError, ET.ParseError) as exc:
        result = {"status": "mismatch", "reason": str(exc)}
    result["http"] = status
    if cache:
        result["cache_control"] = cache
    return result


def verify_endpoint(args):
    result = get_result(*args)
    cache = (result.get("cache_control") or "").lower()
    if result["status"] in ("missing", "mismatch") and cache and "no-store" not in cache:
        fresh = get_result(*args, fresh=True)
        result["fresh_status"] = fresh["status"]
        if fresh["status"] == "ok":
            result["status"] = "cache_pending"
    return result


def run(slug):
    if not re.fullmatch(r"[a-z0-9]+(?:-[a-z0-9]+)*", slug):
        raise ValueError("invalid slug")
    with ARTICLES.open(encoding="utf-8") as fp:
        article = one((a for a in json.load(fp) if a["slug"] == slug), "local article")
    canonical = ORIGIN + "/intelligence/" + article["slug"]
    urls = {"article": canonical, "listing": ORIGIN + "/intelligence",
            "rss": ORIGIN + "/feed.xml", "sitemap": ORIGIN + "/sitemap.xml"}
    with ThreadPoolExecutor(max_workers=len(urls)) as pool:
        checks = dict(zip(urls, pool.map(verify_endpoint,
                          ((name, url, article, canonical) for name, url in urls.items()))))
    ok = all(item["status"] == "ok" for item in checks.values())
    return {"ok": ok, "slug": slug, "canonical": canonical, "checks": checks,
            "checked_at": datetime.now(timezone.utc).isoformat(timespec="seconds")}


if __name__ == "__main__":
    try:
        if len(sys.argv) != 2:
            raise ValueError("usage: check-editorial-live.py <slug>")
        result = run(sys.argv[1])
        code = 0 if result["ok"] else 1
    except (OSError, KeyError, TypeError, ValueError) as exc:
        result = {"ok": False, "status": "invalid_input", "reason": str(exc)}
        code = 2
    print(json.dumps(result, ensure_ascii=False))
    sys.exit(code)
