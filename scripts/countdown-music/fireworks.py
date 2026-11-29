"""
Mystery Countdown 3.7 final, midnight revision (founder feedback of 29 November 2026): the fireworks show.

One list (SHOW) drives both the sound (rendered here, offline) and the sight (exported to src/countdown/fireworksShow.ts),
so every burst lands on screen exactly when it is heard.

Why the first version sounded compressed (measured on its stems, see the 3.7 report):
- every burst was the same recipe (a 58-88 Hz sine thump, a 0.22 s cloud of low-passed noise and grains of windowed
  noise), so the bursts blurred into one sound with little transient (median 50 ms crest factor 6.6 dB);
- the fireworks sat 6 LU under the piano (fx stem -20.3 LUFS against the music's -14.0) and shared one reverb;
- the page's safety limiter (threshold -2 dB, ratio 20) sat just under the stems' summed peak (-1.3 dBTP), so the
  loudest moments were squashed in the browser too;
- noise-heavy crackle at Opus 96 kbit/s.

This version models how real fireworks sound, from the physics rather than from gain:
- a burst is a shock wave: an N-shaped pressure pulse of a few milliseconds (the crack), whose length grows with the
  shell; a large shell adds a deep pressure swell (the boom you feel), and the air and the ground add a rumble;
- distance takes away the top end (air absorption), lowers the level and raises the share of reverberation;
- crackling stars are hundreds of tiny shocks (each a fraction of a millisecond), spread across the stereo field;
- launches: a mortar's lift charge (a low thoomp and a short rush), whistles (a gliding tone with harmonics) or comets
  (a rushing hiss with sparks), each starting when the shell leaves the ground, so it is heard rising;
- the outdoor space: discrete echoes from buildings (0.1 to 1 s) and a long, dark tail;
- every burst type has its own voice (peony, chrysanthemum, willow, ring, palm, crossette, crackle, salute, comet).

Nothing is sampled: the only recordings in the countdown are the Salamander piano notes (CC BY 3.0) used for music.
"""
from __future__ import annotations

import json
import math
import os

import numpy as np
from scipy.signal import butter, fftconvolve, sosfilt

RATE = 48000

# ───────────────────────── The show ─────────────────────────
# (seconds after midnight, kind, x 0..1 across the screen, y 0..1 height of the burst from the top, depth 0 near .. 1 far,
#  size, launch). Launch: 'mortar' (a lift charge), 'whistle', 'comet' (a rushing trail) or None (it appears at the
#  burst, used only for the opening salvo, which bursts with the midnight impact). Groups are listed together.
KINDS = ('peony', 'chrysanthemum', 'willow', 'ring', 'palm', 'crossette', 'crackle', 'salute', 'comet')
TONES = {'peony': 'gold', 'chrysanthemum': 'champagne', 'willow': 'gold', 'ring': 'white', 'palm': 'gold', 'crossette': 'champagne',
         'crackle': 'white', 'salute': 'white', 'comet': 'gold'}

