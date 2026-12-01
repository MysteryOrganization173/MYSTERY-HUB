"""
Mystery Countdown 3.7, creative correction: the piano buildup, rebuilt around the midnight music.

The midnight music is chosen first: an orchestral Joy to the World in D major whose melody ("Joy to the world, the Lord
is come", the descending D major scale) starts on its first beat. So the buildup is the round-1 piano build moved into
D major and lengthened to start at T-90, where the ordinary playlist hands over:

- prelude   T-90..T-60  a flowing broken-chord prelude in D (15 bars of 2 s at 120 bpm), entering under the playlist's
                        fade-out, very soft;
- A         T-60..T-40  the round-1 clock-like pulse, with the Joy to the World line stated softly, unfinished
                        (it stops on "the Lord is ...": midnight finishes it);
- B         T-40..T-20  eighth-note chords and octave bass, a steady crescendo, the opening phrase again in octaves;
- C         T-20..T-10  octaves in both hands, harmony rising to the dominant;
- D         T-10..T-0   the dominant (A7) held: a low A tremolo growing under the ten numbers.

The ten numbers (ticks) each climb one step up the A7 chord on the piano, struck over a real timpani note (tuned to A
or E) whose weight grows; 3, 2 and 1 gather with a reversed swell, and 1 is the full dominant chord across the keyboard.
Midnight resolves A7 to D: the orchestra's first beat.

Every piano note is a Salamander Grand Piano V3 sample (CC BY 3.0, Alexander Holm). Percussion is mixed in mix_v4.py
from CC0 recordings. Usage: python3 buildup.py OUT_DIR
"""
from __future__ import annotations

import os
import sys

import numpy as np
import soundfile as sf

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from piano import RATE  # noqa: E402
from cues import m, chordm, piano, reverse_swell, place, envelope, stereo, riser  # noqa: E402

BEAT = 0.5           # 120 bpm: two beats a second, a bar every two seconds
BAR = 4 * BEAT
T = -3               # F major (round 1) -> D major


def tr(names: str) -> str:
    """Transpose a space-separated chord from the round-1 key (F) to D, keeping note names valid for m()."""
    names_out = []
    for x in names.split():
        v = m(x) + T
        names_out.append(v)
    return names_out


