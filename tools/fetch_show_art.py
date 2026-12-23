#!/usr/bin/env python3
"""Give shows a real image instead of the placeholder, and prove it lands.

Runs on a GitHub runner, because the machine this was written on cannot reach
a single image host — bcbits, last.fm, Wikimedia, ytimg and gigpit are all
refused at its egress proxy, so nothing here could be checked from there.

Where the art comes from, in order:

  1. The ticket page already on the show — gigpit, Eventbrite, Facebook, the
     venue's own calendar. Its og:image is the poster the promoter published
     for that exact night, which is better provenance than a band photo found
     by name: there is no chance of pulling the wrong band with a similar one.
  2. The venue's own listing (the pages in data/show-sources.json). Venues
     like the Commodore publish each show with its poster in schema.org
     event data. This matters because their ticket links go to Ticketmaster,
     which refuses automated requests (403), so step 1 never sees the poster.
  4. Failing all of those, a search for each band on the bill by name (see
     "the search" below) on Wikipedia, Bandcamp and Deezer.
  3. Before that search, the band's own page named in ART_SOURCES below, hand-checked
     rather than guessed at from a search result.

Every candidate is downloaded and opened before it is accepted. A URL that
404s, redirects to a login wall, or serves a 1x1 tracking pixel or a tiny
avatar is refused, and the show keeps the placeholder. Anything accepted is
saved under images/shows/ and served from this site, so it cannot rot when
someone reorganises their CDN, and no visitor is tracked by a third party.

Usage:
  python3 tools/fetch_show_art.py            # fill in missing art, write files
  python3 tools/fetch_show_art.py --check    # report only, write nothing
  python3 tools/fetch_show_art.py --self-test
"""

from __future__ import annotations

import argparse
import io
import json
import re
import sys
import time
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "punkbc-shows.json"
ART_DIR = ROOT / "images" / "shows"
SITE = "https://www.mikidrummer.ca"
PLACEHOLDER = f"{SITE}/punkbc-placeholder.svg"

UA = "MikiDrummerBot/1.0 (+https://www.mikidrummer.ca/punkbc.html) Python-urllib"
PAUSE = 0.5          # be a polite guest on other people's servers
TIMEOUT = 25
MIN_SIDE = 300       # below this it is an avatar or a favicon, not a poster
MAX_BYTES = 8_000_000

