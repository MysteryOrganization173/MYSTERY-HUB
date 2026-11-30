"""
Mystery Countdown 3.7, creative correction: the focused preview's audio, mixed from real recordings.

Inputs (downloaded, never committed; see docs/countdown-concept/assets-v4.json):
  BUILD_DIR    build.wav and ticks-piano.wav from buildup.py (Salamander piano)
  JOY          the midnight music (Pixabay, Music_For_Videos "Joy To The World", orchestral, D major)
  PLAYLIST     a piano playlist track playing before T-90 (round 1, our own recording)
  FS_DIR       Freesound CC0 fireworks recordings (HQ previews)
  PERC_DIR     Freesound CC0 percussion (sgossner VSCO 2 timpani, crash cymbal, gong)

Outputs in OUT_DIR:
  demo-T-100-to-T+20.wav    the piano buildup demo: playlist, hand-over at T-90, final minute, ten numbers, midnight,
                            20 s of celebration (music, countdown sounds and fireworks)
  music.wav, cues.wav, fx.wav   the same as three stems (as the page plays them: music / countdown sounds / fireworks)
  events.json               every firework the listener hears (time, side, size, kind), for the visuals

Times below are seconds relative to midnight. Nothing is synthesised except the gain curves.
"""
from __future__ import annotations

import json
import math
import os
import sys

import numpy as np
import soundfile as sf
import librosa
import pyloudnorm
from scipy.signal import butter, sosfilt

SR = 48000
START, END = -100.0, 20.0
N = int((END - START) * SR)
rng = np.random.default_rng(31)

BUILD_DIR, JOY, PLAYLIST, FS_DIR, PERC_DIR, OUT = sys.argv[1:7]


def load(path: str) -> np.ndarray:
    y, sr = sf.read(path, always_2d=True)
    if y.shape[1] == 1:
        y = np.repeat(y, 2, 1)
    if sr != SR:
        y = librosa.resample(y.T, orig_sr=sr, target_sr=SR).T
    return y[:, :2].astype('float64')


def load_mp3(path: str) -> np.ndarray:
    y, _ = librosa.load(path, sr=SR, mono=False)
    y = np.atleast_2d(y)
    if y.shape[0] == 1:
        y = np.repeat(y, 2, 0)
    return y.T.astype('float64')


def at(t: float) -> int:
    return int(round((t - START) * SR))


def place(buf, snd, t, gain_db=0.0):
    i = at(t)
    if i < 0:
        snd = snd[-i:]; i = 0
    j = min(len(buf), i + len(snd))
    if j > i:
        buf[i:j] += snd[: j - i] * 10 ** (gain_db / 20)


def fades(x, fin=0.005, fout=0.3):
    x = x.copy()
    a, b = int(fin * SR), int(fout * SR)
    if a:
        x[:a] *= np.linspace(0, 1, a)[:, None]
    if b:
        x[-b:] *= np.linspace(1, 0, b)[:, None]
    return x


def cut(y, t0, length, fin=0.004, fout=0.4):
    return fades(y[int(t0 * SR): int((t0 + length) * SR)], fin, fout)


def pan(x, p, width=1.0):
    """Re-position a stereo recording: p -1 left .. 1 right (constant power), keeping some of its own width."""
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) / 2 * width
    a = (p + 1) * math.pi / 4
    return np.stack([mid * math.cos(a) * math.sqrt(2) + side, mid * math.sin(a) * math.sqrt(2) - side], 1)


def lp(x, f):
    return sosfilt(butter(2, f, 'low', fs=SR, output='sos'), x, axis=0)


def hp(x, f):
    return sosfilt(butter(2, f, 'high', fs=SR, output='sos'), x, axis=0)


def shift(x, semis):
    """Retune a percussion hit by resampling (it gets a little longer or shorter, as a real retuned drum does)."""
    if semis == 0:
        return x
    return librosa.resample(x.T, orig_sr=SR * 2 ** (semis / 12), target_sr=SR).T


def norm_peak(x, db):
    return x * 10 ** (db / 20) / max(1e-9, np.abs(x).max())


def lufs(x):
    return pyloudnorm.Meter(SR).integrated_loudness(x)


def outdoor_echo(x, delays=((0.19, -13, 2600), (0.47, -19, 1600), (0.9, -26, 1100))):
    """The reflections of a near shell off buildings: later, darker, quieter copies (applied to the midnight salute only;
    the other recordings carry their own echoes)."""
    out = x.copy()
    for d, g, f in delays:
        e = np.zeros_like(x)
        k = int(d * SR)
        e[k:] = lp(x, f)[:-k] * 10 ** (g / 20)
        out += e[:, ::-1] * 0.5 + e * 0.5
    return out


