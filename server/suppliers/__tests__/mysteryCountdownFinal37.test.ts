import assert from 'node:assert/strict';
import { test } from 'node:test';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { COUNTDOWN_TARGET_MS } from '../../../src/greetings/countdown.js';
import {
  AUDIO_BASE, AUDIO_FOLDER, AUDIO_HOST, CUES, MUSIC_CREDITS, PLAYLISTS, TRACKS, audioPublicId, audioUrl, nextTrack, pickFormat, previousTrack, seasonFor, trackById,
  type Season,
} from '../../../src/countdown/music.js';
import {
  BUILD_AT, CELEBRATION_ACTIONS_AT, CELEBRATION_AUDIO_SECONDS, CELEBRATION_JOIN_UNTIL, CELEBRATION_REDUCED_SECONDS, CELEBRATION_SECONDS, CROSSFADE,
  CUES_FROM_SECONDS, LAST_TICK_FADE, MIDNIGHT_FROM_SECONDS, MIDNIGHT_MUSIC_FADE_SECONDS, NEW_YEAR_AT, PLAYLIST_FADE_AT, PLAYLIST_FADE_SECONDS,
  PREFETCH_BEFORE_END, SHOW, SHOW_END, SHOW_FINAL_CHORD, TICK_SLOT, buildOffset, celebrationElapsed, tickOffset,
} from '../../../src/countdown/audioPlan.js';
import { countdownState } from '../../../shared/mysteryExperiences.js';
import { createCountdownSound, readPrefs, soundSupported, DEFAULT_PREFS, PREFS_KEY, type Moment, type SoundDeps } from '../../../src/countdown/sound.js';
import { unlockInTap } from '../../../src/countdown/audioUnlock.js';
import { FIREWORKS_END, MAX_BLOOMS_PER_SECOND, MAX_CANVAS_PIXELS, canvasScale, density, placement, prepareShow, seeded } from '../../../src/countdown/Fireworks.js';
import { NOTE_TEXT, Player } from '../../../src/countdown/Player.js';
import { CountdownExperience } from '../../../src/countdown/CountdownPage.js';
import { countdownShareText } from '../../../src/countdown/share.js';
import { LOAD_GRACE_MS, MAX_NUDGE, REEL_OPACITY, REEL_SECONDS, SEEK_IF_OFF_BY, nudge, reelOpacity, reelShape, reelUrl } from '../../../src/countdown/Footage.js';
import { CAROLS, MIN_PLAYER } from '../../../src/countdown/carols.js';
import { countdownHead } from '../../../src/utils/socialMetadata.js';

/* Mystery Countdown 3.7 final: the piano soundtrack, the countdown's own sounds, the player and the celebration. */

const read = (file: string) => readFileSync(file, 'utf8');
const code = (source: string) => source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
const text = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&#x27;|&#39;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
const T = COUNTDOWN_TARGET_MS;
const SEC = 1000, MIN = 60 * SEC, HOUR = 60 * MIN, DAY = 24 * HOUR;
const at = (iso: string) => Date.parse(iso);

/* ───────────────────────── The catalogue and its rights ───────────────────────── */

test('music: solo-piano tracks with their rights recorded, and the manifest agrees with the player', () => {
  assert.equal(TRACKS.length, 11);
  assert.equal(new Set(TRACKS.map(t => t.id)).size, TRACKS.length);
  const manifest = JSON.parse(read('docs/countdown-music/manifest.json'));
  assert.equal(manifest.summary.vocals, false);
  // 3.7 final optimisation: the celebration uses real recordings (Freesound CC0, Pixabay); every one is listed.
  assert.ok(manifest.summary.thirdPartyRecordings >= 10);
  for (const cue of manifest.cues) for (const r of cue.recordings) assert.match(r.licence, /Creative Commons 0|Pixabay Content License/, `${cue.id}: ${r.source}`);
  assert.equal(manifest.summary.licencesPurchased, 0, 'nothing was bought');
  assert.deepEqual(manifest.tracks.map((t: { id: string }) => t.id), TRACKS.map(t => t.id));
  for (const track of TRACKS) {
    const entry = manifest.tracks.find((t: { id: string }) => t.id === track.id);
    for (const field of ['title', 'composer', 'performer', 'source', 'licence', 'attribution', 'permittedUse', 'modifications', 'files']) assert.ok(entry[field], `${track.id}: ${field}`);
    assert.equal(entry.vocals, false);
    assert.equal(entry.title, track.title);
    assert.equal(entry.files.webm.bytes, track.bytes.webm, `${track.id} webm size`);
    assert.equal(entry.files.mp3.bytes, track.bytes.mp3, `${track.id} mp3 size`);
    assert.ok(Math.abs(entry.files.webm.seconds - track.seconds) < 0.1, `${track.id} duration`);
    assert.ok(entry.loudness.integratedLufs <= -15.5 && entry.loudness.integratedLufs >= -16.5, `${track.id} loudness`);
    assert.ok(entry.loudness.truePeakDb <= -1, `${track.id} true peak`);
    assert.match(entry.licence.pianoSamples, /CC BY 3\.0/);
    assert.ok(track.bytes.webm < 3.5e6 && track.bytes.mp3 < 4.5e6, `${track.id}: one track is a few megabytes`);
  }
  for (const cue of Object.values(CUES)) {
    const entry = manifest.cues.find((c: { id: string }) => c.id === cue.id);
    assert.ok(entry, cue.id);
    assert.equal(entry.files.webm.bytes, cue.bytes.webm); assert.equal(entry.files.mp3.bytes, cue.bytes.mp3);
  }
  // Angels: the hymnal's harmony is still protected in Ghana (life + 70), so the arrangement brings its own.
  assert.match(manifest.tracks.find((t: { id: string }) => t.id === 'angels-we-have-heard').harmony, /not used/);
  assert.match(read('scripts/countdown-music/pieces.py'), /chords=ANGELS_CHORDS/);
  // The countdown's own sounds stay modest: the final hour fetches only the ten cues; the celebration (about 1 min 50 s,
  // two stems) is streamed from the final minute, a few megabytes.
  assert.ok(CUES.ticks.bytes.mp3 < 400_000 && CUES.ticks.bytes.webm < 400_000);
  assert.ok(CUES.midnightFx.bytes.webm + CUES.midnightMusic.bytes.webm < 4_500_000);
  assert.ok(CUES.midnightFx.bytes.mp3 + CUES.midnightMusic.bytes.mp3 < 6_500_000);
  // The fireworks are real recordings, released CC0; nothing synthesised, nothing bought. The footage is listed too.
  const fx = manifest.cues.find((c: { id: string }) => c.id === 'celebration-fireworks');
  assert.match(fx.composer, /Nothing synthesised/);
  assert.match(fx.mastering, /no compression and no ducking/i);
  assert.ok(fx.recordings.length >= 10);
  assert.match(manifest.footage.licence, /Mixkit/);
  for (const shape of ['wide', 'tall']) for (const ext of ['webm', 'mp4']) assert.ok(manifest.footage.files[`reel-${shape}.${ext}`].bytes < 15e6, `${shape} ${ext}`);
  assert.match(MUSIC_CREDITS.piano, /Salamander Grand Piano V3 by Alexander Holm, licensed CC BY 3\.0/);
});

