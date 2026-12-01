"""
Mystery Countdown 3.7: the midnight footage reel, one continuous video per screen shape.

Real filmed fireworks (Mixkit free licence, docs/countdown-concept/assets-v5.json) are trimmed, graded to the page
(true black sky so the page's own sky shows through a screen blend, warmed toward the page's gold) and joined by light
cross-dissolves into ONE video of the whole celebration. The page plays that single video in step with the server clock,
so nothing is seeked during the show and no separate clips compete for the decoder.

  python3 build_reel.py SRC_DIR OUT_DIR
Writes reel-wide.webm/.mp4 (1280x720) and reel-tall.webm/.mp4 (540x960, a moving crop that follows the action),
plus reel.json (segments, and where each portrait crop sits).
"""
from __future__ import annotations

import json
import os
import subprocess
import sys

import numpy as np

SRC, OUT = sys.argv[1], sys.argv[2]
FPS, LENGTH = 30, 105.0
# source, in, out (s), start on the timeline (s after midnight), fade in, fade out, grade
SEGMENTS = [
    ('v4064', 0.85, 9.85, 0.0, 0.1, 1.4, 'eq=saturation=0.95'),                                     # midnight: the barrage opens on a great gold burst (0.12 s)
    ('v4151', 0.0, 17.9, 8.0, 1.0, 1.2, 'eq=contrast=1.15:saturation=1.0'),                         # gold chrysanthemums
    ('v48290', 0.5, 36.5, 24.9, 1.2, 1.4, 'eq=saturation=0.95'),                                    # comets and gold willows
    ('v4244', 0.0, 14.5, 59.9, 1.2, 1.2, 'eq=saturation=0.9'),                                      # the city's show
    ('v28375', 0.0, 31.6, 73.4, 1.2, 3.0, 'eq=saturation=0.85,colorbalance=rm=0.04:bm=-0.05'),      # the finale
]
BLACK = 'colorlevels=rimin=0.07:gimin=0.07:bimin=0.07'   # the night sky of the footage becomes true black


def probe(path):
    o = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'stream=width,height',
                        '-of', 'csv=p=0', path], capture_output=True, text=True).stdout.strip().split(',')
    return int(o[0]), int(o[1])


def centroids(path, t0, t1, step=0.5):
    """Brightness-weighted horizontal centre of the action, every half second (for the portrait crop)."""
    w, h = 96, 54
    raw = subprocess.run(['ffmpeg', '-v', 'error', '-ss', str(t0), '-t', str(t1 - t0), '-i', path, '-vf',
                          f'fps={1 / step},scale={w}:{h},format=gray', '-f', 'rawvideo', '-'], capture_output=True).stdout
    fr = np.frombuffer(raw, np.uint8).reshape(-1, h, w).astype(float)
    fr = np.maximum(0, fr - 30) ** 2
    xs = np.arange(w) / (w - 1)
    c = [(f.sum(0) * xs).sum() / max(1, f.sum()) for f in fr]
    c = np.convolve(np.pad(c, 3, mode='edge'), np.ones(7) / 7, 'valid')    # smooth: a slow camera move, never a jump
    return [float(x) for x in c]