# ───────────── sources
fs = lambda i: load(os.path.join(FS_DIR, f'{i}.ogg'))
pc = lambda i: load(os.path.join(PERC_DIR, f'{i}.ogg'))
SRC = {i: fs(i) for i in ['106219', '212673', '607210', '791946', '404999', '721166', '336008', '347351', '455463', '397059', '384968', '372088']}

# ───────────── music stem: playlist, hand-over, the build, midnight music
music = np.zeros((N, 2))
pl = load_mp3(PLAYLIST)
seg = pl[int(40 * SR): int(40 * SR) + int(14 * SR)]
seg = seg * 10 ** ((-19 - lufs(seg)) / 20)
env = np.interp(np.arange(len(seg)) / SR, [0, 10, 14], [1, 1, 0]) ** 1.5          # T-100..T-86, fading from T-90
place(music, seg * env[:, None], -100)
build = load(os.path.join(BUILD_DIR, 'build.wav'))
place(music, build, -90, gain_db=-2.0)
joy = load_mp3(JOY)
joy = joy[int(0.08 * SR):]                    # its first beat (onset at 0.08 s) lands on midnight
joy = joy * 10 ** ((-16.5 - lufs(joy[: 20 * SR])) / 20)
place(music, fades(joy[: int((END + 0.5) * SR)], 0.002, 0.01), 0.0)

# ───────────── countdown sounds: the ten numbers (piano + real timpani) and the midnight strike
cues = np.zeros((N, 2))
ticks = load(os.path.join(BUILD_DIR, 'ticks-piano.wav'))
# The VSCO timpani hits labelled E sound E with a strong B above; they are the only ones used, retuned by resampling:
# down a fifth to A (a bigger, darker drum for the root of the dominant), as recorded on E (its fifth), down a tone to D.
e1, e3, e4 = pc('373926'), pc('373931'), pc('373935')
timp_A_soft, timp_A = shift(e3, -7), shift(e4, -7)
timp_E_soft, timp_E_mid, timp_E = e1, e3, e4
timp_D, timp_D2 = shift(e4, -2), shift(e3, -2)
crash, gong = pc('373429'), pc('375557')
TIMP = {10: (timp_A_soft, -20), 9: (timp_E_soft, -20), 8: (timp_A_soft, -17), 7: (timp_E_mid, -16), 6: (timp_A, -15),
        5: (timp_E, -14), 4: (timp_A, -12.5), 3: (timp_E, -11.5), 2: (timp_A, -10), 1: (timp_A, -8)}
for i, sec in enumerate(range(10, 0, -1)):
    slot = ticks[int(i * 2 * SR): int((i * 2 + 2) * SR)]
    place(cues, slot, -sec, gain_db=+3.0)
    snd, g = TIMP[sec]
    place(cues, norm_peak(snd, 0), -sec, g)
    if sec == 1:
        place(cues, norm_peak(timp_E, 0), -sec + 0.003, g - 3)
# A reversed crash gathers over the last two seconds into midnight (the sound of a cymbal played backwards).
rev = norm_peak(crash[: int(2.2 * SR)], -14)[::-1]
place(cues, fades(rev, 0.4, 0.004), -len(rev) / SR)
# Midnight: timpani on D with the orchestra's first beat, a crash, and a low gong underneath.
place(cues, norm_peak(timp_D, 0), 0.0, -6)
place(cues, norm_peak(timp_D2, 0), 0.015, -10)                              # a second drum, a flam
place(cues, norm_peak(crash, 0), 0.0, -9)
place(cues, norm_peak(gong, 0), 0.0, -14)

# ───────────── fireworks: individual real shells, placed and panned; whistles that launch them; crackle; a bed
fx = np.zeros((N, 2))
events: list[dict] = []


def shell(src, t_src, t, p, size, gain_db, length=3.6, kind='peony', width=0.8, far=False, launch=None):
    x = cut(SRC[src], t_src - 0.03, length, 0.003, 0.6)
    if far:
        x = lp(x, 2400) * 0.9
    # Each shell's peak is set by its size (size 1.0 at -1.5 dBFS, 0.5 at -8): gain_db is only a fine trim.
    x = norm_peak(x, -1.5 + 22 * math.log10(max(size, 0.05)))
    place(fx, pan(x, p, width), t, gain_db * 0 if not far else gain_db)
    events.append({'t': round(t + 0.03, 3), 'x': round((p + 1) / 2, 3), 'size': size, 'kind': kind, 'far': far,
                   'launch': launch})


def whistle(src, t_src, length, t, p, gain_db):
    x = cut(SRC[src], t_src, length, 0.02, 0.15)
    place(fx, pan(x, p, 0.5), t, gain_db)