test('music: recordings are versioned files on Cloudinary, one public ID per format, Opus where the browser plays it and MP3 otherwise', () => {
  assert.equal(AUDIO_HOST, 'https://res.cloudinary.com/da6oeat7m/video/upload/');
  assert.equal(AUDIO_FOLDER, 'mysteryhub/countdown-audio/v2/');
  assert.equal(AUDIO_BASE, AUDIO_HOST + AUDIO_FOLDER);
  assert.equal(audioUrl('silent-night', 'webm'), 'https://res.cloudinary.com/da6oeat7m/video/upload/mysteryhub/countdown-audio/v2/webm/silent-night.webm');
  assert.equal(audioUrl('ticks', 'mp3', 'https://cdn.example/x/'), 'https://cdn.example/x/mp3/ticks.mp3');
  // The two formats can never overwrite each other (Cloudinary's public ID leaves out the extension).
  assert.equal(audioPublicId('celebration-fireworks', 'webm'), 'mysteryhub/countdown-audio/v2/webm/celebration-fireworks');
  assert.notEqual(audioPublicId('celebration-fireworks', 'webm'), audioPublicId('celebration-fireworks', 'mp3'));
  // An original file, never a transformation (no credits for processing; the bytes the founder approved).
  assert.doesNotMatch(AUDIO_BASE, /\/(f_|q_|ac_|br_|so_|eo_)/);
  assert.equal(pickFormat(type => type.includes('opus') ? 'probably' : ''), 'webm');
  assert.equal(pickFormat(() => ''), 'mp3', 'Safari without Opus');
  assert.equal(pickFormat(() => { throw new Error('no'); }), 'mp3');
  // Nothing about the audio is bundled into the page's JavaScript.
  for (const file of readdirSync('src/countdown')) assert.doesNotMatch(read(`src/countdown/${file}`), /data:audio\/(mpeg|webm|ogg)|\.mp3['"]|\.webm['"]/, file);
});

test('seasons: Christmas, the turn, the eve, the final hour, New Year, then a short set, by the Ghana date', () => {
  const cases: [string | null, boolean, Season][] = [
    ['2026-12-01T09:00:00Z', false, 'christmas'], ['2026-12-26T23:59:59Z', false, 'christmas'],
    ['2026-12-27T00:00:00Z', false, 'turn'], ['2026-12-30T23:59:59Z', false, 'turn'],
    ['2026-12-31T00:00:00Z', false, 'eve'], ['2026-12-31T22:59:59Z', false, 'eve'],
    ['2026-12-31T23:30:00Z', true, 'hour'],
    ['2027-01-01T00:00:00Z', false, 'newyear'], ['2027-01-07T23:59:59Z', false, 'newyear'],
    ['2027-01-08T00:00:00Z', false, 'after'], [null, false, 'christmas'],
  ];
  for (const [iso, finalHour, season] of cases) assert.equal(seasonFor(iso === null ? null : at(iso), finalHour), season, `${iso}`);
  for (const [season, list] of Object.entries(PLAYLISTS)) {
    assert.equal(new Set(list).size, list.length, `${season}: no duplicates`);
    for (const id of list) assert.ok(trackById(id), `${season}: ${id}`);
  }
  for (const season of ['christmas', 'turn', 'eve', 'newyear'] as Season[]) assert.ok(PLAYLISTS[season].length >= 6 && PLAYLISTS[season].length <= 10, season);
  assert.ok(!PLAYLISTS.christmas.includes('auld-lang-syne') && !PLAYLISTS.christmas.includes('ode-to-joy'), 'Christmas stays Christmas');
  assert.equal(PLAYLISTS.eve[0], 'auld-lang-syne');
  assert.equal(PLAYLISTS.hour[0], 'auld-lang-syne');
  assert.equal(PLAYLISTS.newyear[0], 'ode-to-joy');
});

test('order: in order it continues and wraps; shuffled it never repeats the current track and avoids recent ones', () => {
  const list = PLAYLISTS.christmas;
  assert.equal(nextTrack(list, null, { shuffle: false, recent: [] }), list[0]);
  assert.equal(nextTrack(list, list[3], { shuffle: false, recent: [] }), list[4]);
  assert.equal(nextTrack(list, list[list.length - 1], { shuffle: false, recent: [] }), list[0]);
  assert.equal(nextTrack(list, list[0], { shuffle: false, recent: [], failed: new Set([list[1]]) }), list[2], 'a failed track is skipped');
  assert.equal(nextTrack(list, null, { shuffle: true, recent: [], failed: new Set(list) }), null);
  assert.equal(nextTrack(['a'], 'a', { shuffle: true, recent: ['a'] }), 'a', 'a single track may repeat');
  const random = seeded(5);
  let current: string | null = list[0];
  const history: string[] = [current];
  for (let i = 0; i < 500; i++) {
    const next = nextTrack(list, current, { shuffle: true, recent: history, random });
    assert.ok(next && next !== current, 'never the same track twice in a row');
    const recent = history.slice(-Math.floor(list.length / 2));
    assert.ok(!recent.includes(next), `${next} was played in the last ${recent.length}`);
    history.push(next); current = next;
  }
  assert.equal(new Set(history).size, list.length, 'every track comes round');
  assert.equal(previousTrack(list, 'first-noel', ['silent-night', 'first-noel']), 'silent-night');
  assert.equal(previousTrack(list, list[0], []), list[list.length - 1]);
});

/* ───────────────────────── The timeline (shared with the previews and the visuals) ───────────────────────── */

test('timeline: one set of numbers for the page, the previews and the fireworks', () => {
  assert.equal(tickOffset(10), 0); assert.equal(tickOffset(1), 18);
  assert.equal(buildOffset(BUILD_AT * 1000), 0);
  assert.equal(BUILD_AT, 90, 'the piano build starts at T-90 (founder, 1 December 2026)');
  assert.equal(buildOffset(45 * SEC), 45, 'a late arrival joins the build where it is');
  assert.equal(buildOffset(91 * SEC), null); assert.equal(buildOffset(0), null);
  assert.ok(PLAYLIST_FADE_AT - PLAYLIST_FADE_SECONDS >= BUILD_AT && PLAYLIST_FADE_AT > BUILD_AT, 'the playlist is paused before the build starts (founder: before T-90)');
  const previews = read('scripts/countdown-music/mix_v5.py');
  const num = (name: string) => Number(previews.match(new RegExp(`^${name} = \\(?(-?[\\d.]+)`, 'm'))![1]);
  assert.equal(num('BUILD_AT'), -BUILD_AT);
  assert.equal(num('PLAYLIST_FADE'), -PLAYLIST_FADE_AT);
  assert.equal(num('TICK_SLOT'), TICK_SLOT);
  assert.equal(num('NEW_YEAR_AT'), NEW_YEAR_AT);
  assert.equal(num('CROSSFADE'), CROSSFADE);
  assert.equal(num('LAST_TICK_FADE'), LAST_TICK_FADE);
  assert.equal(num('NEW_YEAR_AT'), NEW_YEAR_AT, 'previews and page agree on when the welcome music begins');
  // The fireworks burst exactly when their sound does: the mix (mix_v5.py) placed each recorded shell on a burst of the
  // footage reel, and show_v5.py writes the page's fallback show from the same events.
  const show = read('src/countdown/fireworksShow.ts');
  assert.match(show, /generated by scripts\/countdown-music\/show_v5\.py from the celebration mix/);
  assert.equal(SHOW[0].kind, 'salute'); assert.ok(SHOW[0].at < 0.1, 'the salute is midnight itself');
  for (let i = 1; i < SHOW.length; i++) assert.ok(SHOW[i].at >= SHOW[i - 1].at && SHOW[i].at <= SHOW_END);
  assert.equal(REEL_SECONDS, SHOW_END, 'the footage, the show and the celebration end together');
  // A finite celebration of 90 to 120 seconds (founder, 29 November 2026); the welcome music waits for its end.
  assert.ok(SHOW_END >= 90 && SHOW_END <= 120, `${SHOW_END}`);
  assert.equal(CELEBRATION_SECONDS, NEW_YEAR_AT);
  assert.ok(FIREWORKS_END <= CELEBRATION_SECONDS + 0.5, 'the last spark has gone as the page settles');
  assert.ok(SHOW_FINAL_CHORD < SHOW_END, 'the music ends before the fireworks finale');
  assert.ok(NEW_YEAR_AT >= SHOW_END - 0.5, 'no calm Ode to Joy before the celebration has finished');
  assert.ok(NEW_YEAR_AT + MIDNIGHT_MUSIC_FADE_SECONDS <= CELEBRATION_AUDIO_SECONDS + 0.01, 'the celebration music fades within its own length');
  assert.ok(CELEBRATION_REDUCED_SECONDS < CELEBRATION_SECONDS);
  assert.ok(CELEBRATION_JOIN_UNTIL < CELEBRATION_SECONDS && CELEBRATION_ACTIONS_AT < CELEBRATION_SECONDS);
});

test('footage: one real reel per screen shape, kept in step by its rate (never re-seeked each frame); drawn fireworks only as its fallback', () => {
  assert.equal(reelShape(1920, 1080), 'wide'); assert.equal(reelShape(390, 844), 'tall'); assert.equal(reelShape(1000, 1050), 'wide');
  assert.match(reelUrl('tall', 'webm'), /^https:\/\/res\.cloudinary\.com\/da6oeat7m\/video\/upload\/mystery-countdown\/footage\/reel-tall\.webm$/);
  // The clock leads: a few percent faster or slower until the reel is back in step; never a visible jump for small drift.
  assert.equal(nudge(0), 1); assert.equal(nudge(10), 1 + MAX_NUDGE); assert.equal(nudge(-10), 1 - MAX_NUDGE);
  assert.ok(MAX_NUDGE <= 0.05, 'a nudge is not heard as a speed change (the reel is silent anyway)');
  assert.ok(SEEK_IF_OFF_BY >= 1, 'only a real stall is corrected by a seek');
  assert.equal(reelOpacity(-1), 0); assert.equal(reelOpacity(REEL_SECONDS), 0);
  assert.ok(reelOpacity(5) === REEL_OPACITY && reelOpacity(REEL_SECONDS - 0.5) < REEL_OPACITY);
  const src = code(read('src/countdown/Footage.tsx'));
  assert.equal((src.match(/currentTime = /g) ?? []).length, 2, 'one seek to join, one for a stall, nothing else');
  assert.match(src, /MIN_SECONDS_BETWEEN_SEEKS/);
  assert.match(src, /v\.play\(\)\.then\(\(\) => \{ starting = false; \}, \(\) => fail\(\)\)/, 'a refused play falls back once, never a retry loop');
  assert.match(src, /saveData/, 'data saver: no film');
  assert.ok(LOAD_GRACE_MS >= 2000 && LOAD_GRACE_MS <= 6000, 'a reel still loading after midnight gives way to the drawn show within seconds');
  assert.match(src, /!playable && performance\.now\(\) - began > LOAD_GRACE_MS\) \{ fail\(\); return; \}/, 'only a reel that never became playable, never a later stall');
  assert.doesNotMatch(src, /loop/, 'nothing loops');
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.match(page, /motion && \(igniting \|\| stage === 'minute' \|\| stage === 'final'\) && !footageFailed && <Suspense fallback=\{null\}><Footage startedAt=\{igniting \? celebratedAt : null\}/, 'mounted early, hidden, never with reduced motion');
  assert.match(page, /\{igniting && motion && footageFailed && <Suspense fallback=\{null\}><Fireworks /, 'the drawn show only if the film fails');
  // The fallback show still follows the sound: enough bursts, never a barrage, never an empty sky for long.
  assert.ok(SHOW.length >= 40);
  for (const f of SHOW) assert.ok(SHOW.filter(o => o.at >= f.at && o.at < f.at + 2).length <= 7, `busy at ${f.at}`);
  for (const f of SHOW) { assert.ok(f.at - f.rise >= 0.15 || f.launch === null, `${f.at}`); assert.ok(f.y >= 0.1 && f.y <= 0.45); }
  assert.equal(celebrationElapsed(T, T), 0);
  assert.equal(celebrationElapsed(T + 40 * SEC, T), 40);
});

test('christmas classics: official performances in YouTube’s own visible player, optional, closed before the final countdown', () => {
  assert.ok(CAROLS.length >= 8 && new Set(CAROLS.map(c => c.id)).size === CAROLS.length);
  for (const id of ['TtRgKvLkLHM', '-Xo64Q2ucQ8']) assert.ok(CAROLS.find(c => c.id === id)?.confirmed, id);
  assert.ok(!CAROLS.some(c => /All I Want for Christmas/i.test(c.title)), 'no romantic Christmas pop');
  assert.equal(MIN_PLAYER, 200);
  const css = read('src/countdown/countdown.css');
  assert.match(css, /\.cd-carols-screen \{[^}]*min-width: 200px;[^}]*min-height: 200px;/, 'YouTube’s minimum player size');
  const panel = code(read('src/countdown/CarolPanel.tsx'));
  assert.doesNotMatch(panel, /autoplay: 1|mute\(|setVolume|display: ?'none'/, 'never autoplays, hidden or muted by us');
  assert.match(panel, /youtube-nocookie|YT_HOST/);
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.match(page, /remaining <= PLAYLIST_FADE_AT \* 1000/, 'closed before the final countdown');
  assert.match(page, /if \(!carolsAllowed\) setCarols\(false\)/);
});

test('fireworks: the same show on every visit, bounded by the screen, drawn only with motion allowed', () => {
  const a = prepareShow(390 * 844), b = prepareShow(390 * 844);
  assert.deepEqual(a, b, 'seeded: every visit and every recording draws the same');
  const count = (area: number) => prepareShow(area).reduce((n, f) => n + f.sparks.length + f.glitter.length, 0);
  assert.ok(count(320 * 568) >= 40 * SHOW.length, 'enough sparks on a small phone');
  assert.ok(count(320 * 568) < count(1920 * 1080), 'fewer on a phone');
  assert.equal(count(1920 * 1080), count(3840 * 2160), 'a cap: a 4K TV draws no more than Full HD');
  assert.equal(density(100), 0.45); assert.equal(density(4e6), 1);
  // No flashing: at most three soft blooms begin in any second, salutes are small points.
  const shown = prepareShow(1920 * 1080);
  for (const f of shown) assert.ok(shown.filter(o => o.bloom && o.at >= f.at && o.at < f.at + 1).length <= MAX_BLOOMS_PER_SECOND, `blooms at ${f.at}`);
  // Placement: the whole width on a TV, top to bottom around the dial on a phone, smaller when far.
  const tv = placement({ x: 0.16, y: 0.4, z: 0, from: 0.16 }, 1920, 1080), far = placement({ x: 0.16, y: 0.4, z: 1, from: 0.16 }, 1920, 1080);
  assert.ok(far.reach < tv.reach && far.alpha < tv.alpha);
  const phone = placement({ x: 0.5, y: 0.4, z: 0, from: 0.5 }, 390, 844);
  assert.ok(phone.y > 0.5 * 844 && phone.y < 0.7 * 844);
  const src = code(read('src/countdown/Fireworks.tsx'));
  assert.match(src, /if \(t > FIREWORKS_END\) return;/, 'the loop stops by itself');
  assert.match(src, /cancelAnimationFrame\(frame\)/);
  // A pixel budget of one Full-HD screen: phones keep up to 1.5x, a 4K TV draws at half resolution and is scaled up.
  assert.equal(MAX_CANVAS_PIXELS, 1920 * 1080);
  assert.equal(canvasScale(390, 844, 3), 1.5);
  assert.equal(canvasScale(1366, 768, 1), 1);
  assert.equal(canvasScale(1920, 1080, 1), 1);
  assert.equal(canvasScale(3840, 2160, 1), 0.5, 'resolution is capped on 4K');
  assert.ok(canvasScale(1920, 1080, 2) ** 2 * 1920 * 1080 <= MAX_CANVAS_PIXELS + 1, 'and on a sharp Full-HD screen');
  assert.match(src, /scale = canvasScale\(width, height, window\.devicePixelRatio\);/);
  assert.match(code(read('src/countdown/CountdownPage.tsx')), /\{igniting && motion && footageFailed && <Suspense fallback=\{null\}><Fireworks /, 'never with reduced motion');
  assert.doesNotMatch(src, /Math\.random|Date\.now/);
});

/* ───────────────────────── The sound controller, in a fake browser ───────────────────────── */

type Listener = () => void;
class FakeAudio {
  static all: FakeAudio[] = [];
  src = ''; preload = ''; crossOrigin: string | null = null; currentTime = 0; duration = NaN; paused = true; readyState = 0;
  plays: string[] = []; loads = 0;
  refuse: string | null = null;
  private listeners = new Map<string, Listener[]>();
  constructor() { FakeAudio.all.push(this); }
  canPlayType(type: string) { return type.includes('opus') ? 'probably' : ''; }
  addEventListener(name: string, fn: Listener) { this.listeners.set(name, [...(this.listeners.get(name) ?? []), fn]); }
  emit(name: string) { (this.listeners.get(name) ?? []).forEach(fn => fn()); }
  play() {
    if (this.refuse) return Promise.reject(Object.assign(new Error('no'), { name: this.refuse }));
    this.plays.push(this.src);
    // The unlocking clip is a few milliseconds long: it has ended (and paused itself) by the time anything looks.
    if (!this.src.startsWith('data:')) this.paused = false;
    return Promise.resolve();
  }
  pause() { this.paused = true; }
  /** As in browsers, loading a new source pauses the element. */
  load() { this.loads++; this.currentTime = 0; this.readyState = 0; this.paused = true; }
  removeAttribute(name: string) { if (name === 'src') this.src = ''; }
  getAttribute(name: string) { return name === 'src' && this.src ? this.src : null; }
  get track() { const m = this.src.match(/\/([^/]+)\.(webm|mp3)$/); return m ? m[1] : null; }
}

interface Voice { offset: number; duration?: number; stopped: boolean }
function fakeBrowser({ resumeTo = 'running', saved = null as string | null } = {}) {
  FakeAudio.all = [];
  const log = { contexts: 0, fetches: [] as string[], voices: [] as Voice[], suspended: 0, closed: 0 };
  let clock = 0;
  const timers: { at: number; run: () => void; id: number }[] = [];
  let ids = 0;
  const store = new Map<string, string>(saved ? [[PREFS_KEY, saved]] : []);
  const param = () => ({ value: 1, cancelScheduledValues() {}, setValueAtTime(v: number) { this.value = v; }, linearRampToValueAtTime(v: number) { this.value = v; }, setTargetAtTime(v: number) { this.value = v; } });
  const node = () => ({ connect(next: unknown) { return next ?? {}; }, disconnect() {} });
  class Ctx {
    state = 'suspended'; currentTime = 0; destination = node();
    constructor() { log.contexts++; }
    createGain() { return { ...node(), gain: param() }; }
    createDynamicsCompressor() { return { ...node(), threshold: param(), knee: param(), ratio: param(), attack: param(), release: param() }; }
    createMediaElementSource() { return node(); }
    createBufferSource() {
      const voice: Voice = { offset: -1, stopped: false };
      return { ...node(), buffer: null, onended: null, start: (_t: number, offset: number, duration?: number) => { voice.offset = offset; voice.duration = duration; log.voices.push(voice); }, stop: () => { voice.stopped = true; } };
    }
    decodeAudioData(_data: ArrayBuffer, ok: (b: unknown) => void) { const buffer = { duration: 20 }; ok(buffer); return Promise.resolve(buffer); }
    resume() { this.state = resumeTo; return Promise.resolve(); }
    suspend() { log.suspended++; this.state = 'suspended'; return Promise.resolve(); }
    close() { log.closed++; this.state = 'closed'; return Promise.resolve(); }
  }
  const deps: SoundDeps = {
    AudioContext: Ctx as unknown as typeof AudioContext,
    createAudio: () => new FakeAudio() as unknown as HTMLAudioElement,
    fetch: async url => { log.fetches.push(url); return { ok: true, arrayBuffer: async () => new ArrayBuffer(8) }; },
    storage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => { store.set(k, v); } },
    now: () => clock,
    random: seeded(9),
    saveData: () => false,
    setTimer: (run, ms) => { const id = ++ids; timers.push({ at: clock + ms, run, id }); return id; },
    clearTimer: id => { const i = timers.findIndex(t => t.id === id); if (i >= 0) timers.splice(i, 1); },
  };
  const advance = async (ms: number) => {
    const end = clock + ms;
    for (;;) {
      timers.sort((a, b) => a.at - b.at);
      const next = timers[0];
      if (!next || next.at > end) break;
      timers.shift(); clock = next.at; next.run();
      await flush();
    }
    clock = end; await flush();
  };
  return { deps, log, store, advance, decks: () => FakeAudio.all };
}
const flush = async () => { for (let i = 0; i < 5; i++) await new Promise(r => setImmediate(r)); };
const days = (ms = 20 * DAY): Moment => ({ stage: 'days', remainingMs: ms, serverNow: T - ms });
const playing = () => FakeAudio.all.filter(a => !a.paused && a.track).map(a => a.track);

test('sound: nothing is created, fetched or played before the tap, and never from a shared link on its own', async () => {
  assert.equal(soundSupported({} as Window), false);
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync(days()); sound.sync({ stage: 'final', remainingMs: 5 * SEC, serverNow: T - 5 * SEC }); sound.celebrate('live');
  assert.equal(world.log.contexts, 0);
  assert.equal(world.decks().length, 0, 'no audio elements');
  assert.equal(world.log.fetches.length, 0);
  assert.equal(sound.getState().started, false);
  assert.equal(sound.getState().playing, false);
  sound.close();
});

test('sound: the tap unlocks audio itself, and the controller that arrives afterwards takes it over', async () => {
  // 3.7 final: the controller and player load only after the visitor reaches for "Play music" (soundLoader.ts), so
  // the tap must unlock audio on its own, before anything is awaited.
  const world = fakeBrowser();
  const win = { AudioContext: world.deps.AudioContext, Audio: FakeAudio } as unknown as Window;
  assert.equal(unlockInTap({} as Window), null, 'nothing where sound is unavailable');
  const unlocked = unlockInTap(win)!;
  assert.equal(world.log.contexts, 1);
  assert.equal(unlocked.elements.length, 4);
  assert.ok(world.decks().every(d => d.preload === 'none' && d.crossOrigin === 'anonymous' && d.plays.length === 1 && d.plays[0].startsWith('data:audio/wav')), 'four silent plays, nothing fetched');
  assert.equal(world.log.fetches.length, 0);
  const sound = createCountdownSound({ ...world.deps, unlocked })!;
  sound.sync({ stage: 'days', remainingMs: T - at('2026-12-20T20:00:00Z'), serverNow: at('2026-12-20T20:00:00Z') });
  assert.equal(await sound.start(), true);
  assert.equal(world.log.contexts, 1, 'the tap’s context is used, no second one');
  assert.equal(world.decks().length, 4, 'the tap’s elements are used, no new ones');
  assert.deepEqual(playing(), ['silent-night']);
  sound.close();
  // The page loads the sound module on demand and never statically.
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.doesNotMatch(page, /^import (?!type\b)[^;]*from '\.\/(Player|sound|music|Fireworks)'/m, 'no static import of the sound or the fireworks');
  assert.match(page, /const Player = lazy\(\(\) => loadSoundRuntime\(\)/);
  assert.match(page, /const loadFireworks = \(\) => import\('\.\/Fireworks'\);/);
  const loader = code(read('src/countdown/soundLoader.ts'));
  assert.match(loader, /runtime \?\?= import\('\.\/Player'\)/);
  // Inside the tap: unlock first, then wait for the code; the controller starts from the clock's latest moment.
  assert.match(loader, /const unlocked = unlockInTap\(\);\s*if \(!unlocked\) return;\s*busy\.current = true;\s*setLoading\(true\); setLoadNote\(''\);\s*loadSoundRuntime\(\)\.then/);
  assert.match(loader, /if \(moment\.current\) controller\.sync\(moment\.current\);[^]*?void controller\.start\(\);/);
});

test('sound: the tap starts one track (the season’s first), with the next fetched only near the end, then a crossfade', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync({ stage: 'days', remainingMs: T - at('2026-12-20T20:00:00Z'), serverNow: at('2026-12-20T20:00:00Z') });
  assert.equal(await sound.start(), true);
  assert.equal(world.log.contexts, 1);
  assert.equal(world.decks().length, 4, 'two playlist decks, the final-minute deck and the celebration’s effects');
  assert.ok(world.decks().every(d => d.plays[0]?.startsWith('data:audio/wav')), 'every deck unlocked inside the tap');
  assert.ok(world.decks().every(d => d.preload !== 'auto' || d.track), 'nothing else preloads');
  assert.deepEqual(playing(), ['silent-night']);
  const [a, b] = world.decks();
  assert.equal(a.src, `${AUDIO_BASE}webm/silent-night.webm`);
  assert.equal(b.track, null, 'one track at a time');
  assert.equal(world.log.fetches.length, 0, 'no countdown sounds weeks before midnight');
  assert.deepEqual({ ...sound.getState(), detail: undefined }, { ...sound.getState(), title: 'Silent Night', segment: 'playlist', playing: true, started: true, detail: undefined });
  assert.equal(sound.getState().detail, 'Christmas · 1 of 9');
  a.duration = 159.8; a.currentTime = 100; a.emit('timeupdate');
  assert.equal(b.track, null, 'not yet');
  a.currentTime = 159.8 - PREFETCH_BEFORE_END + 0.1; a.emit('timeupdate');
  assert.equal(b.track, 'first-noel', 'the next one, 30 seconds before the end');
  assert.equal(b.paused, true);
  a.currentTime = 159.8 - CROSSFADE + 0.1; a.emit('timeupdate');
  await flush();
  assert.equal(b.paused, false, 'the crossfade begins');
  assert.equal(sound.getState().title, 'The First Noel');
  await world.advance(CROSSFADE * 1000 + 100);
  assert.equal(a.paused, true); assert.equal(a.track, null, 'the finished track is let go');
  sound.close();
});

test('sound: pause, play, next, previous, shuffle and volume; preferences (never the music itself) are remembered', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync(days());
  await sound.start();
  sound.next(); await flush();
  assert.equal(sound.getState().trackId, 'first-noel');
  sound.next(); await flush();
  assert.equal(sound.getState().trackId, 'away-in-a-manger');
  sound.previous(); await flush();
  assert.equal(sound.getState().trackId, 'first-noel');
  sound.pause(); await world.advance(500);
  assert.equal(sound.getState().playing, false);
  assert.deepEqual(playing(), []);
  assert.equal(await sound.play(), true);
  assert.deepEqual(playing(), ['first-noel']);
  sound.setShuffle(true); sound.setVolume(1.7); sound.setEffects(false);
  assert.equal(sound.getState().volume, 1, 'clamped');
  assert.deepEqual(JSON.parse(world.store.get(PREFS_KEY)!), { effects: false, volume: 1, shuffle: true });
  assert.deepEqual(readPrefs({ getItem: () => '{"volume":"loud","effects":0}', setItem() {} }), { effects: true, volume: DEFAULT_PREFS.volume, shuffle: false }, 'odd values fall back');
  assert.deepEqual(readPrefs({ getItem: () => { throw new Error('blocked'); }, setItem() {} }), DEFAULT_PREFS);
  sound.close();
  // A later visit keeps the preferences but still waits for a tap.
  const again = createCountdownSound(fakeBrowser({ saved: world.store.get(PREFS_KEY)! }).deps)!;
  assert.deepEqual([again.getState().effects, again.getState().shuffle, again.getState().started], [false, true, false]);
  again.close();
});

test('sound: hidden pauses everything, back resumes; a refused start or restart says so; closing lets everything go', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync(days());
  await sound.start();
  sound.hide();
  assert.deepEqual(playing(), []);
  assert.equal(world.log.suspended, 1);
  await sound.show();
  assert.deepEqual(playing(), ['silent-night']);
  sound.close();
  assert.equal(world.log.closed, 1);
  assert.ok(world.decks().every(d => d.paused && d.track === null));

  const refused = fakeBrowser({ resumeTo: 'suspended' });
  const quiet = createCountdownSound(refused.deps)!;
  quiet.sync(days());
  assert.equal(await quiet.start(), false);
  assert.equal(quiet.getState().started, false);
  assert.equal(quiet.getState().note, 'blocked');
  assert.match(NOTE_TEXT.blocked, /didn’t allow sound/);
  quiet.close();

  const blocked = fakeBrowser();
  const element = createCountdownSound(blocked.deps)!;
  element.sync(days());
  await element.start();
  blocked.decks().forEach(d => { d.refuse = 'NotAllowedError'; });
  element.next(); await flush();
  assert.equal(element.getState().playing, false);
  assert.equal(element.getState().note, 'blocked');
  element.close();
});

