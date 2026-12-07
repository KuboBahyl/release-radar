"""A track's waveform: its loudness in N slices, 0–255, from the preview MP3. The decoded
audio also gives the tempo (tempo.py).

macOS's own afconvert decodes the MP3 to 11 kHz mono WAV in a temporary folder (nothing to
install); the WAV is read with the standard library and deleted straight away.
"""

import os
import subprocess
import sys
import tempfile
import wave
from array import array

AFCONVERT = "/usr/bin/afconvert"
SLICES = 1000
RATE = 11025


def decode(mp3_bytes):
    """MP3 (a whole preview or a stretch cut from it) to array('h'): 16-bit mono at RATE."""
    with tempfile.TemporaryDirectory(prefix="radar-wave-") as d:
        src, dst = os.path.join(d, "in.mp3"), os.path.join(d, "out.wav")
        with open(src, "wb") as f:
            f.write(mp3_bytes)
        subprocess.run([AFCONVERT, "-f", "WAVE", "-d", "LEI16@%d" % RATE, "-c", "1", src, dst],
                       check=True, timeout=120, capture_output=True)
        with wave.open(dst, "rb") as w:
            frames = w.readframes(w.getnframes())
    a = array("h")
    a.frombytes(frames[: len(frames) // 2 * 2])
    if sys.byteorder == "big":
        a.byteswap()
    return a


def peaks(pcm, n=SLICES):
    """Average loudness of n equal slices of the decoded audio, scaled to 0–255."""
    total = len(pcm)
    if total < n:
        raise ValueError("audio too short")
    step = total / n
    vals = []
    for i in range(n):
        chunk = pcm[int(i * step): int((i + 1) * step)]
        vals.append(sum(map(abs, chunk)) / len(chunk))
    top = max(vals) or 1
    return [round(v / top * 255) for v in vals]
