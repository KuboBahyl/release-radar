#!/usr/bin/env python3
"""Radar: every release from the Bandcamp labels and artists you follow, by release date.

    python3 server.py        # serve http://127.0.0.1:8765

Data lives in ~/Library/Application Support/Radar. No third-party packages:
Python 3.8+ standard library only.

How it stays current (Radar never checks Bandcamp on its own)
  first fetch   after you enter a profile: who it follows and every label's whole discography,
                behind a progress ring
  Refresh       who you follow again (new follows get their whole discography), every label
                with a release in the last 12 months or one announced, and the 8 quiet labels
                read longest ago. Runs in the background, one label every 2 seconds.
  label page    opening a label re-reads it if it wasn't read today
Bandcamp blocks a connection that asks too fast (your browser too), so a refresh stops at the
first "too many requests" or network error, and Radar then leaves Bandcamp alone for 15 minutes.
Tracks are read per release when it shows up on screen (and ahead of time for the newest).
"""

import argparse
import json
import mimetypes
import os
import sys
import threading
import time
import traceback
import urllib.parse
from concurrent.futures import ThreadPoolExecutor
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

APP_DIR = os.path.dirname(os.path.abspath(__file__))
STATIC_DIR = os.path.join(APP_DIR, "static")
sys.path.insert(0, APP_DIR)

from radar import bandcamp, config, db, key as keyfinder, tempo, waveform  # noqa: E402
from radar.config import Settings  # noqa: E402

SETTINGS = None
DATA_DIR = config.DEFAULT_DATA_DIR
PORT = 8765
FEED_VERSION = [0]


class UserError(Exception):
    """Something to show the user as is (a 400)."""


def log(*a):
    print(time.strftime("%Y-%m-%d %H:%M:%S"), *a, flush=True)


def bump():
    FEED_VERSION[0] += 1


# --------------------------------------------------------------------------- sync job

class Job:
    """One sync at a time. The first fetch is 'blocking': it covers the app until done."""

    def __init__(self):
        self.lock = threading.Lock()
        self.running = False
        self.cancelled = False
        self.mode = None
        self.stage = None
        self.done = 0
        self.total = 0
        self.started = None

    def start(self, mode):
        with self.lock:
            if self.running:
                return False
            self.running, self.cancelled, self.mode = True, False, mode
            self.stage, self.done, self.total = "Starting", 0, 0
            self.started = int(time.time())
            return True

    def update(self, stage, done=0, total=0):
        with self.lock:
            self.stage, self.done, self.total = stage, done, total

    def finish(self):
        with self.lock:
            self.running, self.stage = False, None

    def snapshot(self):
        with self.lock:
            return {"running": self.running, "mode": self.mode, "blocking": self.mode == "first",
                    "stage": self.stage, "done": self.done, "total": self.total, "started": self.started}


JOB = Job()
BG_WAKE = threading.Event()

# release id -> {track key: signed preview link}
STREAMS = {}
STREAMS_LOCK = threading.Lock()


def cache_streams(rid, streams):
    with STREAMS_LOCK:
        STREAMS[rid] = dict(streams or {})


LABEL_GAP = 2.0  # seconds between labels in a sync: well under Bandcamp's limit


def start_sync(mode):
    """mode: first (labels not read yet, blocking) | refresh (recent + quiet labels, in the background)."""
    if not JOB.start(mode):
        return False
    threading.Thread(target=sync_worker, args=(mode,), daemon=True).start()
    return True


def check_label(band_id):
    """Read one label's discography. A label that's gone is noted and skipped; anything that
    might affect every label (too many requests, no internet) is raised and stops the sync."""
    try:
        db.save_discography(band_id, bandcamp.discography(band_id))
        return True
    except bandcamp.FetchError as e:
        if not e.permanent:
            raise
        db.save_check_error(band_id, e)
    except Exception as e:
        log("label %s failed: %s" % (band_id, traceback.format_exc()))
        db.save_check_error(band_id, "Couldn't read this label: %s" % e)
    return False


