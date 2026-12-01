"""
Writes the countdown's own sounds (the final countdown, the ten numbers and the celebration's two stems) and the footage
reels into docs/countdown-music/manifest.json, from the delivered files: sizes, durations, hashes, the planned Cloudinary
public IDs, and every third-party recording each one contains with its licence.

  python3 manifest_v5.py CUES_DIR REEL_DIR
"""
import hashlib
import json
import os
import subprocess
import sys

CUES_DIR, REEL_DIR = sys.argv[1:3]
PATH = 'docs/countdown-music/manifest.json'
HOST = 'https://res.cloudinary.com/da6oeat7m/video/upload/'
AUDIO = 'mysteryhub/countdown-audio/v2/'
FOOTAGE = 'mystery-countdown/footage/'
m = json.load(open(PATH))


def info(path):
    d = json.loads(subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'json', path],
                                  capture_output=True, text=True, check=True).stdout)['format']
    return {'bytes': os.path.getsize(path), 'seconds': round(float(d['duration']), 2),
            'sha256': hashlib.sha256(open(path, 'rb').read()).hexdigest()}


def files(name):
    out = {}
    for ext, codec in (('webm', 'Opus in WebM, 48 kHz stereo'), ('mp3', 'MP3 VBR (LAME V2), 48 kHz stereo')):
        out[ext] = {'publicId': f'{AUDIO}{ext}/{name}', 'url': f'{HOST}{AUDIO}{ext}/{name}.{ext}', 'codec': codec,
                    **info(os.path.join(CUES_DIR, f'{name}.{ext}'))}
    return out


