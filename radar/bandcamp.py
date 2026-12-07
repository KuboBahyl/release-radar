"""Bandcamp: who you follow, every label's discography, and each release's tracks.

Uses the public JSON endpoints Bandcamp's own apps use (no login needed):
  fan profile page                              -> fan_id (from the page's data-blob)
  POST /api/fancollection/1/following_bands     -> the labels and artists a fan follows
  POST /api/mobile/24/band_details              -> a label's whole discography with release dates
  POST /api/mobile/24/tralbum_details           -> a release's tracks, preview links, tags, price
Label colours, logo and banner come from the label's own page (data-design).

Bandcamp answers "429 Too Many Requests" when asked too fast (and then blocks your whole
connection for a while), so every request goes through one shared pace (PACE), and after a
429 Radar stops asking Bandcamp anything for 15 minutes.
"""

import gzip
import html as htmllib
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

UA = ("Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/605.1.15 "
      "(KHTML, like Gecko) Version/17.0 Safari/605.1.15")
API = "https://bandcamp.com/api"


class FetchError(Exception):
    def __init__(self, msg, permanent=False, rate_limited=False):
        super().__init__(msg)
        self.permanent = permanent        # True: retrying won't help (gone, private, not a profile)
        self.rate_limited = rate_limited  # True: Bandcamp said "too many requests"


class Pace:
    """At most one request every `interval` seconds across all threads."""

    def __init__(self, interval):
        self.interval = interval
        self.lock = threading.Lock()
        self.next_at = 0.0

    def wait(self):
        with self.lock:
            now = time.monotonic()
            at = max(now, self.next_at)
            self.next_at = at + self.interval
        if at > now:
            time.sleep(at - now)


PACE = Pace(0.4)

# After Bandcamp answers 429 ("too many requests"), Radar sends nothing at all for a while:
# asking again straight away only keeps the block going (for your browser too).
COOLDOWN_SECONDS = 15 * 60
_cooldown_until = [0.0]
SLOW_DOWN = "Bandcamp asked Radar to slow down. Try again in a few minutes."


def cooldown_left():
    return max(0, int(_cooldown_until[0] - time.time()))


def _request(url, payload=None, timeout=25, attempts=2):
    if cooldown_left():
        raise FetchError(SLOW_DOWN, rate_limited=True)
    headers = {"User-Agent": UA, "Accept-Encoding": "gzip", "Accept-Language": "en-US,en;q=0.8"}
    data = None
    if payload is not None:
        data = json.dumps(payload).encode()
        headers["Content-Type"] = "application/json"
    else:
        headers["Accept"] = "text/html,application/xhtml+xml"
    for attempt in range(attempts):
        PACE.wait()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers), timeout=timeout) as r:
                body = r.read()
                if r.headers.get("Content-Encoding") == "gzip":
                    body = gzip.decompress(body)
                return body.decode("utf-8", "replace"), r.geturl()
        except urllib.error.HTTPError as e:
            if e.code in (429, 503):
                _cooldown_until[0] = time.time() + COOLDOWN_SECONDS
                raise FetchError(SLOW_DOWN, rate_limited=True)
            if e.code in (404, 410):
                raise FetchError("Not found on Bandcamp (removed or private)", permanent=True)
            if e.code >= 500 and attempt < attempts - 1:
                time.sleep(3)
                continue
            raise FetchError("Bandcamp returned HTTP %s" % e.code)
        except (urllib.error.URLError, OSError) as e:
            if attempt < attempts - 1:
                time.sleep(2)
                continue
            raise FetchError("Couldn't reach Bandcamp: %s" % getattr(e, "reason", e))
    raise FetchError("Couldn't reach Bandcamp")


def _api(path, payload):
    text, _ = _request(API + path, payload)
    try:
        d = json.loads(text)
    except ValueError:
        raise FetchError("Unexpected answer from Bandcamp")
    if isinstance(d, dict) and d.get("error"):
        raise FetchError(d.get("error_message") or "Bandcamp couldn't find that", permanent=True)
    return d