def build() -> np.ndarray:
    total = 90.0
    notes: list[tuple[float, int, float, float]] = []
    pedal: list[tuple[float, bool]] = []
    r = np.random.default_rng(2027)
    jit = lambda: float(r.normal(0, 0.004))

    def pedal_change(t):
        pedal.append((t + 0.004, False)); pedal.append((t + 0.06, True))

    # ── Prelude: T-90..T-60 (bars 0-14), broken chords in eighths, the hymn progression of the carol.
    prog = [('D2', 'A2 D3 F#3 A3'), ('C#2', 'A2 E3 A3 C#4'), ('B1', 'F#2 D3 F#3 B3'), ('A1', 'F#2 C#3 F#3 A3'),
            ('G1', 'D2 B2 D3 G3'), ('F#1', 'D2 A2 D3 F#3'), ('E1', 'B1 G2 B2 E3'), ('A1', 'E2 C#3 E3 A3'),
            ('D2', 'A2 D3 F#3 A3'), ('C#2', 'A2 E3 A3 C#4'), ('B1', 'F#2 D3 F#3 B3'), ('G1', 'D2 B2 D3 G3'),
            ('E1', 'B1 G2 D3 E3'), ('A1', 'E2 A2 D3 E3'), ('A1', 'E2 A2 C#3 G3')]
    for k, (bass, arp) in enumerate(prog):
        t0 = k * BAR
        pedal_change(t0)
        lv = 30 + k * 0.9
        notes.append((t0 + jit(), m(bass), lv + 8, BAR))
        notes.append((t0 + jit(), m(bass) + 12, lv + 2, BAR))
        up = chordm(arp)
        seq = up + up[-2:0:-1]                      # up and back: 8 eighths
        for e in range(8):
            x = seq[e % len(seq)] + 12
            notes.append((t0 + e * BEAT / 2 + jit(), x, lv - 2 + (5 if e == 0 else 0) + (2 if e == 4 else 0), BEAT * .9))
    # A distant bell-like D6 on the prelude's strong bars, and the carol's first four notes, high and quiet, at bar 8.
    for k in (0, 4, 8, 12):
        notes.append((k * BAR + jit(), m('D6'), 34, 3.0))
    for b, x, d in [(0, 'D6', 2), (2, 'C#6', 1.5), (3.5, 'B5', .5), (4, 'A5', 4)]:
        notes.append((8 * BAR + b * BEAT + jit(), m(x), 40, d * BEAT))

    # ── The final minute, from round 1, moved to D. bar(k) here counts from T-60.
    off = 30.0
    bar = lambda k: off + k * BAR
    a_harm = ['F2 C3', 'D2 A2', 'Bb1 F2', 'C2 G2', 'F2 C3', 'D2 A2', 'Bb1 F2', 'C2 G2', 'Bb1 F2', 'C2 G2']
    a_pulse = ['A3 C4 F4', 'A3 C4 F4', 'A3 D4 F4', 'A3 D4 F4', 'Bb3 D4 F4', 'A3 D4 F4', 'G3 C4 E4', 'Bb3 C4 E4', 'Bb3 D4 F4', 'Bb3 C4 E4']
    for k in range(10):
        pedal_change(bar(k))
        lv = 36 + k * 1.6
        for x in tr(a_harm[k]):
            notes.append((bar(k) + jit(), x, lv + 4, BAR))
        for beat in range(4):
            for i, x in enumerate(tr(a_pulse[k])):
                notes.append((bar(k) + beat * BEAT + i * 0.008 + jit(), x, lv - 8 + (3 if beat == 0 else 0), BEAT * .9))
    # The carol's line, stated and left unfinished: "Joy to the world, the Lord is ..." (midnight completes it).
    joy = [(0, 'D5', 2), (2, 'C#5', 1.5), (3.5, 'B4', .5), (4, 'A4', 3), (7, 'G4', 1), (8, 'F#4', 2), (10, 'E4', 2)]
    for (b, x, d) in joy:
        notes.append((bar(4) + b * BEAT + jit(), m(x) + 12, 50, d * BEAT))
        notes.append((bar(4) + b * BEAT + jit(), m(x), 40, d * BEAT))
    # B: T-40..T-20
    b_bass = ['Bb1', 'C2', 'D2', 'Bb1', 'G1', 'C2', 'A1', 'D2', 'Bb1', 'C2']
    b_chord = ['Bb3 D4 F4', 'C4 E4 G4', 'A3 D4 F4', 'Bb3 D4 F4', 'Bb3 D4 G4', 'Bb3 E4 G4', 'A3 C4 E4', 'A3 D4 F4', 'Bb3 D4 F4', 'Bb3 E4 G4']
    for i in range(10):
        k = 10 + i
        pedal_change(bar(k))
        lv = 52 + i * 2.6
        lo = m(b_bass[i]) + T
        for beat in (0, 2):
            notes.append((bar(k) + beat * BEAT + jit(), lo, lv + 6, 2 * BEAT))
            notes.append((bar(k) + beat * BEAT + jit(), lo + 12, lv, 2 * BEAT))
        for e in range(8):
            for x in tr(b_chord[i]):
                notes.append((bar(k) + e * BEAT / 2 + jit(), x + (12 if i >= 5 else 0), lv - 8 + (4 if e % 2 == 0 else 0), BEAT / 2 * .85))
    # The opening phrase again, in octaves over B's first half: "Joy to the world".
    for (b, x, d) in joy[:4]:
        for o in (12, 24):
            notes.append((bar(12) + b * BEAT + jit(), m(x) + o, 66, d * BEAT))
    # C: T-20..T-10
    c_bass = ['Bb1', 'Bb1', 'A1', 'D2', 'G1']
    c_chord = ['Bb4 D5 F5', 'C5 E5 G5', 'C5 E5 A5', 'D5 F5 A5', 'D5 F5 Bb5']
    for i in range(5):
        k = 20 + i
        pedal_change(bar(k))
        lv = 78 + i * 3
        lo = m(c_bass[i]) + T
        for e in range(8):
            notes.append((bar(k) + e * BEAT / 2 + jit(), lo + (12 if e % 2 else 0), lv - (0 if e % 2 == 0 else 8), BEAT / 2 * .9))
            for x in tr(c_chord[i]):
                notes.append((bar(k) + e * BEAT / 2 + jit(), x, lv - 10 + (6 if e % 4 == 0 else 0), BEAT / 2 * .8))
    # D: T-10..T-0, the dominant held (A7) with a low A tremolo growing.
    pedal_change(bar(25))
    for x in chordm('A2 E3 G3 C#4 E4'):
        notes.append((bar(25) + jit(), x, 70, 10.0))
    t = bar(25)
    i = 0
    while t < total - 0.12:
        lv = 46 + 46 * ((t - bar(25)) / 10.0) ** 1.4
        notes.append((t, m('A0') if i % 2 == 0 else m('A1'), lv, 0.12))
        t += 0.125; i += 1
    pedal.append((total - 0.05, False))
    out = piano(notes, pedal, length=total + 1.5, wet=0.3)[: int(total * RATE)]
    # Levels: the prelude enters under the playlist's fade, the build grows, and at T-10 steps back for the numbers.
    return out * envelope(len(out), [0, 4, 30, 40, 60, 78, 79.9, 80.15, 89.8],
                          [-11, -7.5, -6.5, -6.5, -6.5, -6, -6, -12.5, -12])[:, None]