PIANO = {'pianoSamples': 'CC BY 3.0', 'pianoSamplesLicenceUrl': 'https://creativecommons.org/licenses/by/3.0/'}
CC0 = 'Creative Commons 0 (public domain dedication), checked on each sound page'
PIXABAY = 'Pixabay Content License (free, no attribution required; checked on the track page, not flagged as AI-generated)'
FS = lambda i, who: {'source': f'https://freesound.org/s/{i}/', 'author': who, 'licence': CC0}
TIMPANI = [FS(373926, 'sgossner'), FS(373931, 'sgossner'), FS(373935, 'sgossner'), FS(373429, 'sgossner'), FS(375557, 'sgossner')]
m['cues'] = [
    {'id': 'final-countdown', 'description': 'The final countdown: the round-1 piano build in D major from T-90 to midnight (prelude, the final minute, the held dominant).',
     'composer': 'Original for Mystery Hub (scripts/countdown-music/buildup.py); quotes the public-domain Joy to the World melody.',
     'performer': 'Salamander Grand Piano V3, played by the Mystery Hub offline renderer. No synthesis.',
     'licence': {'composition': 'Original work; public-domain melody.', **PIANO}, 'recordings': [],
     'attribution': 'Piano: Salamander Grand Piano V3 by Alexander Holm, licensed CC BY 3.0.', 'permittedUse': 'As for the playlist.',
     'files': files('final-countdown')},
    {'id': 'ten-numbers', 'description': 'The ten numbers: each climbs the A7 chord on the piano over a real timpani note; a pickup in the orchestra\'s tempo and a reversed crash lead into midnight.',
     'composer': 'Original for Mystery Hub (buildup.py, mix_v5.py).', 'performer': 'Salamander piano; VSCO 2 timpani and cymbal recordings (retuned by resampling).',
     'licence': {'composition': 'Original work.', **PIANO}, 'recordings': TIMPANI,
     'attribution': 'Piano: Salamander Grand Piano V3 by Alexander Holm (CC BY 3.0). Timpani and cymbal: sgossner (CC0).', 'permittedUse': 'As for the playlist.',
     'files': files('ten-numbers')},
    {'id': 'celebration-music', 'description': 'Midnight: Joy to the World from its full-orchestra second statement, then Christmas Choir; 109 s (the welcome playlist begins at 105 s as it fades).',
     'composer': 'Joy to the World (Handel/Mason, public domain) and Christmas Choir, arranged and recorded by Music_For_Videos.',
     'performer': 'Music_For_Videos (Pixabay).',
     'licence': {'recording': PIXABAY},
     'recordings': [{'source': 'https://pixabay.com/music/modern-classical-joy-to-the-world-128868/', 'author': 'Music_For_Videos', 'licence': PIXABAY},
                    {'source': 'https://pixabay.com/music/christmas-christmas-choir-124636/', 'author': 'Music_For_Videos', 'licence': PIXABAY}],
     'attribution': 'Joy to the World and Christmas Choir by Music_For_Videos (Pixabay).', 'permittedUse': 'Pixabay Content License: use in a website, modified, without attribution.',
     'files': files('celebration-music')},
    {'id': 'celebration-fireworks', 'description': 'Midnight\'s strike and the fireworks: real recorded shells placed on the bursts of the footage reel, whistles, crackle, a real display as the bed, crowds; 109 s.',
     'composer': 'Sound design for Mystery Hub (scripts/countdown-music/mix_v5.py) from field recordings. Nothing synthesised.',
     'performer': 'Field recordings (below).',
     'licence': {'recordings': CC0},
     'recordings': [FS(126663, 'alienistcog'), FS(106219, 'ericstrausser'), FS(212673, 'monotraum'), FS(607210, 'leekenn'),
                    FS(769030, 'greysound'), FS(367478, 'timsc'), FS(721166, 'dr19'), FS(404999, 'kyles'), FS(569846, 'danlucaz'),
                    FS(347351, 'Kinoton'), FS(456316, 'cupido-1'), FS(140723, 'j1987'), FS(140726, 'j1987'), FS(372088, 'felix.blume'),
                    FS(870494, 'CHallSmith')] + TIMPANI,
     'mastering': 'Static balance, no compression and no ducking; a 1.5 ms look-ahead limiter touches only the sharpest cracks (see the mix report).',
     'attribution': 'Field recordings released CC0 on Freesound (credited in the player).', 'permittedUse': 'CC0: any use.',
     'files': files('celebration-fireworks')},
]
reel = json.load(open(os.path.join(REEL_DIR, 'reel.json')))
MIX = {'v4064': 4064, 'v4151': 4151, 'v48290': 48290, 'v4244': 4244, 'v28375': 28375}
m['footage'] = {
    'description': 'One continuous reel of filmed fireworks per screen shape (scripts/countdown-concept/build_reel.py), 105 s, no audio.',
    'licence': 'Mixkit Stock Video Free License (free for commercial and personal use, no attribution required), checked on each clip page',
    'clips': [{'source': f'https://mixkit.co/free-stock-video/ (clip {MIX[s["source"]]})', 'in': s['in'], 'out': s['out'], 'at': s['at']} for s in reel['segments']['wide']],
    'files': {f'reel-{shape}.{ext}': {'publicId': f'{FOOTAGE}reel-{shape}', 'url': f'{HOST}{FOOTAGE}reel-{shape}.{ext}', **info(os.path.join(REEL_DIR, f'reel-{shape}.{ext}'))}
              for shape in ('wide', 'tall') for ext in ('webm', 'mp4')},
}
m['summary']['thirdPartyRecordings'] = len({r['source'] for c in m['cues'] for r in c['recordings']})
m['summary']['licencesPurchased'] = 0
m['summary']['vocals'] = False
m['summary']['externalPlayers'] = ('Christmas classics (src/countdown/carols.ts): official uploads played in YouTube\'s own visible '
                                   'embedded player; nothing is downloaded, re-hosted or listed here.')
m['generatedBy'] = 'scripts/countdown-music/manifest.py (tracks), scripts/countdown-music/manifest_v5.py (cues, footage)'
json.dump(m, open(PATH, 'w'), indent=2, ensure_ascii=False)
open(PATH, 'a').write('\n')
print('cues', [c['id'] for c in m['cues']], 'third-party recordings', m['summary']['thirdPartyRecordings'])