def sync_worker(mode):
    started = int(time.time())
    had_first = bool(db.get_meta("initial_done"))
    result = {"mode": mode, "started": started, "ok": True}
    log("sync started (%s)" % mode)
    try:
        profile = SETTINGS.get("profile_url")
        if not profile:
            raise bandcamp.FetchError("Add your Bandcamp profile first.", permanent=True)
        JOB.update("Reading who you follow")
        fan = db.get_meta("fan")
        if not fan or fan.get("profile") != profile:
            fan = bandcamp.resolve_fan(profile)
            fan["profile"] = profile
            db.set_meta("fan", fan)
        follows = bandcamp.following(fan["fan_id"])
        new_ids, gone = db.save_follows(follows)
        result.update(followed=len(follows), new_labels=len(new_ids) if had_first else 0, unfollowed=len(gone))
        bump()
        todo = db.labels_to_check(mode, new_ids)
        stage = "Reading discographies" if mode == "first" else "Fetching new releases"
        JOB.update(stage, 0, len(todo))
        skipped = 0
        for i, band_id in enumerate(todo):
            if JOB.cancelled:
                break
            t0 = time.monotonic()
            skipped += 0 if check_label(band_id) else 1
            JOB.update(stage, i + 1, len(todo))
            if (i + 1) % 6 == 0:
                bump()
            gap = LABEL_GAP - (time.monotonic() - t0)
            if gap > 0 and i + 1 < len(todo):
                time.sleep(gap)
        result.update(checked=len(todo), skipped=skipped)
        if JOB.cancelled:
            result.update(ok=False, error="Stopped")
        else:
            if mode == "first":
                db.set_meta("initial_done", True)
            result["new_releases"] = db.count_new_since(started) if had_first else 0
    except bandcamp.FetchError as e:
        result.update(ok=False, error=str(e), rate_limited=e.rate_limited)
        log("sync stopped:", e)
    except Exception as e:
        result.update(ok=False, error="Unexpected error: %s" % e)
        log(traceback.format_exc())
    result["finished"] = int(time.time())
    db.set_meta("last_sync", result)
    bump()
    JOB.finish()
    if result["ok"]:
        BG_WAKE.set()
    log("sync finished:", json.dumps(result))


RECHECKING = set()
RECHECK_LOCK = threading.Lock()


def recheck_label(band_id):
    """Opening a label's page re-reads it in the background if it wasn't read today."""
    if JOB.running or bandcamp.cooldown_left() or not db.label_is_stale(band_id):
        return False
    with RECHECK_LOCK:
        if band_id in RECHECKING:
            return True
        RECHECKING.add(band_id)

    def run():
        try:
            check_label(band_id)
            bump()
        except bandcamp.FetchError as e:
            log("label %s not re-read: %s" % (band_id, e))
        finally:
            with RECHECK_LOCK:
                RECHECKING.discard(band_id)

    threading.Thread(target=run, daemon=True).start()
    return True


# --------------------------------------------------------------------------- release details

INFLIGHT = {}
INFLIGHT_LOCK = threading.Lock()


def details_one(rid):
    """Read one release's tracks, preview links, tags and price. Waits if another thread is on it."""
    with INFLIGHT_LOCK:
        ev = INFLIGHT.get(rid)
        mine = ev is None
        if mine:
            ev = INFLIGHT[rid] = threading.Event()
    if not mine:
        ev.wait(60)
        return True
    try:
        ref = db.release_ref(rid)
        if not ref:
            return False
        info = bandcamp.release_details(ref["band_id"] or ref["label_id"], ref["item_type"], ref["item_id"])
        db.save_details(rid, info)
        cache_streams(rid, info["streams"])
        return True
    except bandcamp.FetchError as e:
        db.save_details_error(rid, e, e.permanent)
    except Exception as e:
        log("details failed for %s: %s" % (rid, traceback.format_exc()))
        db.save_details_error(rid, "Couldn't read this release: %s" % e, True)
    finally:
        with INFLIGHT_LOCK:
            INFLIGHT.pop(rid, None)
        ev.set()
    return False


