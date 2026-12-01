/*
 * Live qualification of the midnight fireworks reel: the REAL countdown page (a local production build) in REAL time,
 * through midnight, with the reel and the sound served at their planned Cloudinary URLs from local copies. LOCAL ONLY:
 * the server's clock is a controlled answer from /api/experiences/countdown; nothing reaches production.
 *
 * For each case it records, from midnight to T+SECONDS: the page's animation-frame intervals, long tasks, the video's
 * dropped and presented frames, every seek and its reason, the reel's drift from the clock and the playback rates used,
 * which fireworks were shown (film or fallback) and any page errors.
 *
 *   node scripts/countdown-concept/live-check.cjs OUT.json [case,...]
 *   cases: desktop, phone (390x844, CPU throttled 4x), late (joins at T+30), refused (play() rejected), missing (reel 404),
 *          slow (reel not playable until well after midnight), saver (data saver), reduced (prefers-reduced-motion)
 *   COUNTDOWN_FOOTAGE_DIR, COUNTDOWN_REVIEW_AUDIO_DIR  local copies; COUNTDOWN_REVIEW_BASE_URL default http://localhost:4173
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');
const { routeCountdownAudio } = require('../countdownAudioRoute.cjs');

const BASE = (process.env.COUNTDOWN_REVIEW_BASE_URL || 'http://localhost:4173').replace(/\/$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error('Refusing a non-loopback server.');
const FOOTAGE_DIR = process.env.COUNTDOWN_FOOTAGE_DIR || '/home/user/work/v5/reel2';
const FOOTAGE_PREFIX = 'https://res.cloudinary.com/da6oeat7m/video/upload/mystery-countdown/footage/';
const SECONDS = Number(process.env.LIVE_SECONDS || 30);
const T = Date.parse('2027-01-01T00:00:00.000Z');
const [OUT = '/tmp/live-check.json', ONLY = ''] = process.argv.slice(2);

const CASES = {
  desktop: { w: 1280, h: 720, lead: 14 },
  phone: { w: 390, h: 844, mobile: true, cpu: 4, lead: 14 },
  late: { w: 1280, h: 720, lead: -30 },
  refused: { w: 1280, h: 720, lead: 14, refuse: true },
  missing: { w: 1280, h: 720, lead: 14, missing: true, seconds: 12 },
  slow: { w: 1280, h: 720, lead: 14, slowMs: 25_000, seconds: 12 },
  saver: { w: 1280, h: 720, lead: 14, saver: true, seconds: 12 },
  reduced: { w: 1280, h: 720, lead: 14, reduced: true, seconds: 12 },
};

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : null; };

async function run(name, c) {
  const browser = await chromium.launch({ args: ['--autoplay-policy=no-user-gesture-required'] });
  const context = await browser.newContext({ viewport: { width: c.w, height: c.h }, deviceScaleFactor: c.mobile ? 3 : 1, isMobile: !!c.mobile, hasTouch: !!c.mobile,
    reducedMotion: c.reduced ? 'reduce' : 'no-preference' });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  const served = { footage: 0, audio: 0 }, ranges = {};
  const cover = (f, a, b) => (ranges[f] ||= []).push([a, b]);
  const opened = Date.now();
  const serverAt = T - c.lead * 1000;
  await page.route('**/api/experiences/countdown', r => {
    const now = serverAt + (Date.now() - opened);
    return r.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'no-store' },
      body: JSON.stringify({ schemaVersion: 1, timeZone: 'Africa/Accra', target: '2027-01-01T00:00:00.000Z', serverTime: new Date(now).toISOString(), remainingMs: Math.max(0, T - now), passed: now >= T }) }).catch(() => undefined);
  });
  await page.route(`${FOOTAGE_PREFIX}**`, async route => {
    const file = path.join(FOOTAGE_DIR, path.basename(route.request().url().slice(FOOTAGE_PREFIX.length).split('?')[0]));
    if (c.missing || !fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    if (c.slowMs) await new Promise(r => setTimeout(r, c.slowMs));   // a connection too slow to have the film by midnight
    const body = fs.readFileSync(file);
    const range = /bytes=(\d*)-(\d*)/.exec(route.request().headers().range || '');
    const headers = { 'access-control-allow-origin': '*', 'content-type': file.endsWith('.webm') ? 'video/webm' : 'video/mp4', 'accept-ranges': 'bytes' };
    if (range) {
      const start = Number(range[1] || 0), end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      served.footage += end + 1 - start; cover(file, start, end + 1);
      return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) }).catch(() => undefined);
    }
    served.footage += body.length; cover(file, 0, body.length);
    return route.fulfill({ status: 200, headers, body }).catch(() => undefined);
  });
  await routeCountdownAudio(page, { onServe: s => { served.audio += s.bytes; } });
  await page.route('**/api/analytics/**', r => r.fulfill({ status: 204, body: '' }));
  await page.route('**/api/experiences/events', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  await page.addInitScript(([refuse, saver]) => {
    if (saver) Object.defineProperty(navigator, 'connection', { value: { saveData: true } });
    const log = window.__live = { frames: [], seeks: [], plays: 0, longTasks: [] };
    const audios = window.__audios = new Set();
    const realPlay = HTMLMediaElement.prototype.play;
    HTMLMediaElement.prototype.play = function () {
      if (this.tagName === 'VIDEO') { log.plays++; if (refuse) return Promise.reject(new DOMException('refused', 'NotAllowedError')); }
      else audios.add(this);
      return realPlay.call(this);
    };
    try { new PerformanceObserver(l => { for (const e of l.getEntries()) log.longTasks.push([e.startTime, e.duration]); }).observe({ type: 'longtask', buffered: true }); } catch { /* none */ }
    let last = 0;
    const frame = now => { if (last) log.frames.push([now, now - last]); last = now; requestAnimationFrame(frame); };
    requestAnimationFrame(frame);
    document.addEventListener('seeking', e => { if (e.target.tagName === 'VIDEO') log.seeks.push([performance.now(), e.target.currentTime]); }, true);
  }, [!!c.refuse, !!c.saver]);
  const client = c.cpu ? await context.newCDPSession(page) : null;
  await page.goto(BASE + '/countdown', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.cd-page', { timeout: 15_000 });
  if (client) await client.send('Emulation.setCPUThrottlingRate', { rate: c.cpu });
  // Sound on, as a visitor would (the page's own player).
  const play = page.locator('.cd-tool', { hasText: 'Play music' });
  if (await play.count()) await play.first().click().catch(() => undefined);
  const midnightReal = opened + c.lead * 1000;
  const seconds = c.seconds || SECONDS;
  // Sample the reel against the clock every 250 ms of real time.
  const samples = [];
  let celebrationAt = null;
  const until = Math.max(midnightReal, opened) + seconds * 1000;   // a late visitor is watched for `seconds` after joining
  while (Date.now() < until) {
    const s = await page.evaluate(() => {
      const v = document.querySelector('.cd-footage video');
      const q = v?.getVideoPlaybackQuality?.();
      return { perf: performance.now(), celebration: !!document.querySelector('.cd-page[data-celebration]'), video: !!v, canvas: !!document.querySelector('canvas'),
        t: v ? v.currentTime : null, rate: v ? v.playbackRate : null, paused: v ? v.paused : null, ready: v ? v.readyState : null, opacity: v ? Number(v.style.opacity || 0) : null,
        dropped: q ? q.droppedVideoFrames : null, total: q ? q.totalVideoFrames : null,
        audio: [...(window.__audios || [])].filter(a => !a.paused && a.currentSrc.startsWith('http')).map(a => a.currentSrc.split('/').pop()) };
    }).catch(() => null);
    if (s) { s.clock = (Date.now() - midnightReal) / 1000; samples.push(s); if (s.celebration && celebrationAt === null) celebrationAt = s.clock; }
    await new Promise(r => setTimeout(r, 250));
  }
  const live = await page.evaluate(() => window.__live);
  const shown = samples.filter(s => s.clock >= 0);
  const playing = shown.filter(s => s.video && s.t > 0.3 && !s.paused && s.opacity > 0);
  // Midnight in the page's performance.now() (median over samples, so one slow evaluate does not move it), and the
  // reel's drift from that clock.
  const midnightPerf = pct(samples.map(s => s.perf - s.clock * 1000), 0.5) || 0;
  const drift = playing.map(s => (s.perf - midnightPerf) / 1000 - s.t);
  const after = live.frames.filter(([n]) => n >= midnightPerf).map(([, d]) => d);
  const lastQ = [...shown].reverse().find(s => s.total !== null) || {};
  const result = {
    case: name, viewport: `${c.w}x${c.h}`, cpuThrottle: c.cpu || 1, joined: c.lead < 0 ? `T+${-c.lead}` : `T-${c.lead}`, secondsAfterMidnight: seconds,
    celebrationSeenAt: celebrationAt === null ? null : Number(celebrationAt.toFixed(2)),
    // Seconds (of the samples, 4 per second) the film was playing, or the drawn show was up.
    filmSeconds: shown.filter(s => s.video && s.opacity > 0 && !s.paused && s.t > 0).length / 4,
    drawnSeconds: shown.filter(s => s.canvas).length / 4,
    firstDrawnAt: shown.find(s => s.canvas)?.clock.toFixed(2) ?? null,
    videoPlayCalls: live.plays,
    seeks: live.seeks.filter(([n]) => n >= midnightPerf - 2000).length,
    driftMs: drift.length ? { median: Math.round(pct(drift.map(Math.abs), 0.5) * 1000), p95: Math.round(pct(drift.map(Math.abs), 0.95) * 1000), max: Math.round(Math.max(...drift.map(Math.abs)) * 1000) } : null,
    playbackRate: playing.length ? { min: Math.min(...playing.map(s => s.rate)), max: Math.max(...playing.map(s => s.rate)) } : null,
    videoFrames: lastQ.total !== undefined ? { presented: lastQ.total, dropped: lastQ.dropped } : null,
    animationFrames: after.length ? { count: after.length, medianMs: Number(pct(after, 0.5).toFixed(1)), p95Ms: Number(pct(after, 0.95).toFixed(1)), over50ms: after.filter(d => d > 50).length } : null,
    longTasksAfterMidnight: live.longTasks.filter(([s]) => s >= midnightPerf).length,
    soundAfterMidnight: [...new Set(shown.flatMap(s => s.audio))],
    soundBeforeMidnight: [...new Set(samples.filter(s => s.clock < 0).flatMap(s => s.audio))],
    footageMB: Object.fromEntries(Object.entries(ranges).map(([f, rs]) => { rs.sort((x, y) => x[0] - y[0]); let n = 0, end = 0; for (const [a, b] of rs) { if (b > end) { n += b - Math.max(a, end); end = b; } } return [path.basename(f), Number((n / 1e6).toFixed(1))]; })),
    audioMBServed: Number((served.audio / 1e6).toFixed(1)),
    errors,
  };
  await browser.close();
  return result;
}

(async () => {
  const names = ONLY ? ONLY.split(',') : Object.keys(CASES);
  const results = [];
  for (const n of names) { const r = await run(n, CASES[n]); console.log(JSON.stringify(r)); results.push(r); }
  fs.writeFileSync(OUT, JSON.stringify(results, null, 2));
})();