def _date(s):
    if not s:
        return None
    if isinstance(s, (int, float)):
        return int(s)
    for fmt in ("%d %b %Y %H:%M:%S GMT", "%d %b %Y"):
        try:
            return int(datetime.strptime(s, fmt).replace(tzinfo=timezone.utc).timestamp())
        except ValueError:
            pass
    return None


# --------------------------------------------------------------------------- fan profile

PAGEDATA_RE = re.compile(r'id="pagedata"[^>]*data-blob="([^"]+)"')
PROFILE_RE = re.compile(r"^(?:https?://)?(?:www\.)?bandcamp\.com/([A-Za-z0-9_.\-]+)", re.I)


def normalize_profile(s):
    """'https://bandcamp.com/name/following', 'bandcamp.com/name' or 'name' -> https://bandcamp.com/name"""
    s = (s or "").strip()
    m = PROFILE_RE.match(s)
    name = m.group(1) if m else (s if re.fullmatch(r"[A-Za-z0-9_.\-]+", s) else None)
    return "https://bandcamp.com/%s" % name if name else None


def resolve_fan(profile_url):
    try:
        page, _ = _request(profile_url.rstrip("/") + "/following/artists_and_labels")
    except FetchError as e:
        if e.permanent:
            raise FetchError("There's no Bandcamp profile at %s" % profile_url, permanent=True)
        raise
    m = PAGEDATA_RE.search(page)
    try:
        blob = json.loads(htmllib.unescape(m.group(1))) if m else {}
    except ValueError:
        blob = {}
    fan = blob.get("fan_data") or {}
    if not fan.get("fan_id"):
        raise FetchError("%s isn't a Bandcamp fan profile" % profile_url, permanent=True)
    return {"fan_id": fan["fan_id"], "username": fan.get("username"), "name": fan.get("name") or fan.get("username"),
            "following": fan.get("following_bands_count")}


def _band_url(hints):
    hints = hints or {}
    if hints.get("custom_domain"):
        return "https://%s" % hints["custom_domain"]
    if hints.get("subdomain"):
        return "https://%s.bandcamp.com" % hints["subdomain"]
    return None


def following(fan_id):
    """Every label and artist the fan follows (Bandcamp hands them out 100 at a time)."""
    out, seen = [], set()
    token = "%d:0" % (time.time() + 86400)
    for _ in range(200):
        d = _api("/fancollection/1/following_bands", {"fan_id": fan_id, "older_than_token": token, "count": 100})
        items = d.get("followeers") or d.get("followers") or d.get("items") or []
        for it in items:
            bid = it.get("band_id")
            if not bid or bid in seen:
                continue
            seen.add(bid)
            out.append({
                "band_id": bid,
                "name": (it.get("name") or "").strip() or None,
                "image_id": it.get("image_id"),
                "location": (it.get("location") or "").strip() or None,
                "url": _band_url(it.get("url_hints")),
                "date_followed": _date(it.get("date_followed")),
            })
        nxt = d.get("last_token")
        if not d.get("more_available") or not items or not nxt or nxt == token:
            break
        token = nxt
    return out


# --------------------------------------------------------------------------- discography and tracks

