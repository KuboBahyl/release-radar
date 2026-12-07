'use strict';

/* ======================================================================= utils */

const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const PAGE = 25;
const fmtN = (n) => Number(n || 0).toLocaleString('en-US');

const store = {
  // 'digger.': the app's name before it became Radar, kept so saved choices carry over
  get(k, d) { try { const v = localStorage.getItem('digger.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem('digger.' + k, JSON.stringify(v)); } catch { /* private mode */ } },
};

async function api(path, body) {
  const opt = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const r = await fetch(path, opt);
  const data = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(data.error || 'HTTP ' + r.status);
  return data;
}

function fmtTime(sec) {
  sec = Math.max(0, Math.floor(sec || 0));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0');
}
function fmtLen(sec) {
  const m = Math.round(sec / 60);
  return m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min';
}
function relTime(ts) {
  const d = ts * 1000 - Date.now(), a = Math.abs(d) / 1000;
  if (a < 60) return d < 0 ? 'just now' : 'in a moment';
  const v = a < 3600 ? Math.round(a / 60) + ' min' : a < 86400 ? Math.round(a / 3600) + ' h' : Math.round(a / 86400) + ' d';
  return d < 0 ? v + ' ago' : 'in ' + v;
}

/* Release dates are calendar days (midnight UTC on Bandcamp), so they're shown in UTC. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function fmtDate(ts, withYear) {
  const d = new Date(ts * 1000);
  return d.getUTCDate() + ' ' + MONTHS[d.getUTCMonth()] + (withYear ? ' ' + d.getUTCFullYear() : '');
}
const thisYear = () => new Date().getFullYear();
const fmtDateSmart = (ts) => fmtDate(ts, new Date(ts * 1000).getUTCFullYear() !== thisYear());
function dayKey(ts) { const d = new Date(ts * 1000); return d.getUTCFullYear() + '-' + d.getUTCMonth() + '-' + d.getUTCDate(); }
const dayLabel = (ts) => fmtDate(ts, true);  // "10 Dec 2026", the same as on the Labels tab

const pad10 = (id) => String(id).padStart(10, '0');
const artUrl = (id, size) => id ? `https://f4.bcbits.com/img/a${pad10(id)}_${size}.jpg` : '';
const bandImg = (id, size) => id ? `https://f4.bcbits.com/img/${pad10(id)}_${size}.jpg` : '';
const headerImg = (id) => `https://f4.bcbits.com/img/${pad10(id)}_100.png`;
const hostName = (u) => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch { return u || ''; } };
const labelHref = (id) => '#/label/' + id;
const initials = (s) => (s || '?').replace(/^the\s+/i, '').trim().slice(0, 2).toUpperCase();

let toastTimer;
function toast(msg, ms = 2600) {
  const el = $('#toast');
  el.textContent = msg; el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, ms);
}

const ICON = {
  play: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  bigPlay: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M8 5v14l11-7z"/></svg>',
  bigPause: '<svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><path fill="currentColor" d="M6 5h4v14H6zm8 0h4v14h-4z"/></svg>',
  ext: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M14 3h7v7h-2V6.41l-9.29 9.3-1.42-1.42L17.59 5H14V3zM5 5h6v2H6v11h11v-5h2v6a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z"/></svg>',
  copy: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12V1zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11v14z"/></svg>',
  check: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M9 16.17 4.83 12l-1.42 1.41L9 19 21 7l-1.41-1.41z"/></svg>',
  back: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M20 11H7.83l5.59-5.59L12 4l-8 8 8 8 1.41-1.41L7.83 13H20z"/></svg>',
  heart: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M16.5 3c-1.74 0-3.41.81-4.5 2.09A6.01 6.01 0 0 0 7.5 3 5.45 5.45 0 0 0 2 8.5c0 3.78 3.4 6.86 8.55 11.54L12 21.35l1.45-1.32C18.6 15.36 22 12.28 22 8.5A5.45 5.45 0 0 0 16.5 3zm-4.4 15.55-.1.1-.1-.1C7.14 14.24 4 11.39 4 8.5 4 6.5 5.5 5 7.5 5c1.54 0 3.04.99 3.57 2.36h1.87C13.46 5.99 14.96 5 16.5 5c2 0 3.5 1.5 3.5 3.5 0 2.89-3.14 5.74-7.9 10.05z"/></svg>',
  heartOn: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="m12 21.35-1.45-1.32C5.4 15.36 2 12.28 2 8.5A5.45 5.45 0 0 1 7.5 3c1.74 0 3.41.81 4.5 2.09A6.01 6.01 0 0 1 16.5 3 5.45 5.45 0 0 1 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M17.65 6.35A7.95 7.95 0 0 0 12 4a8 8 0 1 0 7.73 10h-2.08A6 6 0 1 1 12 6c1.66 0 3.14.69 4.22 1.78L13 11h7V4l-2.35 2.35z"/></svg>',
  star: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M22 9.24l-7.19-.62L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21 12 17.27 18.18 21l-1.63-7.03L22 9.24zM12 15.4l-3.76 2.27 1-4.28-3.32-2.88 4.38-.38L12 6.1l1.71 4.04 4.38.38-3.32 2.88 1 4.28L12 15.4z"/></svg>',
  starOn: '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><path fill="currentColor" d="M12 17.27 18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z"/></svg>',
  block: '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zM4 12c0-4.42 3.58-8 8-8 1.85 0 3.55.63 4.9 1.69L5.69 16.9A7.9 7.9 0 0 1 4 12zm8 8c-1.85 0-3.55-.63-4.9-1.69L18.31 7.1A7.9 7.9 0 0 1 20 12c0 4.42-3.58 8-8 8z"/></svg>',
  list: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z"/></svg>',
  grid: '<svg viewBox="0 0 24 24" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M3 3h8v8H3V3zm2 2v4h4V5H5zm8-2h8v8h-8V3zm2 2v4h4V5h-4zM3 13h8v8H3v-8zm2 2v4h4v-4H5zm8-2h8v8h-8v-8zm2 2v4h4v-4h-4z"/></svg>',
};
// Bandcamp's own mark, and the three networks labels link to most
ICON.bc = '<svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path fill="currentColor" d="M0 18.75l7.44-13.5H24l-7.44 13.5H0z"/></svg>';
ICON.sc = '<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true"><g fill="currentColor"><rect x="1" y="13" width="1.4" height="4.5" rx=".7"/><rect x="3.3" y="11" width="1.4" height="6.5" rx=".7"/><rect x="5.6" y="9.6" width="1.4" height="7.9" rx=".7"/><rect x="7.9" y="8.6" width="1.4" height="8.9" rx=".7"/><path d="M10.2 7.6c.6-.2 1.3-.3 2-.3a5.3 5.3 0 0 1 5.2 4.3 3 3 0 0 1 1.1-.2 3.05 3.05 0 0 1 0 6.1h-8.3V7.6z"/></g></svg>';
ICON.ig = '<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true"><g fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="18" height="18" rx="5"/><circle cx="12" cy="12" r="4"/></g><circle cx="17.4" cy="6.6" r="1.3" fill="currentColor"/></svg>';
ICON.yt = '<svg viewBox="0 0 24 24" width="19" height="19" aria-hidden="true"><path fill="currentColor" fill-rule="evenodd" d="M21.6 7.2a2.5 2.5 0 0 0-1.77-1.77C18.27 5 12 5 12 5s-6.27 0-7.83.43A2.5 2.5 0 0 0 2.4 7.2 26 26 0 0 0 2 12a26 26 0 0 0 .4 4.8 2.5 2.5 0 0 0 1.77 1.77C5.73 19 12 19 12 19s6.27 0 7.83-.43a2.5 2.5 0 0 0 1.77-1.77A26 26 0 0 0 22 12a26 26 0 0 0-.4-4.8zM10 15V9l5.2 3L10 15z"/></svg>';
const SOCIAL = [
  [/(^|\.)soundcloud\.com$/i, 'SoundCloud', 'sc'],
  [/(^|\.)(instagram\.com|instagr\.am)$/i, 'Instagram', 'ig'],
  [/(^|\.)(youtube\.com|youtu\.be)$/i, 'YouTube', 'yt'],
];
const socialOf = (url) => { const h = hostName(url); const m = SOCIAL.find(([re]) => re.test(h)); return m ? { name: m[1], icon: ICON[m[2]] } : null; };

const starBtn = (on, cls, label) => `<button class="${cls} star${on ? ' on' : ''}" data-act="${cls.includes('tstar') ? 'tint' : 'rint'}" aria-pressed="${!!on}" title="${on ? 'Remove from Interested' : 'Interested'}" aria-label="${esc(label)}">${on ? ICON.starOn : ICON.star}</button>`;
const blockBtn = (on, act, what) => `<button class="ibtn block${on ? ' on' : ''}" data-act="${act}" aria-pressed="${!!on}" title="${on ? 'Hidden. Click to show it again' : 'Hide this ' + what}" aria-label="${on ? 'Unhide' : 'Hide'} ${esc(what)}">${ICON.block}</button>`;

$('#tabIntIcon').innerHTML = ICON.starOn;
$('#tabHidIcon').innerHTML = ICON.block;

/* Logo: the app icon (a sleeve and a record on red), cropped to its tile. */
// the app icon (static/logo/icon-radar.svg), cropped to its rounded square
$('#mark').innerHTML = '<svg viewBox="100 100 824 824"><rect x="100" y="100" width="824" height="824" rx="185" fill="#0b0b0b"/><path d="M 600 387 A 112 112 0 0 0 600 249" fill="none" stroke="#FF8A1F" stroke-width="30" stroke-linecap="round" stroke-opacity="1.00"/><path d="M 424 249 A 112 112 0 0 0 424 387" fill="none" stroke="#FF8A1F" stroke-width="30" stroke-linecap="round" stroke-opacity="1.00"/><path d="M 659 433 A 186 186 0 0 0 659 203" fill="none" stroke="#FF8A1F" stroke-width="27" stroke-linecap="round" stroke-opacity="0.72"/><path d="M 365 203 A 186 186 0 0 0 365 433" fill="none" stroke="#FF8A1F" stroke-width="27" stroke-linecap="round" stroke-opacity="0.72"/><path d="M 717 478 A 260 260 0 0 0 717 158" fill="none" stroke="#FF8A1F" stroke-width="24" stroke-linecap="round" stroke-opacity="0.46"/><path d="M 307 158 A 260 260 0 0 0 307 478" fill="none" stroke="#FF8A1F" stroke-width="24" stroke-linecap="round" stroke-opacity="0.46"/><path d="M 489 470 L 535 470 M 464 590 L 560 590 M 439 710 L 585 710 M 504 400 L 535 470 M 520 400 L 489 470 M 489 470 L 560 590 M 535 470 L 464 590 M 464 590 L 585 710 M 560 590 L 439 710 M 439 710 L 610 830 M 585 710 L 414 830 " fill="none" stroke="#f4f4f4" stroke-width="12" stroke-linecap="round" stroke-opacity=".75"/><path d="M 512 360 L 414 830 M 512 360 L 610 830" fill="none" stroke="#f4f4f4" stroke-width="24" stroke-linecap="round"/><rect x="374" y="818" width="276" height="26" rx="10" fill="#FF3A2E"/><circle cx="512" cy="318" r="38" fill="#FF3A2E"/></svg>';

/* Label colours: use their Bandcamp page colour when it's a real colour (not black/white/grey). */
function hsl(hex) {
  const n = parseInt(hex.slice(1), 16), r = (n >> 16 & 255) / 255, g = (n >> 8 & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2, d = mx - mn;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  return [s, l];
}
function labelAccent(c) {
  for (const k of ['link', 'navbar_bg', 'bg', 'secondary_text', 'text']) {
    const h = c && c[k];
    if (!h || !/^#[0-9a-f]{6}$/i.test(h)) continue;
    const [s, l] = hsl(h);
    if (s >= 0.35 && l >= 0.3 && l <= 0.78) return h;
  }
  return null;
}
const accentStyle = (c) => { const a = labelAccent(c); return a ? ` style="--lab:${a}"` : ''; };

/* ======================================================================= state */

const newList = (view, label) => ({ view, label: label || null, ids: [], total: 0, hasMore: false, loading: false, loaded: false, req: 0 });

const S = {
  status: null,
  counts: {},
  feedVersion: null,
  route: { view: 'releases' },
  q: '',
  byId: new Map(),           // every release we've seen
  feed: newList('releases'), // the list on the Releases / Upcoming / Interested / Hidden tab
  lfeed: null,               // a label page's releases
  labels: null,              // everyone you follow
  labelSort: store.get('labelSort3', 'az'),
  labelView: store.get('labelView', 'list'), // list | grid
  label: null,               // the open label page
  favReleases: store.get('favReleases', false), // filters are remembered between starts
  unheard: store.get('unheard', false),           // Releases: only those with no track listened to
  favLabels: store.get('favLabels', false),
  nextLabels: store.get('nextLabels', false),     // Labels: only those with a release coming
  expanded: new Set(),
  queue: [],                 // play order captured from the page you pressed play on
  cur: null,                 // { id, key } of the loaded track
  listened: 0,
  lastT: 0,
  playedSent: new Set(),
  detailsTried: new Map(),   // id -> when we last asked the server for its tracks
  wasRunning: false,
  measuring: null,           // the release the server is measuring tempos and keys for
};

const LIST_VIEWS = ['releases', 'upcoming', 'interested', 'hidden'];
/* How much a list shows at a time. Releases: at least 25, always whole days. Upcoming and a label's
   page: everything. Interested and Hidden: 25 more each time. */
const ALL = 5000;
const listLimit = (v) => (v === 'upcoming' || v === 'label' ? ALL : PAGE);
const isFuture = (r) => !!(r.release_date && r.release_date * 1000 > Date.now());
const isInt = (r) => !!(r.interested || r.tracks.some((t) => t.interested));
const curRelease = () => S.cur && S.byId.get(S.cur.id);
const curTrack = () => { const r = curRelease(); return r && r.tracks.find((t) => t.key === S.cur.key); };
const remember = (r) => { S.byId.set(r.id, r); return r; };
/* Tempo: Radar can't tell 87 from 174 (same beat, half the kicks), so a measured tempo is halved
   or doubled until it lands in the range from Settings, and shown as a whole number. */
const bpmRange = () => (S.status && S.status.bpm_range) || [100, 200];
function fitBpm(raw) {
  if (!raw) return null;
  const [lo, hi] = bpmRange();
  let best = null;
  for (let k = -3; k <= 3; k++) {
    const v = Math.round(raw * 2 ** k), off = v < lo ? lo - v : v > hi ? v - hi : 0;
    if (!best || off < best.off || (off === best.off && Math.abs(k) < Math.abs(best.k))) best = { v, off, k };
  }
  return best.v;
}
// t.bpm: the measured tempo; 0 when no steady beat was found (shown as ???); missing: not measured yet.
// t.bpm_manual: the tempo you typed in, shown as it is.
const bpmKnown = (t) => !!t && (t.bpm != null || t.bpm_manual != null);
// Tempo and key come from the preview, so only tracks with one (and not hours long) get them.
const measurable = (t) => !!t && !!t.streamable && (t.duration || 0) <= 30 * 60;
const bpmText = (t) => (t.bpm_manual != null ? String(t.bpm_manual) : t.bpm ? String(fitBpm(t.bpm)) : '???');
const bpmLabel = (t) => (bpmKnown(t) ? bpmText(t) + ' BPM' : '');
// In a track row: the number in a box of its own, so a tempo being typed in sits right where it was.
// Not measured yet: a blurred stand-in that can't pass for a real tempo.
const bpmHTML = (t) => (bpmKnown(t) ? `<span class="bpm-n">${bpmText(t)}</span><span class="bpm-u"> BPM</span>`
  : measurable(t) ? '<span class="bpm-n">000</span><span class="bpm-u"> BPM</span>' : '');
function bpmTitle(t, edit = true) {
  if (!bpmKnown(t)) return measurable(t) ? 'Tempo: measured when you play this release' : '';
  if (t.bpm_manual != null) return `Your tempo${t.bpm ? ` (measured ${fitBpm(t.bpm)})` : ''}` + (edit ? '. Click to change it' : '');
  return t.bpm ? 'Tempo' + (edit ? '. Click to correct it' : '') : "Couldn't find a steady beat" + (edit ? '. Click to type the tempo' : '');
}
/* Key: 0–11 C…B major, 12–23 C…B minor. Written as Camelot (8A, the default) or musical (Am),
   as chosen in Settings. t.mkey: the measured key, -1 when there's no clear one (shown as --),
   missing: not measured yet. t.mkey_manual: the key you typed in. */
const keyNotation = () => (S.status && S.status.key_notation) || 'camelot';
const MAJOR_NAMES = ['C', 'Db', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const MINOR_NAMES = ['Cm', 'C#m', 'Dm', 'Ebm', 'Em', 'Fm', 'F#m', 'Gm', 'G#m', 'Am', 'Bbm', 'Bm'];
function camelot(k) {
  const minor = k >= 12, t = k % 12;
  return (((7 * ((minor ? t + 3 : t) % 12)) % 12 + 7) % 12 + 1) + (minor ? 'A' : 'B');
}
const keyName = (k, how = keyNotation()) => (how === 'musical' ? (k >= 12 ? MINOR_NAMES[k - 12] : MAJOR_NAMES[k]) : camelot(k));
const keyKnown = (t) => !!t && (t.mkey != null || t.mkey_manual != null);
const keyText = (t) => (t.mkey_manual != null ? keyName(t.mkey_manual) : t.mkey >= 0 ? keyName(t.mkey) : '--');
const keyStandIn = () => (keyNotation() === 'musical' ? 'Hm' : '00A');  // stand-ins that aren't keys
const keyHTML = (t) => (keyKnown(t) ? esc(keyText(t)) : measurable(t) ? keyStandIn() : '');
function keyTitle(t, edit = true) {
  if (!keyKnown(t)) return measurable(t) ? 'Key: measured when you play this release' : '';
  const both = (k) => keyName(k, 'camelot') + ' · ' + keyName(k, 'musical');
  if (t.mkey_manual != null) return `Your key: ${both(t.mkey_manual)}${t.mkey >= 0 ? ` (measured ${keyName(t.mkey)})` : ''}` + (edit ? '. Click to change it' : '');
  return t.mkey >= 0 ? `Key: ${both(t.mkey)}` + (edit ? '. Click to correct it' : '') : "Couldn't find a clear key" + (edit ? '. Click to type it' : '');
}
/* "8A", "8a", "Am", "A minor", "F#m", "Gbm", "Bb", "C maj" -> 0–23; undefined if it isn't a key. */
function parseKey(text) {
  const s = text.trim().replace(/♯/g, '#').replace(/♭/g, 'b').replace(/\s+/g, '');
  let m = s.match(/^0?(\d{1,2})([ab])$/i);
  if (m) {
    const n = +m[1];
    if (n < 1 || n > 12) return undefined;
    const t = ((7 * (n - 8)) % 12 + 12) % 12;  // the major key at this Camelot number
    return m[2].toLowerCase() === 'a' ? 12 + (t + 9) % 12 : t;
  }
  m = s.match(/^([a-g])([#b]?)(m|min|minor|maj|major)?$/i);
  if (!m) return undefined;
  const t = ({ c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 }[m[1].toLowerCase()] + (m[2] === '#' ? 1 : m[2] === 'b' ? 11 : 0)) % 12;
  return /^m(in(or)?)?$/i.test(m[3] || '') ? 12 + t : t;
}
const labelShown = (r) => !!(r.label && r.label.followed && !r.label.hidden);

function passesView(r, v) {
  if (v === 'hidden') return !!(r.dismissed || (r.label && r.label.hidden));
  if (v === 'interested') return isInt(r);
  if (r.dismissed) return false;
  if (v === 'label') return true;
  if (!labelShown(r)) return false;
  if (v === 'upcoming') return isFuture(r);
  if (isFuture(r)) return false;  // Releases: what's out already
  if (S.favReleases && !r.label.favourite) return false;
  return true;
}

const labelNameOf = (r) => (r.label && r.label.name) || r.label_text || '';

/* Bandcamp often files a label's own releases as "Artist - Title" by <label>. */
function names(r) {
  let artist = (r.artist || '').trim(), title = stripPremiere((r.title || '').trim()) || 'Untitled';
  const labs = [labelNameOf(r), r.label_text || ''].map((s) => s.toLowerCase()).filter(Boolean);
  const m = title.match(/^(.+?)\s+[-–—]\s+(.+)$/);
  if (m && (!artist || labs.includes(artist.toLowerCase()))) { artist = m[1].trim(); title = m[2].trim(); }
  return { artist, title };
}

function releaseType(r) {
  const t = ' ' + (r.title || '').toLowerCase() + ' ';
  const n = r.tracks.length;
  const len = r.tracks.reduce((a, x) => a + (x.duration || 0), 0);
  if (/various artists|^v\.?\/?a\.?$/i.test(r.artist || '') || /\b(v\/a|va|various|compilation|sampler)\b/.test(t)) return 'VA';
  if (/\bep\b/.test(t)) return 'EP';
  if (/\b(lp|album)\b/.test(t)) return 'Album';
  if (r.rtype === 'track' || /\bsingle\b/.test(t)) return 'Single';
  if (!n) return 'Release';
  const artists = new Set(r.tracks.map((x) => (x.artist || '').toLowerCase()).filter(Boolean));
  if (artists.size >= 3) return 'VA';
  if (n <= 2) return 'Single';
  if (n <= 6 && len < 40 * 60) return 'EP';
  return 'Album';
}

/* What kind of release, as a tag in its own colour; "Release" (no tracks to tell from yet) stays grey. */
const TYPE_TAGS = { VA: ['VA', 'Various artists'], EP: ['EP', 'EP'], Album: ['Album', 'Album'], Single: ['Single', 'Single or a lone track'] };
function typeTag(type) {
  const [text, title] = TYPE_TAGS[type] || ['Release', ''];
  return `<span class="badge rtype rtype-${text.toLowerCase()}"${title ? ` title="${title}"` : ''}>${text}</span>`;
}

/* How it's sold (Digital, Digital + Vinyl, Vinyl; CDs and tapes don't count) and the Bandcamp
   logo, one link to the release's Bandcamp page. Before its details are read: the logo alone. */
// Some vinyl-only releases list one silent placeholder track ("NO DOWNLOAD / NO DIGITAL", half a
// second) and Bandcamp still marks them digital. Digital needs a real track (as the server checks).
const hasMusic = (r) => r.tracks.some((t) => (t.duration || 0) >= 30 || t.unreleased)
  && !r.tracks.every((t) => /no\s*(digital|download)/i.test(t.title || ''));
function formatLabel(r) {
  const f = (r.formats || '').split(','), vin = f.includes('vinyl');
  const dig = f.includes('digital') && (!r.tracks.length || hasMusic(r));
  return dig && vin ? 'Digital + Vinyl' : vin ? 'Vinyl' : dig ? 'Digital' : '';
}
/* A release that isn't out yet says "Pre-order" (or "Upcoming" when it can't be ordered) once, up
   here, instead of on every track it has no preview of yet. */
function kindBadges(r) {
  const future = isFuture(r);
  const pre = future && (!!r.is_preorder || r.tracks.some((t) => t.unreleased));
  const up = pre ? '<span class="badge preorder" title="Not out yet: you can pre-order it on Bandcamp">Pre-order</span>'
    : future && S.route.view !== 'upcoming' ? '<span class="badge upcoming">Upcoming</span>' : '';
  if (!r.url) return up;
  const fmt = formatLabel(r);
  return up + `<a class="fmt-link" href="${esc(r.url)}" target="_blank" rel="noopener" title="Open on Bandcamp" aria-label="${fmt ? fmt + '. ' : ''}Open on Bandcamp">`
    + (fmt ? `<span class="badge fmt">${fmt}</span>` : '') + `<span class="fmt-bc">${ICON.bc}</span></a>`;
}

/* ======================================================================= copy "Artist - Title" */

const VA_RE = /^(various( artists)?|va|v\/a|compilation)$/i;
const DASHED = /^(.+?)\s+[-–—]\s+(.+)$/;
const tidy = (s) => (s || '').replace(/\(\s+/g, '(').replace(/\s+\)/g, ')').replace(/\s{2,}/g, ' ').trim();
// "PREMIERE061: ...", a premiere channel's prefix
const stripPremiere = (s) => s.replace(/^\s*premiere\s*\d*\s*[:|\-–—]\s*/i, '');
// vinyl/track positions: "A1 ", "B2. ", "AA1 - ", "01 - ", "3. " (but not "2 The Coast" or "22 Interns")
const stripPosition = (s) => s.replace(/^\s*(?:[A-D]{1,2}\d{1,2}(?=[\s.):\-–—])|\d{1,2}(?=\s*[.):\-–—]\s))\s*[.):\-–—]?\s*/, '');
// "Jay Toledo w/ Malke Remix" -> "Jay Toledo": remix credits belong to the track title, not the artist
const cleanArtist = (a) => (a || '').replace(/\s+(?:w\/|with|incl\.?|inc\.?|\+)\s+.*\b(?:remix(?:es)?|rmx|edits?|rework)\b.*$/i, '').trim();
function stripArtist(title, artist) {
  const m = artist && title.match(DASHED);
  return m && m[1].trim().toLowerCase() === artist.trim().toLowerCase() ? m[2].trim() : title;
}
const isLabelName = (r, name) => !!name && [labelNameOf(r), r.label_text].some((l) => l && l.toLowerCase() === name.toLowerCase());
const mostlyDashed = (r) => r.tracks.length >= 2 && r.tracks.filter((x) => DASHED.test(x.title || '')).length >= r.tracks.length / 2;

// "Polyamor Records - Work It" on Polyamor Records -> "Work It"
function stripLabel(r, title) {
  const m = title.match(DASHED);
  return m && isLabelName(r, m[1].trim()) ? m[2].trim() : title;
}

/* A track's artist and title, without A1/B2 positions, premiere tags, the label's name or the
   artist written twice. Remixes stay. Bandcamp puts the label's name as the artist of tracks that
   have none of their own; those get the release's artist. */
function trackParts(r, t) {
  let artist = cleanArtist(t.artist);
  if (isLabelName(r, artist)) artist = '';
  let title = tidy(t.title);
  for (let i = 0; i < 4; i++) {
    const before = title;
    title = stripLabel(r, stripPosition(stripPremiere(title)));
    const m = artist && title.match(DASHED);
    if (m) {
      const l = m[1].trim().toLowerCase(), a = artist.toLowerCase();
      if (l === a || (l.length >= 3 && a.includes(l))) title = m[2].trim();           // "Linds, Tom Carroll - …" by "Linds, Tom Carroll, Astrid James"
      else if (a.length >= 3 && l.includes(a)) { artist = m[1].trim(); title = m[2].trim(); }  // "Morelia ft. ASHXS - …" by "Morelia"
    }
    if (title === before) break;
  }
  if (!artist) {
    const rel = cleanArtist(stripPremiere(names(r).artist));
    const m = title.match(DASHED);
    if (m) {
      const left = m[1].trim();
      const l = left.toLowerCase(), ra = (rel || '').toLowerCase();
      const relIsVa = !rel || VA_RE.test(rel) || isLabelName(r, rel) || releaseType(r) === 'VA' || mostlyDashed(r);
      if (l === ra) { artist = rel; title = m[2].trim(); }
      // VA track, "Artist & Guest - Title", or "amelie - … (Butschi Remix)" on "amelie, Butschi"
      else if (relIsVa || (ra && l.includes(ra)) || (l.length >= 3 && ra.includes(l))) { artist = left; title = m[2].trim(); }
    }
    artist = artist || rel;
    title = stripArtist(stripPosition(stripPremiere(title)), artist);
  }
  title = title.replace(/\s*[([]original mix[)\]]/i, '');
  return { artist, title: tidy(title) || tidy(t.title) || 'Untitled' };
}

/* "{Artist} - {Track title}", for copying. */
function trackCopyText(r, t) {
  const p = trackParts(r, t);
  return (p.artist ? p.artist + ' - ' : '') + p.title;
}

/* "{Artist} - {Release title}" without catalogue numbers like [MLKL035] or premiere tags. */
function releaseCopyText(r) {
  let artist = cleanArtist(r.artist);
  let title = tidy(stripPremiere(r.title || ''));
  const noCat = tidy(title.replace(/\s*[[(](?!CD\s*\d)[A-Z0-9][A-Z0-9 ._-]*\d[A-Z0-9 ._-]*[\])]/g, ' '));
  if (noCat) title = noCat;
  let m = title.match(/^(.+?)\s*[-–—|]\s*(various artists|va|v\/a)$/i);
  if (m) { title = m[1].trim(); artist = 'Various Artists'; }
  else if ((m = title.match(DASHED))) {
    if (m[1].trim().toLowerCase() === artist.toLowerCase()) title = m[2].trim();
    else if (!artist || isLabelName(r, artist) || VA_RE.test(artist)) { artist = m[1].trim(); title = m[2].trim(); }
  }
  return (artist ? artist + ' - ' : '') + tidy(title);
}

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back below */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;top:0;left:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* blocked */ }
  ta.remove();
  return ok;
}

async function copyAndTell(text, btn) {
  if (await copyText(text)) {
    toast('Copied: ' + text);
    if (btn) {
      btn.classList.add('copied');
      btn.innerHTML = ICON.check;
      setTimeout(() => { btn.classList.remove('copied'); btn.innerHTML = ICON.copy; }, 1400);
    }
  } else toast("Couldn't copy to the clipboard");
}

/* ======================================================================= render: release card */

/* A row shows the track's title; its artist only on a VA release, or when it's someone else than
   the release's artist (a split, a guest's track). The player always shows both. */
function trackRow(r, t, relArtist, va) {
  const playing = S.cur && S.cur.id === r.id && S.cur.key === t.key;
  const p = trackParts(r, t), ra = (relArtist || '').toLowerCase();
  const pa = p.artist.toLowerCase();
  const showArtist = !!pa && (va || !ra || !(pa.includes(ra) || ra.includes(pa)));
  const cls = ['trk', t.played && 'played', !t.streamable && 'off', playing && 'playing'].filter(Boolean).join(' ');
  const icon = playing && !audio.paused ? ICON.pause : ICON.play;
  const right = t.duration && !t.unreleased ? fmtTime(t.duration) : '';  // "Pre-order" is in the release's header
  return `<li class="${cls}" data-key="${esc(t.key)}">
    <button class="tplay" data-act="play" ${t.streamable ? '' : 'disabled'} aria-label="${t.streamable ? 'Play' : 'No preview'} ${esc(p.title)}" title="${t.streamable ? 'Play' : 'No preview available'}">${icon}</button>
    <span class="tnum">${esc(t.n)}</span>
    <span class="tname" title="${esc((p.artist ? p.artist + ' – ' : '') + p.title)}">${showArtist ? `<span class="ta">${esc(p.artist)} – </span>` : ''}${esc(p.title)}</span>
    <span class="tbpm${bpmKnown(t) ? '' : ' wait'}" data-act="bpm" title="${esc(bpmTitle(t))}">${bpmHTML(t)}</span>
    <span class="tkey${keyKnown(t) ? '' : ' wait'}" data-act="key" title="${esc(keyTitle(t))}">${keyHTML(t)}</span>
    <span class="tdur">${right}</span>
    ${starBtn(t.interested, 'ibtn tstar', 'Interested in ' + p.title)}
    <button class="ibtn tcopy" data-act="tcopy" title="Copy “${esc((p.artist ? p.artist + ' - ' : '') + p.title)}”" aria-label="Copy artist and track title">${ICON.copy}</button>
    <span class="tdone" title="${t.played ? 'You listened to this' : ''}">${t.played ? '✓' : ''}</span>
  </li>`;
}

const allHeard = (r) => r.tracks.some((t) => t.streamable) && r.tracks.every((t) => !t.streamable || t.played);
const releaseDone = (r) => `<span class="rdone" title="${allHeard(r) ? 'You listened to every track' : ''}">${allHeard(r) ? '✓' : ''}</span>`;

/* The label's picture; without one, the cover of its latest release; without that, its initials. */
function labelLogo(l, cls, size = 3) {
  if (l && l.image_id) return `<img class="${cls}" src="${esc(bandImg(l.image_id, size))}" alt="" loading="lazy">`;
  if (l && l.cover_art) return `<img class="${cls}" src="${esc(artUrl(l.cover_art, size))}" alt="" loading="lazy" title="No picture of their own: the cover of their latest release">`;
  return `<span class="${cls} ph">${esc(initials(l && l.name))}</span>`;
}

function labelStrip(r) {
  const li = r.label || {};
  const name = labelNameOf(r) || 'Unknown label';
  const inner = `${labelLogo({ ...li, name }, 'lab-logo')}<span class="lab-name">${esc(name)}</span>`;
  return `<div class="lab-strip"${accentStyle(li.colors)}>
    ${li.band_id ? `<a class="lab-link" href="${labelHref(li.band_id)}" title="All releases from ${esc(name)}">${inner}</a>` : `<span class="lab-link">${inner}</span>`}
    ${li.location ? `<span class="lab-loc">${esc(li.location)}</span>` : ''}
    <span class="lab-badges">${kindBadges(r)}</span>
  </div>`;
}

function cardHTML(r, ctx = 'feed') {
  const { artist, title } = names(r);
  const type = releaseType(r);
  const va = type === 'VA';
  const future = isFuture(r);
  const n = r.tracks.length;
  const meta = [];
  if (n) {
    const len = r.tracks.reduce((a, t) => a + (t.duration || 0), 0);
    meta.push((n === 1 ? '1 track' : n + ' tracks') + (len > 30 ? ' · ' + (n === 1 ? fmtTime(len) : fmtLen(len)) : ''));
  }

  const streamable = r.tracks.filter((t) => t.streamable).length;
  const now = S.cur && S.cur.id === r.id;
  const expanded = S.expanded.has(r.id);
  const LIMIT = 6;
  const shown = expanded || n <= LIMIT + 1 ? r.tracks : r.tracks.slice(0, LIMIT);

  let extra = '';
  if (n) {
    // room for tempo and key in every row once any track can have them, so the columns line up
    const tempo = r.tracks.some((t) => measurable(t) || bpmKnown(t));
    extra += `<ol class="tracks${tempo ? ' tempo' : ''}">${shown.map((t) => trackRow(r, t, artist, va)).join('')}</ol>`;
    if (shown.length < n) extra += `<button class="more" data-act="more">Show all ${n} tracks</button>`;
    else if (expanded && n > LIMIT + 1) extra += `<button class="more" data-act="more">Show fewer</button>`;
    if (!streamable) extra += `<div class="loading-line">${future ? 'No previews yet: it comes out ' + fmtDateSmart(r.release_date) + '.' : 'No previews on this release.'}</div>`;
  } else if (r.details_error) {
    extra += `<div class="err-line">${esc(r.details_error)} <button data-act="retry">Try again</button></div>`;
  } else if (r.needs_details) {
    extra += '<div class="loading-line">Loading tracks from Bandcamp…</div>';
  } else {
    extra += '<div class="loading-line">No tracks listed yet.</div>';
  }

  const head = ctx === 'label'
    ? `<div class="r-top"><span class="r-date">${r.release_date ? (future ? 'Out ' : '') + esc(fmtDate(r.release_date, true)) : 'No date'}</span><span class="lab-badges">${kindBadges(r)}</span></div>`
    : labelStrip(r);

  return `<article class="rel${now ? ' now' : ''}${isInt(r) ? ' is-int' : ''}${future ? ' future' : ''}${S.measuring === r.id ? ' measuring' : ''}" data-id="${esc(r.id)}">
    ${head}
    <div class="r-main">
      <button class="cover" data-act="cover" aria-label="Play ${esc(title)}">
        ${r.art_id ? `<img src="${esc(artUrl(r.art_id, 2))}" alt="" loading="lazy">` : `<span class="ph">${esc(initials(title))}</span>`}
        ${streamable || r.needs_details ? `<span class="play-ov"><span>${now && !audio.paused ? ICON.bigPause : ICON.bigPlay}</span></span>` : ''}
      </button>
      <div class="r-body">
        <div class="r-head">
          <dl class="r-fields">
            <div class="fld"><dt>Artist</dt><dd class="artist">${esc(artist || '—')}</dd></div>
            <div class="fld"><dt>Title</dt><dd class="title">${esc(title)} ${typeTag(type)}</dd></div>
          </dl>
          <div class="r-actions">
            ${starBtn(r.interested, 'ibtn rstar', 'Interested in this release')}
            <button class="ibtn" data-act="rcopy" title="Copy “${esc(releaseCopyText(r))}”" aria-label="Copy artist and release title">${ICON.copy}</button>
            ${blockBtn(r.dismissed, 'rhide', 'release')}
            ${releaseDone(r)}
          </div>
        </div>
        <div class="r-meta">
          ${meta.length ? `<span>${meta.join(' · ')}</span>` : ''}
          ${r.tags?.length ? `<span class="tags">${r.tags.slice(0, 3).map((t) => `<button class="tag" data-act="tag" data-tag="${esc(t)}">${esc(t)}</button>`).join('')}</span>` : ''}
        </div>
        <div class="r-extra">${extra}</div>
      </div>
    </div>
  </article>`;
}

/* ======================================================================= render: views */

/* The title and the tools share the top row, and the line under it spans the width: a count that
   gets longer or shorter as filters change never moves the tools. */
function viewHead(title, sub, right = '') {
  return `<div class="vhead"><div class="vrow"><h1 class="vtitle">${esc(title)}</h1>${right ? `<div class="vtools">${right}</div>` : ''}</div>${sub ? `<p class="vsub">${sub}</p>` : ''}</div>`;
}

function toggle(act, label, on, title = '') {
  return `<label class="check tgl" title="${esc(title)}"><input type="checkbox" data-act="${act}" ${on ? 'checked' : ''}><span class="box"></span><span>${esc(label)}</span></label>`;
}

/* Refresh lives in the top bar: "Fetching new releases · 34%" while it runs, "Refreshing failed" if it stopped. */
function renderRefresh() {
  const st = S.status || {}, job = st.job || {}, ls = st.last_sync;
  const box = $('#syncBox');
  box.hidden = !st.profile_url;
  const btn = $('#refreshBtn'), msg = $('#syncMsg');
  const busy = !!job.running;
  btn.disabled = busy;
  btn.classList.toggle('busy', busy);
  let text = 'Refresh';
  if (busy) {
    text = job.mode === 'first' ? 'Fetching everything' : 'Fetching new releases';
    if (job.total) text += ' · ' + Math.floor(job.done / job.total * 100) + '%';
  }
  btn.querySelector('span').textContent = text;
  const last = ls && ls.finished ? 'Last refreshed ' + relTime(ls.finished) + (ls.ok ? '' : ' (failed)') : 'Not refreshed yet';
  btn.title = busy ? 'Reading your labels from Bandcamp. Keep listening meanwhile.' : `Fetch new releases from Bandcamp. ${last}.`;
  const failed = !busy && ls && ls.ok === false && ls.error !== 'Stopped';
  msg.hidden = !failed;
  if (failed) {
    msg.textContent = 'Refreshing failed';
    msg.title = st.cooldown > 0 ? `Bandcamp asked Radar to slow down. Try again in ${Math.ceil(st.cooldown / 60)} min.` : (ls.error || '');
  }
}

function listFoot(L, which) {
  if (!L.hasMore) return '';
  return `<div class="list-foot">
    <button class="btn loadmore" data-act="loadmore" data-list="${which}" ${L.loading ? 'disabled' : ''}>${L.loading ? 'Loading…' : 'Show more'}</button>
  </div>`;
}

const TITLES = { releases: 'Releases', upcoming: 'Upcoming', interested: 'Interested', hidden: 'Hidden' };

/* Releases and Upcoming as a calendar: a header per release day. */
function cardsByDay(rs) {
  let body = '', lastDay = null;
  for (const r of rs) {
    const future = isFuture(r);
    const k = r.release_date ? dayKey(r.release_date) : 'none';
    if (k !== lastDay) {
      body += `<h2 class="day${future ? ' future' : ''}"><span>${esc(r.release_date ? dayLabel(r.release_date) : 'No release date')}</span></h2>`;
      lastDay = k;
    }
    body += cardHTML(r, 'feed');
  }
  return body;
}

function hiddenLabelsHTML() {
  const ls = (S.labels || []).filter((l) => l.hidden);
  if (!ls.length) return '';
  return `<h2 class="sec">Hidden labels <span>${ls.length}</span></h2>
    <div class="lrows">${ls.map(labelRow).join('')}</div>
    <h2 class="sec">Hidden releases <span>${S.feed.loaded ? fmtN(S.feed.total) : ''}</span></h2>`;
}

const plural = (n, one, many) => `${fmtN(n)} ${n === 1 ? one : many}`;

function listSub(L) {
  const v = L.view, c = S.counts;
  if (S.q) return `Results for “${esc(S.q)}”` + (L.loaded ? ` · ${fmtN(L.total)} found` : '');
  if (v === 'releases') {
    if (S.favReleases || S.unheard) {
      if (!L.loaded) return '';
      return plural(L.total, S.unheard ? 'unheard release' : 'release', S.unheard ? 'unheard releases' : 'releases')
        + (S.favReleases ? ' from your favourite labels' : ' from the labels and artists you follow') + ', newest first';
    }
    return c.releases != null ? `${plural(c.releases, 'release', 'releases')} from the ${fmtN(c.labels)} labels and artists you follow, newest first` : '';
  }
  if (v === 'upcoming') return c.upcoming != null ? `${plural(c.upcoming, 'announced release', 'announced releases')}, soonest first` : '';
  if (v === 'interested') return `${plural(c.interested || 0, 'release', 'releases')} on your shortlist. Star tracks while you listen, then buy them on Bandcamp.`;
  if (v === 'hidden') return `${plural(c.hidden || 0, 'hidden release', 'hidden releases')} · ${plural(c.hidden_labels || 0, 'hidden label', 'hidden labels')}. They stay out of the other tabs.`;
  return '';
}

function renderList() {
  const L = S.feed, v = L.view;
  const rs = L.ids.map((id) => S.byId.get(id)).filter(Boolean);
  const c = S.counts;
  const sub = listSub(L);
  const tools = v === 'releases'
    ? toggle('unheard', 'Unheard only', S.unheard, "Only releases you haven't listened to any track of")
      + toggle('favrel', 'Fav labels only', S.favReleases, 'Only releases from labels you hearted') : '';

  let html = viewHead(TITLES[v], sub, tools);
  if (v === 'hidden') html += hiddenLabelsHTML();
  if (!rs.length) {
    const st = S.status;
    let msg;
    if (!L.loaded) msg = '<div class="empty"><p>Loading…</p></div>';
    else if (st && !st.profile_url) msg = '';
    else if (st?.job?.running && !c.releases) msg = '<div class="empty"><h2>Digging…</h2><p>Releases show up here as each label is read.</p></div>';
    else if (S.q) msg = `<div class="empty"><h2>Nothing matches “${esc(S.q)}”</h2><p>Try a label, artist, track or tag.</p></div>`;
    else if (v === 'releases' && S.favReleases && !(S.labels || []).some((l) => l.favourite) && !S.unheard) msg = '<div class="empty"><h2>No favourite labels yet</h2><p>Heart labels in the Labels tab to see only their releases here.</p></div>';
    else if (v === 'releases' && (S.favReleases || S.unheard)) msg = `<div class="empty"><h2>${S.unheard ? 'All heard' : 'Nothing here'}</h2><p>${S.unheard ? "You've listened to something from every release" + (S.favReleases ? ' on your favourite labels' : '') + '.' : 'No releases from your favourite labels yet.'}</p></div>`;
    else msg = {
      releases: '<div class="empty"><h2>No releases yet</h2><p>Press Refresh (top right) to read your labels from Bandcamp.</p></div>',
      interested: '<div class="empty"><h2>Nothing starred yet</h2><p>Click the star on a release or a track (or press <kbd>I</kbd> while it plays).</p></div>',
      upcoming: '<div class="empty"><h2>Nothing announced</h2><p>Releases with a date still to come show up here.</p></div>',
      hidden: (S.labels || []).some((l) => l.hidden) ? '<div class="empty small"><p>No hidden releases.</p></div>' : '<div class="empty"><h2>Nothing hidden</h2></div>',
    }[v];
    $('#view').innerHTML = html + msg;
    return;
  }
  const body = (v === 'releases' || v === 'upcoming') ? cardsByDay(rs) : rs.map((r) => cardHTML(r, 'feed')).join('');
  $('#view').innerHTML = html + `<section class="feed">${body}</section>` + listFoot(L, 'feed');
}

const heartBtn = (l) => `<button class="heart${l.favourite ? ' on' : ''}" data-act="fav" aria-pressed="${!!l.favourite}" title="${l.favourite ? 'Remove from favourites' : 'Add to favourites'}" aria-label="Favourite ${esc(l.name)}">${l.favourite ? ICON.heartOn : ICON.heart}</button>`;
const bcBtn = (l) => (l.url ? `<a class="ibtn bc" href="${esc(l.url)}" target="_blank" rel="noopener" title="Open ${esc(l.name)} on Bandcamp" aria-label="${esc(l.name)} on Bandcamp">${ICON.bc}</a>` : '<span></span>');
const latestText = (l) => l.latest ? esc(fmtDate(l.latest, true)) : l.checked ? '—' : '<span class="faint">Not read yet</span>';

function labelRow(l) {
  return `<div class="lrow" data-band="${l.band_id}">
    <a class="lr-name" href="${labelHref(l.band_id)}">${labelLogo(l, 'lr-logo')}<span>${esc(l.name)}</span></a>
    <span class="lr-country">${esc(l.country || '—')}</span>
    <span class="lr-date">${latestText(l)}</span>
    <span class="lr-date${l.next ? ' next' : ''}">${l.next ? esc(fmtDate(l.next, true)) : '—'}</span>
    ${heartBtn(l)}
    ${bcBtn(l)}
    ${blockBtn(l.hidden, 'lhide', 'label')}
  </div>`;
}

function labelTile(l) {
  return `<div class="ltile" data-band="${l.band_id}">
    <a class="lt-link" href="${labelHref(l.band_id)}">${labelLogo(l, 'lt-logo', 2)}<span class="lt-name">${esc(l.name)}</span></a>
    <div class="lt-country">${esc(l.country || '—')}</div>
    <dl class="lt-dates">
      <div><dt>Latest</dt><dd>${latestText(l)}</dd></div>
      <div><dt>Next</dt><dd class="${l.next ? 'next' : ''}">${l.next ? esc(fmtDate(l.next, true)) : '—'}</dd></div>
    </dl>
    <div class="lt-actions">${heartBtn(l)}${bcBtn(l)}${blockBtn(l.hidden, 'lhide', 'label')}</div>
  </div>`;
}

function sortedLabels(ls) {
  const byName = (a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
  if (S.labelSort === 'latest') return ls.sort((a, b) => (b.latest || 0) - (a.latest || 0) || byName(a, b));
  if (S.labelSort === 'most') return ls.sort((a, b) => b.n_releases - a.n_releases || byName(a, b));
  return ls.sort(byName);
}

function renderLabels() {
  const sorts = [['az', 'A–Z'], ['latest', 'Latest release'], ['most', 'Most releases']];
  const views = [['list', 'List', ICON.list], ['grid', 'Grid', ICON.grid]];
  const tools = `<div class="seg">${sorts.map(([k, l]) => `<button data-act="sort" data-sort="${k}" aria-pressed="${S.labelSort === k}">${l}</button>`).join('')}</div>`
    + toggle('favlab', 'Fav labels only', S.favLabels)
    + toggle('nextlab', 'Next release only', S.nextLabels, 'Only labels with a release date coming up')
    + `<div class="seg icons">${views.map(([k, l, ic]) => `<button data-act="lview" data-lview="${k}" aria-pressed="${S.labelView === k}" title="${l} view" aria-label="${l} view">${ic}</button>`).join('')}</div>`;
  if (!S.labels) { $('#view').innerHTML = viewHead('Labels', '', tools) + '<div class="empty"><p>Loading…</p></div>'; return; }
  const q = S.q.toLowerCase();
  const all = S.labels.filter((l) => !l.hidden);
  const favs = all.filter((l) => l.favourite).length;
  const nexts = all.filter((l) => l.next).length;
  const filtered = all.filter((l) => (!S.favLabels || l.favourite) && (!S.nextLabels || l.next));
  const ls = sortedLabels(filtered.filter((l) => !q || (l.name + ' ' + (l.location || '')).toLowerCase().includes(q)));
  let sub = `${fmtN(all.length)} labels and artists you follow on Bandcamp` + (favs ? ` · ${favs} favourite${favs === 1 ? '' : 's'}` : '')
    + (nexts ? ` · ${nexts} with a release coming` : '');
  if (S.favLabels || S.nextLabels) sub = `${fmtN(filtered.length)} of ${fmtN(all.length)} labels` + (q ? '' : ' shown');
  if (q) sub = `${ls.length} of ${(S.favLabels || S.nextLabels) ? fmtN(filtered.length) + ' shown' : fmtN(all.length)} match “${esc(S.q)}”`;
  let body;
  if (ls.length && S.labelView === 'grid') {
    body = `<div class="lgrid">${ls.map(labelTile).join('')}</div>`;
  } else if (ls.length) {
    body = `<div class="lrows"><div class="lrow lhead" aria-hidden="true"><span>Name</span><span>Country</span><span>Latest release</span><span>Next release</span><span></span><span></span><span></span></div>${ls.map(labelRow).join('')}</div>`;
  } else if (S.favLabels && !favs) {
    body = '<div class="empty"><h2>No favourite labels yet</h2><p>Click the heart next to a label to add it.</p></div>';
  } else if (S.nextLabels && !filtered.length) {
    body = `<div class="empty"><h2>No release coming up${S.favLabels ? ' from your favourites' : ''}</h2><p>None of ${S.favLabels ? 'your favourite labels' : 'the labels you follow'} has announced a release date yet.</p></div>`;
  } else body = '<div class="empty"><h2>No labels match</h2></div>';
  $('#view').innerHTML = viewHead('Labels', sub, tools) + body;
}

function renderLabelPage() {
  const l = S.label, L = S.lfeed;
  const back = `<a class="back" href="#/labels">${ICON.back} All labels</a>`;
  if (!l) { $('#view').innerHTML = back + '<div class="empty"><p>Loading label…</p></div>'; return; }
  // Bandcamp, SoundCloud, Instagram and YouTube as icons; anything else (a shop, their site) by name.
  const icons = [], named = [];
  // there's room here for Bandcamp's whole logo, not just its mark
  if (l.url) icons.push(`<a class="bc-full" href="${esc(l.url)}" target="_blank" rel="noopener" title="Open ${esc(l.name)} on Bandcamp" aria-label="${esc(l.name)} on Bandcamp">${ICON.bc}<span>bandcamp</span></a>`);
  for (const x of (l.links && l.links.length ? l.links : l.website ? [{ url: l.website }] : [])) {
    const so = socialOf(x.url);
    if (so) icons.push(`<a class="ico" href="${esc(x.url)}" target="_blank" rel="noopener" title="${so.name}: ${esc(x.url.replace(/^https?:\/\/(www\.)?/, ''))}" aria-label="${so.name}">${so.icon}</a>`);
    else named.push(`<a href="${esc(x.url)}" target="_blank" rel="noopener" title="${esc(x.url)}">${esc((x.title || hostName(x.url)).replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, ''))} ${ICON.ext}</a>`);
  }
  const links = icons.concat(named);
  const bio = (l.bio || '').trim();
  const fav = l.favourite;

  let html = back + `<section class="lhero" data-band="${l.band_id}"${accentStyle(l.colors)}>
    ${l.header_image_id ? `<div class="lh-banner"><img src="${esc(headerImg(l.header_image_id))}" alt=""></div>` : ''}
    <div class="lh-main">
      ${labelLogo(l, 'lh-logo', 2)}
      <div class="lh-text">
        <div class="kicker">${l.location ? esc(l.location) : 'Bandcamp'}${l.hidden ? ' · Hidden' : ''}${l.followed ? '' : ' · Not followed any more'}</div>
        <h1 class="lh-name">${esc(l.name)}</h1>
        <div class="lh-links">${links.join('')}</div>
        ${bio ? `<p class="lh-bio">${esc(bio)}</p>` : ''}
        <div class="lh-actions">
          <button class="btn${fav ? ' on' : ''}" data-act="fav" aria-pressed="${fav}">${fav ? ICON.heartOn : ICON.heart}<span>${fav ? 'Favourite' : 'Add to favourites'}</span></button>
          <button class="btn${l.hidden ? ' on' : ''}" data-act="lhide" aria-pressed="${!!l.hidden}" title="${l.hidden ? 'Show this label and its releases again' : 'Hide this label and all its releases'}">${ICON.block}<span>${l.hidden ? 'Hidden' : 'Hide label'}</span></button>
        </div>
      </div>
      <div class="lh-stats">
        <div><b>${fmtN(l.n_releases)}</b><span>releases</span></div>
        <div><b class="sm">${l.latest ? esc(fmtDate(l.latest, true)) : '—'}</b><span>latest</span></div>
        <div><b class="sm${l.next ? ' next' : ''}">${l.next ? esc(fmtDate(l.next, true)) : '—'}</b><span>next</span></div>
      </div>
    </div>
    ${l.check_error ? `<div class="err-line">Couldn't read this label last time: ${esc(l.check_error)}</div>` : ''}
  </section>`;

  const rs = L.ids.map((id) => S.byId.get(id)).filter(Boolean);
  html += `<h2 class="sec">Releases <span>${L.loaded ? fmtN(L.total) : ''}</span></h2>`;
  html += rs.length ? `<section class="feed">${rs.map((r) => cardHTML(r, 'label')).join('')}</section>` + listFoot(L, 'lfeed')
    : `<div class="empty small"><p>${!L.loaded ? 'Loading…' : S.q ? 'Nothing matches.' : l.checked_at == null ? 'Reading their discography…' : 'No releases on their page.'}</p></div>`;
  $('#view').innerHTML = html;
}

function render() {
  renderCounts();
  const st = S.status;
  $('#setup').hidden = !(st && !st.profile_url);
  const v = S.route.view;
  $('#search').placeholder = v === 'labels' ? 'Search labels' : v === 'label' ? 'Search this label' : 'Search artist, release, label, track, tag';
  if (st && !st.profile_url) { $('#view').innerHTML = ''; return; }
  if (v === 'labels') renderLabels();
  else if (v === 'label') renderLabelPage();
  else renderList();
  watchCards();
}

/* Tracks are read from Bandcamp only for releases that come near the screen, so a long list
   (a label's whole discography, a busy release day) doesn't send a burst of requests. */
const detailsQueue = new Set();
let detailsTimer;
const cardObserver = new IntersectionObserver((entries) => {
  for (const e of entries) {
    if (!e.isIntersecting) continue;
    detailsQueue.add(e.target.dataset.id);
    cardObserver.unobserve(e.target);
  }
  if (!detailsQueue.size) return;
  clearTimeout(detailsTimer);
  detailsTimer = setTimeout(() => { const ids = [...detailsQueue]; detailsQueue.clear(); loadDetails(ids); }, 150);
}, { rootMargin: '600px 0px' });

function watchCards(els) {
  if (!els) { cardObserver.disconnect(); els = $$('#view .rel[data-id]'); }
  els.forEach((el) => { const r = S.byId.get(el.dataset.id); if (r && r.needs_details) cardObserver.observe(el); });
}

function rerenderCard(id) {
  const r = S.byId.get(id);
  if (!r) return;
  $$(`.rel[data-id="${CSS.escape(id)}"]`).forEach((el) => {
    el.outerHTML = cardHTML(r, S.route.view === 'label' ? 'label' : 'feed');
  });
  watchCards($$(`.rel[data-id="${CSS.escape(id)}"]`));
}

/* A card that no longer belongs in the list it's in (un-starred in Interested, hidden) folds away. */
function dropIfGone(id) {
  const r = S.byId.get(id);
  const L = S.route.view === 'label' ? S.lfeed : S.feed;
  if (!L || !r || passesView(r, L.view) || !L.ids.includes(id)) return false;
  L.ids = L.ids.filter((x) => x !== id);
  L.total = Math.max(0, L.total - 1);
  $$(`#view .rel[data-id="${CSS.escape(id)}"]`).forEach((el) => {
    el.style.height = el.offsetHeight + 'px';
    void el.offsetHeight;  // start the fold from the card's real height
    el.classList.add('leaving');
    setTimeout(() => {
      const prev = el.previousElementSibling, next = el.nextElementSibling;
      el.remove();
      // a day header with no releases left under it goes too
      if (prev && prev.matches('h2.day') && (!next || !next.matches('.rel'))) prev.remove();
      if (!L.ids.length) render();
      else { const foot = $('#view .list-foot'); if (foot) foot.outerHTML = listFoot(L, L === S.lfeed ? 'lfeed' : 'feed'); }
    }, 320);
  });
  return true;
}

function renderCounts() {
  const v = S.route.view === 'label' ? 'labels' : S.route.view;
  $$('#tabs a').forEach((a) => a.setAttribute('aria-current', a.dataset.view === v ? 'page' : 'false'));
}

/* The progress ring that covers the app during a fetch from scratch (a new profile). */
const RING = 2 * Math.PI * 52;
function renderSync() {
  const st = S.status;
  if (!st) return;
  const job = st.job || {};
  renderRefresh();

  const ov = $('#syncOverlay');
  const show = !!(job.running && job.blocking);
  ov.hidden = !show;
  document.body.classList.toggle('syncing', show);
  if (show) {
    const first = job.mode === 'first';
    const known = job.total > 0;
    const pct = known ? job.done / job.total : 0;
    $('#ovRing').classList.toggle('spin', !known);
    $('#ovArc').style.strokeDasharray = RING;
    $('#ovArc').style.strokeDashoffset = known ? RING * (1 - pct) : RING * 0.72;
    $('#ovPct').textContent = known ? Math.round(pct * 100) + '%' : '';
    const left = Math.max(1, Math.round((job.total - job.done) * 2.2 / 60));
    $('#ovTitle').textContent = first ? 'Fetching everything' : 'Fetching new releases';
    $('#ovText').innerHTML = !known
      ? 'Reading who you follow on Bandcamp…'
      : `Reading the discography of every label and artist you follow.<br><span class="faint">Slowly, so Bandcamp doesn't block you. About ${left} min left.</span>`;
  }
  $('#banner').hidden = true;
}

/* ======================================================================= data */

async function fetchList(L, reset, limit = listLimit(L.view)) {
  const req = ++L.req;
  L.loading = true;
  const offset = reset ? 0 : L.ids.map((id) => S.byId.get(id)).filter((r) => r && passesView(r, L.view)).length;
  const p = new URLSearchParams({ view: L.view, offset, limit });
  if (L.label) p.set('label', L.label);
  if (S.q) p.set('q', S.q);
  if (L.view === 'releases' && S.favReleases) p.set('fav', '1');
  if (L.view === 'releases' && S.unheard) p.set('unheard', '1');
  if (L.view === 'releases') p.set('days', '1');  // never split a release day
  try {
    const d = await api('/api/releases?' + p);
    if (req !== L.req) return false;
    d.releases.forEach(remember);
    const ids = d.releases.map((r) => r.id);
    L.ids = reset ? ids : L.ids.concat(ids.filter((id) => !L.ids.includes(id)));
    L.total = d.total;
    L.hasMore = d.has_more;
    L.loaded = true;
    return true;
  } finally {
    if (req === L.req) L.loading = false;
  }
}

async function loadDetails(ids, force = false) {
  const now = Date.now();
  const need = ids.filter((id) => {
    const r = S.byId.get(id);
    if (!r || !r.needs_details) return false;
    if (!force && now - (S.detailsTried.get(id) || 0) < 60000) return false;
    return true;
  });
  if (!need.length) return;
  need.forEach((id) => S.detailsTried.set(id, now));
  for (let i = 0; i < need.length; i += 12) {
    try {
      const d = await api('/api/details', { ids: need.slice(i, i + 12) });
      d.releases.forEach((r) => {
        const old = S.byId.get(r.id);
        remember(r);
        if (!old || old.tracks.length !== r.tracks.length || old.url !== r.url || old.details_error !== r.details_error || old.needs_details !== r.needs_details) rerenderCard(r.id);
      });
    } catch { /* tried again later */ }
  }
}

async function ensureTracks(id) {
  let r = S.byId.get(id);
  if (r && !r.tracks.length && r.needs_details) {
    await loadDetails([id], true);
    r = S.byId.get(id);
  }
  return r;
}

async function loadMore(which) {
  const L = which === 'lfeed' ? S.lfeed : S.feed;
  if (!L || L.loading || !L.hasMore) return false;
  const btn = $(`[data-act="loadmore"][data-list="${which}"]`);
  if (btn) { btn.disabled = true; btn.textContent = 'Loading…'; }
  try { await fetchList(L, false); } catch (e) { toast("Couldn't load more: " + e.message); }
  render();
  return true;
}

async function loadLabels() {
  try { S.labels = (await api('/api/labels')).labels; } catch (e) { toast(e.message); }
}

/* Something changed on the server (a label was read, tracks loaded): reload what's on screen. */
async function refreshCurrent() {
  const v = S.route.view;
  try {
    if (LIST_VIEWS.includes(v)) {
      await Promise.all([fetchList(S.feed, true, Math.max(listLimit(v), S.feed.ids.length)), v === 'hidden' ? loadLabels() : null]);
    } else if (v === 'labels') {
      await loadLabels();
    } else if (v === 'label' && S.lfeed) {
      const [lab] = await Promise.all([api('/api/label?id=' + S.route.id).catch(() => null),
        fetchList(S.lfeed, true)]);
      if (lab) S.label = lab.label;
    }
  } catch { /* next poll retries */ }
  const y = window.scrollY;
  render();
  window.scrollTo(0, y);
  syncPlayer();
}

function parseRoute() {
  const h = location.hash.replace(/^#\/?/, '');
  const [v, arg, rel] = h.split('/');
  if (v === 'label' && /^\d+$/.test(arg || '')) return { view: 'label', id: +arg, rel: rel || null };
  if (LIST_VIEWS.includes(v) || v === 'labels') return { view: v };
  if (v === 'incoming' || v === 'preorder') return { view: 'upcoming' };
  return { view: 'releases' };
}

async function onRoute() {
  const prev = S.route;
  S.route = parseRoute();
  const v = S.route.view;
  if (prev.view !== v || prev.id !== S.route.id || (prev.rel && !S.route.rel)) window.scrollTo({ top: 0 });
  if (LIST_VIEWS.includes(v)) {
    store.set('view3', v);
    if (S.feed.view !== v || !S.feed.loaded) { S.feed = newList(v); render(); }
    try {
      await Promise.all([fetchList(S.feed, true, Math.max(listLimit(v), S.feed.view === v ? S.feed.ids.length : 0)), v === 'hidden' ? loadLabels() : null]);
    } catch (e) { toast(e.message); }
    render();
  } else if (v === 'labels') {
    render();
    await loadLabels();
    render();
  } else if (v === 'label') {
    const id = S.route.id;
    if (prev.view === 'label' && prev.id === id && S.lfeed && S.lfeed.loaded && S.label) {
      // same label page, only the release to show changed: scroll, don't re-draw
      if (S.route.rel) scrollToRelease(S.route.rel);
      syncPlayer();
      return;
    }
    if (!S.label || S.label.band_id !== id) S.label = null;
    S.lfeed = newList('label', id);
    render();
    const [lab] = await Promise.all([
      api('/api/label?recheck=1&id=' + id).catch((e) => { toast(e.message); return null; }),
      fetchList(S.lfeed, true).catch(() => {}),
    ]);
    if (S.route.id !== id) return;
    if (lab) S.label = lab.label;
    render();
    if (S.route.rel) scrollToRelease(S.route.rel);
    if (lab && lab.checking) setTimeout(poll, 4000);  // it's being re-read: pick up what's new
  }
  syncPlayer();
}

let pollTimer;
async function poll() {
  clearTimeout(pollTimer);
  try {
    const st = await api('/api/status');
    const first = !S.status;
    const hadProfile = S.status?.profile_url;
    S.status = st;
    S.counts = st.counts || S.counts;
    renderSync();
    if (S.wasRunning && !st.job.running) syncDone(st);
    S.wasRunning = !!st.job.running;
    if (first) { S.feedVersion = st.feed_version; renderCounts(); }
    else if (st.feed_version !== S.feedVersion || hadProfile !== st.profile_url) { S.feedVersion = st.feed_version; await refreshCurrent(); }
    else renderCounts();
    $('#setup').hidden = !!st.profile_url;
  } catch {
    const b = $('#banner');
    b.hidden = false;
    b.textContent = "Radar's server isn't running.";
  }
  pollTimer = setTimeout(poll, S.status?.job?.running ? 1000 : 30000);
}

function syncDone(st) {
  const ls = st.last_sync || {};
  if (!ls.ok || ls.mode === 'first') return;
  const bits = [];
  if (ls.new_releases) bits.push(`${ls.new_releases} new release${ls.new_releases === 1 ? '' : 's'}`);
  if (ls.new_labels) bits.push(`${ls.new_labels} new label${ls.new_labels === 1 ? '' : 's'}`);
  if (ls.unfollowed) bits.push(`${ls.unfollowed} unfollowed`);
  toast(bits.length ? 'Found ' + bits.join(', ') : 'No new releases', 3600);
}

function applyCounts(res) {
  if (!res || !res.counts) return;
  S.counts = res.counts;
  renderCounts();
  const sub = $('#view .vsub');
  if (sub && LIST_VIEWS.includes(S.route.view)) sub.innerHTML = listSub(S.feed);
}

async function setReleaseFlag(id, flags) {
  const r = S.byId.get(id);
  if (!r) return;
  const before = { ...r };
  Object.assign(r, Object.fromEntries(Object.entries(flags).map(([k, v]) => [k, v ? 1 : 0])));
  try { applyCounts(await api('/api/release', { id, ...flags })); }
  catch (e) { Object.assign(r, before); rerenderCard(id); toast("Couldn't save: " + e.message); }
}

/* Stars change in place: re-drawing the card would reload its cover and make it blink. */
function paintStar(btn, on) {
  btn.classList.toggle('on', !!on);
  btn.setAttribute('aria-pressed', String(!!on));
  btn.title = on ? 'Remove from Interested' : 'Interested';
  btn.innerHTML = on ? ICON.starOn : ICON.star;
}
function paintStars(id) {
  const r = S.byId.get(id);
  if (!r) return;
  $$(`.rel[data-id="${CSS.escape(id)}"]`).forEach((card) => {
    card.classList.toggle('is-int', isInt(r));
    const rs = card.querySelector('.rstar');
    if (rs) paintStar(rs, r.interested);
    card.querySelectorAll('.trk').forEach((row) => {
      const t = r.tracks.find((x) => x.key === row.dataset.key), b = row.querySelector('.tstar');
      if (t && b) paintStar(b, t.interested);
    });
  });
}

async function setTrackInterested(id, key, val) {
  const r = S.byId.get(id);
  const t = r && r.tracks.find((x) => x.key === key);
  if (!t) return;
  t.interested = val;
  if (!dropIfGone(id)) paintStars(id);
  syncPlayer();
  try { applyCounts(await api('/api/track', { id, key, interested: val })); }
  catch (e) { t.interested = !val; rerenderCard(id); syncPlayer(); toast("Couldn't save: " + e.message); }
}

function markPlayed(id, key) {
  const k = id + '#' + key;
  if (S.playedSent.has(k)) return;
  S.playedSent.add(k);
  const r = S.byId.get(id);
  const t = r && r.tracks.find((x) => x.key === key);
  if (t) t.played = true;
  $$(`.rel[data-id="${CSS.escape(id)}"] .trk[data-key="${CSS.escape(key)}"]`).forEach((row) => {
    row.classList.add('played');
    const d = row.querySelector('.tdone');
    if (d) { d.textContent = '✓'; d.title = 'You listened to this'; }
  });
  if (r) $$(`.rel[data-id="${CSS.escape(id)}"] .rdone`).forEach((el) => { el.outerHTML = releaseDone(r); });
  api('/api/track', { id, key, played: true }).catch(() => S.playedSent.delete(k));
}

async function setLabelFlag(bandId, flags) {
  try {
    const res = await api('/api/label', { band_id: bandId, ...flags });
    applyCounts(res);
    const l = res.label;
    if (S.labels) S.labels = S.labels.map((x) => (x.band_id === bandId ? { ...x, favourite: l.favourite, hidden: l.hidden } : x));
    if (S.label && S.label.band_id === bandId) S.label = { ...S.label, favourite: l.favourite, hidden: l.hidden };
    S.byId.forEach((r) => { if (r.label && r.label.band_id === bandId) Object.assign(r.label, { favourite: l.favourite, hidden: l.hidden }); });
    if ('hidden' in flags) toast(flags.hidden ? `${l.name} hidden. Find it under Hidden.` : `${l.name} is back`);
    if (LIST_VIEWS.includes(S.route.view) && ('hidden' in flags || S.favReleases)) await refreshCurrent();
    else render();
  } catch (e) { toast("Couldn't save: " + e.message); }
}

/* ======================================================================= player */

const audio = $('#audio');
const optAuto = $('#optAuto');
optAuto.checked = store.get('autoplay', true);
optAuto.onchange = () => store.set('autoplay', optAuto.checked);

const pageOrder = () => $$('#view .rel[data-id]').map((el) => el.dataset.id).filter((u, i, a) => a.indexOf(u) === i);
let retriedFresh = false;

function play(id, key) {
  const r = S.byId.get(id);
  const t = r && r.tracks.find((x) => x.key === key);
  if (!t || !t.streamable) return false;
  if (S.cur && S.cur.id === id && S.cur.key === key) { togglePlay(); return true; }
  const prevId = S.cur && S.cur.id;
  S.cur = { id, key };
  const order = pageOrder();
  if (order.includes(id)) S.queue = order;
  S.listened = 0; S.lastT = 0; retriedFresh = false;
  audio.src = `/api/stream?id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`;
  audio.play().catch((e) => { if (e.name !== 'AbortError') toast("Couldn't play this preview"); });
  loadWave();
  if (prevId && prevId !== id) rerenderCard(prevId);
  rerenderCard(id);
  syncPlayer();
  return true;
}

function togglePlay() {
  if (!S.cur) { nextRelease(1); return; }
  if (audio.paused) audio.play().catch(() => {}); else audio.pause();
}

const playableTracks = (r) => r ? r.tracks.filter((t) => t.streamable) : [];

async function playRelease(id, which = 'first') {
  const r = await ensureTracks(id);
  const ts = playableTracks(r);
  if (!ts.length) return false;
  play(r.id, (which === 'last' ? ts[ts.length - 1] : ts[0]).key);
  const el = $(`#view .rel[data-id="${CSS.escape(r.id)}"]`);
  if (el) el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  return true;
}

async function nextRelease(dir, depth = 0) {
  const page = pageOrder();
  const onPage = S.cur && page.includes(S.cur.id);
  const order = onPage || !S.cur || !S.queue.length ? page : S.queue;
  let i = S.cur ? order.indexOf(S.cur.id) : -1;
  if (i === -1 && dir < 0) i = order.length;
  for (let j = i + dir, tries = 0; j >= 0 && j < order.length && tries < 15; j += dir, tries++) {
    if (await playRelease(order[j], dir < 0 ? 'first' : 'first')) return;
  }
  // End of what's loaded: fetch the next 10 and keep going.
  if (dir > 0 && depth < 3 && (onPage || !S.cur)) {
    const which = S.route.view === 'label' ? 'lfeed' : 'feed';
    if (await loadMore(which)) return nextRelease(dir, depth + 1);
  }
  toast(dir > 0 ? 'End of the list' : 'Top of the list');
}

function nextTrack(auto = false) {
  const r = curRelease();
  if (!r) return nextRelease(1);
  const ts = playableTracks(r);
  const i = ts.findIndex((t) => t.key === S.cur.key);
  if (i >= 0 && i < ts.length - 1) return play(r.id, ts[i + 1].key);
  if (auto && !optAuto.checked) { audio.pause(); return; }
  nextRelease(1);
}

function prevTrack() {
  if (audio.currentTime > 4) { audio.currentTime = 0; return; }
  const r = curRelease();
  if (!r) return;
  const ts = playableTracks(r);
  const i = ts.findIndex((t) => t.key === S.cur.key);
  if (i > 0) return play(r.id, ts[i - 1].key);
  nextRelease(-1);
}

function seekBy(s) {
  if (!S.cur || !isFinite(audio.duration)) return;
  audio.currentTime = Math.min(Math.max(0, audio.currentTime + s), audio.duration - 0.5);
}

/* The tempo goes first in the player's second line, so it stays in view when a narrow window cuts
   the line short. While it's being measured a blurred stand-in shows, like the waveform's. The
   player only shows them: they're corrected in the track rows. */
function paintPlayerBpm(t) {
  const measuring = S.cur && S.bpmWait === S.cur.id + '#' + S.cur.key;
  const el = $('#pBpm');
  let waiting = !bpmKnown(t) && measuring;
  el.hidden = $('#pBpmSep').hidden = !(bpmKnown(t) || waiting);
  el.classList.toggle('wait', !!waiting);
  el.textContent = waiting ? '000 BPM' : bpmLabel(t);
  el.title = waiting ? 'Measuring the tempo…' : bpmTitle(t, false);
  const ke = $('#pKey');
  waiting = !keyKnown(t) && measuring;
  ke.hidden = $('#pKeySep').hidden = !(keyKnown(t) || waiting);
  ke.classList.toggle('wait', !!waiting);
  ke.textContent = waiting ? keyStandIn() : keyKnown(t) ? keyText(t) : '';
  ke.title = waiting ? 'Measuring the key…' : keyTitle(t, false);
}

function syncPlayer() {
  const r = curRelease(), t = curTrack();
  const p = $('#player');
  p.classList.toggle('idle', !t);
  document.body.classList.toggle('no-player', !t);  // no player bar until something plays
  drawWave();
  if (!t) return;
  const { artist, title } = names(r);
  $('#pArt').src = artUrl(r.art_id, 3);
  const tp = trackParts(r, t);  // always "artist – track", even where the row shows the title alone
  $('#pTitle').textContent = (tp.artist ? tp.artist + ' – ' : '') + tp.title;
  const lab = labelNameOf(r), band = r.label?.band_id;
  // the release opens on its label's page, scrolled to it; the label opens at the top of its page
  const titleHtml = band ? `<a href="${labelHref(band)}/${esc(r.id)}" class="p-rel" title="Show this release on ${esc(lab || 'its label')}'s page">${esc(title)}</a>`
    : r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(title)}</a>` : esc(title);
  $('#pSubText').innerHTML = titleHtml + (lab && band ? ` · <a href="${labelHref(band)}" class="p-lab">${esc(lab)}</a>` : '');
  paintPlayerBpm(t);
  const ps = $('#pStar');
  ps.classList.toggle('on', !!t.interested);
  ps.setAttribute('aria-pressed', String(!!t.interested));
  ps.innerHTML = t.interested ? ICON.starOn : ICON.star;
  ps.title = t.interested ? 'Remove this track from Interested (I)' : 'Interested in this track (I)';
  $('#pPlay').innerHTML = audio.paused ? ICON.bigPlay : ICON.bigPause;
  $('#pPlay').setAttribute('aria-label', audio.paused ? 'Play' : 'Pause');
  document.body.classList.toggle('is-playing', !audio.paused);

  if ('mediaSession' in navigator) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: tp.title,
      artist: tp.artist || artist || '',
      album: title + (lab ? ' — ' + lab : ''),
      artwork: r.art_id ? [{ src: artUrl(r.art_id, 2), sizes: '350x350', type: 'image/jpeg' }] : [],
    });
  }
}

function updatePlayIcons() {
  $$('.trk.playing .tplay').forEach((b) => { b.innerHTML = audio.paused ? ICON.play : ICON.pause; });
  $$('.rel.now .play-ov > span').forEach((s) => { s.innerHTML = audio.paused ? ICON.bigPlay : ICON.bigPause; });
  $('#pPlay').innerHTML = audio.paused ? ICON.bigPlay : ICON.bigPause;
  document.body.classList.toggle('is-playing', !audio.paused);
}

audio.addEventListener('play', updatePlayIcons);
audio.addEventListener('pause', updatePlayIcons);
audio.addEventListener('loadedmetadata', () => { $('#pDur').textContent = fmtTime(audio.duration); drawWave(); });
audio.addEventListener('timeupdate', () => {
  const c = audio.currentTime;
  $('#pCur').textContent = fmtTime(c);
  drawWave();
  const step = c - S.lastT;
  if (step > 0 && step < 1.5) S.listened += step;
  S.lastT = c;
  if (S.cur && S.listened >= 5) markPlayed(S.cur.id, S.cur.key);
});
audio.addEventListener('ended', () => nextTrack(true));
audio.addEventListener('error', () => {
  if (!S.cur || !audio.src) return;
  if (!retriedFresh) {  // the preview link may have expired: ask for a fresh one once
    retriedFresh = true;
    audio.src = `/api/stream?id=${encodeURIComponent(S.cur.id)}&key=${encodeURIComponent(S.cur.key)}&fresh=1`;
    audio.play().catch(() => {});
    return;
  }
  toast("Couldn't load this preview");
  if (optAuto.checked) setTimeout(() => nextTrack(true), 1200);
});

$('#pPlay').onclick = togglePlay;
$('#pNext').onclick = () => nextTrack();
$('#pPrev').onclick = prevTrack;
$('#pStar').innerHTML = ICON.star;
$('#pStar').onclick = () => { const t = curTrack(); if (t) setTrackInterested(S.cur.id, S.cur.key, !t.interested); };

/* ---------------------------------------------------------------- waveform seek bar
   The playing track's loudness over time, so long intros, breakdowns and drops show at a glance.
   The server builds it from the same preview (about a second) and keeps it; until it arrives a
   blurred stand-in waveform shows. If there's none (no preview, too long, Bandcamp busy) it's a
   plain line. */
const wave = { key: null, peaks: null, state: 'idle', why: '', timer: null, ctrl: null };  // idle | loading | ready | none
const waveCache = new Map();
// Club tracks are loud nearly all the way through, so raw loudness looks like one flat block.
// Each track is stretched from its quietest few percent to its loudest instead, so intros,
// breakdowns and drops stand out. Gives bar heights from 0 to 1; quiet parts keep a sliver.
function shapeWave(peaks) {
  const sorted = [...peaks].sort((x, y) => x - y);
  const lo = sorted[Math.floor(sorted.length * 0.03)] || 0, span = Math.max(1, sorted[sorted.length - 1] - lo);
  return peaks.map((v) => 0.04 + 0.96 * Math.pow(Math.max(0, (v - lo) / span), 1.5));
}
const STAND_IN = shapeWave((() => {
  let seed = 11, v = 0.6;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: 400 }, () => { v = Math.min(0.95, Math.max(0.3, v + (rnd() - 0.5) * 0.16)); return Math.round((v * 0.75 + rnd() * 0.25) * 255); });
})());
const waveCv = $('#pWave'), waveCtx = waveCv.getContext('2d');
const cssVar = (n) => getComputedStyle(document.documentElement).getPropertyValue(n).trim();
const WAVE_COL = { played: cssVar('--accent') || '#ff3a2e', rest: 'rgba(143, 143, 143, .42)', line: cssVar('--line') || '#262626', head: cssVar('--text') || '#fff' };
const trackSeconds = () => (isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (curTrack() || {}).duration || 0);

function loadWave() {
  clearTimeout(wave.timer);
  if (wave.ctrl) wave.ctrl.abort();
  if (!S.cur) { wave.state = 'idle'; drawWave(); return; }
  const { id, key } = S.cur, k = id + '#' + key;
  wave.key = k;
  const ct = curTrack();
  S.bpmWait = ct && (!bpmKnown(ct) || !keyKnown(ct)) && ct.streamable && (ct.duration || 0) <= 30 * 60 ? k : null;
  paintPlayerBpm(ct);
  if (waveCache.has(k)) { wave.peaks = waveCache.get(k); wave.state = 'ready'; drawWave(); watchTempos(id, key); return; }
  wave.peaks = null; wave.state = 'loading'; wave.why = '';
  drawWave();
  // A moment's wait, so skipping through tracks doesn't fetch every one of them.
  wave.timer = setTimeout(async () => {
    const ctrl = wave.ctrl = new AbortController();
    try {
      const r = await fetch(`/api/waveform?id=${encodeURIComponent(id)}&key=${encodeURIComponent(key)}`, { signal: ctrl.signal });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(d.error || 'HTTP ' + r.status);
      const levels = shapeWave(d.peaks);
      waveCache.set(k, levels);
      if (wave.key !== k) return;
      wave.peaks = levels; wave.state = 'ready';
    } catch (e) {
      if (e.name === 'AbortError' || wave.key !== k) return;
      wave.state = 'none'; wave.why = e.message;
    }
    drawWave();
    watchTempos(id, key);
  }, 300);
}

/* Tempos arrive a little after the waveform: the playing track's first, then the rest of the
   release one by one. Asks every 1.5 s while the server is still measuring this release. */
const tempoWatch = { rid: null, timer: null, n: 0 };
function watchTempos(rid, key) {
  clearTimeout(tempoWatch.timer);
  Object.assign(tempoWatch, { rid, n: 0 });
  const tick = async (first) => {
    if (!S.cur || S.cur.id !== rid || tempoWatch.rid !== rid) return;
    let d;
    try { d = await api(`/api/tempos?id=${encodeURIComponent(rid)}` + (first ? `&key=${encodeURIComponent(key)}` : '')); }
    catch { stopWaiting(rid); return; }
    applyTempos(rid, d);
    if (d.pending && ++tempoWatch.n < 120 && tempoWatch.rid === rid) {
      setMeasuring(rid);
      tempoWatch.timer = setTimeout(() => tick(false), 1500);
    } else stopWaiting(rid);
  };
  tick(true);
}

// While the server measures a release, the blurred stand-ins in its rows pulse, like the player's.
function setMeasuring(rid) {
  if (S.measuring === rid) return;
  S.measuring = rid;
  $$('.rel.measuring').forEach((c) => c.classList.toggle('measuring', false));
  if (rid) $$(`.rel[data-id="${CSS.escape(rid)}"]`).forEach((c) => c.classList.toggle('measuring', true));
}

// no tempo or key is coming for the playing track (Bandcamp busy, a refresh running): drop the stand-ins
function stopWaiting(rid) {
  if (S.measuring === rid) setMeasuring(null);
  if (S.cur && S.cur.id === rid && S.bpmWait) { S.bpmWait = null; paintPlayerBpm(curTrack()); }
}

/* d: /api/tempos's answer. tempos {track: bpm or null}, keys {track: 0–23 or null}; null: measured,
   nothing clear (shows ??? and --). manual and keys_manual: what you typed in. */
function applyTempos(rid, d) {
  const r = S.byId.get(rid);
  if (!r) return;
  const tempos = d.tempos || {}, manual = d.manual || {}, keys = d.keys || {}, keysManual = d.keys_manual || {};
  let changed = false;
  const set = (t, k, v) => { if ((t[k] ?? null) !== v) { if (v == null) delete t[k]; else t[k] = v; changed = true; } };
  for (const t of r.tracks || []) {
    if (t.key in tempos) set(t, 'bpm', tempos[t.key] || 0);
    set(t, 'bpm_manual', manual[t.key] ?? null);
    if (t.key in keys) set(t, 'mkey', keys[t.key] ?? -1);
    set(t, 'mkey_manual', keysManual[t.key] ?? null);
  }
  if (!changed) return;
  showTempos(rid);
  if (S.cur && S.cur.id === rid) syncPlayer();
}

/* Click a tempo to correct it: a whole number from 0 to 999, shown as you typed it. Enter or
   clicking away saves, Escape cancels, an empty box goes back to the measured tempo. */
function editBpm(holder, id, key) {
  if (holder.querySelector('input')) return;
  const r = S.byId.get(id), t = r && r.tracks.find((x) => x.key === key);
  if (!t || !bpmKnown(t)) return;
  const measured = t.bpm ? fitBpm(t.bpm) : null;
  const start = t.bpm_manual != null ? t.bpm_manual : measured;
  holder.innerHTML = `<input class="bpm-edit" type="text" inputmode="numeric" maxlength="3" autocomplete="off" value="${start ?? ''}" aria-label="Tempo in BPM"><span class="bpm-u"> BPM</span>`;
  holder.title = '0–999. Enter saves, Esc cancels, empty goes back to the measured tempo';
  const inp = holder.querySelector('input');
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    done = true;
    const v = inp.value.trim(), val = v === '' ? null : Math.min(999, +v);
    const manual = val === null || val === measured ? null : val;
    holder.innerHTML = '';
    if (save && manual !== (t.bpm_manual ?? null)) {
      try {
        const d = await api('/api/tempo', { id, key, bpm: manual });
        applyTempos(id, d);
        toast(manual == null ? 'Back to the measured tempo' : `Tempo set to ${manual} BPM`);
      } catch (e) { toast("Couldn't save: " + e.message); }
    }
    showTempos(id);
    if (S.cur && S.cur.id === id) syncPlayer();
  };
  inp.addEventListener('input', () => { const c = inp.value.replace(/\D/g, '').slice(0, 3); if (c !== inp.value) inp.value = c; });
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('click', (e) => e.stopPropagation());
}

/* Click a key to correct it: Camelot (8A) or musical (Am, F#m, Bb), whichever you like; it's shown
   in the notation from Settings. Enter or clicking away saves, Escape cancels, an empty box goes
   back to the measured key. */
function editKey(holder, id, key) {
  if (holder.querySelector('input')) return;
  const r = S.byId.get(id), t = r && r.tracks.find((x) => x.key === key);
  if (!t || !keyKnown(t)) return;
  const measured = t.mkey >= 0 ? t.mkey : null;
  const start = t.mkey_manual ?? measured;
  holder.innerHTML = `<input class="bpm-edit key-edit" type="text" maxlength="9" autocomplete="off" spellcheck="false" value="${start == null ? '' : esc(keyName(start))}" aria-label="Key">`;
  holder.title = 'Like 8A or Am. Enter saves, Esc cancels, empty goes back to the measured key';
  const inp = holder.querySelector('input');
  inp.focus();
  inp.select();
  let done = false;
  const finish = async (save) => {
    if (done) return;
    const v = inp.value.trim(), val = v === '' ? null : parseKey(v);
    if (save && val === undefined) {
      done = true;
      toast(`“${v}” isn't a key. Type it like 8A or Am`);
      save = false;
    }
    done = true;
    const manual = val == null || val === measured ? null : val;
    holder.innerHTML = '';
    if (save && manual !== (t.mkey_manual ?? null)) {
      try {
        const d = await api('/api/tempo', { id, key, mkey: manual });
        applyTempos(id, d);
        toast(manual == null ? 'Back to the measured key' : `Key set to ${keyName(manual)}`);
      } catch (e) { toast("Couldn't save: " + e.message); }
    }
    showTempos(id);
    if (S.cur && S.cur.id === id) syncPlayer();
  };
  inp.addEventListener('input', () => inp.classList.toggle('bad', inp.value.trim() !== '' && parseKey(inp.value) === undefined));
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); if (!inp.classList.contains('bad')) finish(true); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); finish(false); }
  });
  inp.addEventListener('blur', () => finish(true));
  inp.addEventListener('click', (e) => e.stopPropagation());
}