OPENING = [  # 0-10 s: the midnight impact, the reveal of 2027 and the major opening fireworks
    (0.35, 'chrysanthemum', .22, .30, .20, 1.25, None), (0.42, 'chrysanthemum', .78, .30, .20, 1.25, None),
    (1.40, 'peony', .50, .17, .35, 1.40, None),
    (2.70, 'crackle', .34, .34, .50, 1.00, 'mortar'),
    (3.50, 'ring', .68, .25, .45, 1.00, 'whistle'),
    (4.70, 'willow', .50, .21, .25, 1.45, 'mortar'),
    (5.90, 'salute', .16, .40, .60, .70, 'mortar'), (6.20, 'salute', .84, .38, .60, .70, 'mortar'),
    (7.40, 'palm', .30, .25, .30, 1.20, 'comet'),
    (8.60, 'chrysanthemum', .72, .20, .30, 1.30, 'whistle'),
    (9.70, 'crackle', .53, .36, .55, 1.10, 'mortar'),
]
FESTIVE = [  # 10-30 s: a festive sky, many distinct fireworks
    (11.0, 'peony', .20, .28, .40, 1.00, 'mortar'), (11.8, 'peony', .80, .30, .40, 1.00, 'mortar'),
    (13.1, 'crossette', .50, .24, .35, 1.20, 'whistle'),
    # A fan of comets from one point, each on its own trajectory.
    (14.6, 'comet', .30, .30, .30, .80, 'comet'), (14.75, 'comet', .40, .24, .30, .80, 'comet'), (14.9, 'comet', .50, .20, .30, .85, 'comet'),
    (15.05, 'comet', .60, .24, .30, .80, 'comet'), (15.2, 'comet', .70, .30, .30, .80, 'comet'),
    (17.0, 'willow', .70, .20, .30, 1.30, 'mortar'),
    (18.4, 'ring', .28, .22, .45, 1.10, 'whistle'),
    (19.7, 'chrysanthemum', .50, .16, .20, 1.45, 'mortar'),
    (21.1, 'crackle', .82, .34, .50, 1.00, 'mortar'),
    (22.3, 'palm', .18, .26, .35, 1.10, 'comet'),
    (23.7, 'peony', .62, .30, .60, .90, 'whistle'),
    # A crackling barrage: six sharp reports, side to side.
    (25.0, 'salute', .25, .34, .55, .65, 'mortar'), (25.3, 'salute', .75, .36, .55, .65, 'mortar'), (25.6, 'salute', .40, .32, .55, .65, 'mortar'),
    (25.9, 'salute', .60, .34, .55, .65, 'mortar'), (26.25, 'salute', .15, .38, .60, .65, 'mortar'), (26.6, 'salute', .85, .38, .60, .65, 'mortar'),
    (27.9, 'chrysanthemum', .30, .22, .30, 1.20, 'whistle'), (27.98, 'chrysanthemum', .70, .22, .30, 1.20, 'whistle'),
]
SUSTAINED = [  # 30-60 s: sustained celebration, varied sequences
    (31.0, 'willow', .40, .18, .20, 1.40, 'mortar'),
    (32.5, 'crossette', .76, .26, .40, 1.10, 'whistle'),
    (34.0, 'peony', .20, .32, .55, 1.00, 'mortar'),
    (35.3, 'ring', .58, .20, .35, 1.20, 'whistle'),
    (36.8, 'crackle', .35, .30, .45, 1.20, 'mortar'),
    (38.5, 'palm', .82, .24, .30, 1.20, 'comet'),
    (40.0, 'chrysanthemum', .50, .15, .15, 1.50, 'mortar'),
    (41.6, 'salute', .20, .38, .60, .70, 'mortar'), (41.9, 'salute', .80, .38, .60, .70, 'mortar'),
    # A curtain of three willows.
    (43.0, 'willow', .25, .20, .35, 1.10, 'mortar'), (43.6, 'willow', .50, .16, .35, 1.15, 'mortar'), (44.2, 'willow', .75, .20, .35, 1.10, 'mortar'),
    (46.5, 'crossette', .30, .24, .40, 1.20, 'whistle'),
    (48.0, 'peony', .70, .30, .50, 1.00, 'mortar'),
    (49.4, 'crackle', .50, .32, .45, 1.30, 'whistle'),
    # Three rings in a row.
    (51.0, 'ring', .30, .26, .50, .90, 'mortar'), (51.25, 'ring', .50, .20, .35, 1.00, 'mortar'), (51.5, 'ring', .70, .26, .50, .90, 'mortar'),
    (53.5, 'chrysanthemum', .22, .20, .25, 1.30, 'mortar'),
    (55.0, 'palm', .62, .22, .30, 1.30, 'comet'),
    (56.6, 'crackle', .40, .34, .55, 1.00, 'mortar'), (56.9, 'crackle', .65, .34, .55, 1.00, 'mortar'),
    (58.4, 'willow', .50, .17, .20, 1.50, 'whistle'),
]
RELAXED = [  # 60-90 s: more relaxed, with occasional substantial bursts
    (62.0, 'peony', .30, .28, .55, 1.00, 'mortar'),
    (65.0, 'ring', .70, .24, .50, 1.00, 'whistle'),
    (68.5, 'chrysanthemum', .45, .18, .25, 1.40, 'mortar'),
    (72.0, 'crackle', .25, .32, .60, 1.00, 'mortar'),
    (75.5, 'willow', .72, .20, .35, 1.30, 'mortar'),
    (79.0, 'palm', .35, .24, .35, 1.20, 'comet'),
    (82.5, 'crossette', .60, .22, .30, 1.30, 'whistle'),
    (86.0, 'peony', .50, .30, .65, .90, 'mortar'),
]