TICK_SLOT = 2.0
TICK_PIANO = {10: ['A2', 'A3'], 9: ['C#3', 'C#4'], 8: ['E3', 'E4'], 7: ['G3', 'G4'], 6: ['A3', 'A4'],
              5: ['C#4', 'C#5'], 4: ['E4', 'E5'], 3: ['G4', 'G5', 'A1'], 2: ['A4', 'A5', 'A1', 'E2'],
              1: ['A1', 'A2', 'E3', 'G3', 'C#4', 'E4', 'G4', 'A4', 'C#5', 'E5']}


def ticks_piano() -> np.ndarray:
    """The piano part of the ten numbers, one 2-second slot each (10..1). Percussion is added in mix_v4.py."""
    out = np.zeros((int(10 * TICK_SLOT * RATE), 2))
    for i, sec in enumerate(range(10, 0, -1)):
        k = 10 - sec
        vel = 64 + k * 4.5
        notes = [(0.0, m(x), vel - (8 if m(x) < 48 else 0), 1.6) for x in TICK_PIANO[sec]]
        if sec == 1:
            # The pickup into midnight, in the orchestra's tempo (132.5 bpm): A, B, C# in eighths, so the melody's first
            # D ("Joy") is the orchestra's downbeat at midnight. The ear hears the new tempo before it arrives.
            e = 60 / 132.5 / 2
            for j, (lo, hi) in enumerate([('A4', 'A5'), ('B4', 'B5'), ('C#5', 'C#6')]):
                t = 1.0 - (3 - j) * e
                notes += [(t, m(lo), 70 + j * 6, e * 1.1), (t, m(hi), 76 + j * 6, e * 1.1)]
        hit = piano(notes, [(0.0, True), (1.75, False)], length=TICK_SLOT + 1, wet=0.28)[: int(TICK_SLOT * RATE)]
        fade = int(0.12 * RATE)
        hit[-fade:] *= np.linspace(1, 0, fade)[:, None]
        place(out, hit * 10 ** ((-12 + k * 0.6) / 20) / max(1e-9, np.abs(hit).max()), i * TICK_SLOT)
        if sec in (4, 3, 2):
            sw = reverse_swell([m(x) for x in TICK_PIANO[sec - 1]], length=0.75, level=0.3 + 0.07 * (4 - sec))
            place(out, sw, i * TICK_SLOT + 1.0 - len(sw) / RATE)
    return out


if __name__ == '__main__':
    out_dir = sys.argv[1]
    os.makedirs(out_dir, exist_ok=True)
    sf.write(os.path.join(out_dir, 'build.wav'), build().astype('float32'), RATE, subtype='FLOAT')
    sf.write(os.path.join(out_dir, 'ticks-piano.wav'), ticks_piano().astype('float32'), RATE, subtype='FLOAT')
    print('ok')