/* Rewrite the BPM and key labels in place (no re-render, so nothing jumps). Without an id: everywhere. */
function showTempos(rid) {
  $$(rid ? `.rel[data-id="${CSS.escape(rid)}"]` : '.rel[data-id]').forEach((card) => {
    const r = S.byId.get(card.dataset.id);
    if (!r) return;
    card.querySelectorAll('.trk').forEach((row) => {
      const t = r.tracks.find((x) => String(x.key) === row.dataset.key);
      const el = row.querySelector('.tbpm'), ke = row.querySelector('.tkey');
      if (el && !el.querySelector('input')) { el.innerHTML = bpmHTML(t); el.title = bpmTitle(t); el.classList.toggle('wait', !bpmKnown(t)); }
      if (ke && !ke.querySelector('input')) { ke.innerHTML = keyHTML(t); ke.title = keyTitle(t); ke.classList.toggle('wait', !keyKnown(t)); }
    });
  });
}

function drawWave() {
  const bar = $('#pBar'), w = bar.clientWidth, h = bar.clientHeight;
  if (!w || !h) return;
  const dpr = window.devicePixelRatio || 1;
  if (waveCv.width !== Math.round(w * dpr) || waveCv.height !== Math.round(h * dpr)) {
    waveCv.width = Math.round(w * dpr); waveCv.height = Math.round(h * dpr);
  }
  const c = waveCtx;
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, w, h);
  const state = S.cur ? wave.state : 'idle';
  waveCv.classList.toggle('loading', state === 'loading');
  bar.title = state === 'none' ? 'No waveform for this track' + (wave.why ? ': ' + wave.why : '') : '';
  const secs = trackSeconds();
  const px = S.cur && secs ? Math.min(1, audio.currentTime / secs) * w : 0;
  const peaks = state === 'ready' ? wave.peaks : state === 'loading' ? STAND_IN : null;
  if (peaks) {
    const step = 3, bw = 2, cols = Math.floor(w / step), mid = h / 2;
    for (let col = 0; col < cols; col++) {
      const a = Math.floor(col / cols * peaks.length), b = Math.max(a + 1, Math.floor((col + 1) / cols * peaks.length));
      let v = 0;
      for (let i = a; i < b; i++) if (peaks[i] > v) v = peaks[i];
      const hh = Math.max(1, v * (mid - 1));
      const x = col * step;
      c.fillStyle = x < px ? WAVE_COL.played : WAVE_COL.rest;
      c.fillRect(x, mid - hh, bw, hh * 2);
    }
  } else {
    const y = Math.round(h / 2) - 2;
    c.fillStyle = WAVE_COL.line; c.fillRect(0, y, w, 4);
    c.fillStyle = WAVE_COL.played; c.fillRect(0, y, px, 4);
  }
  if (S.cur) { c.fillStyle = WAVE_COL.head; c.fillRect(Math.max(0, Math.min(w - 2, px - 1)), 0, 2, h); }
}
new ResizeObserver(drawWave).observe($('#pBar'));