def closing(final: float) -> list:
    """90 s to the end: a closing sequence built around the music's final chord (`final`, seconds after midnight)."""
    return [
        (final - 13.0, 'willow', .30, .22, .40, 1.10, 'mortar'), (final - 11.2, 'willow', .70, .22, .40, 1.10, 'mortar'),
        (final - 9.0, 'comet', .32, .30, .30, .85, 'comet'), (final - 8.85, 'comet', .41, .24, .30, .85, 'comet'),
        (final - 8.7, 'comet', .50, .20, .30, .90, 'comet'), (final - 8.55, 'comet', .59, .24, .30, .85, 'comet'),
        (final - 8.4, 'comet', .68, .30, .30, .85, 'comet'),
        (final - 6.5, 'chrysanthemum', .22, .20, .25, 1.35, 'whistle'), (final - 6.0, 'chrysanthemum', .78, .20, .25, 1.35, 'whistle'),
        (final - 4.0, 'ring', .50, .16, .30, 1.30, 'whistle'),
        (final - 2.2, 'crackle', .36, .32, .45, 1.10, 'mortar'), (final - 1.9, 'crackle', .64, .32, .45, 1.10, 'mortar'),
        # The last: a great golden willow with the final chord, and two at its sides, hanging while the chord rings.
        (final, 'willow', .50, .13, .10, 1.75, 'mortar'),
        (final + 0.45, 'willow', .24, .20, .30, 1.15, 'mortar'), (final + 0.9, 'willow', .76, .20, .30, 1.15, 'mortar'),
    ]


def rise_of(launch: str | None, y: float, size: float) -> float:
    """How long a shell climbs: higher (smaller y) and bigger shells take longer; comets are quick."""
    if launch is None:
        return 0.0
    base = {'mortar': 1.25, 'whistle': 1.7, 'comet': 0.95}[launch]
    return round(base + (0.32 - y) * 1.4 + (size - 1.0) * 0.25, 3)


def show(final: float) -> list[dict]:
    events = []
    for (at, kind, x, y, z, size, launch) in OPENING + FESTIVE + SUSTAINED + RELAXED + closing(final):
        rise = rise_of(launch, y, size)
        # A launch never starts before midnight: the opening salvo bursts with the impact itself.
        if launch is not None and at - rise < 0.15:
            launch, rise = None, 0.0
        events.append({'at': round(at, 3), 'kind': kind, 'x': x, 'y': y, 'z': z, 'size': size, 'launch': launch,
                       'rise': rise, 'tone': TONES[kind]})
    events.sort(key=lambda e: (e['at'], e['x']))
    # Comet fans rise from one point under the middle of the fan.
    for e in events:
        e['from'] = round(e['x'] if e['launch'] != 'comet' or e['kind'] != 'comet' else 0.5, 3)
    return events


# ───────────────────────── Sound ─────────────────────────

def _sos(kind, f, order=2):
    return butter(order, f, kind, fs=RATE, output='sos')


def lp(x, f, order=2):
    return sosfilt(_sos('low', min(f, RATE * 0.45), order), x, axis=0)


def hp(x, f, order=2):
    return sosfilt(_sos('high', f, order), x, axis=0)


def bp(x, lo, hi, order=2):
    return sosfilt(_sos('band', [lo, min(hi, RATE * 0.45)], order), x, axis=0)


def pan2(mono: np.ndarray, pan: float) -> np.ndarray:
    a = (max(-1.0, min(1.0, pan)) + 1) * math.pi / 4
    return np.stack([mono * math.cos(a), mono * math.sin(a)], axis=1)


def add(buf: np.ndarray, sound: np.ndarray, at: float, gain: float = 1.0):
    i = int(round(at * RATE))
    if i >= len(buf) or i + len(sound) <= 0:
        return
    s = sound if i >= 0 else sound[-i:]
    i = max(0, i)
    j = min(len(buf), i + len(s))
    buf[i:j] += s[: j - i] * gain


def n_wave(ms: float, r: np.random.Generator) -> np.ndarray:
    """A shock wave's pressure: a sudden rise, a linear fall through zero, a sudden return (a few milliseconds)."""
    n = max(3, int(ms / 1000 * RATE))
    w = np.linspace(1, -1, n)
    w *= 1 + 0.06 * r.standard_normal(n)  # turbulence: no two reports are identical
    return w


