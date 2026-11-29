"""
Write docs/countdown-music/manifest.json: the rights and delivery record for every Countdown recording.

  python3 scripts/countdown-music/manifest.py [--music DIR] [--cues DIR]

Reads the arrangements (pieces.py), each tune's source note (tunes/*.abc), the render reports and the delivered files.
"""
from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
from pieces import pieces  # noqa: E402

ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
OPEN_HYMNAL = 'https://openhymnal.org/'
OPEN_HYMNAL_FILE = 'https://openhymnal.org/OpenHymnal2026.11-abc.zip'
OPEN_HYMNAL_COPYING = 'https://openhymnal.org/copying.html'
SALAMANDER = 'https://archive.org/details/SalamanderGrandPianoV3'
SALAMANDER_ALT = 'https://github.com/sfzinstruments/SalamanderGrandPiano'
CC_BY_3 = 'https://creativecommons.org/licenses/by/3.0/'
PIANO = 'Salamander Grand Piano V3 (Yamaha C5, sampled by Alexander Holm), played by the Mystery Hub offline renderer'
ATTRIBUTION = 'Piano: Salamander Grand Piano V3 by Alexander Holm, licensed CC BY 3.0. Arranged and recorded for Mystery Hub.'

TUNE_FILE = {'angels-we-have-heard': 'angels', 'hark-the-herald': 'hark'}
ORDER = ['silent-night', 'first-noel', 'away-in-a-manger', 'what-child', 'bleak-midwinter', 'o-come-all-ye-faithful',
         'angels-we-have-heard', 'hark-the-herald', 'joy-to-the-world', 'auld-lang-syne', 'ode-to-joy']
TITLES = {'silent-night': 'Silent Night', 'first-noel': 'The First Noel', 'away-in-a-manger': 'Away in a Manger',
          'what-child': 'What Child Is This?', 'bleak-midwinter': 'In the Bleak Midwinter',
          'o-come-all-ye-faithful': 'O Come, All Ye Faithful', 'angels-we-have-heard': 'Angels We Have Heard on High',
          'hark-the-herald': 'Hark! The Herald Angels Sing', 'joy-to-the-world': 'Joy to the World',
          'auld-lang-syne': 'Auld Lang Syne', 'ode-to-joy': 'Ode to Joy'}
COMPOSER = {'silent-night': 'Franz Xaver Gruber (1787-1863)', 'first-noel': 'Traditional English carol',
            'away-in-a-manger': 'James R. Murray (1841-1905)', 'what-child': 'Greensleeves, English traditional (16th century)',
            'bleak-midwinter': 'Gustav Holst (1874-1934)', 'o-come-all-ye-faithful': 'John Francis Wade (1711-1786)',
            'angels-we-have-heard': 'Traditional French carol (Gloria)',
            'hark-the-herald': 'Felix Mendelssohn (1809-1847), adapted by William H. Cummings (1831-1915)',
            'joy-to-the-world': 'After G. F. Handel, arranged by Lowell Mason (1792-1872)',
            'auld-lang-syne': 'Traditional Scottish melody', 'ode-to-joy': 'Ludwig van Beethoven (1770-1827), adapted by Edward Hodges (1796-1867)'}


def duration(path: str) -> float:
    out = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', path],
                         capture_output=True, text=True, check=True).stdout
    return round(float(out.strip()), 2)


FOLDER = 'mysteryhub/countdown-audio/v2'
HOST = 'https://res.cloudinary.com/da6oeat7m/video/upload'


def files(directory: str, name: str, opus_kbps: int = 96) -> dict:
    """Each format has its own Cloudinary public ID (folder per format), so one upload can never overwrite the other."""
    out = {}
    for fmt, codec in (('webm', f'Opus in WebM, {opus_kbps} kbps target, 48 kHz stereo'), ('mp3', 'MP3 VBR (LAME V2), 44.1 kHz stereo')):
        path = os.path.join(directory, f'{name}.{fmt}')
        out[fmt] = {'publicId': f'{FOLDER}/{fmt}/{name}', 'url': f'{HOST}/{FOLDER}/{fmt}/{name}.{fmt}', 'codec': codec,
                    'bytes': os.path.getsize(path), 'seconds': duration(path), 'sha256': sha256(path)}
    return out


def sha256(path: str) -> str:
    import hashlib
    with open(path, 'rb') as f:
        return hashlib.sha256(f.read()).hexdigest()


def reports(path: str) -> dict:
    found = {}
    if os.path.exists(path):
        for line in open(path):
            line = line.strip()
            if line:
                r = json.loads(line)
                found[r['name']] = r
    return found