(function seekBar() {
  const bar = $('#pBar'), tip = $('#pTip');
  let dragging = false;
  const frac = (ev) => { const rect = bar.getBoundingClientRect(); return Math.min(1, Math.max(0, (ev.clientX - rect.left) / rect.width)); };
  const seekTo = (ev) => {
    if (!isFinite(audio.duration)) return;
    audio.currentTime = frac(ev) * audio.duration;
    drawWave();
  };
  bar.addEventListener('pointerdown', (e) => { dragging = true; bar.setPointerCapture(e.pointerId); seekTo(e); });
  bar.addEventListener('pointermove', (e) => {
    if (dragging) seekTo(e);
    const secs = S.cur && trackSeconds();
    tip.hidden = !secs;
    if (secs) { const f = frac(e); tip.style.left = (f * 100) + '%'; tip.textContent = fmtTime(f * secs); }
  });
  bar.addEventListener('pointerleave', () => { tip.hidden = true; });
  bar.addEventListener('pointerup', () => { dragging = false; });
})();

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession;
  ms.setActionHandler('play', () => audio.play());
  ms.setActionHandler('pause', () => audio.pause());
  ms.setActionHandler('nexttrack', () => nextTrack());
  ms.setActionHandler('previoustrack', prevTrack);
  try { ms.setActionHandler('seekforward', () => seekBy(10)); ms.setActionHandler('seekbackward', () => seekBy(-10)); } catch { /* unsupported */ }
}