def discography(band_id):
    d = _api("/mobile/24/band_details", {"band_id": band_id})
    releases = []
    for x in d.get("discography") or []:
        kind = x.get("item_type")
        if kind not in ("album", "track") or not x.get("item_id"):
            continue
        releases.append({
            "id": ("a" if kind == "album" else "t") + str(x["item_id"]),
            "item_id": x["item_id"],
            "item_type": kind,
            "band_id": x.get("band_id") or band_id,
            "title": (x.get("title") or "").strip() or None,
            "artist": (x.get("artist_name") or x.get("band_name") or "").strip() or None,
            "art_id": x.get("art_id"),
            "release_date": _date(x.get("release_date")),
        })
    links = []  # their own links (SoundCloud, Instagram, shop…), as listed on their Bandcamp page
    for s in d.get("sites") or []:
        u = s.get("url") if isinstance(s, dict) else s
        if isinstance(u, str) and u.startswith("http") and not any(x["url"] == u for x in links):
            title = (s.get("title") if isinstance(s, dict) else None) or ""
            links.append({"url": u, "title": title.strip()[:60] or None})
    return {
        "name": d.get("name"),
        "url": d.get("bandcamp_url"),
        "location": d.get("location"),
        "bio": (d.get("bio") or "").strip()[:1500] or None,
        "image_id": d.get("bio_image_id"),
        "header_image_id": d.get("header_image_id"),
        "website": links[0]["url"] if links else None,
        "links": links,
        "releases": releases,
    }


def _price(d):
    if d.get("free_download"):
        return "Free"
    p, cur = d.get("price"), d.get("currency") or ""
    try:
        p = float(p)
    except (TypeError, ValueError):
        return None
    if p <= 0:
        return "Name your price" if d.get("is_purchasable") else None
    return ("%s %s" % (("%.2f" % p).rstrip("0").rstrip("."), cur)).strip()


# "Limited Edition 12\" Vinyl", "2xLP", "10 inch", "Lathe cut" (CDs, tapes and shirts don't count)
VINYL_RE = re.compile(r'vinyl|(?<![a-z])(?:\d+\s?x\s?)?lp\b|\d+\s?(?:"|\u201d|\u2033|\'\'|-?inch)|lathe|dubplate', re.I)


NO_DIGITAL_RE = re.compile(r"no\s*(?:digital|download)", re.I)


def has_music(tracks):
    """Whether a release has real tracks to download: some vinyl-only releases list one silent
    placeholder track ("NO DOWNLOAD / NO DIGITAL", half a second) and are still marked digital.
    tracks: [{"title", "duration", "unreleased"}]."""
    real = [t for t in tracks if (t.get("duration") or 0) >= 30 or t.get("unreleased")]
    return bool(real) and not all(NO_DIGITAL_RE.search(t.get("title") or "") for t in tracks)


def _formats(d, tracks):
    """How the release is sold: "digital", "vinyl", "digital,vinyl" or "" (neither, e.g. CD only)."""
    packages = d.get("package_details_lite") or {}
    packages = packages.values() if isinstance(packages, dict) else packages
    vinyl = any(VINYL_RE.search((p or {}).get("title") or "") for p in packages if isinstance(p, dict))
    digital = d.get("has_digital_download")
    if digital is None:
        digital = d.get("is_purchasable") or d.get("free_download")
    digital = digital and has_music(tracks)
    return ",".join(f for f, on in (("digital", digital), ("vinyl", vinyl)) if on)