def source_note(name: str) -> str:
    with open(os.path.join(HERE, 'tunes', f"{TUNE_FILE.get(name, name)}.abc")) as f:
        for line in f:
            if line.startswith('C:'):
                return line[2:].strip()
    return ''


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--music', default='/home/claude/work/music')
    ap.add_argument('--cues', default='/home/claude/work/cues')
    a = ap.parse_args()
    arrangements = pieces()
    rep = reports(os.path.join(a.music, 'report.json'))
    tracks = []
    for name in ORDER:
        piece = arrangements[name]
        own_harmony = any(p.chords for p in [piece.intro, *piece.passes] if p)
        uses_setting_voices = any(p.melody in ('satb', 'alto') for p in [piece.intro, *piece.passes] if p)
        note = source_note(name)
        r = rep.get(name, {})
        if name == 'auld-lang-syne':
            harmony = 'Written for Mystery Hub (the melody is traditional; no published harmony is used).'
            source = 'Melody transcribed from the traditional tune as published with Robert Burns\'s words (1799).'
        elif own_harmony:
            harmony = ('Written for Mystery Hub. The hymnal harmony (Edward S. Barnes, 1887-1958) is not used: it is still '
                       'protected where copyright lasts for the author\'s life plus 70 years, Ghana included, until the end of 2028.')
            source = f'Melody only, from the Open Hymnal Project ABC edition 2026.11 ({note})'
        else:
            harmony = 'From the public-domain hymnal setting' + (' (its inner voices are heard in one verse)' if uses_setting_voices else ' (as chords, re-voiced for piano)') + '.'
            source = f'Open Hymnal Project ABC edition 2026.11 ({note})'
        tracks.append({
            'id': name,
            'title': TITLES[name],
            'composer': COMPOSER[name],
            'source': source,
            'sourceUrl': OPEN_HYMNAL_FILE if name != 'auld-lang-syne' else None,
            'harmony': harmony,
            'arrangement': 'Original solo-piano arrangement written for Mystery Hub (intro, verse textures, voicings, dynamics, pedalling, ending): scripts/countdown-music/pieces.py and arrange.py.',
            'performer': PIANO,
            'instrumentSource': SALAMANDER,
            'instrumentSourceMirror': SALAMANDER_ALT,
            'vocals': False,
            'licence': {
                'melodyAndSetting': 'Public domain (composition and setting published before 1929; every author named died more than 70 years ago, except the harmony noted above, which is not used).',
                'pianoSamples': 'CC BY 3.0 (attribution required; commercial use allowed)',
                'pianoSamplesLicenceUrl': CC_BY_3,
                'recording': 'Produced for Mystery Hub from the above; no third-party recording is used.',
                'openHymnalTerms': OPEN_HYMNAL_COPYING,
            },
            'attribution': ATTRIBUTION,
            'permittedUse': 'Streaming on mysterybundlehub.com (and any Mystery Hub surface) without a fee, worldwide, with the attribution shown in the player credits.',
            'modifications': 'Arranged for solo piano, transposed and re-voiced by verse, performed from samples, room reverb added, mastered to -16 LUFS integrated with a true-peak ceiling, encoded to Opus and MP3.',
            'loudness': {'integratedLufs': r.get('lufs'), 'truePeakDb': r.get('true_peak_db')},
            'files': files(a.music, name),
        })
    cues = []
    timeline_path = os.path.join(a.cues, 'midnight-timeline.json')
    timeline = json.load(open(timeline_path)) if os.path.exists(timeline_path) else {}
    mix = timeline.get('mix', {})
    synthesised = ('Original sound design, synthesised in scripts/countdown-music/fireworks.py from a physical model (shock '
                   'waves, booms, crackling stars, whistles, comets, an outdoor space). No recordings or samples are used, so '
                   'there are no recording rights to clear and no attribution is owed for it.')
    for name, what, performer, kbps in (
            ('final-minute', 'The final minute: a piano build from T-60 to midnight.', PIANO + '; soft impacts and a riser synthesised in cues.py.', 96),
            ('ticks', 'The final ten seconds: ten cues in 2-second slots, one per visible second.', PIANO + '; impacts synthesised in cues.py.', 96),
            ('midnight-fx', 'The celebration\'s effects (about 1 min 50 s): the impact (a full-keyboard piano chord and a deep salute) '
             'and the fireworks show, 79 fireworks of nine kinds in five movements.', PIANO + ' (the impact chord). Fireworks: ' + synthesised, 128),
            ('midnight-music', 'The celebration\'s music: Auld Lang Syne twice through (festive octaves over a marching bass, then '
             'warm thirds in G), a broadening last phrase and the final chord ringing out.', PIANO, 96)):
        entry = {
            'id': name, 'description': what,
            'composer': 'Original for Mystery Hub (scripts/countdown-music/cues.py); Auld Lang Syne is a traditional melody.',
            'performer': performer,
            'licence': {'composition': 'Original work for Mystery Hub; traditional melody in the public domain.', 'pianoSamples': 'CC BY 3.0', 'pianoSamplesLicenceUrl': CC_BY_3},
            'attribution': ATTRIBUTION,
            'permittedUse': 'As for the playlist.',
            'files': files(a.cues, name, kbps),
        }
        if name.startswith('midnight-'):
            entry['mastering'] = ('Levels set by loudness, with no compression: the music at -19 LUFS, the fireworks loud moments '
                                  f'{mix.get("fx_momentary_p90_lufs", "about -15.5")} LUFS momentary; only the sharpest cracks are held '
                                  f'under -2.5 dBFS by a 1.5 ms look-ahead limiter that lets go within 40 ms (at most '
                                  f'{mix.get("crack_limiter_max_db", "5")} dB, {mix.get("crack_limiter_seconds_over_1db", "1.5")} s in all); the two '
                                  f'stems share one -1 dBTP safety limiter (at most {abs(mix.get("limiter_max_db", 2))} dB, '
                                  f'{mix.get("limiter_seconds_over_half_db", "0.5")} s over 0.5 dB).')
        cues.append(entry)
    manifest = {
        'schema': 1,
        'release': 'Mystery Countdown 3.7 final',
        'generatedBy': 'scripts/countdown-music/manifest.py',
        'servedFrom': f'{HOST}/{FOLDER}/ (Cloudinary, the founder\'s choice of 29 November 2026; uploaded only after creative approval)',
        'summary': {'tracks': len(tracks), 'vocals': False, 'thirdPartyRecordings': 0, 'licencesPurchased': 0},
        'tracks': tracks,
        'cues': cues,
    }
    out = os.path.join(ROOT, 'docs', 'countdown-music', 'manifest.json')
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w') as f:
        json.dump(manifest, f, indent=2, ensure_ascii=False)
        f.write('\n')
    print(out, len(tracks), 'tracks', len(cues), 'cues')


if __name__ == '__main__':
    main()