# Before midnight: a few neighbours' shells, far and low, between the numbers (they never cover a tick).
for (t, src, ts, p) in [(-11.55, '791946', 649.07, -0.7), (-8.6, '791946', 701.02, 0.6), (-6.45, '791946', 630.63, -0.3),
                        (-4.5, '791946', 749.15, 0.75), (-2.62, '791946', 672.30, -0.55)]:
    shell(src, ts, t, p, 0.3, -6, 2.6, far=True)
# Midnight: the near salute, three real shells together, with its reflections off the buildings.
salute = np.zeros((int(6 * SR), 2))
salute[: int(3.6 * SR)] += pan(cut(SRC['106219'], 177.63, 3.6, 0.002, 0.6), 0.0, 0.9) * 10 ** (2 / 20)
x = cut(SRC['212673'], 13.37, 5.5, 0.002, 1.2)
salute[: len(x)] += x * 10 ** (-1 / 20)
x = cut(SRC['607210'], 29.08, 3.0, 0.002, 0.5)
salute[: len(x)] += pan(x, 0.1, 1.0) * 10 ** (4 / 20)
place(fx, norm_peak(outdoor_echo(salute), -1.0), 0.02, 0)
events.append({'t': 0.05, 'x': 0.5, 'size': 1.0, 'kind': 'salute', 'far': False, 'launch': None})
# The first minute of the new year, from 0.7 s: singles left and right, groups, whistles that launch shells, crackle.
plan = [
    # t, src, t_src, pan, size, gain, kind
    (0.75, '791946', 807.27, -0.65, 0.75, 9, 'chrys'), (1.25, '791946', 579.09, 0.7, 0.7, 9, 'peony'),
    (1.9, '404999', 23.15, -0.2, 0.55, -2, 'crackle'),
    (3.05, '607210', 34.22, 0.45, 0.9, 6, 'peony'), (3.35, '607210', 19.89, -0.5, 0.85, 6, 'willow'),
    (3.62, '791946', 596.85, 0.05, 0.7, 9, 'palm'),
    (5.4, '106219', 187.36, -0.75, 0.9, 1, 'peony'), (6.3, '791946', 641.15, 0.8, 0.6, 9, 'chrys'),
    (7.15, '404999', 11.87, 0.35, 0.5, -2, 'crackle'),
    (8.5, '106219', 170.61, 0.2, 1.0, 1, 'willow'),
    (9.9, '607210', 5.54, -0.4, 0.8, 6, 'peony'), (10.2, '607210', 43.93, 0.55, 0.8, 6, 'palm'),
    (10.45, '791946', 516.70, -0.8, 0.6, 9, 'crackle'), (10.75, '791946', 498.78, 0.85, 0.6, 9, 'crackle'),
    (12.4, '106219', 59.76, -0.1, 0.95, 1, 'peony'),
    (13.8, '791946', 287.93, 0.6, 0.7, 4, 'chrys'), (14.5, '607210', 58.96, -0.6, 0.8, 6, 'willow'),
    (16.0, '106219', 225.10, 0.3, 0.9, 1, 'peony'), (16.3, '607210', 13.98, -0.3, 0.85, 6, 'peony'),
    (16.55, '607210', 38.68, 0.65, 0.8, 6, 'palm'), (16.8, '791946', 237.39, -0.7, 0.6, 5, 'crackle'),
    (18.3, '106219', 204.00, 0.0, 1.0, 1, 'willow'), (19.2, '791946', 479.78, -0.5, 0.65, 8, 'chrys'),
]
for (t, src, ts, p, size, g, kind) in plan:
    shell(src, ts, t, p, size, g, 3.6, kind, width=0.9)
# Whistles that rise into shells (the burst lands where the whistle ends).
w = cut(SRC['336008'], 0.0, 2.38, 0.02, 0.6)        # a whole real shell: its whistle, then its burst at 1.15 s
place(fx, pan(norm_peak(w, -3), -0.35, 0.6), 4.25 - 1.15)
events.append({'t': 4.25, 'x': 0.33, 'size': 0.7, 'kind': 'peony', 'far': False, 'launch': 4.25 - 1.15})
place(fx, pan(norm_peak(cut(SRC['347351'], 0.08, 2.6, 0.01, 1.0), -12), 0.55, 0.5), 11.0)   # a screaming whistle
events.append({'t': 11.0, 'x': 0.78, 'size': 0.4, 'kind': 'whistle', 'far': False, 'launch': None})
place(fx, pan(norm_peak(w, -3), 0.4, 0.6), 15.1 - 1.15)
events.append({'t': 15.1, 'x': 0.7, 'size': 0.75, 'kind': 'peony', 'far': False, 'launch': 15.1 - 1.15})
# Bed: the wider city, quietly, from 0.5 s; the finale's density grows under the last seconds.
bed = cut(SRC['721166'], 20.0, END + 0.5, 1.5, 1.0)
place(fx, norm_peak(lp(bed, 5000), -16), 0.5, 0)
crowd = cut(SRC['372088'], 30.0, END + 0.5, 1.0, 1.0)
place(fx, norm_peak(crowd, -18), 0.3, 0)