# Bands whose own page is the fallback when a show has no ticket link. Each of
# these was looked up by hand — a name search alone is how a listing ends up
# showing a different band with the same name.
ART_SOURCES = {
    # Denver, Gregg Deal's band — deadpioneers.bandcamp.com is their own page.
    "dead pioneers": "https://deadpioneers.bandcamp.com/album/dead-pioneers",
    # West Philly trio. Not "darkthoughtspom", and not the Funeral Portrait
    # song of the same name — both come back first on a plain name search.
    "dark thoughts": "https://dark-thoughts.bandcamp.com/",
    # London, going since 1995. Their own Bandcamp, not a label compilation.
    "the restarts": "https://therestarts.bandcamp.com/",
    # Toronto. Their own site rather than a label or a festival listing.
    "the obgms": "https://theobgms.com/",

    # ── Added 2026-11-06, each checked against what the band is ──
    # Vancouver ska-punk with a horn section. Not BRASS (Vancouver hardcore,
    # brassvan.bandcamp.com) and not The Brass Action (ska, split up).
    "brasser": "https://brasserska.bandcamp.com/",
    # Lethbridge Invasion is a two-night bill; Golers top both nights, so
    # their own page stands for the event.
    "lethbridge invasion — night 1": "https://thegolers.bandcamp.com/",
    "lethbridge invasion — night 2": ["https://thegolers.bandcamp.com/album/backwoods-messages",
                                      "https://thegolers.bandcamp.com/"],
    # Vic Bondi of Articles of Faith; His Issues is his Seattle band on
    # Alternative Tentacles. His own Bandcamp.
    "vic bondi and his issues": "https://vicbondi.bandcamp.com/",
    # Vancouver punk since 2010 -- not The Anchoress (Catherine Anne Davies, UK).
    "anchoress": "https://anchoress.bandcamp.com/",
    # Victoria, BC. Not "Meredith Moon & The Oldest Man I Know", a Toronto
    # folk duo that comes back first on a name search.
    "the oldest man i know": "https://theoldestmaniknow.bandcamp.com/",
    # Portland's "pow wow punk rock" band -- the 1876 touring with Terminal
    # City Rats. Their own Bandcamp.
    # Their own album first -- the newest release on the front page was a
    # "Nun Eyes" single that could not be confirmed as theirs.
    "1876": ["https://1876band.bandcamp.com/album/pow-wow-punk-rock-iiii",
             "https://1876band.bandcamp.com/album/pow-wow-punk-rock-iii",
             "https://1876band.bandcamp.com/"],
    # The Spill Canvas's orchestra tour; its own site.
    # The tour's own event pages: their image is the Emo Orchestra artwork.
    # (emosnotdead.com was tried first and gave its merch shop's banner.)
    # Not the tour's posters: each is printed with another city's date and
    # venue (the Taft Theatre one said "4/8/26 Cincinnati"). A photo of The
    # Spill Canvas, whose show it is, says nothing wrong.
    "emo orchestra": ["https://en.wikipedia.org/wiki/The_Spill_Canvas"],
    # Famous enough that a name search is a minefield of tributes and fan
    # pages: the band's Wikipedia article instead, whose lead image is a
    # free-licensed photo of that exact band.
    "underoath": "https://en.wikipedia.org/wiki/Underoath",
    "dropkick murphys": "https://en.wikipedia.org/wiki/Dropkick_Murphys",
    "frank turner and the sleeping souls": "https://en.wikipedia.org/wiki/Frank_Turner",
    "the bouncing souls": "https://en.wikipedia.org/wiki/Bouncing_Souls",
    # Santa Rosa pop-punk, back since 2023 on SBÄM. No site or Bandcamp of
    # their own, so their Wikipedia article.
    "diesel boy": [
        "https://en.wikipedia.org/wiki/Diesel_Boy",
        # Their publicist's page for the 2023 comeback album: the band's press shot.
        "https://www.earshotmedia.com/diesel-boy/",
        # Their artist page: Apple's picture is the band's own press image.
        "https://music.apple.com/us/artist/diesel-boy/63683166",
    ],
    # Boston hardcore (Haywire 617) on Roadrunner -- no Bandcamp. Rolling
    # Stone's piece on their album carries the band's own press image.
    "l7": "https://en.wikipedia.org/wiki/L7_(band)",
    "babe haven": ["https://babehaven.bandcamp.com/", "https://www.ticketweb.ca/event/babe-haven-the-fox-cabaret-tickets/14940993"],
    # The tour's other BC nights, each with a picture of its own.
    "the restarts@2026-11-15": ["https://en.wikipedia.org/wiki/The_Restarts",
                                "https://exclaim.ca/music/article/the-restarts-map-out-first-canadian-tour-in-15-years"],
    "the restarts@2026-11-16": ["https://exclaim.ca/music/article/the-restarts-map-out-first-canadian-tour-in-15-years",
                                "https://alienboys.ca/"],
    # Nanaimo has no source: The Globe's page shows its sign and the tour
    # write-up a Montreal street, so this night keeps its card.
    "the restarts@2026-11-17": [],
    "bad waitress@2026-11-14": ["https://exclaim.ca/music/article/subhumans-uk-tap-bad-waitress-for-2026-canada-tour",
                                "https://badwaitress.bandcamp.com/",
                                "https://www.herecomestheflood.com/2026/10/bad-waitress-in-hole.html"],
    "fleabane": ["https://fleabane.bandcamp.com/"],
    "haywire": "https://ca.rollingstone.com/music/haywire-617-i-dont-wanna-say-goodbye/",
    # ── Added 2026-11-06 (second pass): shows on a generic or stand-in picture ──
    # Helsinki black metal; their own Bandcamp.
    "ride for revenge": ["https://ride-for-revenge.bandcamp.com/", "https://rideforrevenge.bandcamp.com/"],
    # No page of their own: their album on their label's Bandcamp (Nuclear War Now!).
    "blasphamagoatachrist": ["https://nuclearwarnowproductions.bandcamp.com/album/bastardizing-the-purity",
                             "https://nuclearwarnowproductions.bandcamp.com/album/black-metal-warfare"],
    # The Burnaby war metal band.
    "blasphemy": ["https://en.wikipedia.org/wiki/Blasphemy_(band)"],
    # Montreal, ex-TRUCK; their own Bandcamp, then Southern Lord's page for them.
    "truck violence": ["https://truckviolence.bandcamp.com/", "https://truckviolencesl.bandcamp.com/"],
    # Victoria, BC: the punk-cover elves.
    "angry snowmans": ["https://angrysnowmans.bandcamp.com/"],
    # Nashville, Rise Records. Their cover story in Melodic, then a feature
    # with a credited band photo.
    "winona fighter": ["https://www.melodicmag.com/interviews/cover-story-winona-fighter-is-turning-summer-school-into-a-basement-show/",
                       "https://www.orlandoweekly.com/music/rising-pop-punkers-winona-fighter-do-warped-tour-double-duty-in-orlando/"],
    # Las Vegas, formed 2023: the Astoria's event page is tried first (its
    # ticket link), then their artist page.
    "deathtape": ["https://music.apple.com/us/artist/deathtape/1726844976"],
    # One night is listed twice (Metal Church; Metal Church / Armored Saint):
    # the second listing gets Armored Saint rather than the same photo again.
    "metal church": ["https://en.wikipedia.org/wiki/Metal_Church", "https://en.wikipedia.org/wiki/Armored_Saint"],
    # Two nights: each gets a different picture.
    "3 inches of blood": ["https://en.wikipedia.org/wiki/3_Inches_of_Blood"],
    # Vancouver punk since 1978. The Rickshaw's poster for their final show
    # would be better, but the Rickshaw refuses the art job (406).
    "pointed sticks": ["https://en.wikipedia.org/wiki/Pointed_Sticks"],
    # San Jose death metal; was on a Spotify playlist cover.
    "exhumed": ["https://en.wikipedia.org/wiki/Exhumed_(band)"],
    # Finnish black metal: their album on KVLT, their label's Bandcamp.
    "beherit": ["https://kvltfinland.bandcamp.com/album/bardo-exist",
                "https://en.wikipedia.org/wiki/Beherit"],
    # metallica.com answers 403 to the art job; BC Place's own event page for
    # the night carries the tour poster. Wikipedia's band photo as a fallback.
    "metallica@2027-05-08": ["https://www.bcplace.com/?event=metallica2027",
                             "https://en.wikipedia.org/wiki/Metallica"],
    # Arena shows sell through Ticketmaster/Live Nation, which refuse the art
    # job: the band's Wikipedia photo instead.
    "simple plan@2027-01-27": "https://en.wikipedia.org/wiki/Simple_Plan",
    "a perfect circle@2027-04-13": "https://en.wikipedia.org/wiki/A_Perfect_Circle",
    # X-Mas in Skaville has no art of its own anywhere, and one band's photo
    # on a many-band night would be wrong. It keeps the placeholder.
}

# Hosts that hand back a login wall or an expiring signed URL rather than the
# picture. Fetching them wastes the run and can bake in a link that dies.
SKIP_HOSTS = ("facebook.com", "fbcdn.net", "instagram.com", "cdninstagram.com")


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", (s or "").lower()).strip("-") or "show"


def get(url: str, limit: int = MAX_BYTES, body: dict | None = None) -> bytes:
    def ask(accept: str) -> bytes:
        head = {"User-Agent": UA, "Accept": accept}
        if body is not None:
            head["Content-Type"] = "application/json"
        req = urllib.request.Request(url, headers=head, data=json.dumps(body).encode() if body is not None else None)
        with urllib.request.urlopen(req, timeout=TIMEOUT) as r:
            return r.read(limit + 1)[:limit]
    try:
        return ask("text/html,image/avif,image/webp,image/*,*/*;q=0.8")
    except urllib.error.HTTPError as e:
        # 406 is the server saying it has nothing in the formats asked for.
        if e.code != 406:
            raise
        return ask("*/*")


