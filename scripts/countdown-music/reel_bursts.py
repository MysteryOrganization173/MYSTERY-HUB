"""
Find the bursts in the footage reel, so the sound is placed on what is seen (not the other way round).

A burst is a sudden spread of new light: per frame, the light that appeared since the frame before (positive difference,
on a small grey image), summed. Peaks of that, well above the local level, are bursts; their horizontal centre gives the
pan, their height in the frame and spread give the size. Rising comets (thin bright trails before a burst) are found as
small, fast-moving bright spots in the 1.5 s before it, which places a whistle where the eye sees one.

  python3 reel_bursts.py REEL.mkv OUT.json [REEL.json]
"""
import json
import subprocess
import sys

import numpy as np

W, H, FPS = 128, 72, 30
raw = subprocess.run(['ffmpeg', '-v', 'error', '-i', sys.argv[1], '-vf', f'scale={W}:{H}:flags=area,format=gray',
                      '-f', 'rawvideo', '-'], capture_output=True).stdout
fr = np.frombuffer(raw, np.uint8).reshape(-1, H, W).astype(np.float32)
new = np.maximum(0, fr[1:] - fr[:-1] - 6)            # light that appeared (ignore sensor noise)
energy = new.sum((1, 2))
smooth = np.convolve(energy, [0.25, 0.5, 0.25], 'same')     # a burst opens over two or three frames
light = fr.sum((1, 2))
xs = np.arange(W) / (W - 1)
ys = np.arange(H) / (H - 1)
bursts = []
k = 3
for i in range(k, len(energy) - k):
    e = smooth[i]
    win = smooth[max(0, i - 9): i + 10]          # at most one burst in 0.3 s
    if e < win.max() or e < 1.8 * np.median(smooth[max(0, i - 45): i + 45]) + 2500:
        continue
    m = new[i]
    tot = m.sum()
    cx = float((m.sum(0) * xs).sum() / tot)
    cy = float((m.sum(1) * ys).sum() / tot)
    spread = float(np.sqrt(((m.sum(0) * (xs - cx) ** 2).sum()) / tot))
    bursts.append({'t': round((i + 1) / FPS, 3), 'x': round(cx, 3), 'y': round(cy, 3), 'energy': round(float(e)),
                   'spread': round(spread, 3)})
# Normalise the strength to 0..1 (log) for the mix: partly over the whole reel, partly within each filmed display
# (a camera far from a big chrysanthemum records less new light per frame than a close barrage, yet it looks as big).
segments = json.load(open(sys.argv[3]))['segments']['wide'] if len(sys.argv) > 3 else [{'at': 0}]
starts = sorted(s['at'] for s in segments)
if bursts:
    le = np.log([b['energy'] for b in bursts])
    lo, hi = np.percentile(le, 5), le.max()
    seg = np.array([sum(1 for a in starts if a <= b['t']) - 1 for b in bursts])
    for i, (b, v) in enumerate(zip(bursts, le)):
        mine = le[seg == seg[i]]
        slo, shi = (mine.min(), mine.max()) if len(mine) > 2 else (lo, hi)
        g = (v - lo) / (hi - lo)
        l = (v - slo) / max(1e-6, shi - slo)
        b['size'] = round(float(np.clip(0.4 * g + 0.6 * (0.2 + 0.8 * l), 0.05, 1.0)), 3)
json.dump({'fps': FPS, 'bursts': bursts, 'light': [round(float(v) / (W * H * 255), 4) for v in light[::3]]},
          open(sys.argv[2], 'w'), indent=0)
print(len(bursts), 'bursts')
for b in bursts:
    print(b)