test('sound: three tracks failing in a row turns the music off for the visit; countdown sounds are unaffected', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync(days());
  await sound.start();
  for (let i = 0; i < 3; i++) {
    const deck = world.decks().find(d => d.track === sound.getState().trackId)!;
    deck.emit('error'); await flush();
  }
  assert.equal(sound.getState().note, 'music-failed');
  assert.equal(sound.getState().playing, false);
  assert.equal(sound.getState().effects, true);
  sound.close();
});

test('sound: the final hour fetches the countdown sounds; the final minute builds; each second rings once, at its moment', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  const moment = (remainingMs: number, extra: Partial<Moment> = {}): Moment => ({
    stage: remainingMs > HOUR ? 'eve' : remainingMs > MIN ? 'hour' : remainingMs > 10 * SEC ? 'minute' : 'final', remainingMs, serverNow: T - remainingMs, ...extra,
  });
  sound.sync(moment(2 * HOUR));
  await sound.start();
  assert.deepEqual(playing(), ['auld-lang-syne'], 'New Year’s Eve opens with Auld Lang Syne');
  assert.equal(world.log.fetches.length, 0);
  sound.sync(moment(CUES_FROM_SECONDS * 1000 - SEC)); await flush();
  assert.deepEqual(world.log.fetches, [`${AUDIO_BASE}webm/ten-numbers.webm`], 'the final hour fetches only the ten cues');
  const fx = world.decks()[3];
  assert.equal(fx.track, null, 'the celebration is not loaded an hour early');
  // T-95: the playlist steps aside; T-90: the build, from its start.
  for (const ms of [96 * SEC, 95 * SEC, 94 * SEC, 93 * SEC, 92 * SEC, 91 * SEC]) { sound.sync(moment(ms)); await world.advance(SEC); }
  assert.equal(sound.getState().segment, 'fade');
  assert.equal(sound.getState().locked, true, 'previous and next wait until the New Year');
  sound.sync(moment(90 * SEC)); await flush();
  assert.equal(sound.getState().segment, 'build');
  assert.ok(playing().includes('final-countdown'));
  assert.equal(MIDNIGHT_FROM_SECONDS, BUILD_AT);
  assert.ok(!playing().includes('celebration-music'), 'the midnight music waits, loaded, on the free deck');
  assert.equal(fx.track, 'celebration-fireworks', 'the impact and fireworks load with the build');
  assert.equal(fx.paused, true);
  for (const ms of [89 * SEC, 88 * SEC]) { sound.sync(moment(ms)); await world.advance(SEC); }
  await world.advance(100);
  assert.deepEqual(playing(), ['final-countdown'], 'the playlist has faded out by T-88');
  assert.equal(sound.getState().title, 'The final countdown');
  // The ten seconds: each cue once, from its own slot.
  for (let k = 10; k >= 1; k--) {
    sound.sync(moment(k * SEC)); sound.sync(moment(k * SEC - 400)); // a re-render within the same second rings nothing
    await world.advance(SEC);
  }
  const ticks = world.log.voices.map(v => v.offset);
  assert.deepEqual(ticks, [10, 9, 8, 7, 6, 5, 4, 3, 2, 1].map(tickOffset));
  assert.ok(Math.abs(world.log.voices[9].duration! - (1 + LAST_TICK_FADE)) < 1e-9, 'second 1 gives way to midnight');
  // Midnight, live: the page holds for an instant, then celebrates.
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T, holding: true });
  sound.celebrate('live'); sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T });
  await flush();
  assert.equal(sound.getState().segment, 'midnight');
  assert.ok(playing().includes('celebration-fireworks'), 'the impact and fireworks, from the first instant');
  assert.equal(fx.currentTime, 0);
  assert.ok(playing().includes('celebration-music'));
  // No calm New Year music while the celebration is still going.
  await world.advance((NEW_YEAR_AT - 10) * SEC);
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + (NEW_YEAR_AT - 10) * SEC });
  assert.equal(sound.getState().segment, 'midnight');
  assert.ok(!playing().includes('ode-to-joy'));
  await world.advance(10 * SEC + 100);
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + (NEW_YEAR_AT + 1) * SEC });
  assert.equal(sound.getState().segment, 'playlist');
  assert.equal(sound.getState().trackId, 'ode-to-joy', 'the New Year opens with Ode to Joy');
  await world.advance(5 * SEC);
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + (NEW_YEAR_AT + 6) * SEC });
  assert.deepEqual(playing(), ['ode-to-joy']);
  assert.equal(fx.track, null, 'the celebration’s file is let go once it is over');
  sound.close();
});