# og:image, then twitter:image, then a JSON-LD "image". Ordered by how likely
# each is to be the poster rather than a logo in the page furniture.
META = [
    re.compile(rb'<meta[^>]+property=["\']og:image(?::secure_url)?["\'][^>]+content=["\']([^"\']+)', re.I),
    re.compile(rb'<meta[^>]+content=["\']([^"\']+)["\'][^>]+property=["\']og:image["\']', re.I),
    re.compile(rb'<meta[^>]+name=["\']twitter:image["\'][^>]+content=["\']([^"\']+)', re.I),
    re.compile(rb'"image"\s*:\s*"([^"]+\.(?:jpe?g|png|webp)[^"]*)"', re.I),
]


def og_image(html: bytes, base: str) -> str | None:
    for pat in META:
        m = pat.search(html)
        if not m:
            continue
        url = m.group(1).decode("utf-8", "replace").strip()
        url = whole_url(url.replace("&amp;", "&"), base)
        if url:
            # Bandcamp offers a 300 pixel band photo; _10 is the same one at 1200.
            return re.sub(r"(bcbits\.com/img/[a-z]?\d+)_\d+\.", r"\1_10.", url)
    return None


def whole_url(url: str, base: str) -> str:
    """A page's picture address made usable. Orange Tickets publishes
    "https:///img/x.jpg" with its own name missing, which lost every poster on
    a site that sells a third of the board; the page it is on supplies it."""
    from urllib.parse import quote, urljoin
    url = re.sub(r"^(https?):/*(?=/)", "", url.strip()) if re.match(r"^https?:/{3,}|^https?:/[^/]", url.strip()) else url.strip()
    if not url or url.startswith("data:"):
        return ""
    full = urljoin(base, url)
    return quote(full, safe=":/?&=%#+,;@~!$'()*[]") if full.startswith("http") else ""


def page_pictures(html: bytes, base: str) -> list[str]:
    """Pictures in the body of a show's own page, for when the one it offers
    for sharing is missing or broken. Furniture is left out by name."""
    out = []
    for m in re.finditer(rb'<img[^>]+?(?:data-src|src)=["\']([^"\']+)', html, re.I):
        u = whole_url(m.group(1).decode("utf-8", "replace").replace("&amp;", "&"), base)
        if u and u not in out and not re.search(r"logo|icon|sprite|avatar|banner|sponsor|payment|visa|\.svg|\.gif", u, re.I):
            out.append(u)
    return out[:6]


# ------------------------------------------------------------------ the search
# When no page about the show has a picture, look the bands up by name. A name
# alone is how a listing ends up with a stranger's face on it, so a match must
# be the same name AND something that says it is this kind of band: Wikipedia
# calling it a band, a Bandcamp page based in BC, or a rock/punk/metal
# catalogue. Anything less keeps the card.
NOT_A_BAND = re.compile(r"\b(nye|new year|fest|festival|night|bash|bingo|hosted|presented|presents|birthday|tbd|tba|"
                        r"guests?|anniversary|tour|show|carnival|party|vol|matinee|local support)\b", re.I)
ROCK = re.compile(r"\b(band|punk|metal|rock|hardcore|musician|singer|ska|grindcore|musical (?:group|duo|project))", re.I)
NEAR = re.compile(r"vancouver|victoria|british columbia|\bbc\b|kelowna|surrey|burnaby|nanaimo|canada|alberta|calgary|edmonton", re.I)
DEEZER_ROCK = {152, 153, 154, 155, 85, 464, 98, 466, 129, 165}


def norm(name: str) -> str:
    import unicodedata
    n = unicodedata.normalize("NFKD", name or "").encode("ascii", "ignore").decode().lower()
    return re.sub(r"[^a-z0-9]", "", re.sub(r"^the\s+", "", n.replace("&", "and")))


def bill(band: str) -> list[str]:
    """The bands on a listing, headliner first, without the event's title."""
    names: list[str] = []
    def add(x: str) -> None:
        x = re.sub(r"\s*\(.*?\)|\s+[-–]\s+.*$", "", x).strip(" .!-–:'\"")
        if x and len(norm(x)) >= 3 and not NOT_A_BAND.search(x) and norm(x) not in map(norm, names):
            names.append(x)
    # Only the first "with" joins the bill; a later one is likely in a band's
    # name (Speak With The Devil).
    band = re.sub(r"\s+with\s+", " / ", band or "", count=1, flags=re.I)
    for part in re.split(r"\s+w/\s*|:\s+|,\s*(?:and\s+)?|\s+/\s+|\s+\+\s+", band or "", flags=re.I):
        add(part)
        if re.search(r"\s(?:and|&)\s", part):
            for x in re.split(r"\s+(?:and|&)\s+", part):
                add(x)
    return names[:5]


_REFUSED: set[str] = set()


def ask_json(url: str, body: dict | None = None) -> dict:
    try:
        d = json.loads(get(url, body=body).decode("utf-8", "replace"))
        time.sleep(0.2)
        return d if isinstance(d, dict) else {}
    except Exception as e:
        # Said once per site, or being refused looks the same as a band
        # nobody has heard of.
        host = url.split("/")[2]
        if host not in _REFUSED:
            _REFUSED.add(host)
            print(f"  ! {host} would not answer: {e}")
        return {}


def pick_wikipedia(name: str, d: dict) -> str:
    for p in ((d.get("query") or {}).get("pages") or {}).values():
        title = re.sub(r"\s*\(.*?\)$", "", p.get("title") or "")
        img = (p.get("thumbnail") or {}).get("source") or ""
        if norm(title) == norm(name) and ROCK.search(p.get("description") or "") and re.search(r"\.(jpe?g|png|webp)", img, re.I):
            return img
    return ""


def pick_bandcamp(name: str, d: dict) -> tuple[str, bool]:
    """(their page, is it a local band)"""
    same = [r for r in ((d.get("auto") or {}).get("results") or [])
            if r.get("type") == "b" and norm(r.get("name")) == norm(name) and r.get("item_url_root")]
    near = [r for r in same if NEAR.search(r.get("location") or "")]
    if near:
        return near[0]["item_url_root"], True
    if len(same) == 1 and re.search(r"punk|metal|rock|alternative", str(same[0].get("genre_name")), re.I):
        return same[0]["item_url_root"], False
    return "", False


