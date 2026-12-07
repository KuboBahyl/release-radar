"""A track's tempo (BPM), from the same 11 kHz mono audio the waveform is made from.

1. Onsets: how sharply the sound gets louder, about 172 times a second, in a low band (kicks,
   bass) and a high band (snares, hats).
2. Beat grid: for each candidate tempo, how well a grid of beats at that tempo lines up with
   the onsets (the best starting point wins). Half and double tempo count too, so a track with
   a strong offbeat isn't read as 2/3 of its tempo.
3. Coarse to fine: every 0.4 BPM on 6-second pieces first, then the best few every 0.05 BPM
   on each whole stretch, where a wrong tempo drifts off the beat.

Each stretch of audio is judged on its own first: one without a clear beat (a breakdown, an
ambient intro) is left out instead of blurring the others.

Gives a tempo between 100 and 200 BPM, or None when no stretch has a steady beat. Half or
double is a matter of taste (174 or 87), so the app folds it into the range set in Settings.
Standard library only; about half a second per 30-second stretch.
"""

import math
import operator

RATE = 11025
HOP = 64                 # samples per onset frame: 5.8 ms
FPS = RATE / HOP
LOW_BPM, HIGH_BPM = 100.0, 200.0
MIN_CLARITY = 1.3        # best score against the typical one; below this there's no clear beat (noise: ~1.15)


def onsets(pcm):
    """Rises in loudness per frame, low band plus high band. pcm: array('h') at RATE."""
    n = (len(pcm) // HOP) * HOP
    if n < HOP * 8:
        return []
    diff = list(map(abs, map(operator.sub, pcm[1:n], pcm[0:n - 1])))  # first difference: the highs
    low, high = [], []
    for i in range(0, n, HOP):
        c = pcm[i:i + HOP]
        # four 16-sample box sums: a crude low-pass, and their size is the low band's loudness
        lo = abs(sum(c[0:16])) + abs(sum(c[16:32])) + abs(sum(c[32:48])) + abs(sum(c[48:64]))
        low.append(math.log1p(lo / 256.0))
        high.append(math.log1p(sum(diff[i:i + HOP]) / 16.0))
    return [max(0.0, low[i] - low[i - 1]) + max(0.0, high[i] - high[i - 1]) for i in range(1, len(low))]


def _prepare(e):
    """Take away the local average (1 s) so loud parts don't dominate, and widen each onset by a
    frame either side so a beat grid a few milliseconds off still counts."""
    n, k = len(e), int(FPS)
    ps = [0.0]
    for x in e:
        ps.append(ps[-1] + x)
    h = k // 2
    out = [max(0.0, e[i] - (ps[min(n, i + h)] - ps[max(0, i - h)]) / k) for i in range(n)]
    return [max(a, b, c) for a, b, c in zip([0.0] + out[:-1], out, out[1:] + [0.0])]


def _grid(env, period):
    """Average onset strength on a beat grid with this period (frames), at its best starting point."""
    n = len(env)
    beats = int((n - period) / period)
    if beats < 4:
        return 0.0
    pick = operator.itemgetter(*[int(b * period + 0.5) for b in range(beats)])
    return max(sum(pick(env[ph:])) for ph in range(int(period))) / beats


def _score(envs, bpm):
    p = 60.0 * FPS / bpm
    return sum(_grid(e, p) + 0.5 * _grid(e, p / 2) + 0.5 * _grid(e, p * 2) for e in envs)


def _chunks(envs, size):
    return [e[i:i + size] for e in envs for i in range(0, len(e) - size // 2, size)]


def _coarse(env):
    """Scores every 0.4 BPM from 100 to 200 for one stretch, on 6-second pieces at half the frame rate."""
    half = [max(env[i], env[i + 1]) for i in range(0, len(env) - 1, 2)]
    pieces = _chunks([half], int(FPS / 2 * 6))
    scores, b = [], LOW_BPM
    while b < HIGH_BPM:
        p = 30.0 * FPS / b  # period at half the frame rate
        scores.append(sum(_grid(e, p) + 0.5 * _grid(e, p / 2) + 0.5 * _grid(e, p * 2) for e in pieces))
        b += 0.4
    return scores


def _clarity(scores):
    typical = sorted(scores)[len(scores) // 2] or 1e-9
    return max(scores) / typical


def estimate(segments):
    """Tempo of a track from one or more stretches of its audio (each array('h') at RATE).
    Returns (bpm between 100 and 200, clarity) or (None, best clarity of any stretch)."""
    envs = [_prepare(o) for o in map(onsets, segments) if len(o) > FPS * 8]
    if not envs:
        return None, 0.0
    judged = [(_coarse(e), e) for e in envs]
    clear = [(sc, e) for sc, e in judged if _clarity(sc) >= MIN_CLARITY]
    if not clear:
        return None, round(max(_clarity(sc) for sc, _ in judged), 2)
    total = [sum(col) for col in zip(*(sc for sc, _ in clear))]
    clarity = _clarity(total)
    bpms = [LOW_BPM + 0.4 * i for i in range(len(total))]
    picks = []
    for s, b in sorted(zip(total, bpms), reverse=True):
        if all(abs(b - q) > 1.0 for q in picks):
            picks.append(b)
        if len(picks) == 3:
            break
    # fine: every 0.05 BPM around each, on the whole clear stretches
    envs = [e for _, e in clear]
    best = None
    for b0 in picks:
        for i in range(-12, 13):
            b = b0 + i * 0.05
            if LOW_BPM - 0.5 <= b <= HIGH_BPM + 0.5:
                s = _score(envs, b)
                if best is None or s > best[0]:
                    best = (s, b)
    return round(best[1], 2), round(clarity, 2)