def _unit(x: np.ndarray) -> np.ndarray:
    """Noise scaled to unit RMS, so each part of a report is set by its own level, whatever its bandwidth."""
    return x / (np.sqrt(np.mean(x ** 2)) + 1e-12)


def report(r: np.random.Generator, size: float, depth: float, sharp: float = 1.0, deep: float = 1.0) -> np.ndarray:
    """One burst's report, mono, peaking near 1: the crack (an N-wave), the boom you feel on big speakers (with its
    harmonic, which small speakers can play), the burst's body (120-900 Hz, where phones and laptops carry power) and the
    air's rumble. `depth` 0 (near) .. 1 (far) takes the top end away (air absorption)."""
    length = 2.6
    n = int(length * RATE)
    t = np.arange(n) / RATE
    out = np.zeros(n)
    on = np.clip(t / 0.002, 0, 1)
    # The crack: 1.2 ms for a small salute up to ~3.5 ms for a large shell.
    crack = n_wave(1.2 + 1.9 * size * deep, r) * 0.9 * sharp
    out[: len(crack)] += crack
    # The boom: a deep pressure swell, dropping in pitch, and its octave (so it is heard, not only felt, on a phone).
    f0 = 62 - 16 * min(1.5, size)
    f = f0 * (1 + 0.6 * np.exp(-t / 0.035))
    ph = 2 * np.pi * np.cumsum(f) / RATE
    decay = 0.16 + 0.2 * size
    boom = (np.sin(ph) + 0.45 * np.sin(2 * ph) * np.exp(-t / (decay * 0.6))) * np.exp(-t / decay) * on
    out += boom * 0.62 * deep * min(1.4, size)
    # The body: the burst's breaking charge, the part every speaker plays.
    body = _unit(bp(r.standard_normal(n), 120, 900)) * np.exp(-t / (0.05 + 0.045 * size)) * on
    out += body * 0.3 * (0.7 + 0.3 * sharp)
    # The air's rumble: low and rolling, longer for big shells.
    roll = 1 + 0.35 * np.sin(2 * np.pi * r.uniform(2, 5) * t + r.uniform(0, 6))
    rumble = _unit(lp(r.standard_normal(n), 260)) * np.exp(-t / (0.3 + 0.4 * size)) * np.clip(t / 0.015, 0, 1) * roll
    out += rumble * 0.16 * deep * min(1.4, size)
    # Air absorption with distance: the top end goes first.
    out = lp(out, 14000 * (1 - 0.72 * depth) + 1400, order=2)
    fade = int(0.06 * RATE)
    out[-fade:] *= np.linspace(1, 0, fade)
    return out


def crackle(r: np.random.Generator, count: int, start: float, spread: float, depth: float, width: float, pan: float,
            length: float, level: float = 1.0) -> np.ndarray:
    """Crackling stars: many tiny shocks (each a fraction of a millisecond), uneven in loudness, spread wide."""
    n = int(length * RATE)
    out = np.zeros((n, 2))
    cutoff = 14000 * (1 - 0.6 * depth) + 1500
    for _ in range(count):
        when = start + r.gamma(2.0, spread / 2.0)
        if when > length - 0.05:
            continue
        k = int(r.integers(18, 80))  # each star's own little shock: 0.4-1.7 ms
        # Uneven, as real stars are (a few loud pops among many small ones), but bounded: no single pop sets the level.
        pop = np.linspace(1, -1, k) * (1 + 0.15 * r.standard_normal(k)) * min(1.6, r.pareto(3.5) + 0.6)
        # Each star rings a little as it splits.
        ring = np.exp(-np.arange(160) / r.uniform(8, 30)) * np.sin(np.arange(160) * r.uniform(0.35, 1.3))
        pop = np.convolve(pop, ring)[: k + 160] * math.exp(-max(0.0, when - start) / (spread * 1.6))
        p = pan + r.uniform(-width, width)
        add(out, pan2(pop, p), when)
    out = lp(hp(out, 900), cutoff)
    # Set by loudness (RMS while it crackles), relative to the burst's report, with its loudest star kept well under the
    # report's crack: `level` 1 is about 22 dB under the report's peak.
    i0, i1 = int(start * RATE), int(min(length, start + 2 * spread) * RATE)
    rms = np.sqrt(np.mean(out[i0:i1] ** 2)) + 1e-12
    out = out / rms * 0.08 * level
    # Where many stars pop at once their peaks add up: the few that would rise above half the report's crack are
    # brought down (a fast look-ahead limiter on the crackle alone, 1 ms; the report itself is never limited).
    ceiling = 0.75 * level
    if np.max(np.abs(out)) > ceiling:
        out = out * _peak_gain(out, ceiling)[:, None]
    return out