def pick_deezer(name: str, d: dict, albums) -> list[str]:
    same = [a for a in d.get("data") or [] if norm(a.get("name")) == norm(name)]
    same.sort(key=lambda a: -(a.get("nb_fan") or 0))
    if not same:
        return []
    a, fans = same[0], same[0].get("nb_fan") or 0
    lead = len(same) == 1 or fans > 10 * (same[1].get("nb_fan") or 0)
    disc = albums(a["id"]).get("data") or []
    rock = any(x.get("genre_id") in DEEZER_ROCK for x in disc)
    if not lead or not (rock and fans >= 100 or fans >= 20000 and len(norm(name)) >= 6):
        return []
    pics = [a.get("picture_xl") or ""] + [x.get("cover_xl") or "" for x in disc[:2]]
    # Two slashes in a row is Deezer for "no picture".
    return [p for p in pics if p.startswith("http") and "/artist//" not in p and "/cover//" not in p]


_LOOKED_UP: dict[str, list[tuple[str, str]]] = {}


def search(name: str) -> list[tuple[str, str]]:
    """Real candidates for one band, best first."""
    from urllib.parse import quote
    if norm(name) in _LOOKED_UP:
        return list(_LOOKED_UP[norm(name)])
    q = quote(name)
    img = pick_wikipedia(name, ask_json(
        "https://en.wikipedia.org/w/api.php?action=query&format=json&redirects=1&prop=pageimages%7Cdescription"
        f"&piprop=thumbnail&pithumbsize=1280&titles={q}%7C{q}%20(band)"))
    page, local = pick_bandcamp(name, ask_json(
        "https://bandcamp.com/api/bcsearch_public_api/1/autocomplete_elastic",
        {"search_text": name, "search_filter": "b", "full_page": False, "fan_id": None}))
    out = [(f"photo of {name} (Wikipedia)", img)] if img else []
    if page and local:
        out.insert(0, (f"{name} on Bandcamp", page))
    out += [(f"photo of {name} (Deezer)", u) for u in pick_deezer(
        name, ask_json(f"https://api.deezer.com/search/artist?limit=15&q={q}"),
        lambda i: ask_json(f"https://api.deezer.com/artist/{i}/albums?limit=25"))]
    if page and not local:
        out.append((f"{name} on Bandcamp", page))
    _LOOKED_UP[norm(name)] = out
    return list(out)


def usable(raw: bytes) -> tuple[bool, str]:
    """Is this actually a picture worth putting on a listing?"""
    if not raw:
        return False, "empty response"
    try:
        from PIL import Image
        im = Image.open(io.BytesIO(raw))
        im.load()
    except Exception as e:
        return False, f"not a readable image ({type(e).__name__})"
    w, h = im.size
    if w < MIN_SIDE or h < MIN_SIDE:
        return False, f"too small at {w}x{h} — avatar or tracking pixel"
    return True, f"{w}x{h} {im.format}"


# Pictures that are not of the show or the band: a stock mosh-pit photo used
# for four different shows, Google image-search thumbnails, last.fm's stand-in
# images, the site's own crowd shots. A show carrying one of these is treated
# as having no art at all.
GENERIC = ("Moshpit2", "punkbc-crowd", "placeholder", "encrypted-tbn", "gstatic.com",
           "lastfm.freetls.fastly.net", "last.fm", "lastfm.",
           # a Spotify *playlist* cover ("The Complete X Discography", Spotify
           # logo and all) -- not the band's art
           "spotifycdn.com/image/ab67706c")


def is_generic(url: str) -> bool:
    return any(g.lower() in (url or "").lower() for g in GENERIC)


def is_show_page(url: str) -> bool:
    """A ticket link to a venue's home page or its list of shows has that
    venue's logo as its picture -- the same logo for every show there."""
    from urllib.parse import urlsplit
    path = urlsplit(url).path.strip("/").lower()
    return path not in ("", "shows", "events", "calendar", "whats-on", "tickets")


# ---------------------------------------------------------------- venue listings
# The venue pages the show collector reads (data/show-sources.json, kind
# "jsonld") list each upcoming show as a schema.org Event, usually with the
# promoter's poster as "image" and the venue's own event page as "url". Read
# each page once per run and match shows to events by date and name.
SOURCES_FILE = ROOT / "data" / "show-sources.json"
_VENUE_EVENTS: dict[str, list[dict]] = {}


def _jsonld_events(html: bytes) -> list[dict]:
    out: list[dict] = []
    def walk(node):
        if isinstance(node, list):
            for n in node:
                walk(n)
        elif isinstance(node, dict):
            t = node.get("@type")
            types = t if isinstance(t, list) else [t]
            if any(isinstance(x, str) and x.endswith("Event") for x in types) and node.get("startDate"):
                out.append(node)
            for k in ("@graph", "itemListElement", "item", "subEvent", "event", "events"):
                if k in node:
                    walk(node[k])
    for b in re.findall(rb'<script[^>]+type=["\']application/ld\+json["\'][^>]*>(.*?)</script>', html, re.S | re.I):
        try:
            walk(json.loads(b.decode("utf-8", "replace").strip()))
        except Exception:
            continue
    return out


def _event_image(e: dict) -> str:
    img = e.get("image")
    if isinstance(img, list):
        img = img[0] if img else ""
    if isinstance(img, dict):
        img = img.get("url") or img.get("contentUrl") or ""
    img = str(img or "").strip()
    if img.startswith("//"):
        img = "https:" + img
    return img if img.startswith("http") else ""


def _words(s: str) -> set[str]:
    return {w for w in re.findall(r"[a-z0-9]+", (s or "").lower())
            if w not in ("the", "and", "with", "w", "tour", "live", "presents", "a", "of", "in")}


def same_show(band: str, event_name: str) -> bool:
    """A listing's name and ours are often worded differently ("Matt Hansen -
    The Orchid Tour" vs "Matt Hansen"): match on the headliner's words."""
    head = _words(re.split(r"\s+(?:/|w/|with|-|–|:)\s+", band or "", maxsplit=1)[0])
    ev = _words(event_name)
    if not head or not ev:
        return False
    return len(head & ev) / len(head) >= 0.75


