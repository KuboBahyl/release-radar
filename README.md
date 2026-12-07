# Radar

A Mac app that lists every release from the labels and artists you follow on Bandcamp,
by release date, so you can listen through them in one place. (It was called Digger until
December 2026.)

Radar is developed by SPACER ([github.com/KuboBahyl](https://github.com/KuboBahyl)).

- **Releases**: everything your follows have already put out, newest date first, under a
  header per day (like 10 Dec 2026). It shows whole release days, at least 25 releases at a
  time, with **Show more** at the bottom. **Unheard only** leaves out releases you've listened
  to any track of; **Fav labels only** shows only your hearted labels. Both are remembered.
- **Labels**: everyone you follow: logo, name, country, latest release and next release.
  A label without a picture of its own shows the cover of its latest release. Switch between
  a **list** and a **grid**. Sort **A–Z** (default), **Latest release** or **Most releases**.
  Click the heart to make a label a favourite. Filter to **Fav labels only** and/or **Next
  release only** (labels that have announced a release date). Between the heart and the
  block sign, the Bandcamp logo opens the label on Bandcamp; the block sign hides a label and
  all its releases. Open a label for its banner, its whole bio, links (the full Bandcamp logo,
  SoundCloud, Instagram and YouTube as icons, a shop or website by name) and its whole
  discography. Your view, sort and filters are remembered.
- **Upcoming**: announced releases that aren't out yet, all of them, soonest first. A release you
  can already order says **Pre-order** in its header, once; its tracks without a preview yet
  show no length.
- **Interested** ★: click the star on a release or a track. It's your shortlist, 25 at a time
  with **Show more**, with links to buy on Bandcamp. Un-star something and it folds away.
- **Hidden** ⊘: hidden labels and releases. Click the red block sign to show one again.
  Hiding a release also takes it off Interested.
- Counts show under each tab's title, not in the tabs.
- **Label first**: every release card starts with its label (logo, name, city and the
  label's own colour from its Bandcamp page). Each card shows the **Artist** and the **Title**,
  with a coloured tag right after the title for what kind of release it is: **VA** (blue),
  **EP** (teal), **Single** (pink, also for lone tracks) or **Album** (violet); grey **Release**
  until its tracks are read. Then the number of tracks, the length and three tags. The title
  itself isn't a link. Top right: how it's sold (**Digital**, **Digital + Vinyl** or **Vinyl**; CDs and
  tapes aren't shown) with the Bandcamp logo, together one link to the release on Bandcamp.
  A release only counts as digital if it has a real track to download: vinyl packs that list
  one silent "NO DOWNLOAD / NO DIGITAL" placeholder are shown as **Vinyl**.
- **Track names**: a track row shows just the track's title; the artist is added only on VA
  releases or when the track is by someone other than the release's artist. The label's name
  is left out where Bandcamp puts it in as the artist or in front of the title
  ("Polyamor Records - Work It" is just "Work It"). The player always shows "Artist – Track".
  Each track has its star, copy button and a ✓ once you've listened to it; the release gets a
  ✓ too when you've listened to every track.
- **Listen in place**: previews play in the app, with keyboard shortcuts and your Mac's media
  keys. The player bar shows up once you play something. In the player, the release name opens its label's page at that
  release; the label name opens the label's page at the top.
- **Waveform**: the player's seek bar is the playing track's waveform, so long intros,
  breakdowns and drops show at a glance. Click or drag on it to jump; hover for the time.
  While it loads (about a second the first time) a blurred stand-in waveform shows. Tracks
  without a preview, and mixes over 30 minutes, get a plain line instead.
- **Tempo (BPM) and key**: a couple of seconds after a track starts, its tempo and key show in
  the player and next to the track's length. Until a track is measured, its row (and the
  player while it plays) shows blurred stand-ins, which pulse while its release is being
  measured. The rest of that
  release is measured in the background, one track every few seconds, so the next track's are
  there before you get to it. Every measured track keeps them, wherever it's listed. Half and double tempo are the same beat
  to Radar (87 or 174), so tempos are halved or doubled to land in a range, 100–200 BPM unless
  you change it in **Settings** (0–999), and shown as whole numbers. A track where Radar can't
  find a steady beat shows **??? BPM**. Click a tempo in a track row to correct it: you type
  right where the number was; enter 0–999 and press Enter; Esc cancels, an empty box goes back
  to the measured tempo. Your tempo is shown as you typed it. The player only shows tempo and
  key; correct them in the track rows.
- **Key**: shown in **Camelot** (8A) unless you pick **Musical** (Am) in **Settings**. A track
  without a clear key (drums only, one droning note) shows **--**. Click a key to correct it:
  type it either way (8A, Am, F#m, Bb) and press Enter; Esc cancels, an empty box goes back to
  the measured key. Key finding is less certain than tempo, especially for techno that barely
  changes notes, so treat it as a good guess.
- **Copy for search**: the copy button on every track puts "Artist - Track title" in your
  clipboard (and on every release, "Artist - Release title"), ready to paste into YouTube.
  Vinyl positions like A1/B2, the artist written twice, premiere tags, catalogue numbers
  and "(Original Mix)" are left out; remix names stay.

Everything runs on your Mac. It needs nothing beyond the Python 3 that comes with the
Xcode Command Line Tools, and no Bandcamp login: it reads your public profile.

## Requirements

- macOS (it uses `afconvert` and `iconutil`, which come with it)
- The Xcode Command Line Tools, for Python 3 and the Swift compiler: `xcode-select --install`

No Python packages to install: Radar uses only Python's standard library
(see `requirements.txt`), and the Mac app only Apple's Cocoa and WebKit.

## Install

```bash
git clone https://github.com/KuboBahyl/release-radar.git
cd release-radar
mac/build.sh --install
```

That builds `Radar.app` and puts it in Applications (an old `Digger.app` there goes to
the Trash). Open it from Applications, Launchpad or the Dock. The server runs inside the app,
with no Terminal window. Run `mac/build.sh --install` again after changing the code.

## Setup (once)

Open Radar and enter your Bandcamp profile link, e.g. `https://bandcamp.com/yourname`.
Radar then reads who you follow and every label's whole discography, one label every 2
seconds so Bandcamp doesn't block you. A progress ring covers the app until that's done
(about 7 minutes for 200 labels).

Your profile is fixed in **Settings**. To use a different one, press **Change**, paste the
new public profile link and press **Check**: Radar reads it from Bandcamp and shows whose
profile it is and how many labels and artists it follows. Only then can you **Switch to this
profile**; Radar asks once more, then forgets the current labels and releases and fetches
everything again behind the ring. Your Interested list stays.

## Staying up to date

Radar never checks Bandcamp on its own. Press **Refresh** (top right) when you want news:

- It reads who you follow (new follows get their whole discography), every label with a
  release in the last 12 months or one announced, and the 8 quieter labels read longest ago.
- It runs in the background while you keep listening: "Fetching new releases · 34%". Around
  4 minutes for 125 labels.
- If Bandcamp says "too many requests", the internet drops or anything else goes wrong, it
  stops and says **Refreshing failed**. After a "too many requests" Radar leaves Bandcamp
  alone for 15 minutes. Press Refresh again later; it picks up where it needs to.
- Opening a label's page re-reads that label if it wasn't read today.
- Tracks are read per release when it comes near the screen, and after a refresh ahead of
  time for the newest releases.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| `Space` | Play / pause |
| `N` / `P` | Next / previous track |
| `J` / `K` | Next / previous release (shows more at the end of the list) |
| `←` / `→` | Seek 10 s (`Shift` for 30 s) |
| `1`–`9` | Jump to 10 %–90 % of the track |
| `I` | Star (Interested) the playing track |
| `C` | Copy "Artist - Title" of the playing track |
| `L` | Open the playing release's label |
| `H` | Hide the playing release |
| `/` | Search |

## How it works

- **Who you follow**: your public fan page gives your fan id. Bandcamp's
  `following_bands` endpoint then lists everyone you follow, 100 at a time.
- **Discographies**: Bandcamp's `band_details` endpoint (the one its own app uses) gives a
  label's whole discography with release dates, in one request per label.
- **Tracks**: `tralbum_details` gives a release's tracks, preview links, tags, price, whether
  it's sold as a download and which physical packages it has (vinyl is told apart by their
  names: Vinyl, LP, 12", lathe cut…). Releases read before Radar told vinyl from CD and tape
  are read again when they come up. Preview links expire, so the player gets a fresh one when
  needed.
- **Label look**: colours, logo and banner come from each label's own Bandcamp page, read
  slowly in the background.
- **Waveform**: when a track first plays, Radar downloads the same preview once more (about
  1 MB a minute), turns it into loudness in 1000 slices with macOS's `afconvert`, and keeps
  only those numbers, never the audio. Each track's waveform is made once and kept for good.
  Club tracks are loud nearly all the way through, so each waveform is stretched from its
  quietest to its loudest parts to make the changes visible.
- **Tempo**: measured from two 30-second stretches of a track (at 30 % and 60 %): how sharply
  the sound gets louder in a low and a high band, then which beat grid lines up best with that.
  A stretch without a clear beat (a breakdown) is left out. If that leaves no clear answer,
  Radar takes three more stretches from other parts (15 %, 45 %, 80 %); if those don't help
  either, it shows ???. The playing track's stretches come from its waveform audio; for the rest
  of its release Radar downloads just those stretches (about 1 MB, 2.4 MB with the second try,
  and one bandcamp.com request per track). Only the release you're listening to, never during
  a Refresh or after a "too many requests".
- **Key**: from the same stretches: how strongly each note from C2 to B5 sounds (bass lines,
  chords, leads), folded into the 12 notes of the scale and compared with the typical note
  weights of all 24 major and minor keys (Krumhansl and Kessler's). A key counts when the notes
  clearly stand out and match well, or fairly with every stretch agreeing; if not, the second
  try's stretches are added. Tracks measured before Radar knew keys get theirs the next time
  their release plays.
- **Pace**: Bandcamp answers "too many requests" when asked too fast and then blocks your
  whole connection for a while (your browser too). Radar reads one label every 2 seconds,
  stops at the first "too many requests" and then sends nothing for 15 minutes.
- **Storage**: `~/Library/Application Support/Radar` (`radar.sqlite3`, `settings.json`;
  waveforms, tempos and keys are in the database too). Digger's folder,
  `~/Library/Application Support/Digger`, is renamed to this the first time Radar starts.
  Log: `~/Library/Logs/Radar.log` (*View → Show Log* in the app). The Gmail-based version's
  database was kept as `radar-gmail-version.sqlite3`. (Before December 2026 these files were
  called `digfeed…`; Radar renames them the first time it starts.)

## Troubleshooting

- **"Refreshing failed"**: no internet, or Bandcamp is limiting requests. Hover it for the
  reason, and press Refresh again a bit later.
- **"Port 8765 is taken"**: another copy of Radar is running. Quit it.
- **Run without the app**: `python3 server.py`, then open http://127.0.0.1:8765.

## Files

```
server.py              web server, fetching (first fetch, Refresh, label pages), background work
radar/   bandcamp.py    follows, discographies, tracks, label looks, request pacing
radar/   waveform.py    decodes a preview and turns it into its waveform
radar/   tempo.py       a track's tempo from its decoded audio
radar/   key.py         a track's key from its decoded audio
radar/   db.py          SQLite storage
radar/   config.py      settings
static/                the app's interface (HTML, CSS, JS, logos, identity board)
mac/                   Radar.app: native window (Swift), Info.plist, build script
requirements.txt       Python dependencies (none beyond the standard library)
LICENSE                MIT license
```

Your library (database, settings, waveforms) lives in `~/Library/Application Support/Radar`,
never in this folder, so it's not part of the code.

## License

MIT: see [LICENSE](LICENSE).