def _peak_gain(audio: np.ndarray, ceiling: float, lookahead: float = 0.001, release: float = 0.03) -> np.ndarray:
    from scipy.ndimage import minimum_filter1d
    peak = np.max(np.abs(audio), axis=1)
    need = np.minimum(1.0, ceiling / np.maximum(peak, 1e-9))
    la = max(1, int(lookahead * RATE))
    gain = minimum_filter1d(need, size=2 * la + 1)
    coeff = np.exp(-1 / (release * RATE))
    out = np.empty_like(gain)
    g = 1.0
    for i in range(len(gain)):
        target = gain[i]
        g = target if target < g else target + (g - target) * coeff
        out[i] = g
    return out


def sizzle(r: np.random.Generator, start: float, decay: float, length: float, level: float, depth: float) -> np.ndarray:
    """Falling sparks: a soft, wide hiss (decorrelated left and right)."""
    n = int(length * RATE)
    t = np.arange(n) / RATE
    env = np.clip((t - start) / 0.25, 0, 1) * np.exp(-np.clip(t - start, 0, None) / decay)
    hiss = np.stack([hp(r.standard_normal(n), 3500), hp(r.standard_normal(n), 3500)], axis=1)
    hiss = lp(hiss, 11000 * (1 - 0.5 * depth) + 2000)
    return hiss * env[:, None] * level


def mortar(r: np.random.Generator) -> np.ndarray:
    """A lift charge: a low thoomp, a short rush of gas, and the shell's brief whoosh as it leaves the tube."""
    n = int(0.9 * RATE)
    t = np.arange(n) / RATE
    thoomp = np.sin(2 * np.pi * (52 + 40 * np.exp(-t / 0.02)) * t) * np.exp(-t / 0.07)
    rush = bp(r.standard_normal(n), 250, 2200) * np.exp(-t / 0.035)
    whoosh = bp(r.standard_normal(n), 500, 1800) * np.clip(t / 0.04, 0, 1) * np.exp(-t / 0.22) * 0.25
    return thoomp * 0.8 + rush * 0.5 + whoosh


def whistle(r: np.random.Generator, rise: float) -> np.ndarray:
    """A whistling shell: a gliding tone with harmonics and a breathy edge, rising in pitch as it climbs."""
    n = int(rise * RATE)
    t = np.arange(n) / RATE
    f0, f1 = r.uniform(1100, 1600), r.uniform(2600, 3600)
    curve = (t / rise) ** r.uniform(0.6, 0.9)
    f = f0 + (f1 - f0) * curve + 25 * np.sin(2 * np.pi * r.uniform(5, 9) * t)
    ph = 2 * np.pi * np.cumsum(f) / RATE
    tone = np.sin(ph) + 0.22 * np.sin(2 * ph) + 0.08 * np.sin(3 * ph)
    breath = bp(r.standard_normal(n), 1800, 5000) * 0.25
    env = np.clip(t / 0.12, 0, 1) * (0.55 + 0.45 * t / rise)
    env[-int(0.015 * RATE):] *= np.linspace(1, 0, int(0.015 * RATE))
    return (tone + breath) * env


def comet_trail(r: np.random.Generator, rise: float) -> np.ndarray:
    """A comet's rush: hiss sweeping up as it climbs, with a few sparks."""
    n = int(rise * RATE)
    t = np.arange(n) / RATE
    noise = r.standard_normal(n)
    lo = lp(noise, 1200)
    hi = hp(noise, 2500)
    mix = lo * (1 - t / rise) * 0.5 + lp(hi, 8500) * (t / rise) * 0.8
    env = np.clip(t / 0.05, 0, 1) * np.exp(-t / (rise * 1.2))
    env[-int(0.02 * RATE):] *= np.linspace(1, 0, int(0.02 * RATE))
    return mix * env