def venue_events(venue: str) -> list[dict]:
    key = (venue or "").strip().lower()
    if key in _VENUE_EVENTS:
        return _VENUE_EVENTS[key]
    events: list[dict] = []
    try:
        cfg = json.loads(SOURCES_FILE.read_text(encoding="utf-8"))
        srcs = cfg if isinstance(cfg, list) else cfg.get("sources", [])
    except Exception:
        srcs = []
    for src in srcs:
        if src.get("kind") != "jsonld" or (src.get("venue") or "").strip().lower() != key:
            continue
        try:
            events += _jsonld_events(get(src["url"]))
            time.sleep(PAUSE)
        except Exception:
            pass
    _VENUE_EVENTS[key] = events
    return events


def venue_listing(show: dict) -> list[tuple[str, str]]:
    out = []
    for e in venue_events(show.get("venue", "")):
        if str(e.get("startDate", ""))[:10] != show.get("date") or not same_show(show.get("band", ""), str(e.get("name", ""))):
            continue
        img = _event_image(e)
        if img and not is_generic(img):
            out.append(("venue listing", img))
        page = str(e.get("url") or "").strip()
        if page.startswith("http") and not any(h in page for h in SKIP_HOSTS + BLOCKING_HOSTS) and is_show_page(page):
            out.append(("venue's event page", page))
        break
    return out


# Ticket sites that refuse every automated request. Asking anyway just fills
# the report with 403s; the venue listing is where their posters come from.
BLOCKING_HOSTS = ("ticketmaster.", "livenation.")


def candidates(show: dict) -> list[tuple[str, str]]:
    """(where it came from, url) in the order they should be tried. "current
    picture" is an image, everything else is a page to read og:image from."""
    out = []
    current = (show.get("image") or "").strip()
    if current.startswith("http") and "mikidrummer.ca/images/shows/" not in current \
            and not is_generic(current):
        out.append(("current picture", current))
    ticket = (show.get("ticket") or "").strip()
    if ticket.startswith("http") and not any(h in ticket for h in SKIP_HOSTS + BLOCKING_HOSTS) \
            and is_show_page(ticket):
        out.append(("ticket page", ticket))
    out += venue_listing(show)
    name = (show.get("band") or "").split(" / ")[0].strip().lower()
    # A band on tour plays several nights; "band@date" gives one night its own
    # picture so the same photo is not refused as a repeat and turned into a card.
    src = ART_SOURCES.get(f"{name}@{show.get('date', '')}") or ART_SOURCES.get(name)
    # One page, or several to try in order.
    for u in ([src] if isinstance(src, str) else (src or [])):
        out.append(("band's own page", u))
    return out


# A Bandcamp front page offers only a small band photo (300x200 and
# refused); the art is on the album pages. When the front page's image is
# no good, follow its first album -- the newest, as Bandcamp lists them --
# and take that cover. It is the band's own page either way.
BANDCAMP_ALBUM = re.compile(rb'href=["\']((?:https://[a-z0-9-]+\.bandcamp\.com)?/(?:album|track)/[a-z0-9-]+)', re.I)


def bandcamp_album(html: bytes, page: str) -> str | None:
    if ".bandcamp.com" not in page:
        return None
    m = BANDCAMP_ALBUM.search(html)
    if not m:
        return None
    href = m.group(1).decode()
    if href.startswith("/"):
        from urllib.parse import urlsplit
        p = urlsplit(page)
        href = f"{p.scheme}://{p.netloc}{href}"
    return href


def ahash(raw: bytes) -> int:
    """A 64-bit average hash: the same picture at another size or quality
    hashes the same, which a byte comparison would miss."""
    from PIL import Image
    im = Image.open(io.BytesIO(raw)).convert("L").resize((8, 8), Image.LANCZOS)
    px = list(im.tobytes())        # one byte per pixel in L mode
    avg = sum(px) / 64
    return sum(1 << i for i, v in enumerate(px) if v >= avg)


def flat(raw: bytes) -> bool:
    """A venue's logo on an empty background, not a poster."""
    from PIL import Image
    h = [0] * 33
    for v in Image.open(io.BytesIO(raw)).convert("L").resize((64, 64)).tobytes():
        h[v >> 3] += 1
    return max(h[i] + h[i + 1] for i in range(32)) > 0.88 * 64 * 64


def strip(raw: bytes) -> bool:
    from PIL import Image
    w, h = Image.open(io.BytesIO(raw)).size
    return max(w, h) > 2.2 * min(w, h)


def same_picture(a: int, b: int) -> bool:
    return bin(a ^ b).count("1") <= 6


def art_for(show: dict, report: list, taken: list | None = None) -> tuple[bytes, str, str] | None:
    taken = taken if taken is not None else []
    todo = list(candidates(show))
    followed = set()
    names = bill(show.get("band", ""))
    while todo or names:
        if not todo:
            # One band at a time, headliner first, stopping at the first
            # good picture.
            name = names.pop(0)
            todo = search(name)
            report.append(f"      searched for {name}: {len(todo)} possible")
            continue
        where, page = todo.pop(0)
        if where in ("current picture", "venue listing", "picture on the ticket page") or where.startswith("photo of "):
            # Already an image: no page to read, just check it.
            try:
                raw = get(page)
                time.sleep(PAUSE)
            except Exception as e:
                report.append(f"      {where}: would not download — {e}")
                continue
            ok, why = usable(raw)
            if ok and where == "picture on the ticket page" and strip(raw):
                ok, why = False, "a banner across the page, not a poster"
            if ok and where == "picture on the ticket page" and flat(raw):
                ok, why = False, "a logo on a plain background, not a poster"
            # A repeat is refused because it usually means one stock photo on
            # unrelated shows. The venue listing is different: it names this
            # date, so two nights of one run rightly share the tour poster.
            if ok and where != "venue listing" and any(same_picture(ahash(raw), t) for t in taken):
                ok, why = False, "the same picture as another show"
            if not ok:
                report.append(f"      {where}: refused — {why}")
                continue
            report.append(f"      {where}: {why}, kept and saved here")
            return raw, page, where
        try:
            html = get(page)
            time.sleep(PAUSE)
        except Exception as e:
            report.append(f"      {where}: could not open — {e}")
            continue
        album = bandcamp_album(html, page)
        def try_album(why_not: str) -> None:
            if album and album not in followed and album != page:
                followed.add(album)
                report.append(f"      {where}: {why_not} -- trying its latest album")
                todo.insert(0, ("band's album page", album))
        img = og_image(html, page)
        if not img:
            report.append(f"      {where}: no og:image on the page")
            if where == "ticket page":
                todo[:0] = [("picture on the ticket page", u) for u in page_pictures(html, page)]
            try_album("no picture")
            continue
        try:
            raw = get(img)
            time.sleep(PAUSE)
        except Exception as e:
            report.append(f"      {where}: image would not download — {e} ({img[:80]})")
            if where == "ticket page":
                todo[:0] = [("picture on the ticket page", u) for u in page_pictures(html, page)]
            continue
        ok, why = usable(raw)
        if ok and is_generic(img):
            ok, why = False, "a stand-in, not a picture of the band"
        if ok and any(same_picture(ahash(raw), t) for t in taken):
            ok, why = False, "the same picture as another show"
        if not ok:
            report.append(f"      {where}: refused — {why}")
            try_album("no usable picture")
            continue
        report.append(f"      {where}: {why} from {img[:70]}")
        return raw, img, where
    return None