# ───────────── balance: fireworks in front; music ducks a little under the big shells; no compressor
from master import limit_gain
MUSIC_POST, FX_ABOVE, CRACK_CEIL = -19.5, 1.5, -1.5
meter = pyloudnorm.Meter(SR, block_size=0.4)


def momentary_p90(x):
    k, h = int(0.4 * SR), int(0.1 * SR)
    vals = [meter.integrated_loudness(x[i:i + k]) for i in range(0, len(x) - k, h) if np.abs(x[i:i + k]).max() > 1e-5]
    vals = np.array([v for v in vals if v > -70])
    return float(np.percentile(vals, 90))


music_after = music[at(0):at(END)]
music[at(0):] *= 10 ** ((MUSIC_POST - lufs(music_after)) / 20)
fx_lufs = lufs(fx[at(0):at(END)])
music[at(0):] *= 10 ** ((min(0.0, fx_lufs - FX_ABOVE - MUSIC_POST)) / 20)
# Only the first milliseconds of the sharpest cracks are held under the ceiling (1.5 ms look-ahead, 40 ms release);
# the bodies, booms and echoes keep their full weight.
crack = limit_gain(fx, CRACK_CEIL, lookahead=0.0015, release=0.04)
fx *= crack[:, None]
crack_db = -20 * np.log10(np.maximum(crack, 1e-9))
# The countdown sounds: the tenth number at -16 dBFS rising to the first at -5; midnight's strike at -3.
cues *= 10 ** ((-4.5 - 20 * np.log10(np.abs(cues[at(-10):at(-0.05)]).max())) / 20)
mid = cues[at(-0.05):]
mid *= 10 ** ((-3 - 20 * np.log10(np.abs(mid).max() + 1e-9)) / 20)
duck = np.ones(N)
for e in events:
    if e['far'] or e['size'] < 0.75:
        continue
    a = at(e['t'])
    d = 10 ** (-3.5 * e['size'] / 20)
    k = np.arange(int(1.6 * SR))
    curve = 1 - (1 - d) * np.minimum(1, k / (0.03 * SR)) * np.exp(-np.maximum(0, k - 0.25 * SR) / (0.5 * SR))
    duck[a:a + len(k)] = np.minimum(duck[a:a + len(k)], curve[: len(duck[a:a + len(k)])])
music *= duck[:, None]
mix = music + cues + fx
peak = np.abs(mix).max()
ceiling = 10 ** (-1.0 / 20)
if peak > ceiling:   # a fast safety limiter over the rare overs only
    from master import limit
    mix = limit(mix, -1.3)
os.makedirs(OUT, exist_ok=True)
for name, x in (('music', music), ('cues', cues), ('fx', fx), ('demo-T-100-to-T+20', mix)):
    sf.write(os.path.join(OUT, f'{name}.wav'), x.astype('float32'), SR, subtype='FLOAT')
meter = pyloudnorm.Meter(SR)
seg = lambda x, a, b: x[at(a):at(b)]
report = {
    'playlist_T-100..-90': round(meter.integrated_loudness(seg(mix, -100, -90)), 1),
    'build_T-60..-10': round(meter.integrated_loudness(seg(mix, -60, -10)), 1),
    'ten_numbers_T-10..0': round(meter.integrated_loudness(seg(mix, -10, 0)), 1),
    'celebration_T0..20': round(meter.integrated_loudness(seg(mix, 0, 20)), 1),
    'music_T0..20': round(meter.integrated_loudness(seg(music, 0, 20)), 1),
    'fx_T0..20': round(meter.integrated_loudness(seg(fx, 0, 20)), 1),
    'peak_dbfs': round(20 * math.log10(np.abs(mix).max()), 2),
    'limited': bool(peak > ceiling), 'crack_limiter_max_db': round(float(crack_db.max()), 1),
    'crack_limiter_ms_over_1db': round(float(np.sum(crack_db > 1) / SR * 1000)),
    'fx_peaks_T0..20': [round(float(20 * np.log10(np.abs(fx[at(t):at(t + 1)]).max() + 1e-9)), 1) for t in range(0, 20)], 'pre_limiter_peak_dbfs': round(20 * math.log10(peak), 2),
}
json.dump({'events': sorted(events, key=lambda e: e['t']), 'mix': report}, open(os.path.join(OUT, 'events.json'), 'w'), indent=1)
print(json.dumps(report, indent=1))