def ensure_details(ids):
    rels = db.get_releases(ids)
    todo = [r["id"] for r in rels if r["needs_details"]]
    if todo:
        with ThreadPoolExecutor(max_workers=3) as ex:
            list(ex.map(details_one, todo))
        rels = db.get_releases(ids)
    order = {rid: i for i, rid in enumerate(ids)}
    return sorted(rels, key=lambda r: order.get(r["id"], 0))


def fresh_stream(rid, key, force=False):
    with STREAMS_LOCK:
        s = STREAMS.get(rid, {}).get(key)
    if force or not s or bandcamp.stream_issued(s) < time.time() - 4 * 3600:
        ref = db.release_ref(rid)
        info = bandcamp.release_details(ref["band_id"] or ref["label_id"], ref["item_type"], ref["item_id"])
        db.save_details(rid, info)
        cache_streams(rid, info["streams"])
        s = info["streams"].get(key)
    return s


# --------------------------------------------------------------------------- player: preview links, waveforms

RESOLVED = {}  # (release id, track key) -> (final preview link on Bandcamp's media server, when)
RESOLVED_FOR = 20 * 60


def audio_url(rid, key, force=False, strict=False):
    """The preview link for the player and the waveform. Bandcamp's link bounces once through
    bandcamp.com; that bounce is followed once here and reused, so playing a track and drawing its
    waveform cost one bandcamp.com request, like playing alone did before."""
    k = (rid, key)
    with STREAMS_LOCK:
        hit = RESOLVED.get(k)
    if hit and not force and hit[1] > time.time() - RESOLVED_FOR:
        return hit[0]
    s = fresh_stream(rid, key, force)
    if not s:
        return None
    try:
        final = bandcamp.resolve_stream(s)
    except bandcamp.FetchError:
        if strict:
            raise
        return s  # let the player follow Bandcamp's bounce itself, as before
    with STREAMS_LOCK:
        RESOLVED[k] = (final, time.time())
    return final


WAVE_LOCK = threading.Lock()  # one preview download at a time
WAVE_WANTED = [None]          # the track the player asked for last; older requests give way
WAVE_MAX_SECONDS = 30 * 60    # longer (DJ mixes) would mean a big download for a waveform


def track_waveform(rid, key):
    """The waveform of the track the player just started, made once from its preview. The same
    audio gives that track's tempo; then the rest of the release is measured in the background."""
    peaks = db.get_waveform(rid, key)
    if peaks:
        want_tempos(rid, key)
        return peaks
    rel = db.get_release(rid)
    t = next((x for x in (rel or {}).get("tracks", []) if str(x.get("key")) == key), None)
    if not t or not t.get("streamable"):
        raise UserError("This track has no preview")
    if (t.get("duration") or 0) > WAVE_MAX_SECONDS:
        raise UserError("Too long for a waveform")
    WAVE_WANTED[0] = (rid, key)
    with WAVE_LOCK:
        peaks = db.get_waveform(rid, key)  # made while this request waited
        if peaks:
            want_tempos(rid, key)
            return peaks
        if WAVE_WANTED[0] != (rid, key):
            raise UserError("Skipped: another track is playing")
        url = audio_url(rid, key, strict=True)
        if not url:
            raise UserError("This track has no preview")
        t0 = time.time()
        data = bandcamp.download(url, max_bytes=40 * 1000 * 1000)
        try:
            pcm = waveform.decode(data)
            peaks = waveform.peaks(pcm)
        except Exception as e:
            log("waveform failed for %s/%s: %s" % (rid, key, e))
            raise UserError("Couldn't read this preview")
        db.save_waveform(rid, key, peaks)
        log("waveform %s/%s: %.1f MB in %.1fs" % (rid, key, len(data) / 1e6, time.time() - t0))
    want_tempos(rid, key, pcm)
    return peaks