/* ======================================================================= events */

async function startRefresh() {
  try {
    const res = await api('/api/refresh', {});
    S.status.job = res.job;
    S.wasRunning = true;
    renderSync();
    poll();
  } catch (e) { toast(e.message); }
}
$('#refreshBtn').onclick = startRefresh;

$('#view').addEventListener('click', async (e) => {
  const actEl = e.target.closest('[data-act]');
  if (!actEl || actEl.tagName === 'INPUT') return;
  const card = actEl.closest('.rel');
  const id = card && card.dataset.id;
  const r = id && S.byId.get(id);
  const bandEl = actEl.closest('[data-band]');
  const bandId = bandEl && +bandEl.dataset.band;
  const act = actEl.dataset.act;
  if (act === 'play') play(id, actEl.closest('.trk').dataset.key);
  else if (act === 'tcopy') { const t = r && r.tracks.find((x) => x.key === actEl.closest('.trk').dataset.key); if (t) copyAndTell(trackCopyText(r, t), actEl); }
  else if (act === 'rcopy') { if (r) copyAndTell(releaseCopyText(r), actEl); }
  else if (act === 'cover') { if (S.cur && S.cur.id === id) togglePlay(); else if (!(await playRelease(id))) toast('No previews on this release'); }
  else if (act === 'more') { S.expanded.has(id) ? S.expanded.delete(id) : S.expanded.add(id); rerenderCard(id); }
  else if (act === 'rhide') { if (r) hideRelease(id, !r.dismissed); }
  else if (act === 'rint') {
    if (r) {
      setReleaseFlag(id, { interested: !r.interested });
      if (!dropIfGone(id)) paintStars(id);
    }
  }
  else if (act === 'bpm') { const row = actEl.closest('.trk'); if (row) editBpm(actEl, id, row.dataset.key); }
  else if (act === 'key') { const row = actEl.closest('.trk'); if (row) editKey(actEl, id, row.dataset.key); }
  else if (act === 'tint') {
    const t = r && r.tracks.find((x) => x.key === actEl.closest('.trk').dataset.key);
    if (t) setTrackInterested(id, t.key, !t.interested);
  }
  else if (act === 'tag') { location.hash = '#/releases'; setQuery(actEl.dataset.tag); }
  else if (act === 'retry') {
    actEl.disabled = true; actEl.textContent = 'Loading…';
    if (r) { r.details_error = null; r.needs_details = true; }
    await loadDetails([id], true);
    rerenderCard(id);
  } else if (act === 'loadmore') loadMore(actEl.dataset.list);
  else if (act === 'sort') { S.labelSort = actEl.dataset.sort; store.set('labelSort3', S.labelSort); render(); }
  else if (act === 'lview') { S.labelView = actEl.dataset.lview; store.set('labelView', S.labelView); render(); }
  else if ((act === 'fav' || act === 'lhide') && bandId) {
    const l = (S.labels || []).find((x) => x.band_id === bandId) || S.label;
    if (act === 'fav') setLabelFlag(bandId, { favourite: !(l && l.favourite) });
    else setLabelFlag(bandId, { hidden: !(l && l.hidden) });
  }
});