test('sound: with the music off, the countdown sounds still play; with them off, the music carries on alone', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync({ stage: 'hour', remainingMs: 20 * MIN, serverNow: T - 20 * MIN });
  await sound.start(); await flush();
  sound.pause(); await world.advance(SEC);
  for (const k of [3, 2, 1]) { sound.sync({ stage: 'final', remainingMs: k * SEC, serverNow: T - k * SEC }); await world.advance(SEC); }
  assert.equal(world.log.voices.length, 3, 'ticks with the music paused');
  assert.deepEqual(playing(), [], 'and no music');
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T }); sound.celebrate('live'); await flush();
  assert.deepEqual(playing(), ['celebration-fireworks'], 'the midnight effects too, without the music');
  sound.close();

  const other = fakeBrowser();
  const music = createCountdownSound(other.deps)!;
  music.setEffects(false);
  music.sync({ stage: 'hour', remainingMs: 20 * MIN, serverNow: T - 20 * MIN });
  await music.start(); await flush();
  assert.equal(other.log.fetches.length, 0, 'nothing fetched for sounds that are off');
  for (const k of [3, 2, 1]) { music.sync({ stage: 'final', remainingMs: k * SEC, serverNow: T - k * SEC }); await other.advance(SEC); }
  assert.equal(other.log.voices.length, 0);
  music.sync({ stage: 'welcome', remainingMs: 0, serverNow: T }); music.celebrate('live'); await other.advance(2 * SEC);
  assert.deepEqual(playing(), ['celebration-music'], 'the celebration’s music without its effects');
  assert.equal(other.decks()[3].track, null);
  music.close();

  // Pausing the music during the celebration leaves the fireworks sounding (they have their own switch).
  const third = fakeBrowser();
  const both = createCountdownSound(third.deps)!;
  both.sync({ stage: 'welcome', remainingMs: 0, serverNow: T });
  both.celebrate('live'); await both.start(); await third.advance(SEC);
  assert.deepEqual(playing().sort(), ['celebration-fireworks', 'celebration-music']);
  both.pause(); await third.advance(SEC);
  assert.deepEqual(playing(), ['celebration-fireworks']);
  both.setEffects(false); await third.advance(SEC);
  assert.deepEqual(playing(), []);
  both.close();
});