def release_details(band_id, item_type, item_id):
    """Tracks (with preview links), tags, price and the page URL of one album or track."""
    d = _api("/mobile/24/tralbum_details",
             {"band_id": band_id, "tralbum_type": "t" if item_type == "track" else "a", "tralbum_id": item_id})
    is_pre = bool(d.get("is_preorder"))
    rel_artist = (d.get("tralbum_artist") or (d.get("band") or {}).get("name") or "").strip()
    tracks, streams = [], {}
    for i, t in enumerate(d.get("tracks") or []):
        key = str(t.get("track_id") or (i + 1))
        stream = (t.get("streaming_url") or {}).get("mp3-128")
        if stream and t.get("is_streamable", True):
            streams[key] = stream
        else:
            stream = None
        art = (t.get("band_name") or "").strip()
        tracks.append({
            "key": key,
            "n": t.get("track_num") or (i + 1),
            "title": t.get("title") or "Untitled",
            "artist": art if art and art.lower() != rel_artist.lower() else None,
            "duration": round(t.get("duration") or 0, 1),
            "link": t.get("track_url"),
            "streamable": bool(stream),
            "unreleased": is_pre and not stream,
        })
    title = d.get("title")
    # Bandcamp also tags releases with the artist / label / title; those aren't genres.
    names = {(n or "").strip().lower() for n in (rel_artist, title, d.get("label"), (d.get("band") or {}).get("name"))}
    tags, seen = [], set()
    for tg in d.get("tags") or []:
        n = (tg.get("name") if isinstance(tg, dict) else tg) or ""
        n = n.strip()
        if n and n.lower() not in names and n.lower() not in seen:
            seen.add(n.lower())
            tags.append(n)
    return {
        "url": d.get("bandcamp_url"),
        "title": title,
        "artist": rel_artist or None,
        "art_id": d.get("art_id"),
        "release_date": _date(d.get("release_date")),
        "is_preorder": is_pre,
        "label": d.get("label"),
        "tags": tags[:12],
        "price": _price(d),
        "physical": bool(d.get("package_details_lite")),
        "formats": _formats(d, tracks),
        "tracks": tracks,
        "streams": streams,
    }


def stream_issued(stream_url):
    """Unix time Bandcamp signed this preview link (its ts= parameter), or 0 if unknown."""
    try:
        q = urllib.parse.parse_qs(urllib.parse.urlsplit(stream_url).query)
        return int(q.get("ts", ["0"])[0])
    except (ValueError, TypeError):
        return 0


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *a, **k):
        return None


_NO_REDIRECT = urllib.request.build_opener(_NoRedirect)


def resolve_stream(stream_url):
    """Bandcamp's preview links bounce once through bandcamp.com to its media server. Follow that
    bounce here (one paced request, the same one the player would make) and return the final
    link, so the player and the waveform can both use it without asking bandcamp.com again."""
    if urllib.parse.urlsplit(stream_url).hostname not in ("bandcamp.com", "www.bandcamp.com"):
        return stream_url
    if cooldown_left():
        raise FetchError(SLOW_DOWN, rate_limited=True)
    PACE.wait()
    try:
        with _NO_REDIRECT.open(urllib.request.Request(stream_url, headers={"User-Agent": UA}), timeout=20) as r:
            return r.geturl()
    except urllib.error.HTTPError as e:
        loc = e.headers.get("Location") if e.headers else None
        if e.code in (301, 302, 303, 307, 308) and loc:
            return urllib.parse.urljoin(stream_url, loc)
        if e.code in (429, 503):
            _cooldown_until[0] = time.time() + COOLDOWN_SECONDS
            raise FetchError(SLOW_DOWN, rate_limited=True)
        raise FetchError("Bandcamp returned HTTP %s for the preview" % e.code, permanent=e.code in (404, 410))
    except (urllib.error.URLError, OSError) as e:
        raise FetchError("Couldn't reach Bandcamp: %s" % getattr(e, "reason", e))


def download(url, max_bytes, timeout=60, start=None, length=None):
    """A preview file's bytes, for its waveform and tempo; only those are kept, never the audio.
    With start and length, just that part of the file (a stretch of the track for its tempo)."""
    if cooldown_left():
        raise FetchError(SLOW_DOWN, rate_limited=True)
    headers = {"User-Agent": UA}
    if start is not None:
        headers["Range"] = "bytes=%d-%d" % (start, start + length - 1)
        max_bytes = length
    try:
        with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=timeout) as r:
            if start is not None and r.status != 206:  # the server sent the whole file: skip to the part
                r.read(start)
                return r.read(length)
            if int(r.headers.get("Content-Length") or 0) > max_bytes:
                raise FetchError("Too long for a waveform", permanent=True)
            data = r.read(max_bytes + 1)
    except urllib.error.HTTPError as e:
        if e.code in (429, 503):
            _cooldown_until[0] = time.time() + COOLDOWN_SECONDS
            raise FetchError(SLOW_DOWN, rate_limited=True)
        raise FetchError("The preview returned HTTP %s" % e.code, permanent=e.code in (404, 410, 416))
    except (urllib.error.URLError, OSError) as e:
        raise FetchError("Couldn't reach Bandcamp: %s" % getattr(e, "reason", e))
    if len(data) > max_bytes:
        raise FetchError("Too long for a waveform", permanent=True)
    return data