let favTok = 0;
$('#view').addEventListener('change', (e) => {
  const input = e.target;
  const act = input.dataset.act;
  if (act === 'favrel' || act === 'unheard') {
    if (act === 'favrel') { S.favReleases = input.checked; store.set('favReleases', S.favReleases); }
    else { S.unheard = input.checked; store.set('unheard', S.unheard); }
    const L = newList('releases'), tok = ++favTok;
    fetchList(L, true).then(() => { if (tok === favTok) { S.feed = L; render(); } }).catch((err) => toast(err.message));
  } else if (act === 'favlab' || act === 'nextlab') {
    if (act === 'favlab') { S.favLabels = input.checked; store.set('favLabels', S.favLabels); }
    else { S.nextLabels = input.checked; store.set('nextLabels', S.nextLabels); }
    render();
  }
});

$('#pSub').addEventListener('click', (e) => {
  const a = e.target.closest('a');
  if (!a) return;
  const href = a.getAttribute('href') || '';
  if (!href.startsWith('#/label/')) return;
  e.preventDefault();
  if (location.hash !== href) { location.hash = href; return; }  // onRoute takes it from there
  const rel = parseRoute().rel;  // already here: just scroll
  if (rel) scrollToRelease(rel); else window.scrollTo({ top: 0 });
});