test('sound: arriving late joins the build where the clock is; a replay after midnight is labelled and resumes the track', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync({ stage: 'minute', remainingMs: 45 * SEC, serverNow: T - 45 * SEC });
  await sound.start(); await flush();
  const build = world.decks()[2];
  assert.equal(build.track, 'final-countdown');
  build.readyState = 1; build.emit('loadedmetadata');
  assert.ok(Math.abs(build.currentTime - 45) < 0.01, 'forty-five seconds into the build');
  sound.close();

  const after = fakeBrowser();
  const replay = createCountdownSound(after.deps)!;
  replay.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + 2 * HOUR });
  await replay.start(); await flush();
  assert.deepEqual(playing(), ['ode-to-joy']);
  replay.celebrate('replay'); await after.advance(SEC);
  assert.equal(replay.getState().detail, 'Replay');
  assert.deepEqual(playing().sort(), ['celebration-fireworks', 'celebration-music'], 'the whole celebration, from its start');
  await after.advance(NEW_YEAR_AT * 1000 + 100);
  replay.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + 2 * HOUR + 30 * SEC });
  await after.advance(5 * SEC);
  assert.equal(replay.getState().trackId, 'ode-to-joy', 'back to the track that was playing');
  replay.close();
});

test('sound: a visitor who arrives during the celebration joins it where it is, by the clock, and never restarts it', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + 40 * SEC });
  sound.celebrate('live', 40);
  await sound.start(); await flush();
  const [music, fx] = [world.decks().find(d => d.track === 'celebration-music')!, world.decks()[3]];
  assert.equal(fx.track, 'celebration-fireworks');
  for (const deck of [music, fx]) { deck.readyState = 1; deck.emit('loadedmetadata'); }
  assert.ok(Math.abs(music.currentTime - 40) < 0.01 && Math.abs(fx.currentTime - 40) < 0.01, 'forty seconds in, both');
  // A slow start is put back in step with the clock when it begins to play.
  await world.advance(3 * SEC); fx.currentTime = 41.2; fx.emit('playing');
  assert.ok(Math.abs(fx.currentTime - 43) < 0.01);
  await world.advance((NEW_YEAR_AT - 43) * SEC + 100);
  sound.sync({ stage: 'welcome', remainingMs: 0, serverNow: T + (NEW_YEAR_AT + 1) * SEC });
  assert.equal(sound.getState().trackId, 'ode-to-joy', 'the welcome music at the same moment as for everyone else');
  sound.close();
  // The page works out the point from the server's time (never the device's), and joins at most once per load.
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.match(page, /const elapsed = celebrationElapsed\(arrivedAt, COUNTDOWN_TARGET_MS\);/);
  assert.match(page, /celebrate\(kind, elapsed\);/);
  assert.match(page, /setCelebratedAt\(performance\.now\(\) - elapsed \* 1000\);/);
  // Midnight's own moment (reveal, ring sweep, burst, the 7 lighting) is not replayed for someone who joins later.
  assert.match(page, /const fresh = igniting && joined < 1;/);
  assert.match(page, /celebrating=\{fresh\}/);
  assert.match(page, /<DialCenter stage=\{stage\} seconds=\{seconds\} yearLit=\{yearLit\} igniting=\{fresh\} \/>/);
  assert.match(page, /\{fresh && <span key=\{`r\$\{celebratedAt\}`\} className="cd-reveal"/);
  assert.match(code(read('src/countdown/soundLoader.ts')), /controller\.celebrate\(celebration\.current\.kind, \(performance\.now\(\) - celebration\.current\.at\) \/ 1000\)/, 'a controller that arrives later joins at the right point');
});