def build(shape):
    W, H = (1280, 720) if shape == 'wide' else (540, 960)
    inputs, filters, meta = [], [], []
    for k, (name, a, b, start, fin, fout, grade) in enumerate(SEGMENTS):
        path = os.path.join(SRC, f'{name}.mp4')
        sw, sh = probe(path)
        inputs += ['-ss', str(a), '-t', str(b - a), '-i', path]
        dur = b - a
        if shape == 'wide':
            geo = f'scale={W}:{H}:flags=lanczos'
            info = {}
        else:
            cw = int(sh * 9 / 16) // 2 * 2
            cs = centroids(path, a, b)
            # x(t) of the crop's left edge, as a piecewise-linear expression over the segment (0.5 s steps)
            lefts = [min(max(0, c * sw - cw / 2), sw - cw) for c in cs]
            expr = str(int(lefts[-1]))
            for i in range(len(lefts) - 2, -1, -1):
                t0, l0, l1 = i * 0.5, lefts[i], lefts[i + 1]
                expr = f"if(lt(t,{t0 + 0.5:.2f}),{l0:.1f}+({l1 - l0:.1f})*(t-{t0:.2f})/0.5,{expr})"
            geo = f"crop={cw}:{sh}:'{expr}':0,scale={W}:{H}:flags=lanczos"
            info = {'crop_width': cw, 'centres': [round(c, 3) for c in cs]}
        filters.append(f'[{k}:v]setpts=PTS-STARTPTS,fps={FPS},{geo},{BLACK},{grade},format=gbrp,'
                       f'fade=t=in:st=0:d={fin},fade=t=out:st={dur - fout:.3f}:d={fout},'
                       f'tpad=start_duration={start}:start_mode=add:color=black,'
                       f'tpad=stop_duration={LENGTH}:stop_mode=add:color=black,trim=0:{LENGTH},setpts=PTS-STARTPTS[s{k}]')
        meta.append({'source': name, 'in': a, 'out': b, 'at': start, 'fade_in': fin, 'fade_out': fout, **info})
    # Overlapping segments are joined with "lighten": during a dissolve each keeps its own sparks, nothing goes grey.
    chain = '[s0]'
    for k in range(1, len(SEGMENTS)):
        out = f'[m{k}]' if k < len(SEGMENTS) - 1 else '[v]'
        filters.append(f'{chain}[s{k}]blend=all_mode=lighten{out}')  # in RGB: lighten on YUV planes would tint the joins
        chain = out
    graph = ';'.join(filters)
    master = os.path.join(OUT, f'reel-{shape}-master.mkv')
    subprocess.run(['ffmpeg', '-v', 'error', '-y', *inputs, '-filter_complex', graph, '-map', '[v]', '-an', '-pix_fmt', 'yuv420p',
                    '-c:v', 'ffv1', '-level', '3', master], check=True)
    rate = '1100k' if shape == 'wide' else '800k'
    webm = os.path.join(OUT, f'reel-{shape}.webm')
    mp4 = os.path.join(OUT, f'reel-{shape}.mp4')
    vp9 = ['-c:v', 'libvpx-vp9', '-b:v', rate, '-maxrate', str(int(int(rate[:-1]) * 1.6)) + 'k', '-bufsize', '3000k',
           '-row-mt', '1', '-cpu-used', '2', '-g', '60', '-pix_fmt', 'yuv420p', '-an']
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, *vp9, '-pass', '1', '-f', 'null', '-passlogfile',
                    os.path.join(OUT, f'p-{shape}'), '/dev/null'], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, *vp9, '-pass', '2', '-passlogfile',
                    os.path.join(OUT, f'p-{shape}'), webm], check=True)
    subprocess.run(['ffmpeg', '-v', 'error', '-y', '-i', master, '-c:v', 'libx264', '-preset', 'slow', '-b:v', rate,
                    '-maxrate', str(int(int(rate[:-1]) * 1.6)) + 'k', '-bufsize', '3000k', '-profile:v', 'high',
                    '-pix_fmt', 'yuv420p', '-g', '60', '-movflags', '+faststart', '-an', mp4], check=True)
    return meta


if __name__ == '__main__':
    os.makedirs(OUT, exist_ok=True)
    shapes = sys.argv[3:] or ['wide', 'tall']
    meta = {s: build(s) for s in shapes}
    sizes = {f: os.path.getsize(os.path.join(OUT, f)) for f in sorted(os.listdir(OUT)) if f.endswith(('.webm', '.mp4'))}
    json.dump({'fps': FPS, 'length': LENGTH, 'segments': meta, 'bytes': sizes}, open(os.path.join(OUT, 'reel.json'), 'w'), indent=1)
    print(json.dumps(sizes))