function scrollToRelease(id) {
  const el = $(`#view .rel[data-id="${CSS.escape(id)}"]`);
  if (el) el.scrollIntoView({ block: 'center' });
}

function hideRelease(id, hide) {
  const r = S.byId.get(id);
  if (!r) return;
  const starred = isInt(r);
  setReleaseFlag(id, { dismissed: hide });
  if (hide) {  // hiding takes it off Interested too (the server does the same)
    r.interested = 0;
    r.tracks.forEach((t) => { t.interested = false; });
    syncPlayer();
  }
  if (!dropIfGone(id)) rerenderCard(id);
  toast(hide ? (starred ? 'Hidden and un-starred. Find it under Hidden.' : 'Hidden. Find it under Hidden.') : 'Shown again');
}

let qTimer;
function setQuery(q) {
  $('#search').value = q;
  S.q = q.trim();
  onQuery();
}
function onQuery() {
  const v = S.route.view;
  if (LIST_VIEWS.includes(v)) {
    S.feed = newList(v);
    fetchList(S.feed, true).then(render).catch((e) => toast(e.message));
  } else if (v === 'label' && S.lfeed) {
    S.lfeed = newList('label', S.route.id);
    fetchList(S.lfeed, true).then(render).catch((e) => toast(e.message));
  }
  render();
}
$('#search').addEventListener('input', (e) => {
  clearTimeout(qTimer);
  qTimer = setTimeout(() => { S.q = e.target.value.trim(); onQuery(); }, 220);
});