test('sound: the server can switch the music off, and the page then offers no player', () => {
  assert.equal(countdownState(new Date('2026-12-31T23:00:00Z')).sound, 'on');
  assert.equal(countdownState(new Date('2026-12-31T23:00:00Z'), 'off').sound, 'off');
  assert.equal(countdownState(new Date('2026-12-31T23:00:00Z'), ' OFF ').sound, 'off');
  assert.equal(countdownState(new Date('2026-12-31T23:00:00Z'), 'on').sound, 'on');
  assert.match(read('server/routes/experienceApi.ts'), /countdownState\(new Date\(\),process\.env\.COUNTDOWN_MUSIC\)/);
  assert.match(read('src/greetings/api.ts'), /sound: b\.sound === 'off' \? 'off' : 'on'/);
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.match(page, /sound=\{supported && !soundOff \? \{ loading, start: startSound, warm \} : null\}/);
  assert.match(page, /useEffect\(\(\) => \{ if \(soundOff\) stopSound\(\); \}, \[soundOff, stopSound\]\);/);
  assert.match(read('.env.example'), /^COUNTDOWN_MUSIC=$/m);
});

test('sound: music waits while the time is being checked, and the season never falls back without a server time', async () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  sound.sync({ stage: 'syncing', remainingMs: 0, serverNow: null });
  await sound.start(); await flush();
  assert.deepEqual(playing(), []);
  assert.equal(sound.getState().waiting, true, 'the player shows it is waiting');
  sound.sync({ stage: 'eve', remainingMs: 5 * HOUR, serverNow: T - 5 * HOUR }); await flush();
  assert.deepEqual(playing(), ['auld-lang-syne']);
  sound.sync({ stage: 'confirming', remainingMs: 0, serverNow: null }); await world.advance(SEC);
  assert.deepEqual(playing(), [], 'a midnight that needs confirming is not guessed at');
  assert.match(sound.getState().detail, /New Year’s Eve/);
  sound.close();
});

