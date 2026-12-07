"""SQLite storage. One short-lived connection per call keeps threads simple.

labels          the labels and artists your Bandcamp profile follows (by band_id)
releases        every release on their pages, keyed "a<album id>" / "t<track id>"
release_labels  which followed labels list a release (a release can be on a label's
                page and on the artist's own page; releases.label_id is the one shown)
track_flags     Interested / played per track
waveforms       each played track's waveform (loudness in 1000 slices), kept for good
tempos          each measured track's tempo (BPM, or none when there's no steady beat) and key (or
                none when there's no clear one), kept for good, and the tempo and key you typed in
                where the measured ones were off
"""

import json
import os
import shutil
import sqlite3
import threading
import time
from contextlib import contextmanager

from . import bandcamp
from .config import GMAIL_BACKUP

SCHEMA_VERSION = 3
YEAR = 365 * 86400

SCHEMA = """
CREATE TABLE IF NOT EXISTS labels (
  band_id         INTEGER PRIMARY KEY,
  name            TEXT,
  url             TEXT,
  image_id        INTEGER,
  location        TEXT,
  date_followed   INTEGER,
  followed        INTEGER DEFAULT 1,     -- 0: you unfollowed it on Bandcamp
  first_seen      INTEGER,
  favourite       INTEGER DEFAULT 0,
  hidden          INTEGER DEFAULT 0,
  header_image_id INTEGER,
  header_w        INTEGER,
  header_h        INTEGER,
  bio             TEXT,
  website         TEXT,
  links           TEXT,                  -- their links from Bandcamp (json: [{url, title}])
  colors          TEXT,                  -- their page colours (json)
  style_at        INTEGER,               -- when colours/logo/banner were read from their page
  checked_at      INTEGER,               -- when the discography was last read
  check_error     TEXT
);
CREATE TABLE IF NOT EXISTS releases (
  id            TEXT PRIMARY KEY,        -- a<album id> / t<track id>
  item_id       INTEGER,
  item_type     TEXT,
  band_id       INTEGER,                 -- the Bandcamp page the release lives on
  label_id      INTEGER,                 -- the followed label it's shown under
  title         TEXT,
  artist        TEXT,
  art_id        INTEGER,
  release_date  INTEGER,
  url           TEXT,
  label_text    TEXT,
  tags          TEXT,
  price         TEXT,
  physical      INTEGER DEFAULT 0,       -- has vinyl, CD or tape (before formats was read)
  formats       TEXT,                    -- "digital", "vinyl", "digital,vinyl" or ""; NULL: not read yet
  is_preorder   INTEGER DEFAULT 0,
  tracks        TEXT,
  details_at    INTEGER,
  details_error TEXT,
  first_seen    INTEGER,
  interested    INTEGER DEFAULT 0,
  interested_at INTEGER,
  dismissed     INTEGER DEFAULT 0
);
CREATE INDEX IF NOT EXISTS releases_date ON releases(release_date DESC);
CREATE INDEX IF NOT EXISTS releases_label ON releases(label_id);
CREATE TABLE IF NOT EXISTS release_labels (
  release_id TEXT,
  label_id   INTEGER,
  PRIMARY KEY (release_id, label_id)
);
CREATE INDEX IF NOT EXISTS release_labels_label ON release_labels(label_id);
CREATE TABLE IF NOT EXISTS track_flags (
  release_id    TEXT,
  track_key     TEXT,
  interested    INTEGER DEFAULT 0,
  interested_at INTEGER,
  played        INTEGER DEFAULT 0,
  PRIMARY KEY (release_id, track_key)
);
CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT);
CREATE TABLE IF NOT EXISTS waveforms (
  release_id    TEXT,
  track_key     TEXT,
  peaks         TEXT,                    -- json list of 0–255
  made_at       INTEGER,
  PRIMARY KEY (release_id, track_key)
);
CREATE TABLE IF NOT EXISTS tempos (
  release_id    TEXT,
  track_key     TEXT,
  bpm           REAL,                    -- 100–200 (the app halves/doubles it into your range); NULL: no steady beat
  clarity       REAL,                    -- how clearly the beat stood out
  made_at       INTEGER,
  manual        INTEGER,                 -- the tempo you typed in (0–999), shown as it is
  mkey          INTEGER,                 -- key: 0–11 C…B major, 12–23 C…B minor, -1 no clear key; NULL: not measured
  key_match     REAL,                    -- how well that key matched
  key_manual    INTEGER,                 -- the key you typed in (0–23)
  PRIMARY KEY (release_id, track_key)
);
"""

_lock = threading.RLock()
_path = None