async function submitProfile(url, errEl) {
  errEl.textContent = '';
  const st = await api('/api/profile', { url });
  S.status = st;
  S.counts = st.counts;
  S.byId.clear();
  S.labels = null;
  S.label = null;
  S.feed = newList(S.feed.view);
  S.wasRunning = true;
  renderSync();
  await refreshCurrent();
  poll();
}

$('#setupForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const f = e.target, btn = f.querySelector('button');
  btn.disabled = true; btn.textContent = 'Checking your profile…';
  try { await submitProfile(f.url.value, $('#setupError')); }
  catch (err) { $('#setupError').textContent = err.message; }
  finally { btn.disabled = false; btn.textContent = 'Start digging'; }
});

$('#settingsBtn').onclick = () => {
  paintProfile();
  $('#setError').textContent = '';
  [$('#setBpmMin').value, $('#setBpmMax').value] = bpmRange();
  $('#setBpmError').textContent = '';
  paintNotation();
  $('#settingsDlg').showModal();
};

/* The profile can't be typed over by accident: Change asks for a new public profile link, Check
   reads it from Bandcamp (one request) and says whose it is, and only then can you switch. */
const profileShort = (u) => (u || '').replace(/^https?:\/\/(www\.)?/i, '').replace(/\/+$/, '');
let checkedProfile = null;  // { url, name, username, following } of the link that was checked
function paintProfile(changing = false) {
  const st = S.status || {}, a = $('#setProfileLink');
  a.textContent = st.profile_url ? profileShort(st.profile_url) + (st.fan?.name && st.fan.name !== st.fan.username ? ` · ${st.fan.name}` : '') : 'None yet';
  a.href = st.profile_url || '#';
  $('#changeProfile').hidden = changing;
  $('#profileChange').hidden = !changing;
  $('#profileFound').hidden = true;
  checkedProfile = null;
  if (changing) { $('#setProfile').value = ''; $('#setProfile').focus(); }
}
$('#changeProfile').onclick = () => { $('#setError').textContent = ''; paintProfile(true); };
$('#cancelProfile').onclick = () => { $('#setError').textContent = ''; paintProfile(false); };
$('#setProfile').addEventListener('input', () => { $('#profileFound').hidden = true; checkedProfile = null; });
$('#setProfile').addEventListener('keydown', (e) => {  // Enter checks the link; it doesn't close Settings
  if (e.key !== 'Enter') return;
  e.preventDefault();
  if (checkedProfile) $('#switchProfile').click(); else $('#checkProfile').click();
});
$('#checkProfile').onclick = async () => {
  const url = $('#setProfile').value.trim(), errEl = $('#setError'), btn = $('#checkProfile');
  errEl.textContent = '';
  if (!url) { errEl.textContent = 'Paste the link to a public Bandcamp profile, like https://bandcamp.com/yourname'; return; }
  btn.disabled = true; btn.textContent = 'Checking…';
  try {
    const p = await api('/api/profile/check', { url });
    checkedProfile = p;
    const who = p.name && p.name !== p.username ? `<b>${esc(p.name)}</b> <span>(${esc(p.username)})</span>` : `<b>${esc(p.username || p.name)}</b>`;
    const follows = p.following != null ? `follows ${fmtN(p.following)} label${p.following === 1 ? '' : 's'} and artists` : 'a public profile';
    $('#profileFoundText').innerHTML = `Found ${who}: ${follows}.<br><span>${esc(profileShort(p.url))}</span>`;
    $('#profileFound').hidden = false;
  } catch (err) { errEl.textContent = err.message; }
  finally { btn.disabled = false; btn.textContent = 'Check'; }
};
$('#switchProfile').onclick = async () => {
  const p = checkedProfile;
  if (!p) return;
  const errEl = $('#setError'), btn = $('#switchProfile');
  if (S.status?.profile_url && !confirm(`Switch Radar to ${profileShort(p.url)}?\n\nRadar forgets the labels and releases it has now and fetches everything again from the new profile. Your Interested list stays.`)) return;
  btn.disabled = true; btn.textContent = 'Switching…';
  try {
    await submitProfile(p.url, errEl);
    $('#settingsDlg').close();
    toast('Switched profile. Fetching everything…');
  } catch (err) { errEl.textContent = err.message; }
  finally { btn.disabled = false; btn.textContent = 'Switch to this profile'; }
};