/* ───────────────────────── The player and the page ───────────────────────── */

test('player: labelled controls, credits with the licence, the data note; compact by default', () => {
  const world = fakeBrowser();
  const sound = createCountdownSound(world.deps)!;
  const state = { ...sound.getState(), started: true, playing: true, title: 'Silent Night', detail: 'Christmas · 1 of 9', trackId: 'silent-night', segment: 'playlist' as const };
  const html = renderToStaticMarkup(React.createElement(Player, { sound, state, immersive: false }));
  for (const label of ['Music player', 'Pause music', 'Next track', 'Previous track', 'More sound controls', 'Turn sound off']) assert.match(html, new RegExp(`aria-label="${label}"`), label);
  assert.match(html, /aria-expanded="false"/);
  assert.match(html, /aria-pressed="true"[^>]*><svg[^]*?Countdown sounds/);
  assert.match(html, /aria-pressed="false"[^>]*><svg[^]*?Shuffle/);
  assert.match(html, /type="range"[^>]*aria-valuetext="85%"/);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /role="status"/);
  const words = text(html);
  for (const track of TRACKS) assert.ok(words.includes(track.title), track.title);
  assert.match(words, /Salamander Grand Piano V3 by Alexander Holm, licensed CC BY 3\.0/);
  assert.match(words, /about 2 to 3 MB each/);
  assert.match(words, /field recordings from Freesound, released CC0/);
  assert.match(words, /Joy to the World and Christmas Choir by Music_For_Videos \(Pixabay Content License\)/);
  assert.match(html, /href="https:\/\/creativecommons\.org\/licenses\/by\/3\.0\/" target="_blank" rel="noopener noreferrer"/);
  // Links in the credits read as links without relying on colour (axe link-in-text-block).
  assert.match(read('src/countdown/countdown.css'), /\.cd-credits-body a \{[^}]*text-decoration: underline/);
  const locked = renderToStaticMarkup(React.createElement(Player, { sound, state: { ...state, locked: true }, immersive: true }));
  assert.match(locked, /aria-disabled="true"/);
  assert.match(locked, /data-immersive="true"/);
  sound.close();
});

