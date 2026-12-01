"""
Mystery Countdown 3.7, final optimisation: the celebration's sound, built on what the footage shows.

The visible fireworks are the real footage reel (scripts/countdown-concept/build_reel.py); reel_bursts.py finds its
bursts. This script places the sound on them, from real recordings only (Freesound CC0, docs/countdown-concept/
assets-v5.json). Nothing is synthesised except gain curves and filters:

  - the foundation: a continuous recording of a real display (the city around us), and a real finale barrage
  - close shells on the bursts you see: cut from a clean professional display recording with real low-end booms,
    panned to where the burst is, their level set by its size; small bursts sound farther (darker, quieter)
  - whistles (short and long) that end where their shell bursts, on some shells only
  - crackle tails after some bursts, a crowd at midnight and at the finale
  - midnight: the near salute (three close shells and their echo off buildings) with the orchestra's first beat

Music: the round-1 piano buildup (buildup.py) from T-90, resolving into the full-orchestra second statement of Joy to
the World (Pixabay, Music_For_Videos, D major, 132.5 bpm) at midnight, then Christmas Choir (same composer).

  python3 mix_v5.py BUILD_DIR PIXABAY_DIR PLAYLIST FS_DIRS(comma) PERC_DIR BURSTS_JSON OUT_DIR [ALT]
  ALT = 'opening' starts Joy from its opening at midnight instead (the v4 choice), for comparison.

Writes, in OUT_DIR: the page's files (build.wav, ticks.wav, midnight-music.wav, midnight-fx.wav: the celebration's
two stems, 0..CELEB s), the founder demos (demo-full: T-100..T+CELEB; demo-transition: T-30..T+30; fireworks-only),
and events.json (every shell heard: time, side, size, distance, whistle) for the fallback visuals.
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

SR = 48000
# The page's timeline (src/countdown/audioPlan.ts reads the same numbers; the tests check they agree).
PLAYLIST_FADE = -95.0          # the playlist fades from here and is paused by the build
BUILD_AT = -90.0
TICK_SLOT = 2
LAST_TICK_FADE = 0.06
NEW_YEAR_AT = 105              # the welcome playlist begins as the footage ends
CROSSFADE = 2.5
CELEB = 109.0                  # the celebration stems' length (the music fades over 4 s from NEW_YEAR_AT)
START = -100.0
N = int((CELEB - START) * SR)

BUILD_DIR, PIX, PLAYLIST, FS_DIRS, PERC_DIR, BURSTS, OUT = sys.argv[1:8]
ALT = sys.argv[8] if len(sys.argv) > 8 else 'second'
FS_DIRS = FS_DIRS.split(',')
JOY_FROM = 14.25 if ALT == 'second' else 0.08   # the full-orchestra second statement (or the opening) on midnight
CHOIR_AT = 25.2 if ALT == 'second' else 39.0


def load(path):
    y, sr = sf.read(path, always_2d=True) if not path.endswith('.mp3') else (librosa.load(path, sr=None, mono=False)[0].T, None)
    if sr is None:
        sr = librosa.get_samplerate(path)
    y = np.atleast_2d(y)
    if y.shape[1] == 1:
        y = np.repeat(y, 2, 1)
    if sr != SR:
        y = librosa.resample(np.ascontiguousarray(y.T), orig_sr=sr, target_sr=SR).T
    return np.ascontiguousarray(y[:, :2], dtype='float64')


def fs(i):
    for d in FS_DIRS:
        p = os.path.join(d, f'{i}.ogg')
        if os.path.exists(p):
            return load(p)
    raise FileNotFoundError(i)


at = lambda t: int(round((t - START) * SR))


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
        x[-b:] *= np.linspace(1, 0, b)[:, None] ** 2
    return x


def cut(y, t0, length, fin=0.004, fout=0.4):
    return fades(y[max(0, int(t0 * SR)): int((t0 + length) * SR)], fin, fout)


def pan(x, p, width=1.0):
    mid = x.mean(1)
    side = (x[:, 0] - x[:, 1]) / 2 * width
    a = (p + 1) * math.pi / 4
    return np.stack([mid * math.cos(a) * math.sqrt(2) + side, mid * math.sin(a) * math.sqrt(2) - side], 1)


def spread(x, p, delay_ms=0.0):
    """A near shell is wide: the far ear hears it a fraction of a millisecond later (a real inter-aural delay)."""
    y = pan(x, p, 0.8)
    d = int(abs(p) * delay_ms / 1000 * SR)
    if d:
        k = 1 if p > 0 else 0          # the ear away from the shell
        y[:, k] = np.r_[np.zeros(d), y[:-d, k]]
    return y


lp = lambda x, f: sosfilt(butter(2, f, 'low', fs=SR, output='sos'), x, axis=0)
hp = lambda x, f: sosfilt(butter(2, f, 'high', fs=SR, output='sos'), x, axis=0)
norm_peak = lambda x, db: x * 10 ** (db / 20) / max(1e-9, np.abs(x).max())
lufs = lambda x: pyloudnorm.Meter(SR).integrated_loudness(x)
to_lufs = lambda x, target: x * 10 ** ((target - lufs(x)) / 20)


def shift(x, semis):
    return x if semis == 0 else librosa.resample(np.ascontiguousarray(x.T), orig_sr=SR * 2 ** (semis / 12), target_sr=SR).T


def outdoor_echo(x, delays=((0.19, -12, 2600), (0.47, -18, 1600), (0.9, -25, 1100))):
    out = x.copy()
    for d, g, f in delays:
        e = np.zeros_like(x)
        k = int(d * SR)
        e[k:] = lp(x, f)[:-k] * 10 ** (g / 20)
        out += e[:, ::-1] * 0.5 + e * 0.5
    return out


# ───────────── sources (Freesound CC0)
SRC = {i: fs(i) for i in ['126663', '106219', '212673', '607210', '769030', '367478', '721166', '404999', '569846',
                          '336008', '347351', '456316', '140723', '140726', '372088', '870494']}
pc = lambda i: load(os.path.join(PERC_DIR, f'{i}.ogg'))

# The close shells: the cleanest, closest bursts of the professional display (126663: 50+ dB above its floor, a sharp
# attack, most of the energy in the direct sound, real low end), plus two heavy booms from other recordings.
SHOTS = json.load(open(os.path.join(os.path.dirname(BURSTS), 'shots.json')))['shots']
pool = [r for r in SHOTS if r['src'] == '126663' and r['isolated'] and r['contrast'] > 38 and r['dr'] > 15 and r['rise_ms'] <= 15]
pool.sort(key=lambda r: r['lf'], reverse=True)             # boomiest first
BIG = [('106219', 167.405), ('769030', 7.795)] + [(r['src'], r['t']) for r in pool[:14]]
MID = [(r['src'], r['t']) for r in pool[14:40]]
# Where each shot's own tail ends (the next burst in its recording), so a cut never carries a stranger's bang.
src_onsets = {}
for r in SHOTS:
    src_onsets.setdefault(r['src'], []).append(r['t'])


def shot_len(src, t, most=3.4):
    nxt = [x for x in src_onsets.get(src, []) if x > t + 0.25]
    return max(0.9, min(most, (min(nxt) - t - 0.05) if nxt else most))


# ───────────── music: playlist, hand-over before T-90, the build, the midnight music
music = np.zeros((N, 2))
pl = load(PLAYLIST)
seg = pl[int(40 * SR): int(40 * SR) + int(10 * SR)]
seg = seg * 10 ** ((-19 - lufs(seg)) / 20)
env = np.interp(np.arange(len(seg)) / SR, [0, PLAYLIST_FADE + 100, BUILD_AT + 100], [1, 1, 0]) ** 1.5   # paused by T-90
place(music, seg * env[:, None], -100)
build = load(os.path.join(BUILD_DIR, 'build.wav'))
place(music, build, BUILD_AT, gain_db=-3.5)
joy = load(os.path.join(PIX, 'music_for_videos-joy-to-the-world-128868.mp3'))
joy = joy * 10 ** ((-16.0 - lufs(joy[int(14 * SR): int(34 * SR)])) / 20)
j = joy[int(JOY_FROM * SR):]
place(music, fades(j, 0.003, 0.05), 0.0)
choir = load(os.path.join(PIX, 'music_for_videos-christmas-choir-124636.mp3'))
choir = choir * 10 ** ((-17.5 - lufs(choir)) / 20)
place(music, fades(choir, 0.01, 0.5), CHOIR_AT)
FINAL_CHORD = CHOIR_AT + 53.84

# ───────────── countdown sounds: the ten numbers and the midnight strike
cues = np.zeros((N, 2))
ticks = load(os.path.join(BUILD_DIR, 'ticks-piano.wav'))
e1, e3, e4 = pc('373926'), pc('373931'), pc('373935')
timp_A_soft, timp_A = shift(e3, -7), shift(e4, -7)
timp_E_soft, timp_E_mid, timp_E = e1, e3, e4
timp_D, timp_D2 = shift(e4, -2), shift(e3, -2)
crash, gong = pc('373429'), pc('375557')
TIMP = {10: (timp_A_soft, -20), 9: (timp_E_soft, -20), 8: (timp_A_soft, -17), 7: (timp_E_mid, -16), 6: (timp_A, -15),
        5: (timp_E, -14), 4: (timp_A, -12.5), 3: (timp_E, -11.5), 2: (timp_A, -10), 1: (timp_A, -8)}
tick_buf = np.zeros((int(20 * SR), 2))           # the page's ticks file: ten 2-second slots, 10..1
for i, sec in enumerate(range(10, 0, -1)):
    slot = ticks[int(i * TICK_SLOT * SR): int((i * TICK_SLOT + TICK_SLOT) * SR)] * 10 ** (3 / 20)
    snd, g = TIMP[sec]
    slot = slot.copy()
    h = norm_peak(snd, g)[: len(slot)]
    slot[: len(h)] += h
    if sec == 1:
        h = norm_peak(timp_E, g - 3)[: len(slot) - 144]
        slot[144: 144 + len(h)] += h
    tick_buf[int(i * 2 * SR): int(i * 2 * SR) + len(slot)] += slot
    place(cues, slot if sec > 1 else fades(slot[: int(1.0 * SR)], 0, LAST_TICK_FADE), -sec)   # the last gives way to midnight
# A reversed crash gathers over the last two seconds into midnight (in the page's file: the ends of slots 2 and 1).
rev = fades(norm_peak(crash[: int(2.2 * SR)], -14)[::-1], 0.4, 0.004)
place(cues, rev, -len(rev) / SR)
k = len(rev) - int(1.0 * SR)                    # the part before T-1 goes in slot 2, from its 0.0 s
a = int(16 * SR) + max(0, int(1.0 * SR) - k)
tick_buf[a: a + min(k, int(1.0 * SR))] += rev[max(0, k - int(1.0 * SR)): k]
tick_buf[int(18 * SR): int(19 * SR)] += rev[k:]
tick_level = 10 ** ((-4.5 - 20 * np.log10(np.abs(cues[at(-10):at(0)]).max())) / 20)
cues *= tick_level
tick_buf *= tick_level

# ───────────── the celebration's fireworks stem (with midnight's strike), 0..CELEB
fx = np.zeros((N, 2))
events = []
strike = np.zeros((int(6 * SR), 2))
for snd, t0, g in [(timp_D, 0.0, -6), (timp_D2, 0.015, -10), (crash, 0.0, -9), (gong, 0.0, -14)]:
    x = norm_peak(snd, g)[: len(strike) - int(t0 * SR)]
    strike[int(t0 * SR): int(t0 * SR) + len(x)] += x
place(fx, strike, 0.0)
# Midnight: the near salute, three close shells together, a heavy boom under them, their echo off the buildings.
salute = np.zeros((int(6 * SR), 2))
for src, ts, p, g, ln in [('106219', 177.63, 0.0, 2, 3.6), ('212673', 13.37, 0.0, -1, 5.5), ('607210', 29.08, 0.1, 4, 3.0)]:
    x = cut(SRC[src], ts, ln, 0.002, 0.8)
    salute[: len(x)] += pan(x, p, 0.9) * 10 ** (g / 20)
boom = cut(SRC['106219'], 167.405 - 0.02, 3.0, 0.002, 0.8)
salute[: len(boom)] += norm_peak(boom, -3)
place(fx, norm_peak(outdoor_echo(salute), -1.0), 0.03)
events.append({'t': 0.05, 'x': 0.5, 'size': 1.0, 'far': False, 'whistle': None, 'kind': 'salute'})

# The foundation: the whole city's display around us, continuous (367478 "Fireworks in city", wide stereo), from just
# after the salute; the professional finale barrage (126663) and a second finale (721166) carry the last 30 seconds.
bed = cut(SRC['367478'], 20.0, 78.0, 2.0, 4.0)
place(fx, to_lufs(hp(bed, 35), -27.0), 1.2)              # heard under and between the close shells
fin = cut(SRC['126663'], 372.0, 33.0, 3.0, 4.0)
fin2 = cut(SRC['721166'], 100.0, 33.0, 3.0, 4.0)
place(fx, to_lufs(pan(to_lufs(fin, -20), -0.3, 1.0) + pan(to_lufs(fin2, -23), 0.35, 1.0), -21.5), 73.4)   # the finale leads
# The crowd: a cheer at midnight, again at the finale.
place(fx, to_lufs(cut(SRC['372088'], 30.0, 14.0, 1.0, 4.0), -29), 0.4)
place(fx, to_lufs(cut(SRC['870494'], 0.0, 22.0, 2.0, 5.0), -27), 84.0)

# The bursts you see: a close shell each, sized and panned by the footage.
B = json.load(open(BURSTS))['bursts']
WHISTLES = {   # (source, whistle start, whistle end) in the recording: long and short
    'long': [('456316', 3.76, 5.64), ('456316', 7.61, 9.2)],
    'short': [('347351', 0.08, 1.5), ('140723', 0.1, 0.92), ('140726', 0.0, 1.07)],
}
r = np.random.default_rng(2027)
big_i = mid_i = 0
last_whistle = -99.0
w_i = {'long': 0, 'short': 0}
for b in B:
    t, size = b['t'], b['size']
    if t < 1.0:
        continue
    p = float(np.clip((b['x'] - 0.5) * 2.6, -0.9, 0.9))     # the footage's bursts are near the middle: widen
    near = size >= 0.3
    if size >= 0.6:
        src, ts = BIG[big_i % len(BIG)]; big_i += 1
    else:
        src, ts = MID[mid_i % len(MID)]; mid_i += 1
    x = cut(SRC[src], ts - 0.025, shot_len(src, ts), 0.002, 0.6)
    if near:
        x = norm_peak(x, -1.5 + 20 * math.log10(size))           # size 1.0 at -1.5 dBFS, 0.5 at -7.5, 0.3 at -12
        y = spread(x, p, 0.5)
    else:
        x = norm_peak(lp(x, 2600), -17 + 10 * math.log10(max(size, 0.05) / 0.3))
        y = pan(x, p, 0.6)
    place(fx, y, t + 0.02)
    # A whistle on some shells (never two within 2.5 s, and none in the dense finale where it would be lost).
    whistle = None
    if near and t - last_whistle > 2.5 and t < 73 and r.random() < 0.45:
        kind = 'long' if r.random() < 0.4 else 'short'
        ws, w0, w1 = WHISTLES[kind][w_i[kind] % len(WHISTLES[kind])]; w_i[kind] += 1
        w = cut(SRC[ws], w0, w1 - w0, 0.03, 0.05)
        start = t - (w1 - w0) - 0.04
        place(fx, pan(norm_peak(w, -9 + 4 * size), float(np.clip(p * 0.8, -0.9, 0.9)), 0.4), start)
        whistle = {'kind': kind, 'from': round(start, 3)}
        last_whistle = t
    # Crackle trailing some of the bigger shells (a real crackling recording, behind the burst).
    if near and size > 0.5 and r.random() < 0.35:
        cs, ct = ('404999', [11.87, 23.15, 2.37][int(r.integers(3))]) if r.random() < 0.6 else ('569846', 1.0 + 3 * r.random())
        place(fx, pan(norm_peak(cut(SRC[cs], ct, 1.6, 0.05, 0.6), -14), float(np.clip(p + r.normal(0, .15), -1, 1)), 0.7), t + 0.9)
    events.append({'t': round(t + 0.02, 3), 'x': b['x'], 'y': b['y'], 'size': size, 'far': not near, 'whistle': whistle,
                   'kind': 'shell'})

# ───────────── balance: static, no ducking, no compressor. Fireworks lead after midnight; music under them.
from master import limit_gain   # noqa: E402
celebrate = slice(at(0), at(CELEB))
fx_l = lufs(fx[at(1):at(73)])
music_l = lufs(music[at(0):at(FINAL_CHORD)])
# Music sits 2.5 LU under the fireworks (but no quieter than -23 LUFS, so the carol still carries).
music[celebrate] *= 10 ** ((max(-23.0, min(fx_l - 2.5, -18.0)) - music_l) / 20)
crack = limit_gain(fx, -1.5, lookahead=0.0015, release=0.04)
fx *= crack[:, None]
crack_db = -20 * np.log10(np.maximum(crack, 1e-9))
mix = music + cues + fx
peak = np.abs(mix).max()
if peak > 10 ** (-1.0 / 20):
    from master import limit   # noqa: E402
    mix = limit(mix, -1.3)

os.makedirs(OUT, exist_ok=True)
W = lambda name, x: sf.write(os.path.join(OUT, name), x.astype('float32'), SR, subtype='FLOAT')
W('build.wav', build)
W('ticks.wav', tick_buf)
W('midnight-music.wav', music[celebrate])
W('midnight-fx.wav', fx[celebrate])
W('demo-full-T-100-to-T+109.wav', mix)
W('demo-transition-T-30-to-T+30.wav', mix[at(-30):at(30)])
W('fireworks-only-T0-to-T+109.wav', fx[celebrate])
meter = pyloudnorm.Meter(SR)
sg = lambda x, a, b: x[at(a):at(b)]
report = {
    'midnight_music': f'Joy to the World from {JOY_FROM} s, then Christmas Choir at T+{CHOIR_AT}',
    'final_chord': round(FINAL_CHORD, 2),
    'playlist_T-100..-90': round(meter.integrated_loudness(sg(mix, -100, -90)), 1),
    'build_T-60..-10': round(meter.integrated_loudness(sg(mix, -60, -10)), 1),
    'ten_numbers_T-10..0': round(meter.integrated_loudness(sg(mix, -10, 0)), 1),
    'celebration_T0..30': round(meter.integrated_loudness(sg(mix, 0, 30)), 1),
    'celebration_T0..105': round(meter.integrated_loudness(sg(mix, 0, 105)), 1),
    'music_T0..80': round(meter.integrated_loudness(sg(music, 0, 80)), 1),
    'fx_T0..105': round(meter.integrated_loudness(sg(fx, 0, 105)), 1),
    'peak_dbfs': round(20 * math.log10(np.abs(mix).max()), 2), 'pre_limiter_peak_dbfs': round(20 * math.log10(peak), 2),
    'crack_limiter_max_db': round(float(crack_db.max()), 1),
    'crack_limiter_ms_over_1db': round(float(np.sum(crack_db > 1) / SR * 1000)),
    'limited_ms_per_10s': [int(np.sum(crack_db[at(a):at(a + 10)] > 1) / SR * 1000) for a in range(0, 110, 10)],
    'shells': len(events), 'whistles': sum(1 for e in events if e['whistle']),
}
json.dump({'events': events, 'mix': report}, open(os.path.join(OUT, 'events.json'), 'w'), indent=1)
print(json.dumps(report, indent=1))