VOICE = {  # level, sharpness, depth of boom, crackle (count per size, spread s), sizzle (level, decay s), secondary cracks
    'peony':         (1.00, 1.0, 1.0, (0, 0), (0.010, 0.9), 0),
    'chrysanthemum': (1.05, 1.0, 1.1, (40, 0.9), (0.022, 1.6), 0),
    'willow':        (0.78, 0.7, 1.0, (60, 1.6), (0.040, 3.2), 0),
    'ring':          (0.95, 1.1, 0.9, (0, 0), (0.012, 1.0), 0),
    'palm':          (1.10, 0.9, 1.25, (30, 0.8), (0.030, 1.8), 0),
    'crossette':     (0.85, 1.1, 0.8, (0, 0), (0.012, 0.9), 8),
    'crackle':       (0.80, 1.0, 0.8, (420, 1.0), (0.010, 1.2), 0),
    'salute':        (1.00, 1.6, 0.45, (0, 0), (0.0, 0.5), 0),
    'comet':         (0.40, 1.0, 0.3, (25, 0.5), (0.020, 0.8), 0),
}


def outdoor_ir(seconds: float = 4.6, seed: int = 41) -> np.ndarray:
    """The outdoor space: discrete echoes from buildings and trees, then a long, dark, rolling tail."""
    r = np.random.default_rng(seed)
    n = int(seconds * RATE)
    t = np.arange(n) / RATE
    ir = np.zeros((n, 2))
    for i, (delay, gain) in enumerate([(0.11, .32), (0.19, .26), (0.31, .30), (0.47, .2), (0.66, .22), (0.88, .14), (1.12, .1)]):
        k = int(delay * RATE)
        side = 0.5 + (0.38 if i % 2 else -0.38)
        ir[k, 0] += gain * math.cos(side * math.pi / 2)
        ir[k, 1] += gain * math.sin(side * math.pi / 2)
    # Each echo is a softened copy (distance and surfaces take the top end).
    ir = lp(ir, 2600)
    for ch in range(2):
        noise = r.standard_normal(n)
        tail = lp(noise, 1400) * np.exp(-t / 0.9) * np.clip((t - 0.08) / 0.4, 0, 1)
        roll = 1 + 0.35 * np.sin(2 * np.pi * (0.7 + 0.2 * ch) * t + ch)
        ir[:, ch] += tail * roll * 0.06
    # Unity gain where the bursts have their weight (80-1500 Hz), so the send level alone sets how far away they sound.
    spec = np.abs(np.fft.rfft(ir, axis=0))
    freqs = np.fft.rfftfreq(n, 1 / RATE)
    band = (freqs > 80) & (freqs < 1500)
    return ir / float(np.mean(spec[band]))