CARD_FONT = "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"
CARD_FONT_REG = "/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf"


def make_card(show: dict) -> bytes:
    """The last resort, and an honest one: the band's name, the date and the
    room, set in the board's colours. Unique to the show by construction, and
    it says exactly what it is rather than standing a stranger's photo in."""
    from datetime import datetime
    from PIL import Image, ImageDraw, ImageFont

    def font(path, size):
        try:
            return ImageFont.truetype(path, size)
        except Exception:
            return ImageFont.load_default(size=size)

    W = H = 1080
    im = Image.new("RGB", (W, H), (11, 12, 14))
    d = ImageDraw.Draw(im)
    # a stripe of checkerboard top and bottom, the board's ska/punk furniture
    sq = 60
    for y0 in (0, H - sq * 2):
        for row in range(2):
            for col in range(W // sq + 1):
                if (row + col) % 2 == 0:
                    d.rectangle([col * sq, y0 + row * sq, col * sq + sq - 1, y0 + row * sq + sq - 1],
                                fill=(233, 235, 238))
    eyebrow = (show.get("genre") or "Live").upper()
    d.text((90, 250), eyebrow[:34], font=font(CARD_FONT, 30), fill=(232, 103, 42))
    name = (show.get("band") or "").split(" / ")[0].upper()
    words, lines, cur = name.split(), [], ""
    size = 130 if len(name) < 14 else 104 if len(name) < 26 else 84
    f = font(CARD_FONT, size)
    for w in words:
        t = (cur + " " + w).strip()
        if d.textlength(t, font=f) > W - 180 and cur:
            lines.append(cur); cur = w
        else:
            cur = t
    if cur:
        lines.append(cur)
    y = 310
    for ln in lines[:4]:
        d.text((90, y), ln, font=f, fill=(233, 235, 238))
        y += int(size * 1.02)
    try:
        when = datetime.fromisoformat(show["date"]).strftime("%A, %B ") + str(int(show["date"][8:]))
    except Exception:
        when = show.get("date", "")
    d.text((90, y + 30), when, font=font(CARD_FONT, 46), fill=(233, 235, 238))
    where = ", ".join(x for x in (show.get("venue"), show.get("city")) if x)
    d.text((90, y + 92), where, font=font(CARD_FONT_REG, 38), fill=(166, 173, 182))
    d.text((W - 90 - d.textlength("PUNK BC", font=font(CARD_FONT, 24)), H - sq * 2 - 70),
           "PUNK BC", font=font(CARD_FONT, 24), fill=(125, 132, 141))
    out = io.BytesIO()
    im.save(out, "JPEG", quality=88)
    return out.getvalue()


def is_card(show: dict) -> bool:
    return (show.get("image_source") or "").startswith("Made for Punk BC")


def needs_art(show: dict) -> bool:
    im = (show.get("image") or "").strip()
    if not im or is_generic(im):
        return True
    if "mikidrummer.ca/images/shows/" in im:
        return not (ART_DIR / im.rsplit("/", 1)[1].split("?")[0]).exists()
    return True        # someone else's server: bring it home, or replace it


def local_hash(show: dict) -> int | None:
    im = (show.get("image") or "")
    if "mikidrummer.ca/images/shows/" not in im:
        return None
    f = ART_DIR / im.rsplit("/", 1)[1].split("?")[0]
    try:
        return ahash(f.read_bytes())
    except Exception:
        return None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--check", action="store_true", help="report only, write nothing")
    ap.add_argument("--self-test", action="store_true")
    args = ap.parse_args()
    if args.self_test:
        return self_test()

    data = json.loads(DATA.read_text(encoding="utf-8"))
    shows = sorted(data["shows"], key=lambda s: (s.get("date") or "", s.get("band") or ""))
    ART_DIR.mkdir(parents=True, exist_ok=True)

    # Every show must end with its own picture, saved here. A show whose saved
    # picture is the same as an earlier show's counts as having none.
    # Cards are left out of the comparison: they are unique by what they say,
    # but all look alike to a picture hash. They are tried again each run in
    # case real art has appeared, and kept as they are if it has not.
    taken: list[int] = []
    todo = []
    used_names = {(x.get("image") or "").rsplit("/", 1)[-1] for x in shows}
    for s in shows:
        if is_card(s) and not needs_art(s):
            todo.append(s)
            continue
        h = None if needs_art(s) else local_hash(s)
        if h is not None and not any(same_picture(h, t) for t in taken):
            taken.append(h)
        else:
            todo.append(s)
    print(f"{len(todo)} of {len(shows)} shows need their own picture\n")

    got = cards = 0
    found_for, missing = [], []
    for s in todo:
        head = f"{s['date']}  {s['band'][:52]}"
        report: list[str] = []
        found = art_for(s, report, taken)
        print(head)
        for line in report:
            print(line)
        # The whole bill in the name, and a number if it is still taken: two
        # listings that start with the same band on the same night (Metal
        # Church; Metal Church / Armored Saint) wrote one file, and the second
        # show's picture replaced the first's.
        mine = (s.get("image") or "").rsplit("/", 1)[-1]
        base = f"{slug(s['band'])[:60]}-{s['date']}"
        name, n = f"{base}.jpg", 2
        while name in used_names and name != mine:
            name, n = f"{base}-{n}.jpg", n + 1
        used_names.add(name)
        if not found and is_card(s) and not needs_art(s):
            print("      -> no real picture yet; keeping its card\n")
            missing.append(s["band"])
            continue
        if found:
            raw, src, where = found
            print(f"      -> images/shows/{name}  (via the {where})\n")
            got += 1
            found_for.append(s["band"])
        else:
            raw, src, where = make_card(s), "Made for Punk BC: no picture of this show or band could be found.", "card"
            print(f"      -> images/shows/{name}  (a card: nothing unique and right was found)\n")
            cards += 1
            missing.append(s["band"])
        if found:
            taken.append(ahash(raw))
        if not args.check:
            from PIL import Image
            im = Image.open(io.BytesIO(raw)).convert("RGB")
            im.thumbnail((1200, 1200))
            im.save(ART_DIR / name, quality=86, optimize=True, progressive=True)
            s["image"] = f"{SITE}/images/shows/{name}"
            s["image_source"] = src

    if not args.check:
        # What the admin page shows after the button is pressed.
        (ROOT / "data" / "art-report.json").write_text(json.dumps(
            {"when": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()), "found": found_for, "missing": missing},
            indent=1, ensure_ascii=False) + "\n", encoding="utf-8")
        DATA.write_text(json.dumps(data, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"pictures found for {got}, cards made for {cards}"
          + ("  (check only, nothing written)" if args.check else ""))
    return 0


def _bandcamp_checks(checks: list) -> None:
    html = b'<a href="/album/in-n-outlaws">x</a><a href="/album/older">y</a>'
    checks.append(("bandcamp: first album followed",
                   bandcamp_album(html, "https://thegolers.bandcamp.com/")
                   == "https://thegolers.bandcamp.com/album/in-n-outlaws"))
    checks.append(("bandcamp: only on bandcamp", bandcamp_album(html, "https://x.test/") is None))
    full = b'<a href="https://anchoress.bandcamp.com/album/crime">'
    checks.append(("bandcamp: absolute link kept",
                   bandcamp_album(full, "https://anchoress.bandcamp.com/")
                   == "https://anchoress.bandcamp.com/album/crime"))
    checks.append(("a list of sources is tried in order",
                   [u for _, u in candidates({"band": "Diesel Boy", "ticket": ""})][:1]
                   == ["https://en.wikipedia.org/wiki/Diesel_Boy"]))


def _search_checks(checks: list) -> None:
    add = checks.append
    add(("bill: event title dropped", bill("NYE at the Cobalt! w/ Krash, Skraeling, Trenchraid") == ["Krash", "Skraeling", "Trenchraid"]))
    add(("bill: tour title dropped", bill('KT Tunstall: 20th Anniversary "Eye To the Telesope" Tour') == ["KT Tunstall"]))
    add(("bill: festival night", bill("Glacial Mutilation Metal Festival III Night 1: Hedonist, Kelev") == ["Hedonist", "Kelev"]))
    add(("bill: ampersand tried both ways", bill("Greg Rekus, Grotoko, Skellytune & Mervis Blue")[2:] == ["Skellytune & Mervis Blue", "Skellytune", "Mervis Blue"]))
    add(("bill: a with inside a name", bill("Gottleib with Zero Index, and Speak With The Devil") == ["Gottleib", "Zero Index", "Speak With The Devil"]))
    add(("bandcamp: the big version", og_image(b'<meta property="og:image" content="https://f4.bcbits.com/img/0038353019_23.jpg">', "https://x.bandcamp.com/") == "https://f4.bcbits.com/img/0038353019_10.jpg"))
    add(("bill: nothing to look up", bill("Punk Rock Bingo - Hosted by Lance!") == []))
    add(("url: host missing", whole_url("https:///img/a b.jpg", "https://orangetickets.ca/d.php?id=2") == "https://orangetickets.ca/img/a%20b.jpg"))
    add(("url: a good one untouched", whole_url("https://x.test/a.jpg?w=1&h=2", "https://y.test/") == "https://x.test/a.jpg?w=1&h=2"))
    wiki = lambda d: {"query": {"pages": {"1": {"title": "Madball", "description": d, "thumbnail": {"source": "https://u.test/m.jpg"}}}}}
    add(("wikipedia: a band", pick_wikipedia("Madball", wiki("American hardcore punk band")) != ""))
    add(("wikipedia: same name, not a band", pick_wikipedia("Madball", wiki("Line of toy balls")) == ""))
    bc = lambda *r: {"auto": {"results": [{"type": "b", "name": "Bison", "item_url_root": u, "location": l, "genre_name": g} for u, l, g in r]}}
    add(("bandcamp: the local one wins", pick_bandcamp("Bison", bc(("https://a", "Leeds, UK", "metal"), ("https://b", "Vancouver, British Columbia", "metal"))) == ("https://b", True)))
    add(("bandcamp: two strangers is no answer", pick_bandcamp("Bison", bc(("https://a", "Leeds, UK", "metal"), ("https://c", "Ohio", "metal")))[0] == ""))
    dz = lambda fans: {"data": [{"id": 1, "name": "Butcher", "nb_fan": fans, "picture_xl": "https://p.test/artist/x/1.jpg"}]}
    add(("deezer: a rock band", pick_deezer("Butcher", dz(900), lambda i: {"data": [{"genre_id": 464}]}) == ["https://p.test/artist/x/1.jpg"]))
    add(("deezer: some other Butcher", pick_deezer("Butcher", dz(900), lambda i: {"data": [{"genre_id": 116}]}) == []))
    add(("pictures on a page, not the logo", page_pictures(b'<img src="/logo.png"><img class="x" src="img/poster.jpg">', "https://o.test/d.php") == ["https://o.test/img/poster.jpg"]))


def _rule_checks(checks: list) -> None:
    checks.append(("generic: the stock mosh pit", is_generic("https://commons.wikimedia.org/wiki/Special:FilePath/Moshpit2.jpg?width=400")))
    checks.append(("generic: last.fm stand-in", is_generic("https://lastfm.freetls.fastly.net/i/u/300x300/abc")))
    checks.append(("generic: google thumbnail", is_generic("https://encrypted-tbn0.gstatic.com/images?q=x")))
    checks.append(("a band photo is not generic", not is_generic("https://commons.wikimedia.org/wiki/Special:FilePath/Devil_Master.jpg")))
    checks.append(("generic: a Spotify playlist cover", is_generic("https://image-cdn-fa.spotifycdn.com/image/ab67706c0000da84f7")))
    checks.append(("a card is recognised", is_card({"image_source": "Made for Punk BC: no picture"})))
    checks.append(("venue home page is not a show page", not is_show_page("https://rickshawtheatre.com")))
    checks.append(("venue shows list is not a show page", not is_show_page("https://www.commodoreballroom.com/shows")))
    checks.append(("an event page is a show page", is_show_page("https://astoria.pub/events/deathtape-live-in-vancouver/")))
    try:
        from PIL import Image
        card = make_card({"band": "3 Inches of Blood", "date": "2027-01-16", "venue": "Rickshaw Theatre",
                          "city": "Vancouver", "genre": "Heavy Metal"})
        im = Image.open(io.BytesIO(card))
        checks.append(("card is a 1080 square image", im.size == (1080, 1080)))
        other = make_card({"band": "3 Inches of Blood", "date": "2027-01-15", "venue": "Rickshaw Theatre",
                           "city": "Vancouver", "genre": "Heavy Metal"})
        checks.append(("the same band on two nights gets two different cards", card != other))
        a = ahash(card)
        buf = io.BytesIO(); im.resize((540, 540)).save(buf, "JPEG", quality=60)
        checks.append(("a resized copy is the same picture", same_picture(a, ahash(buf.getvalue()))))
        blank = io.BytesIO(); Image.new("RGB", (600, 600), (200, 30, 30)).save(blank, "JPEG")
        checks.append(("a logo on a plain background is refused, a card is not", flat(blank.getvalue()) and not flat(card)))
        checks.append(("a different picture is not", not same_picture(a, ahash(blank.getvalue()))))
    except ImportError:
        pass


def self_test() -> int:
    checks = []
    _bandcamp_checks(checks)
    _rule_checks(checks)
    _search_checks(checks)

    html = b'<meta property="og:image" content="https://x.test/a.jpg">'
    checks.append(("og:image read", og_image(html, "https://x.test/p") == "https://x.test/a.jpg"))

    html = b'<meta content="https://x.test/b.jpg" property="og:image">'
    checks.append(("attributes reversed", og_image(html, "https://x.test/p") == "https://x.test/b.jpg"))

    html = b'<meta property="og:image" content="/rel/c.jpg">'
    checks.append(("relative made absolute",
                   og_image(html, "https://x.test/page") == "https://x.test/rel/c.jpg"))

    html = b'<meta property="og:image" content="//cdn.test/d.jpg">'
    checks.append(("protocol-relative", og_image(html, "https://x.test/p") == "https://cdn.test/d.jpg"))

    checks.append(("no image found", og_image(b"<html></html>", "https://x.test/p") is None))

    ok, why = usable(b"")
    checks.append(("empty refused", not ok))
    ok, why = usable(b"<html>not an image</html>")
    checks.append(("html refused", not ok))

    try:
        from PIL import Image
        buf = io.BytesIO(); Image.new("RGB", (1, 1)).save(buf, "PNG")
        ok, why = usable(buf.getvalue())
        checks.append(("1x1 pixel refused", not ok and "too small" in why))
        buf = io.BytesIO(); Image.new("RGB", (800, 800)).save(buf, "JPEG")
        ok, why = usable(buf.getvalue())
        checks.append(("real image accepted", ok))
    except ImportError:
        checks.append(("Pillow present", False))

    checks.append(("facebook skipped",
                   candidates({"ticket": "https://facebook.com/events/s/x/1/"}) == []))
    checks.append(("ticket page used",
                   candidates({"ticket": "https://gigpit.ca/shows/event:x"})[0][0] == "ticket page"))

    # venue listings: a Commodore-style page, read without the network
    page = b'''<script type="application/ld+json">[{"@context":"https://schema.org","@type":"MusicEvent",
      "name":"Matt Hansen - The Orchid Tour","startDate":"2026-12-01T19:00:00-08:00",
      "image":["https://s1.ticketm.net/dam/a/1/poster_TABLET_LANDSCAPE_LARGE_16_9.jpg"],
      "url":"https://www.commodoreballroom.com/event/abc123",
      "offers":{"url":"https://www.ticketmaster.ca/event/X"}},
      {"@type":"Event","name":"Other Band","startDate":"2026-12-02","image":{"url":"//cdn.test/o.jpg"}}]</script>'''
    evs = _jsonld_events(page)
    checks.append(("venue events read", len(evs) == 2))
    checks.append(("image list read", _event_image(evs[0]).endswith("16_9.jpg")))
    checks.append(("image object read", _event_image(evs[1]) == "https://cdn.test/o.jpg"))
    checks.append(("tour name matches band", same_show("Matt Hansen - The Orchid Tour", "Matt Hansen - The Orchid Tour")))
    checks.append(("headliner matches longer name", same_show("Thievery Corporation", "Thievery Corporation: Live")))
    checks.append(("other band refused", not same_show("Matt Rogers", "Matt Hansen - The Orchid Tour")))
    _VENUE_EVENTS["commodore ballroom"] = evs
    show = {"band": "Matt Hansen - The Orchid Tour", "date": "2026-12-01", "venue": "Commodore Ballroom",
            "ticket": "https://www.ticketmaster.ca/matt-hansen/event/X"}
    c = candidates(show)
    checks.append(("ticketmaster not asked", all("ticketmaster" not in u for _, u in c)))
    checks.append(("venue poster tried, then its event page",
                   [w for w, _ in c] == ["venue listing", "venue's event page"]))
    checks.append(("wrong date not matched",
                   venue_listing(dict(show, date="2026-12-02")) == []))
    _VENUE_EVENTS.clear()

    for name, ok in checks:
        print(("  [ok] " if ok else "  [FAIL] ") + name)
    bad = sum(1 for _, ok in checks if not ok)
    print("self-test:", "passed" if not bad else f"{bad} FAILED")
    return 1 if bad else 0


if __name__ == "__main__":
    sys.exit(main())