# Tempo and key: the playing track's from its waveform audio; the rest of its release from two
# 30-second stretches of each preview (about 1 MB), one track at a time, so the next track's BPM
# and key are there before you get to it. No clear beat or key in those (a breakdown)? Three more
# stretches from other parts. Still none: the track shows ???. Tracks measured before Radar
# knew keys get their key the same way. Only the release you're listening to; a new one takes over.
TEMPO_CV = threading.Condition()
TEMPO_NEXT = [None]   # (release id, track key) the player asked about last, not yet picked up
TEMPO_PCM = {}        # (release id, track key) -> decoded audio of a track whose waveform was just made
TEMPO_BUSY = [None]   # release id being measured now
TEMPO_GAP = 1.5       # seconds between tracks: one bandcamp.com request each
TEMPO_SLICE = 30      # seconds per stretch
FIRST_TRY = (0.3, 0.6)          # where the stretches start, as a share of the track
SECOND_TRY = (0.15, 0.45, 0.8)  # other parts, when the first try finds no clear beat or key
SURE = 1.4            # a first try clearer than this is taken as it is
PREVIEW_BYTES_PER_SECOND = 16000  # Bandcamp previews are 128 kbit/s MP3


def want_tempos(rid, key, pcm=None):
    with TEMPO_CV:
        if pcm is not None:
            TEMPO_PCM.clear()
            TEMPO_PCM[(rid, key)] = pcm
        TEMPO_NEXT[0] = (rid, key)
        TEMPO_CV.notify()


def tempo_worker():
    while True:
        with TEMPO_CV:
            while TEMPO_NEXT[0] is None:
                TEMPO_CV.wait()
            rid, key = TEMPO_NEXT[0]
            TEMPO_NEXT[0] = None
            TEMPO_BUSY[0] = rid
        try:
            measure_release(rid, key)
        except Exception:
            log(traceback.format_exc())
        finally:
            TEMPO_BUSY[0] = None


def _stretches(pcm, where):
    """30-second stretches starting at these shares of the track (all of it if it's short)."""
    w = TEMPO_SLICE * tempo.RATE
    if len(pcm) < w * 2.5:
        return [pcm]
    return [pcm[int(len(pcm) * f): int(len(pcm) * f) + w] for f in where]


def measure_release(rid, first_key):
    rel = db.get_release(rid)
    tracks = [t for t in (rel or {}).get("tracks", [])
              if t.get("streamable") and 0 < (t.get("duration") or 0) <= WAVE_MAX_SECONDS]
    keys = [str(t["key"]) for t in tracks]
    if first_key in keys:  # the playing track first, then the ones after it, then the ones before
        i = keys.index(first_key)
        tracks = tracks[i:] + tracks[:i]
    for t in tracks:
        key = str(t["key"])
        if TEMPO_NEXT[0] is not None:
            return  # the player moved on; the worker starts over from there
        row = db.tempos_of(rid).get(key) or {}
        need_tempo, need_key = row.get("clarity") is None, row.get("mkey") is None
        if not (need_tempo or need_key):
            continue
        with TEMPO_CV:
            pcm = TEMPO_PCM.pop((rid, key), None)
        if pcm is None and (JOB.running or bandcamp.cooldown_left()):
            return  # don't add to a refresh's requests, and leave Bandcamp alone after a "slow down"
        t0 = time.time()
        bpm = clarity = mkey = match = None
        try:
            got = "its waveform audio" if pcm is not None else "the preview"
            segments = _stretches(pcm, FIRST_TRY) if pcm is not None else fetch_stretches(rid, key, t["duration"], FIRST_TRY)
            if need_tempo:
                bpm, clarity = tempo.estimate(segments)
            if need_key:
                mkey, match = keyfinder.estimate(segments)
            unsure = (need_tempo and (bpm is None or clarity < SURE)) or (need_key and mkey is None)
            if unsure and t["duration"] >= TEMPO_SLICE * 2.5:
                # no clear beat or key yet (maybe a breakdown): three more stretches from other parts.
                # The preview link is still fresh, so this asks bandcamp.com nothing new.
                more = _stretches(pcm, SECOND_TRY) if pcm is not None else fetch_stretches(rid, key, t["duration"], SECOND_TRY)
                if need_tempo:
                    bpm, clarity = tempo.estimate(segments + more)
                if need_key and mkey is None:
                    mkey, match = keyfinder.estimate(segments + more)
                got += ", second try"
        except bandcamp.FetchError as e:
            if not e.permanent:
                return
            got = "nothing (%s)" % e
        except Exception as e:
            log("tempo: couldn't read %s/%s: %s" % (rid, key, e))
            got = "nothing"
        if need_tempo:
            db.save_tempo(rid, key, bpm, clarity)  # None shows as ??? BPM
        if need_key:
            db.save_key(rid, key, mkey, match)  # None shows as ???
        log("tempo %s/%s: %s BPM (clarity %s), key %s (match %s) from %s in %.1fs" % (
            rid, key, bpm if need_tempo else "kept", clarity, mkey if need_key else "kept", match, got,
            time.time() - t0))
        if pcm is None:
            time.sleep(TEMPO_GAP)