@contextmanager
def conn():
    with _lock:
        c = sqlite3.connect(_path, timeout=30)
        c.row_factory = sqlite3.Row
        try:
            yield c
            c.commit()
        finally:
            c.close()


def init(path):
    global _path
    _path = path
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with conn() as c:
        c.execute("PRAGMA journal_mode=WAL")
        c.execute("CREATE TABLE IF NOT EXISTS meta (k TEXT PRIMARY KEY, v TEXT)")
        old = {r["name"] for r in c.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        release_cols = {r["name"] for r in c.execute("PRAGMA table_info(releases)")} if "releases" in old else set()
    if release_cols and "id" not in release_cols:
        _migrate_from_email_version(path)
    with conn() as c:
        c.executescript(SCHEMA)
        label_cols = {r["name"] for r in c.execute("PRAGMA table_info(labels)")}
        if "links" not in label_cols:
            c.execute("ALTER TABLE labels ADD COLUMN links TEXT")
        tempo_cols = {r["name"] for r in c.execute("PRAGMA table_info(tempos)")}
        for col, kind in (("manual", "INTEGER"), ("mkey", "INTEGER"), ("key_match", "REAL"), ("key_manual", "INTEGER")):
            if col not in tempo_cols:
                c.execute("ALTER TABLE tempos ADD COLUMN %s %s" % (col, kind))
        if "formats" not in {r["name"] for r in c.execute("PRAGMA table_info(releases)")}:
            c.execute("ALTER TABLE releases ADD COLUMN formats TEXT")
            # Read before Radar told digital from vinyl: without vinyl/CD/tape it's digital if it's
            # for sale. The others are read again when they come up (only those, so few requests).
            c.execute("UPDATE releases SET formats=CASE WHEN price IS NOT NULL THEN 'digital' ELSE '' END "
                      "WHERE details_at IS NOT NULL AND physical=0")
    if (get_meta("tempo_method") or 1) < 2:
        # the first tempo finder gave up on tracks with a breakdown in the wrong place: try those again
        with conn() as c:
            c.execute("DELETE FROM tempos WHERE bpm IS NULL")
        set_meta("tempo_method", 2)
    set_meta("schema", SCHEMA_VERSION)


def _migrate_from_email_version(path):
    """Digger 1 (this app before it was Radar) kept releases found in Gmail, keyed by URL. Keep a copy of that database, then
    carry over what you marked (Interested, Hidden, played tracks) and the label looks."""
    backup = os.path.join(os.path.dirname(path), GMAIL_BACKUP)
    if not os.path.exists(backup):
        src, dst = sqlite3.connect(path), sqlite3.connect(backup)
        with dst:
            src.backup(dst)
        src.close()
        dst.close()
    now = int(time.time())
    with conn() as c:
        for ix in ("releases_first_seen", "releases_label"):
            c.execute("DROP INDEX IF EXISTS %s" % ix)
        for t in ("releases", "labels", "track_flags"):
            c.execute("DROP TABLE IF EXISTS v2_%s" % t)
            c.execute("ALTER TABLE %s RENAME TO v2_%s" % (t, t))
        c.execute("DROP TABLE IF EXISTS emails")
        c.executescript(SCHEMA)
        # Label looks (colours, logo, banner) so they don't have to be read again.
        band_by_url = {}
        for l in c.execute("SELECT * FROM v2_labels WHERE band_id IS NOT NULL"):
            band_by_url[l["url"]] = l["band_id"]
            c.execute(
                "INSERT OR IGNORE INTO labels(band_id, name, url, image_id, location, followed, first_seen, "
                "header_image_id, header_w, header_h, bio, website, colors, style_at) "
                "VALUES(?,?,?,?,?,0,?,?,?,?,?,?,?,?)",
                (l["band_id"], l["name"], l["url"], l["image_id"], l["location"], now, l["header_image_id"],
                 l["header_w"], l["header_h"], l["bio"], l["website"], l["colors"], l["fetched_at"]))
        # Releases you marked. Everything else comes back from the labels' discographies.
        flagged = c.execute(
            "SELECT r.* FROM v2_releases r WHERE r.tralbum_id IS NOT NULL AND (r.interested=1 OR r.dismissed=1 OR "
            "EXISTS(SELECT 1 FROM v2_track_flags t WHERE t.release_url=r.url AND (t.interested=1 OR t.played=1)))"
        ).fetchall()
        id_by_url = {}
        for r in flagged:
            rid = ("t" if r["rtype"] == "track" else "a") + str(r["tralbum_id"])
            id_by_url[r["url"]] = rid
            label_id = band_by_url.get(r["label_url"])
            c.execute(
                "INSERT OR IGNORE INTO releases(id, item_id, item_type, band_id, label_id, title, artist, art_id, "
                "release_date, url, tags, price, is_preorder, tracks, details_at, first_seen, interested, "
                "interested_at, dismissed) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
                (rid, r["tralbum_id"], r["rtype"] or "album", label_id, label_id, r["title"], r["artist"],
                 r["art_id"], r["release_date"], r["url"], r["tags"], r["price"], r["is_preorder"], r["tracks"],
                 r["enriched_at"], r["first_seen"] or now, r["interested"], r["interested_at"], r["dismissed"]))
            if label_id:
                c.execute("INSERT OR IGNORE INTO release_labels(release_id, label_id) VALUES(?,?)", (rid, label_id))
        for t in c.execute("SELECT * FROM v2_track_flags").fetchall():
            rid = id_by_url.get(t["release_url"])
            if rid:
                c.execute("INSERT OR IGNORE INTO track_flags(release_id, track_key, interested, interested_at, played) "
                          "VALUES(?,?,?,?,?)", (rid, t["track_key"], t["interested"], t["interested_at"], t["played"]))
        for t in ("releases", "labels", "track_flags"):
            c.execute("DROP TABLE v2_%s" % t)
        c.execute("DELETE FROM meta WHERE k NOT IN ('schema')")
    with conn() as c:
        c.execute("VACUUM")


# ---------- meta ----------

def get_meta(k, default=None):
    with conn() as c:
        r = c.execute("SELECT v FROM meta WHERE k=?", (k,)).fetchone()
    if not r:
        return default
    v = json.loads(r["v"])
    return default if v is None else v


def set_meta(k, v):
    with conn() as c:
        c.execute("INSERT OR REPLACE INTO meta(k, v) VALUES(?, ?)", (k, json.dumps(v)))


# ---------- follows ----------

def save_follows(follows):
    """Store who the profile follows. Returns (new band_ids, unfollowed band_ids)."""
    now = int(time.time())
    with conn() as c:
        known = {r["band_id"]: r["followed"] for r in c.execute("SELECT band_id, followed FROM labels")}
        new, ids = [], set()
        for f in follows:
            ids.add(f["band_id"])
            if f["band_id"] in known:
                if not known[f["band_id"]]:
                    new.append(f["band_id"])  # followed again (or carried over from the Gmail version)
                c.execute("UPDATE labels SET name=COALESCE(?, name), url=COALESCE(?, url), "
                          "image_id=COALESCE(?, image_id), location=COALESCE(?, location), date_followed=?, "
                          "followed=1 WHERE band_id=?",
                          (f["name"], f["url"], f["image_id"], f["location"], f["date_followed"], f["band_id"]))
            else:
                new.append(f["band_id"])
                c.execute("INSERT INTO labels(band_id, name, url, image_id, location, date_followed, followed, "
                          "first_seen) VALUES(?,?,?,?,?,?,1,?)",
                          (f["band_id"], f["name"], f["url"], f["image_id"], f["location"], f["date_followed"], now))
        gone = [b for b, followed in known.items() if followed and b not in ids]
        for b in gone:
            c.execute("UPDATE labels SET followed=0 WHERE band_id=?", (b,))
    return new, gone


def labels_to_check(mode, new_ids, quiet=8):
    """Which labels to read now, in order.

    first    new follows and labels never read yet (a fresh start, or finishing one that stopped)
    refresh  those, plus every label with a release in the last 12 months (or one announced),
             plus the `quiet` other labels that were read longest ago
    """
    now = int(time.time())
    with conn() as c:
        rows = c.execute(
            "SELECT l.band_id, l.checked_at, MAX(r.release_date) AS newest "
            "FROM labels l LEFT JOIN release_labels rl ON rl.label_id=l.band_id "
            "LEFT JOIN releases r ON r.id=rl.release_id WHERE l.followed=1 GROUP BY l.band_id "
            "ORDER BY newest DESC").fetchall()
    known = {r["band_id"] for r in rows}
    out = [b for b in new_ids if b in known]
    seen = set(out)

    def add(band_id):
        if band_id not in seen:
            seen.add(band_id)
            out.append(band_id)

    for r in rows:
        if r["checked_at"] is None:
            add(r["band_id"])
    if mode == "first":
        return out
    for r in rows:
        if (r["newest"] or 0) > now - YEAR:
            add(r["band_id"])
    rest = sorted((r for r in rows if r["band_id"] not in seen), key=lambda r: r["checked_at"] or 0)
    for r in rest[:quiet]:
        add(r["band_id"])
    return out


def label_is_stale(band_id, age=86400):
    """True if this followed label wasn't read in the last `age` seconds (or its links never were)."""
    with conn() as c:
        r = c.execute("SELECT checked_at, links FROM labels WHERE band_id=? AND followed=1", (band_id,)).fetchone()
    return bool(r) and ((r["checked_at"] or 0) < time.time() - age or r["links"] is None)


def get_label_ref(band_id):
    with conn() as c:
        r = c.execute("SELECT band_id, name, url, style_at FROM labels WHERE band_id=?", (band_id,)).fetchone()
    return dict(r) if r else None


def save_discography(band_id, info):
    """Merge a label's discography. Releases that left their page go (unless you marked them)."""
    now = int(time.time())
    with conn() as c:
        c.execute("UPDATE labels SET url=COALESCE(?, url), location=COALESCE(location, ?), bio=?, "
                  "header_image_id=COALESCE(?, header_image_id), website=?, links=?, image_id=COALESCE(image_id, ?), "
                  "name=COALESCE(name, ?), checked_at=?, check_error=NULL WHERE band_id=?",
                  (info.get("url"), info.get("location"), info.get("bio"), info.get("header_image_id"),
                   info.get("website"), json.dumps(info.get("links") or []), info.get("image_id"), info.get("name"),
                   now, band_id))
        new = 0
        ids = set()
        for r in info["releases"]:
            ids.add(r["id"])
            old = c.execute("SELECT label_id, band_id, release_date, details_at FROM releases WHERE id=?",
                            (r["id"],)).fetchone()
            if old is None:
                new += 1
                c.execute("INSERT INTO releases(id, item_id, item_type, band_id, label_id, title, artist, art_id, "
                          "release_date, first_seen) VALUES(?,?,?,?,?,?,?,?,?,?)",
                          (r["id"], r["item_id"], r["item_type"], r["band_id"], band_id, r["title"], r["artist"],
                           r["art_id"], r["release_date"], now))
            else:
                label_id = old["label_id"]
                # Prefer showing a release under its label rather than under the artist's own page.
                if label_id is None or (label_id == r["band_id"] and band_id != r["band_id"]):
                    label_id = band_id
                moved = r["release_date"] and old["release_date"] and r["release_date"] != old["release_date"]
                c.execute("UPDATE releases SET item_id=?, item_type=?, band_id=?, label_id=?, "
                          "title=COALESCE(?, title), artist=COALESCE(?, artist), art_id=COALESCE(?, art_id), "
                          "release_date=COALESCE(?, release_date), details_at=CASE WHEN ? THEN NULL ELSE details_at END "
                          "WHERE id=?",
                          (r["item_id"], r["item_type"], r["band_id"], label_id, r["title"], r["artist"], r["art_id"],
                           r["release_date"], 1 if moved else 0, r["id"]))
            c.execute("INSERT OR IGNORE INTO release_labels(release_id, label_id) VALUES(?,?)", (r["id"], band_id))
        linked = {x["release_id"] for x in c.execute("SELECT release_id FROM release_labels WHERE label_id=?",
                                                     (band_id,))}
        # An empty answer for a label that had plenty is more likely a hiccup than a wiped page.
        if ids or len(linked) <= 3:
            for rid in linked - ids:
                c.execute("DELETE FROM release_labels WHERE release_id=? AND label_id=?", (rid, band_id))
                other = c.execute("SELECT label_id FROM release_labels WHERE release_id=? LIMIT 1", (rid,)).fetchone()
                keep = c.execute("SELECT 1 FROM releases r WHERE r.id=? AND " + INTERESTED_SQL, (rid,)).fetchone()
                if other:
                    c.execute("UPDATE releases SET label_id=? WHERE id=? AND label_id=?",
                              (other["label_id"], rid, band_id))
                elif not keep:
                    c.execute("DELETE FROM releases WHERE id=?", (rid,))
                    c.execute("DELETE FROM track_flags WHERE release_id=?", (rid,))
    return new


def save_check_error(band_id, err):
    with conn() as c:
        c.execute("UPDATE labels SET checked_at=COALESCE(checked_at, 0), check_error=? WHERE band_id=?",
                  (str(err)[:300], band_id))


def labels_needing_style(limit=50):
    with conn() as c:
        rows = c.execute("SELECT band_id, url FROM labels WHERE followed=1 AND style_at IS NULL AND url IS NOT NULL "
                         "ORDER BY first_seen DESC LIMIT ?", (limit,)).fetchall()
    return [dict(r) for r in rows]


def save_style(band_id, style):
    now = int(time.time())
    with conn() as c:
        if style is None:
            c.execute("UPDATE labels SET style_at=? WHERE band_id=?", (now, band_id))
            return
        c.execute("UPDATE labels SET colors=?, image_id=COALESCE(?, image_id), "
                  "header_image_id=COALESCE(?, header_image_id), header_w=?, header_h=?, style_at=? WHERE band_id=?",
                  (json.dumps(style.get("colors") or {}), style.get("image_id"), style.get("header_image_id"),
                   style.get("header_w"), style.get("header_h"), now, band_id))


def set_label_flags(band_id, favourite=None, hidden=None):
    with conn() as c:
        if favourite is not None:
            c.execute("UPDATE labels SET favourite=? WHERE band_id=?", (1 if favourite else 0, band_id))
        if hidden is not None:
            c.execute("UPDATE labels SET hidden=? WHERE band_id=?", (1 if hidden else 0, band_id))


def forget_profile():
    """A different Bandcamp profile: start over, but keep what you marked as Interested."""
    with conn() as c:
        c.execute("DELETE FROM releases WHERE interested=0 AND NOT EXISTS(SELECT 1 FROM track_flags t "
                  "WHERE t.release_id=releases.id AND t.interested=1)")
        c.execute("UPDATE releases SET label_id=NULL, dismissed=0")
        c.execute("DELETE FROM release_labels")
        c.execute("DELETE FROM labels")
        c.execute("DELETE FROM track_flags WHERE interested=0")
        c.execute("DELETE FROM meta WHERE k NOT IN ('schema')")


# ---------- releases ----------

INTERESTED_SQL = ("(r.interested=1 OR EXISTS(SELECT 1 FROM track_flags t "
                  "WHERE t.release_id=r.id AND t.interested=1))")
SHOWN_LABEL = "(l.followed=1 AND l.hidden=0)"


def _needs_details(r, now):
    if not r["details_at"]:
        return True
    if r["physical"] and r["formats"] is None:
        return True  # read before Radar told vinyl from CD and tape
    if r["release_date"] and r["release_date"] > now - 2 * 86400 and r["details_at"] < now - 86400:
        return True  # upcoming or just out: tracks unlock over time
    return bool(r["is_preorder"] and r["release_date"] and r["release_date"] <= now and r["details_at"] < r["release_date"])


def _hydrate(c, rows):
    now = int(time.time())
    ids = [r["id"] for r in rows]
    flags, bpms = {}, {}
    if ids:
        q = "SELECT * FROM track_flags WHERE release_id IN (%s)" % ",".join("?" * len(ids))
        for f in c.execute(q, ids):
            flags.setdefault(f["release_id"], {})[f["track_key"]] = f
        q = ("SELECT release_id, track_key, bpm, clarity, manual, mkey, key_manual FROM tempos "
             "WHERE release_id IN (%s)" % ",".join("?" * len(ids)))
        for t in c.execute(q, ids):
            bpms.setdefault(t["release_id"], {})[t["track_key"]] = t
    out = []
    for r in rows:
        d = {k: r[k] for k in r.keys() if not k.startswith("l_")}
        d["tags"] = json.loads(d["tags"]) if d["tags"] else []
        d["tracks"] = json.loads(d["tracks"]) if d["tracks"] else []
        d["rtype"] = d["item_type"]
        fl, bp = flags.get(d["id"], {}), bpms.get(d["id"], {})
        for t in d["tracks"]:
            f = fl.get(t["key"])
            t["interested"] = bool(f and f["interested"])
            t["played"] = bool(f and f["played"])
            m = bp.get(str(t["key"]))
            if m:
                if m["clarity"] is not None:
                    t["bpm"] = m["bpm"] or 0  # 0: measured, no steady beat found (shows ???)
                if m["manual"] is not None:
                    t["bpm_manual"] = m["manual"]
                if m["mkey"] is not None:
                    t["mkey"] = m["mkey"]  # -1: measured, no clear key (shows --)
                if m["key_manual"] is not None:
                    t["mkey_manual"] = m["key_manual"]
        d["needs_details"] = _needs_details(r, now)
        d["label"] = r["l_band_id"] and {
            "band_id": r["l_band_id"], "name": r["l_name"], "image_id": r["l_image_id"], "cover_art": r["l_cover"],
            "url": r["l_url"],
            "location": r["l_location"], "colors": json.loads(r["l_colors"]) if r["l_colors"] else {},
            "hidden": bool(r["l_hidden"]), "followed": bool(r["l_followed"]), "favourite": bool(r["l_favourite"]),
        }
        out.append(d)
    return out


# A label without a profile picture shows the cover of its latest release instead.
LATEST_COVER = ("SELECT r2.art_id FROM release_labels rl2 JOIN releases r2 ON r2.id = rl2.release_id "
                "WHERE rl2.label_id = %s AND r2.art_id IS NOT NULL AND r2.art_id != 0 "
                "ORDER BY r2.release_date > CAST(strftime('%%s', 'now') AS INTEGER), r2.release_date DESC LIMIT 1")

SELECT_RELEASES = ("SELECT r.*, l.band_id AS l_band_id, l.name AS l_name, l.image_id AS l_image_id, l.url AS l_url, "
                   "l.location AS l_location, l.colors AS l_colors, l.hidden AS l_hidden, l.followed AS l_followed, "
                   "l.favourite AS l_favourite, "
                   "CASE WHEN l.image_id IS NULL OR l.image_id = 0 THEN (" + LATEST_COVER % "l.band_id" + ") END AS l_cover "
                   "FROM releases r LEFT JOIN labels l ON l.band_id = r.label_id")


def _where(view, q, label_id, favourites, unheard=False):
    now = int(time.time())
    where, args = [], []
    if view == "label":
        where.append("r.dismissed=0 AND EXISTS(SELECT 1 FROM release_labels rl WHERE rl.release_id=r.id AND rl.label_id=?)")
        args.append(label_id)
    elif view == "interested":
        where.append(INTERESTED_SQL)
    elif view == "hidden":
        where.append("(r.dismissed=1 OR (l.followed=1 AND l.hidden=1))")
    elif view == "upcoming":
        where.append("r.dismissed=0 AND " + SHOWN_LABEL + " AND r.release_date > ?")
        args.append(now)
    else:  # releases: what's out already
        where.append("r.dismissed=0 AND " + SHOWN_LABEL + " AND (r.release_date IS NULL OR r.release_date <= ?)")
        args.append(now)
    if favourites:
        where.append("l.favourite=1")
    if unheard:  # none of its tracks listened to yet
        where.append("NOT EXISTS(SELECT 1 FROM track_flags t WHERE t.release_id=r.id AND t.played=1)")
    for word in (q or "").lower().split():
        where.append("lower(COALESCE(r.title,'')||' '||COALESCE(r.artist,'')||' '||COALESCE(l.name,'')||' '||"
                     "COALESCE(r.tags,'')||' '||COALESCE(r.tracks,'')) LIKE ?")
        args.append("%" + word + "%")
    return " AND ".join(where), args


def releases_page(view="releases", q="", offset=0, limit=10, label_id=None, favourites=False, whole_days=False,
                  unheard=False):
    """One page of a list. whole_days (newest first only): at least `limit` releases, plus the rest of
    the last day's, so a day is never split across pages."""
    if view in ("incoming", "preorder"):
        view = "upcoming"
    where, args = _where(view, q, label_id, favourites, unheard)
    if view == "upcoming":
        order = "r.release_date ASC, r.id"
    else:
        order = "COALESCE(r.release_date, 0) DESC, r.id DESC"
    count_sql = "SELECT COUNT(*) FROM releases r LEFT JOIN labels l ON l.band_id = r.label_id WHERE "
    page_sql = "%s WHERE %s ORDER BY %s LIMIT ? OFFSET ?" % (SELECT_RELEASES, where, order)
    with conn() as c:
        total = c.execute(count_sql + where, args).fetchone()[0]
        rows = c.execute(page_sql, args + [limit, offset]).fetchall()
        if whole_days and view != "upcoming" and len(rows) == limit:
            last = rows[-1]["release_date"] or 0
            day_start = last - last % 86400  # release dates are calendar days in UTC
            upto = c.execute(count_sql + where + " AND COALESCE(r.release_date, 0) >= ?",
                             args + [day_start]).fetchone()[0]
            extra = upto - offset - len(rows)
            if extra > 0:
                rows += c.execute(page_sql, args + [extra, offset + len(rows)]).fetchall()
        return {"releases": _hydrate(c, rows), "total": total, "offset": offset,
                "has_more": offset + len(rows) < total}


def get_release(rid):
    with conn() as c:
        r = c.execute(SELECT_RELEASES + " WHERE r.id=?", (rid,)).fetchone()
        return _hydrate(c, [r])[0] if r else None


def get_releases(ids):
    if not ids:
        return []
    with conn() as c:
        rows = c.execute(SELECT_RELEASES + " WHERE r.id IN (%s)" % ",".join("?" * len(ids)), list(ids)).fetchall()
        return _hydrate(c, rows)


def release_ref(rid):
    with conn() as c:
        r = c.execute("SELECT id, item_id, item_type, band_id, label_id, release_date, details_at, is_preorder "
                      "FROM releases WHERE id=?", (rid,)).fetchone()
    return dict(r) if r else None


def releases_to_prefetch(limit=40):
    """The first screens of Releases and everything coming up, so they open with tracks ready."""
    now = int(time.time())
    with conn() as c:
        rows = c.execute(
            "SELECT r.id, r.release_date, r.details_at, r.is_preorder, r.physical, r.formats FROM releases r "
            "JOIN labels l ON l.band_id=r.label_id WHERE r.dismissed=0 AND " + SHOWN_LABEL +
            " ORDER BY COALESCE(r.release_date, 0) DESC LIMIT ?", (limit,)).fetchall()
    return [r["id"] for r in rows if _needs_details(r, now)]


def save_details(rid, info):
    with conn() as c:
        c.execute(
            "UPDATE releases SET url=COALESCE(?, url), title=COALESCE(title, ?), artist=COALESCE(artist, ?), "
            "art_id=COALESCE(art_id, ?), release_date=COALESCE(?, release_date), is_preorder=?, label_text=?, "
            "tags=?, price=?, physical=?, formats=?, tracks=?, details_at=?, details_error=NULL WHERE id=?",
            (info.get("url"), info.get("title"), info.get("artist"), info.get("art_id"), info.get("release_date"),
             1 if info.get("is_preorder") else 0, info.get("label"), json.dumps(info.get("tags") or []),
             info.get("price"), 1 if info.get("physical") else 0, info.get("formats") or "",
             json.dumps(info.get("tracks") or []), int(time.time()), rid))


def save_details_error(rid, err, permanent):
    with conn() as c:
        c.execute("UPDATE releases SET details_at=CASE WHEN ? THEN ? ELSE details_at END, details_error=? WHERE id=?",
                  (1 if permanent else 0, int(time.time()), str(err)[:300], rid))


def set_release_flags(rid, interested=None, dismissed=None):
    with conn() as c:
        if interested is not None:
            c.execute("UPDATE releases SET interested=?, interested_at=? WHERE id=?",
                      (1 if interested else 0, int(time.time()) if interested else None, rid))
        if dismissed is not None:
            c.execute("UPDATE releases SET dismissed=? WHERE id=?", (1 if dismissed else 0, rid))
        if dismissed:  # hiding a release takes it (and its tracks) off your Interested list
            c.execute("UPDATE releases SET interested=0, interested_at=NULL WHERE id=?", (rid,))
            c.execute("UPDATE track_flags SET interested=0, interested_at=NULL WHERE release_id=?", (rid,))


def set_track_flags(rid, key, interested=None, played=None):
    now = int(time.time())
    with conn() as c:
        c.execute("INSERT OR IGNORE INTO track_flags(release_id, track_key) VALUES(?, ?)", (rid, key))
        if interested is not None:
            c.execute("UPDATE track_flags SET interested=?, interested_at=? WHERE release_id=? AND track_key=?",
                      (1 if interested else 0, now if interested else None, rid, key))
        if played:
            c.execute("UPDATE track_flags SET played=1 WHERE release_id=? AND track_key=?", (rid, key))


def get_waveform(rid, key):
    with conn() as c:
        r = c.execute("SELECT peaks FROM waveforms WHERE release_id=? AND track_key=?", (rid, key)).fetchone()
    return json.loads(r["peaks"]) if r else None


def save_waveform(rid, key, peaks):
    with conn() as c:
        c.execute("INSERT OR REPLACE INTO waveforms(release_id, track_key, peaks, made_at) VALUES(?,?,?,?)",
                  (rid, key, json.dumps(peaks, separators=(",", ":")), int(time.time())))


def tempos_of(rid):
    """{track key: row} for the tracks of a release that have a tempo row. A row's tempo was
    measured when its clarity is set, its key when mkey is set."""
    with conn() as c:
        return {r["track_key"]: dict(r) for r in
                c.execute("SELECT track_key, bpm, clarity, manual, mkey, key_match, key_manual FROM tempos "
                          "WHERE release_id=?", (rid,))}


def save_tempo(rid, key, bpm, clarity):
    """A measured tempo (bpm None: no steady beat). Keeps what you typed in."""
    with conn() as c:
        c.execute("INSERT INTO tempos(release_id, track_key, bpm, clarity, made_at) VALUES(?,?,?,?,?) "
                  "ON CONFLICT(release_id, track_key) DO UPDATE SET bpm=excluded.bpm, clarity=excluded.clarity, "
                  "made_at=excluded.made_at", (rid, key, bpm, clarity or 0.0, int(time.time())))


def save_key(rid, key, mkey, match):
    """A measured key (0–23, or None: no clear key). Keeps what you typed in."""
    with conn() as c:
        c.execute("INSERT INTO tempos(release_id, track_key, mkey, key_match, made_at) VALUES(?,?,?,?,?) "
                  "ON CONFLICT(release_id, track_key) DO UPDATE SET mkey=excluded.mkey, key_match=excluded.key_match",
                  (rid, key, -1 if mkey is None else mkey, match, int(time.time())))


def set_manual_key(rid, key, mkey):
    """Your key for a track (0–23), or None to go back to the measured one."""
    with conn() as c:
        c.execute("INSERT OR IGNORE INTO tempos(release_id, track_key, made_at) VALUES(?,?,?)", (rid, key, int(time.time())))
        c.execute("UPDATE tempos SET key_manual=? WHERE release_id=? AND track_key=?", (mkey, rid, key))


def set_manual_tempo(rid, key, bpm):
    """Your tempo for a track (0–999), or None to go back to the measured one."""
    with conn() as c:
        c.execute("INSERT OR IGNORE INTO tempos(release_id, track_key, made_at) VALUES(?,?,?)", (rid, key, int(time.time())))
        c.execute("UPDATE tempos SET manual=? WHERE release_id=? AND track_key=?", (bpm, rid, key))


def count_new_since(ts):
    with conn() as c:
        return c.execute("SELECT COUNT(*) FROM releases WHERE first_seen >= ?", (ts,)).fetchone()[0]


def counts():
    now = int(time.time())
    with conn() as c:
        one = lambda q, a=(): c.execute(q, a).fetchone()[0]  # noqa: E731
        base = "FROM releases r LEFT JOIN labels l ON l.band_id = r.label_id WHERE "
        return {
            "releases": one("SELECT COUNT(*) " + base + "r.dismissed=0 AND " + SHOWN_LABEL +
                            " AND (r.release_date IS NULL OR r.release_date <= ?)", (now,)),
            "upcoming": one("SELECT COUNT(*) " + base + "r.dismissed=0 AND " + SHOWN_LABEL + " AND r.release_date > ?",
                            (now,)),
            "interested": one("SELECT COUNT(*) FROM releases r WHERE " + INTERESTED_SQL),
            "hidden": one("SELECT COUNT(*) " + base + "(r.dismissed=1 OR (l.followed=1 AND l.hidden=1))"),
            "hidden_labels": one("SELECT COUNT(*) FROM labels WHERE followed=1 AND hidden=1"),
            "labels": one("SELECT COUNT(*) FROM labels WHERE followed=1 AND hidden=0"),
            "followed": one("SELECT COUNT(*) FROM labels WHERE followed=1"),
            "unchecked": one("SELECT COUNT(*) FROM labels WHERE followed=1 AND checked_at IS NULL"),
        }


# ---------- labels ----------

LABEL_STATS = ("SELECT rl.label_id, COUNT(*) AS n, "
               "MAX(CASE WHEN r.release_date <= :now THEN r.release_date END) AS latest, "
               "MIN(CASE WHEN r.release_date > :now THEN r.release_date END) AS next "
               "FROM release_labels rl JOIN releases r ON r.id = rl.release_id %s GROUP BY rl.label_id")


def _label_dict(l, st, c):
    cover = None
    if not l["image_id"]:
        row = c.execute(LATEST_COVER % "?", (l["band_id"],)).fetchone()
        cover = row and row[0]
    return {
        "band_id": l["band_id"], "name": l["name"] or "Unknown", "url": l["url"], "image_id": l["image_id"],
        "cover_art": cover,
        "location": l["location"], "country": bandcamp.country(l["location"]),
        "favourite": bool(l["favourite"]), "hidden": bool(l["hidden"]),
        "colors": json.loads(l["colors"]) if l["colors"] else {},
        "n_releases": st["n"] if st else 0, "latest": st["latest"] if st else None,
        "next": st["next"] if st else None, "checked": l["checked_at"] is not None,
        "check_error": l["check_error"], "first_seen": l["first_seen"], "date_followed": l["date_followed"],
    }


def list_labels():
    now = int(time.time())
    with conn() as c:
        stats = {s["label_id"]: s for s in c.execute(LABEL_STATS % "", {"now": now})}
        rows = c.execute("SELECT * FROM labels WHERE followed=1").fetchall()
        return [_label_dict(l, stats.get(l["band_id"]), c) for l in rows]


def get_label(band_id):
    now = int(time.time())
    with conn() as c:
        l = c.execute("SELECT * FROM labels WHERE band_id=?", (band_id,)).fetchone()
        if not l:
            return None
        st = c.execute(LABEL_STATS % "WHERE rl.label_id = :b", {"now": now, "b": band_id}).fetchone()
        d = _label_dict(l, st, c)
    d.update(bio=l["bio"], website=l["website"], links=json.loads(l["links"]) if l["links"] else [],
             header_image_id=l["header_image_id"], followed=bool(l["followed"]), checked_at=l["checked_at"])
    return d