async function saveBpmRange() {
  const lo = +$('#setBpmMin').value, hi = +$('#setBpmMax').value, err = $('#setBpmError');
  err.textContent = '';
  if (!/^\d{1,3}$/.test($('#setBpmMin').value) || !/^\d{1,3}$/.test($('#setBpmMax').value)) { err.textContent = 'Enter whole numbers from 0 to 999.'; return; }
  if (lo >= hi) { err.textContent = 'The lowest tempo has to be below the highest.'; return; }
  const [oldLo, oldHi] = bpmRange();
  if (lo === oldLo && hi === oldHi) return;
  try {
    S.status = await api('/api/settings', { bpm_min: lo, bpm_max: hi });
    showTempos();
    syncPlayer();
    toast(`Tempos now show between ${lo} and ${hi} BPM`);
  } catch (e) { err.textContent = e.message; }
}
function paintNotation() {
  $$('#setKeyNotation button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.notation === keyNotation())));
}
$('#setKeyNotation').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-notation]');
  if (!b || b.dataset.notation === keyNotation()) return;
  try {
    S.status = await api('/api/settings', { key_notation: b.dataset.notation });
    paintNotation();
    showTempos();
    syncPlayer();
    toast(keyNotation() === 'musical' ? 'Keys now show as musical keys (Am)' : 'Keys now show in Camelot (8A)');
  } catch (err) { toast(err.message); }
});
for (const inp of [$('#setBpmMin'), $('#setBpmMax')]) {
  inp.addEventListener('input', () => { const c = inp.value.replace(/\D/g, '').slice(0, 3); if (c !== inp.value) inp.value = c; });
  inp.addEventListener('change', saveBpmRange);
}

document.addEventListener('keydown', (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  const tag = (e.target.tagName || '').toLowerCase();
  if (tag === 'input' && e.target.type !== 'checkbox' || tag === 'textarea' || tag === 'select') {
    if (e.key === 'Escape' && e.target.id === 'search') { setQuery(''); e.target.blur(); }
    return;
  }
  if (document.querySelector('dialog[open]') || document.body.classList.contains('syncing')) return;
  const k = e.key.toLowerCase();
  if (k === ' ') { e.preventDefault(); togglePlay(); }
  else if (k === 'arrowright') { e.preventDefault(); seekBy(e.shiftKey ? 30 : 10); }
  else if (k === 'arrowleft') { e.preventDefault(); seekBy(e.shiftKey ? -30 : -10); }
  else if (/^[1-9]$/.test(k)) { if (S.cur && isFinite(audio.duration)) audio.currentTime = audio.duration * (+k / 10); }
  else if (k === 'n') nextTrack();
  else if (k === 'p') prevTrack();
  else if (k === 'j') nextRelease(1);
  else if (k === 'k') nextRelease(-1);
  else if (k === 'i' && S.cur) { const t = curTrack(); if (t) { setTrackInterested(S.cur.id, S.cur.key, !t.interested); toast(t.interested ? 'Marked as Interested' : 'Removed from Interested'); } }
  else if (k === 'c' && S.cur) { const r = curRelease(), t = curTrack(); if (t) copyAndTell(trackCopyText(r, t)); }
  else if (k === 'l' && S.cur) { const r = curRelease(); if (r && r.label?.band_id) location.hash = labelHref(r.label.band_id); }
  else if (k === 'h' && S.cur) { const r = curRelease(); if (r) hideRelease(S.cur.id, !r.dismissed); }
  else if (k === '/') { e.preventDefault(); $('#search').focus(); }
  else if (k === '?') $('#keysDlg').showModal();
});

// sticky day headers sit right under the (wrapping) top bar
new ResizeObserver(([e]) => document.documentElement.style.setProperty('--top', e.target.offsetHeight + 'px')).observe($('.topbar'));

setInterval(renderRefresh, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });
window.addEventListener('hashchange', onRoute);

if (!location.hash) history.replaceState(null, '', '#/' + store.get('view3', 'releases'));
poll().then(onRoute);