test('page: the music button is labelled, the celebration hides sharing, and the final ten seconds are big and calm', () => {
  const page = code(read('src/countdown/CountdownPage.tsx'));
  assert.match(page, /<span className="cd-tool-label">Play music<\/span>/);
  assert.match(page, /\{!immersive && \(celebration !== 'live' \|\| actionsBack\) && <Actions stage=\{stage\} replay=\{after && celebration !== 'live' \? replay : null\}/);
  assert.match(page, /const focus = stage === 'minute' \|\| stage === 'final' \|\| igniting;/);
  const final = renderToStaticMarkup(React.createElement(CountdownExperience, { view: { state: 'running', remainingMs: 3 * SEC, serverNow: T - 3 * SEC, checking: false }, retry: () => undefined }));
  assert.match(final, /data-focus="true"/);
  assert.match(final, /cd-final-number" aria-hidden="true">3</);
  const css = read('src/countdown/countdown.css');
  assert.doesNotMatch(css, /animation[^;]*infinite/, 'every animation is finite');
  assert.match(css, /\.cd-fireworks \{/);
  assert.match(css, /@media \(prefers-reduced-motion: reduce\)/);
  // The top bar dims for the final minute but stays readable (axe colour-contrast: .5 measured 3.5:1, .7 is 5.6:1).
  const dim = Number(css.match(/\.cd-page\[data-focus\] \.cd-topbar \{ opacity: ([\d.]+); \}/)![1]);
  assert.ok(dim >= 0.7, `top bar opacity ${dim}`);
});

test('words: Ghana everywhere a visitor reads, while the clock keeps Africa/Accra and GMT', () => {
  const visible = ['src/countdown/CountdownPage.tsx', 'src/countdown/stage.ts', 'src/countdown/share.ts', 'src/countdown/Player.tsx', 'src/countdown/sound.ts', 'src/countdown/music.ts',
    'src/greetings/NewYearCountdown.tsx', 'src/utils/socialMetadata.ts', 'scripts/renderCountdownShareImage.tsx'];
  for (const file of visible) {
    const strings = [...code(read(file)).matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`|>([^<>{}\n]+)</g)].map(m => m.slice(1).find(Boolean) ?? '').join(' | ');
    assert.doesNotMatch(strings, /Accra/, file);
  }
  for (const words of [countdownShareText(false), countdownShareText(true)]) assert.doesNotMatch(words, /Accra/);
  const head = countdownHead(new Date('2026-12-31T20:00:00Z'));
  assert.match(head.title, /Midnight in Ghana/);
  assert.match(read('shared/mysteryExperiences.ts'), /'Africa\/Accra'/, 'the time zone itself is unchanged');
  assert.equal(new Date(T).toISOString(), '2027-01-01T00:00:00.000Z');
});

test('greetings and gifts: nothing activated by this release', () => {
  if (!existsSync('docs/countdown-final-experience-3-7.md')) return;
  const report = read('docs/countdown-final-experience-3-7.md');
  assert.match(report, /Mystery Greetings[^\n]*not activated/i);
  assert.match(report, /Mystery Gifts[^\n]*not activated/i);
});