def tempos_payload(rid, key=None):
    """The tempos and keys of a release's measured tracks ({track: bpm or None}, {track: key 0–23
    or None}; None shows as ???), the ones you typed in, and whether more are on the way. With the
    playing track's key, starts measuring the rest of the release if that isn't done or underway."""
    rows = db.tempos_of(rid)
    out = {
        "tempos": {k: r["bpm"] for k, r in rows.items() if r["clarity"] is not None},
        "manual": {k: r["manual"] for k, r in rows.items() if r["manual"] is not None},
        "keys": {k: (None if r["mkey"] < 0 else r["mkey"]) for k, r in rows.items() if r["mkey"] is not None},
        "keys_manual": {k: r["key_manual"] for k, r in rows.items() if r["key_manual"] is not None},
    }
    with TEMPO_CV:
        pending = TEMPO_BUSY[0] == rid or (TEMPO_NEXT[0] or ("",))[0] == rid
    if key and not pending:
        rel = db.get_release(rid) or {}
        if any(t.get("streamable") and 0 < (t.get("duration") or 0) <= WAVE_MAX_SECONDS
               and (str(t["key"]) not in out["tempos"] or str(t["key"]) not in out["keys"])
               for t in rel.get("tracks", [])):
            want_tempos(rid, key)
            pending = True
    out["pending"] = pending
    return out


def fetch_stretches(rid, key, duration, where):
    """Download and decode 30-second stretches of a preview (or all of a short one)."""
    with WAVE_LOCK:  # one preview download at a time; the player's waveform waits at most this long
        url = audio_url(rid, key, strict=True)
        if not url:
            raise bandcamp.FetchError("This track has no preview", permanent=True)
        n = TEMPO_SLICE * PREVIEW_BYTES_PER_SECOND
        if duration < TEMPO_SLICE * 2.5:
            parts = [bandcamp.download(url, max_bytes=8 * 1000 * 1000)]
        else:
            parts = [bandcamp.download(url, 0, start=int(duration * f * PREVIEW_BYTES_PER_SECOND), length=n)
                     for f in where]
    return [waveform.decode(p) for p in parts]


def background():
    """After a successful sync: get tracks ready for the newest releases, then read label colours
    and logos. Slow on purpose, and it stops as soon as Bandcamp asks Radar to slow down."""
    while True:
        BG_WAKE.wait()
        BG_WAKE.clear()
        try:
            if JOB.running or not db.get_meta("initial_done"):
                continue
            ids = db.releases_to_prefetch(40)
            for rid in ids:
                if JOB.running or bandcamp.cooldown_left():
                    break
                details_one(rid)
                time.sleep(1.5)
            if ids:
                bump()
            for i, lab in enumerate(db.labels_needing_style(400)):
                if JOB.running or bandcamp.cooldown_left():
                    break
                try:
                    db.save_style(lab["band_id"], bandcamp.label_style(lab["url"]))
                except bandcamp.FetchError as e:
                    if not e.permanent:
                        break  # try again after the next refresh
                    db.save_style(lab["band_id"], None)
                except Exception:
                    log(traceback.format_exc())
                    db.save_style(lab["band_id"], None)
                if (i + 1) % 10 == 0:
                    bump()
                time.sleep(2.5)
            bump()
        except Exception:
            log(traceback.format_exc())


# --------------------------------------------------------------------------- HTTP