# --------------------------------------------------------------------------- label page look

DESIGN_RE = re.compile(r'data-design="([^"]*)"')
HEADER_RE = re.compile(r'id="customHeader".*?<img src="https://f4\.bcbits\.com/img/(\d+)_\d+\.\w+"(?: width="(\d+)" height="(\d+)")?', re.S)
PHOTO_RE = re.compile(r'class="popupImage"[^>]*href="https://f4\.bcbits\.com/img/(\d+)_\d+\.\w+"')
PHOTO_RE2 = re.compile(r'<img[^>]*class="band-photo"[^>]*src="https://f4\.bcbits\.com/img/(\d+)_\d+\.\w+"')


def label_style(url):
    """Colours, logo and banner from a label's own Bandcamp page."""
    page, _ = _request(url.rstrip("/") + "/music")
    colors = {}
    m = DESIGN_RE.search(page)
    if m:
        try:
            d = json.loads(htmllib.unescape(m.group(1)))
            for k in ("bg_color", "text_color", "secondary_text_color", "link_color", "body_color", "navbar_bg_color"):
                if d.get(k):
                    colors[k.replace("_color", "")] = "#" + str(d[k]).lstrip("#")
        except ValueError:
            pass
    header = HEADER_RE.search(page)
    photo = PHOTO_RE.search(page) or PHOTO_RE2.search(page)
    return {
        "colors": colors,
        "image_id": int(photo.group(1)) if photo else None,
        "header_image_id": int(header.group(1)) if header else None,
        "header_w": int(header.group(2)) if header and header.group(2) else None,
        "header_h": int(header.group(3)) if header and header.group(3) else None,
    }


# --------------------------------------------------------------------------- country

US_STATES = {
    "alabama", "alaska", "arizona", "arkansas", "california", "colorado", "connecticut", "delaware", "florida",
    "georgia", "hawaii", "idaho", "illinois", "indiana", "iowa", "kansas", "kentucky", "louisiana", "maine",
    "maryland", "massachusetts", "michigan", "minnesota", "mississippi", "missouri", "montana", "nebraska",
    "nevada", "new hampshire", "new jersey", "new mexico", "new york", "north carolina", "north dakota", "ohio",
    "oklahoma", "oregon", "pennsylvania", "rhode island", "south carolina", "south dakota", "tennessee", "texas",
    "utah", "vermont", "virginia", "washington", "west virginia", "wisconsin", "wyoming", "district of columbia",
    "washington, d.c.", "puerto rico",
}
CA_PROVINCES = {"ontario", "quebec", "british columbia", "alberta", "manitoba", "saskatchewan", "nova scotia",
                "new brunswick", "newfoundland and labrador", "prince edward island"}


def country(location):
    """'Berlin, Germany' -> 'Germany'; 'Detroit, Michigan' -> 'USA'; 'Toronto, Ontario' -> 'Canada'."""
    if not location:
        return None
    parts = [p.strip() for p in location.split(",") if p.strip()]
    if not parts:
        return None
    last = parts[-1]
    if len(parts) >= 2 and last.lower() == "georgia" and parts[0].lower() in ("atlanta", "savannah", "athens", "augusta", "macon"):
        return "USA"
    if last.lower() == "georgia":
        return "Georgia"
    if last.lower() in US_STATES:
        return "USA"
    if last.lower() in CA_PROVINCES:
        return "Canada"
    return last
