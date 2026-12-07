"""A track's musical key, from the same 11 kHz mono audio the waveform and tempo come from.

1. Notes: how strongly each note from C2 to B5 sounds (65–988 Hz: bass lines, chords, pads,
   leads), as an average over the stretch of a compressed (log) loudness. Every note is
   measured with a frame long enough to tell it from its neighbours (a third of a second for
   C2, a fiftieth for B5), so noise and drums come out level instead of favouring the lows.
   Each octave is measured on audio slowed down to just what it needs, and the slowing
   down's filters are undone.
2. Chroma: the notes folded into the 12 pitch classes (C, C#, … B), weighted by a bell curve
   around middle C, so no pitch class gains from where the range starts or ends.
3. Key: the chroma is compared with the typical note weights of all 24 major and minor keys
   (Krumhansl and Kessler's, from listening tests); the best match wins.

A key only counts when some notes clearly stand out and the match is good, or fair with every
stretch of audio agreeing. Otherwise there's no clear key (drums only, noise, a track that
stays on one droning note).

Keys are numbers: 0–11 for C major … B major, 12–23 for C minor … B minor.
Standard library only; about a fifth of a second per 30-second stretch.
"""

import math
import operator

RATE = 11025
LOWEST = 36                  # C2, 65.4 Hz
OCTAVES = 4                  # C2–B5
TOP_RATE = RATE / 4          # the top octave (B5 = 988 Hz) needs 2756 Hz
CENTRE, WIDTH = 59.5, 9.0    # bell curve over the notes: between B3 and C4, ± 9 semitones
SEMITONE = 2 ** (1 / 12) - 1
GOOD, FAIR = 0.5, 0.4        # how well the best key must match: alone, or with every stretch agreeing
CONTRAST = 0.03              # how much the notes must differ (spread / mean); noise: under 0.015, music: 0.04+

MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88]
MINOR = [6.33, 2.68, 3.52, 5.38, 2.60, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17]


def _profiles():
    out = []
    for tonic in range(12):
        for mode, prof in ((0, MAJOR), (12, MINOR)):
            rot = [prof[(i - tonic) % 12] for i in range(12)]
            mean = sum(rot) / 12
            dev = [v - mean for v in rot]
            norm = math.sqrt(sum(v * v for v in dev))
            out.append((mode + tonic, [v / norm for v in dev]))
    return out


PROFILES = _profiles()


def _half(x):
    """Low-pass (1-3-3-1) and keep every other sample: the same sound at half the rate."""
    return [(x[i - 1] + x[i + 2]) * 0.125 + (x[i] + x[i + 1]) * 0.375 for i in range(1, len(x) - 2, 2)]


def _hann(n):
    return [0.5 - 0.5 * math.cos(2 * math.pi * (i + 0.5) / n) for i in range(n)]


def _note(x, rate, midi, stages):
    """One note's average log loudness over the audio x (at `rate`), with the low-pass
    filters of `stages` (the rates they ran at) undone."""
    f = 440.0 * 2 ** ((midi - 69) / 12)
    n = int(2.0 * rate / (f * SEMITONE)) + 1   # a Hann window tells notes two bins apart
    if len(x) < n:
        return None
    win = _hann(n)
    c = 2 * math.cos(2 * math.pi * f / rate)
    scale = 1000.0 * 4.0 / n / math.prod(abs(math.cos(math.pi * f / s)) ** 3 for s in stages)
    total, frames = 0.0, 0
    for start in range(0, len(x) - n + 1, n):
        s1 = s2 = 0.0
        for v in map(operator.mul, x[start:start + n], win):  # Goertzel
            s1, s2 = v + c * s1 - s2, s1
        total += math.log1p(scale * math.sqrt(max(0.0, s1 * s1 + s2 * s2 - c * s1 * s2)))
        frames += 1
    return total / frames


def chroma(pcm):
    """12 numbers, C to B: how much each pitch class sounds in this audio (array('h') at RATE),
    or None if it's too short."""
    x = [v / 32768.0 for v in pcm]
    rate, stages = RATE, []
    out = [0.0] * 12
    for octave in range(OCTAVES - 1, -1, -1):  # top octave first, then slow down for each one below
        target = TOP_RATE / 2 ** (OCTAVES - 1 - octave)
        while rate > target * 1.01:
            x = _half(x)
            stages.append(rate)
            rate /= 2
        for k in range(12):
            midi = LOWEST + 12 * octave + k
            v = _note(x, rate, midi, stages)
            if v is None:
                return None
            out[k] += v * math.exp(-0.5 * ((midi - CENTRE) / WIDTH) ** 2)
    return out


def contrast(ch):
    """How much the pitch classes differ: their spread against their mean."""
    mean = sum(ch) / 12 or 1e-12
    return math.sqrt(sum((v - mean) ** 2 for v in ch) / 12) / mean


def ranked(ch):
    """All 24 keys with how well they match this chroma (a correlation), best first."""
    mean = sum(ch) / 12
    dev = [v - mean for v in ch]
    norm = math.sqrt(sum(v * v for v in dev)) or 1e-12
    return sorted(((sum(a * b for a, b in zip(dev, p)) / norm, k) for k, p in PROFILES), reverse=True)


def estimate(segments):
    """Key of a track from one or more stretches of its audio (each array('h') at RATE).
    Returns (key 0–23, match 0–1) or (None, match) when there's no clear key."""
    chromas = [c for c in (chroma(s) for s in segments if len(s) >= RATE * 4) if c and any(c)]
    if not chromas:
        return None, 0.0
    total = [sum(c[k] for c in chromas) for k in range(12)]
    match, key = ranked(total)[0]
    agree = sum(ranked(c)[0][1] == key for c in chromas)
    clear = contrast(total) >= CONTRAST and (
        match >= GOOD or (match >= FAIR and agree == len(chromas) and agree >= 2))
    return (key if clear else None), round(match, 3)