def status_payload():
    return {
        "app": config.APP_NAME,
        "profile_url": SETTINGS.get("profile_url"),
        "fan": db.get_meta("fan"),
        "initial_done": bool(db.get_meta("initial_done")),
        "job": JOB.snapshot(),
        "last_sync": db.get_meta("last_sync"),
        "cooldown": bandcamp.cooldown_left(),
        "counts": db.counts(),
        "feed_version": FEED_VERSION[0],
        "bpm_range": [SETTINGS.get("bpm_min"), SETTINGS.get("bpm_max")],
        "key_notation": SETTINGS.get("key_notation"),
        "now": int(time.time()),
    }


CHECKED = {}  # profile link -> (when, fan): what Settings' Check found, so switching right after needs no second request


def check_profile(raw):
    """Read a profile link from Bandcamp before switching to it: whose it is and how many they follow."""
    url = bandcamp.normalize_profile(raw)
    if not url:
        raise UserError("That isn't a Bandcamp profile link. It looks like https://bandcamp.com/yourname")
    if url == SETTINGS.get("profile_url"):
        raise UserError("That's the profile Radar follows already.")
    try:
        fan = bandcamp.resolve_fan(url)
    except bandcamp.FetchError as e:
        raise UserError(str(e))
    CHECKED.clear()
    CHECKED[url] = (time.time(), fan)
    return dict(fan, url=url)


def change_profile(raw):
    url = bandcamp.normalize_profile(raw)
    if not url:
        raise UserError("Enter a Bandcamp profile link like https://bandcamp.com/yourname")
    if url == SETTINGS.get("profile_url"):
        return
    when, fan = CHECKED.pop(url, (0, None))
    if not fan or time.time() - when > 15 * 60:
        try:
            fan = bandcamp.resolve_fan(url)
        except bandcamp.FetchError as e:
            raise UserError(str(e))
    if JOB.running:
        JOB.cancelled = True
        for _ in range(240):
            if not JOB.running:
                break
            time.sleep(0.25)
    if SETTINGS.get("profile_url"):
        db.forget_profile()
    with STREAMS_LOCK:
        STREAMS.clear()
    SETTINGS.update(profile_url=url)
    fan["profile"] = url
    db.set_meta("fan", fan)
    db.set_meta("initial_done", False)
    log("profile set to %s" % url)
    bump()
    start_sync("first")


def set_bpm_range(lo, hi):
    try:
        lo, hi = int(lo), int(hi)
    except (TypeError, ValueError):
        raise UserError("Enter whole numbers for the tempo range.")
    if not (0 <= lo < hi <= 999):
        raise UserError("The tempo range goes from 0 to 999 BPM, lowest first.")
    SETTINGS.update(bpm_min=lo, bpm_max=hi)


def set_key_notation(v):
    if v not in ("camelot", "musical"):
        raise UserError("Keys are written as Camelot or musical.")
    SETTINGS.update(key_notation=v)


def int_arg(q, k, default, lo, hi):
    try:
        return max(lo, min(hi, int(q.get(k, default))))
    except ValueError:
        return default