def render_sky(events: list[dict], length: float, seed: int = 2027) -> tuple[np.ndarray, list[dict]]:
    """Every launch and burst of the show, in the outdoor space. Returns the stereo sky and a per-event report."""
    r = np.random.default_rng(seed)
    n = int(length * RATE)
    dry = np.zeros((n, 2))
    send = np.zeros((n, 2))
    notes = []
    for e in events:
        level, sharp, deep, (crk, spread), (sz_level, sz_decay), secondary = VOICE[e['kind']]
        size, depth = e['size'], e['z']
        pan = (e['x'] - 0.5) * 1.7
        near = 1 / (1 + 1.5 * depth)
        wet = 0.35 + 0.55 * depth
        # The launch, from the ground below the burst (or the fan's point), climbing toward it.
        if e['launch']:
            lp_pan = (e['from'] - 0.5) * 1.7
            start = e['at'] - e['rise']
            if e['launch'] == 'mortar':
                snd = pan2(mortar(r), lp_pan) * 0.32 * near
            elif e['launch'] == 'whistle':
                w = whistle(r, e['rise'])
                # The tone travels from the launch point toward the burst.
                track = np.linspace(lp_pan, pan, len(w))
                a = (np.clip(track, -1, 1) + 1) * math.pi / 4
                snd = np.stack([w * np.cos(a), w * np.sin(a)], axis=1) * 0.2 * near
                add(dry, pan2(mortar(r), lp_pan) * 0.16 * near, start)
            else:
                c = comet_trail(r, e['rise'])
                track = np.linspace(lp_pan, pan, len(c))
                a = (np.clip(track, -1, 1) + 1) * math.pi / 4
                snd = np.stack([c * np.cos(a), c * np.sin(a)], axis=1) * 0.09 * near
            add(dry, snd, start)
            add(send, snd * 0.5, start)
        # The burst.
        rep = report(r, size, depth, sharp=sharp, deep=deep)
        gain = level * (0.55 + 0.45 * size) * near
        burst = pan2(rep, pan) * gain
        add(dry, burst, e['at'])
        add(send, burst * wet, e['at'])
        tail_len = 4.5
        if crk:
            c = crackle(r, int(crk * size), 0.28 + 0.1 * r.random(), spread * (0.8 + 0.4 * size), depth, 0.18 + 0.2 * size, pan,
                        tail_len, level=gain * (1.5 if e['kind'] == 'crackle' else 0.9))
            add(dry, c, e['at'])
            add(send, c * wet * 0.6, e['at'])
        if sz_level:
            s = sizzle(r, 0.2, sz_decay * (0.8 + 0.3 * size), tail_len, sz_level * gain, depth)
            add(dry, s * np.array([1 + pan * 0.3, 1 - pan * 0.3]), e['at'])
        for k in range(secondary):
            # Crossette: each star splits with its own small report, spread around the burst.
            when = e['at'] + 0.34 + 0.05 * k + r.uniform(0, 0.08)
            snd = pan2(report(r, 0.35, min(1.0, depth + 0.1), sharp=1.2, deep=0.25)[: int(0.5 * RATE)], pan + r.uniform(-.35, .35))
            add(dry, snd * 0.32 * near, when)
            add(send, snd * 0.32 * near * wet, when)
        notes.append({'at': e['at'], 'kind': e['kind'], 'gain': round(gain, 3)})
    ir = outdoor_ir()
    space = np.stack([fftconvolve(send[:, 0], ir[:, 0])[:n], fftconvolve(send[:, 1], ir[:, 1])[:n]], axis=1)
    sky = dry + space
    sky = hp(sky, 24)
    return sky, notes


def write_ts(events: list[dict], meta: dict, path: str):
    """The show, for the page (src/countdown/fireworksShow.ts). Generated: edit fireworks.py, not the output."""
    rows = ',\n'.join('  ' + json.dumps({k: e[k] for k in ('at', 'kind', 'x', 'y', 'z', 'size', 'launch', 'rise', 'from', 'tone')},
                                         separators=(', ', ': ')).replace('"at"', 'at').replace('"kind"', 'kind').replace('"x"', 'x')
                      .replace('"y"', 'y').replace('"z"', 'z').replace('"size"', 'size').replace('"launch"', 'launch').replace('"rise"', 'rise')
                      .replace('"from"', 'from').replace('"tone"', 'tone').replace('"', "'") for e in events)
    text = f"""/**
 * The midnight fireworks show: one list for the sound and the sight, so every burst is seen when it is heard.
 * Generated by scripts/countdown-music/fireworks.py (cues.py renders the sound from the same list). Do not edit by hand.
 */
export type FireworkKind = {' | '.join(f"'{k}'" for k in KINDS)};
export type FireworkLaunch = 'mortar' | 'whistle' | 'comet' | null;
export interface Firework {{
  /** Seconds after midnight when it bursts. */
  at: number;
  kind: FireworkKind;
  /** Across the screen (0 left .. 1 right) and the burst's height from the top (0 .. 1). */
  x: number; y: number;
  /** Depth: 0 near .. 1 far (smaller, fainter, more distant in sound). */
  z: number;
  size: number;
  launch: FireworkLaunch;
  /** Seconds the shell climbs before it bursts (0 when it appears at the burst). */
  rise: number;
  /** Where on the ground it rises from (0 .. 1 across). */
  from: number;
  tone: 'gold' | 'champagne' | 'white';
}}

/** The music's final chord (seconds after midnight), when the last spark has gone, and the length of the two stems. */
export const SHOW_FINAL_CHORD = {meta['final']};
export const SHOW_END = {meta['end']};
export const CELEBRATION_AUDIO_SECONDS = {meta['length']};

export const SHOW: readonly Firework[] = [
{rows},
];
"""
    with open(path, 'w') as f:
        f.write(text)