class Handler(BaseHTTPRequestHandler):
    server_version = "Radar/3.0"

    def log_message(self, fmt, *args):
        pass  # keep the log quiet

    # ---- helpers
    def _host_ok(self):
        host = (self.headers.get("Host") or "").lower()
        return host in ("127.0.0.1:%d" % PORT, "localhost:%d" % PORT)

    def _send(self, code, body=b"", ctype="application/json", extra=None):
        if isinstance(body, (dict, list)):
            body = json.dumps(body).encode()
        elif isinstance(body, str):
            body = body.encode()
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        for k, v in (extra or {}).items():
            self.send_header(k, v)
        self.end_headers()
        if self.command != "HEAD":
            self.wfile.write(body)

    def _json_body(self):
        n = int(self.headers.get("Content-Length") or 0)
        if n > 1_000_000:
            raise ValueError("too large")
        return json.loads(self.rfile.read(n) or b"{}")

    # ---- GET
    def do_GET(self):
        if not self._host_ok():
            return self._send(403, {"error": "forbidden"})
        u = urllib.parse.urlsplit(self.path)
        q = dict(urllib.parse.parse_qsl(u.query))
        try:
            if u.path == "/api/status":
                return self._send(200, status_payload())
            if u.path == "/api/releases":
                page = db.releases_page(
                    view=q.get("view", "releases"), q=q.get("q", ""),
                    offset=int_arg(q, "offset", 0, 0, 10 ** 6), limit=int_arg(q, "limit", 10, 1, 5000),
                    label_id=int_arg(q, "label", 0, 0, 2 ** 40) or None, favourites=q.get("fav") == "1",
                    whole_days=q.get("days") == "1", unheard=q.get("unheard") == "1")
                page["feed_version"] = FEED_VERSION[0]
                return self._send(200, page)
            if u.path == "/api/labels":
                return self._send(200, {"labels": db.list_labels()})
            if u.path == "/api/label":
                band_id = int_arg(q, "id", 0, 0, 2 ** 40)
                lab = db.get_label(band_id)
                if not lab:
                    return self._send(404, {"error": "unknown label"})
                checking = q.get("recheck") == "1" and recheck_label(band_id)
                return self._send(200, {"label": lab, "checking": checking})
            if u.path == "/api/stream":
                return self._stream(q.get("id", ""), q.get("key", ""), q.get("fresh") == "1")
            if u.path == "/api/tempos":
                return self._send(200, tempos_payload(q.get("id", ""), q.get("key")))
            if u.path == "/api/waveform":
                try:
                    return self._send(200, {"peaks": track_waveform(q.get("id", ""), q.get("key", ""))})
                except UserError as e:
                    return self._send(404, {"error": str(e)})
                except bandcamp.FetchError as e:
                    return self._send(502, {"error": str(e)})
            return self._static(u.path)
        except Exception as e:
            log(traceback.format_exc())
            return self._send(500, {"error": str(e)})

    def _stream(self, rid, key, force):
        if not db.release_ref(rid):
            return self._send(404, {"error": "unknown release"})
        try:
            s = audio_url(rid, key, force)
        except bandcamp.FetchError as e:
            return self._send(502, {"error": str(e)})
        if not s:
            return self._send(404, {"error": "This track has no preview"})
        return self._send(302, b"", "text/plain", {"Location": s})

    def _static(self, path):
        if path in ("", "/"):
            path = "/index.html"
        full = os.path.realpath(os.path.join(STATIC_DIR, path.lstrip("/")))
        if not full.startswith(os.path.realpath(STATIC_DIR) + os.sep) or not os.path.isfile(full):
            return self._send(404, {"error": "not found"})
        ctype = mimetypes.guess_type(full)[0] or "application/octet-stream"
        if ctype.startswith("text/") or ctype in ("application/javascript", "image/svg+xml"):
            ctype += "; charset=utf-8"
        with open(full, "rb") as f:
            return self._send(200, f.read(), ctype)

    # ---- POST
    def do_POST(self):
        if not self._host_ok():
            return self._send(403, {"error": "forbidden"})
        # JSON-only POSTs can't be sent cross-site without a CORS preflight, which we never grant.
        if not (self.headers.get("Content-Type") or "").startswith("application/json"):
            return self._send(415, {"error": "JSON only"})
        try:
            body = self._json_body()
            p = urllib.parse.urlsplit(self.path).path
            if p == "/api/refresh":
                if not SETTINGS.get("profile_url"):
                    return self._send(400, {"error": "Add your Bandcamp profile first."})
                started = start_sync("refresh" if db.get_meta("initial_done") else "first")
                return self._send(200, {"started": started, "job": JOB.snapshot()})
            if p == "/api/details":
                ids = [str(x) for x in (body.get("ids") or [])][:24]
                return self._send(200, {"releases": ensure_details(ids)})
            if p == "/api/release":
                db.set_release_flags(body["id"], interested=body.get("interested"), dismissed=body.get("dismissed"))
                return self._send(200, {"ok": True, "counts": db.counts()})
            if p == "/api/track":
                db.set_track_flags(body["id"], str(body["key"]), interested=body.get("interested"),
                                   played=body.get("played"))
                return self._send(200, {"ok": True, "counts": db.counts()})
            if p == "/api/label":
                db.set_label_flags(int(body["band_id"]), favourite=body.get("favourite"), hidden=body.get("hidden"))
                bump()
                return self._send(200, {"ok": True, "counts": db.counts(), "label": db.get_label(int(body["band_id"]))})
            if p == "/api/profile/check":
                return self._send(200, check_profile(body.get("url")))
            if p == "/api/profile":
                change_profile(body.get("url"))
                return self._send(200, status_payload())
            if p == "/api/tempo":  # what you typed in: {"bpm": 0–999} and/or {"mkey": 0–23}; null goes back
                if "bpm" in body:
                    bpm = body["bpm"]
                    if bpm is not None and (isinstance(bpm, bool) or not isinstance(bpm, int) or not 0 <= bpm <= 999):
                        raise UserError("A tempo is a whole number from 0 to 999.")
                    db.set_manual_tempo(str(body["id"]), str(body["key"]), bpm)
                if "mkey" in body:
                    mk = body["mkey"]
                    if mk is not None and (isinstance(mk, bool) or not isinstance(mk, int) or not 0 <= mk <= 23):
                        raise UserError("That isn't a key.")
                    db.set_manual_key(str(body["id"]), str(body["key"]), mk)
                return self._send(200, tempos_payload(str(body["id"])))
            if p == "/api/settings":
                if "bpm_min" in body or "bpm_max" in body:
                    set_bpm_range(body.get("bpm_min"), body.get("bpm_max"))
                if "key_notation" in body:
                    set_key_notation(body["key_notation"])
                return self._send(200, status_payload())
            return self._send(404, {"error": "not found"})
        except UserError as e:
            return self._send(400, {"error": str(e)})
        except (KeyError, ValueError, TypeError) as e:
            return self._send(400, {"error": "bad request: %s" % e})
        except bandcamp.FetchError as e:
            return self._send(502, {"error": str(e)})
        except Exception as e:
            log(traceback.format_exc())
            return self._send(500, {"error": str(e)})

    do_HEAD = do_GET


def rename_old_files(data_dir):
    """Radar's files used to be called digfeed…: rename them once. A database's -wal and -shm files
    go first and the database itself last, so a rename cut short is finished on the next start."""
    for old, new in config.OLD_FILE_NAMES:
        src, dst = os.path.join(data_dir, old), os.path.join(data_dir, new)
        if os.path.exists(src) and not os.path.exists(dst):
            for ext in ("-wal", "-shm", ""):
                if os.path.exists(src + ext):
                    os.rename(src + ext, dst + ext)
            log("Renamed %s to %s" % (old, new))


def main():
    global SETTINGS, PORT, DATA_DIR
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--port", type=int, default=None)
    ap.add_argument("--data-dir", default=config.DEFAULT_DATA_DIR)
    args = ap.parse_args()

    DATA_DIR = os.path.abspath(os.path.expanduser(args.data_dir))
    # The app used to be called Digger: its data folder moves over to the new name once.
    if DATA_DIR == config.DEFAULT_DATA_DIR and not os.path.exists(DATA_DIR) and os.path.isdir(config.OLD_DATA_DIR):
        os.rename(config.OLD_DATA_DIR, DATA_DIR)
    os.makedirs(DATA_DIR, exist_ok=True)
    rename_old_files(DATA_DIR)
    SETTINGS = Settings(DATA_DIR)
    db.init(os.path.join(DATA_DIR, config.DB_NAME))

    PORT = args.port or int(SETTINGS.get("port"))
    try:
        httpd = ThreadingHTTPServer(("127.0.0.1", PORT), Handler)
    except OSError as e:
        print("Port %d is busy (%s). Radar is probably already running: http://127.0.0.1:%d" % (PORT, e, PORT))
        sys.exit(0)
    httpd.daemon_threads = True
    threading.Thread(target=background, daemon=True).start()
    threading.Thread(target=tempo_worker, daemon=True).start()
    log("Radar running at http://127.0.0.1:%d (data: %s)" % (PORT, DATA_DIR))
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == "__main__":
    main()
