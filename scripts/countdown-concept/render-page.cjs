/*
 * Creative correction preview: frame-exact recording of the REAL countdown page (a local production build), from T-12 s to
 * T+20 s, for the founder's review. LOCAL ONLY, synthetic time only.
 *
 * The page runs on Playwright's fake clock (Date, timers, requestAnimationFrame, performance.now), stepped one frame at a
 * time; CSS animations and transitions are paused and set to the same virtual time on every frame; the footage clips
 * reel is set to its exact frame and the frame is awaited until presented. The server's clock is a controlled answer from /api/experiences/countdown. The audio
 * is the offline preview mix (scripts/countdown-music/mix_v5.py), joined by ffmpeg afterwards.
 *
 *   node scripts/countdown-concept/render-page.cjs WIDTH HEIGHT SCALE OUT_DIR [FROM TO FPS]
 *   COUNTDOWN_FOOTAGE_DIR  local copies of the footage clips (served at their planned Cloudinary URLs)
 *   COUNTDOWN_REVIEW_BASE_URL  default http://localhost:4173 (must be loopback)
 */
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = (process.env.COUNTDOWN_REVIEW_BASE_URL || 'http://localhost:4173').replace(/\/$/, '');
if (!/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(BASE)) throw new Error('Refusing a non-loopback server.');
const FOOTAGE_DIR = process.env.COUNTDOWN_FOOTAGE_DIR || '/home/user/work/v5/reel2';
const FOOTAGE_PREFIX = 'https://res.cloudinary.com/da6oeat7m/video/upload/mystery-countdown/footage/';
const [W, H, SCALE, OUT, FROM = '-12', TO = '20', FPS = '30', STILLS = ''] = process.argv.slice(2);
const T = Date.parse('2027-01-01T00:00:00.000Z');
const LEAD = 12.5;                         // the page opens 12.5 s before midnight
const SERVER_AT = T - LEAD * 1000;

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  const width = Number(W), height = Number(H);
  const mobile = width < 1000;
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: Number(SCALE), isMobile: mobile, hasTouch: mobile,
    userAgent: mobile ? 'Mozilla/5.0 (Linux; Android 13; SM-A145F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36' : undefined });
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', e => errors.push(String(e)));
  await page.clock.install({ time: new Date('2026-06-01T10:00:00Z') });
  await page.clock.pauseAt(new Date('2026-06-01T10:00:01Z'));
  await page.addInitScript(() => { if (document.documentElement) document.documentElement.dataset.cdCapture = ''; });
  await page.route('**/api/experiences/countdown', async r => {
    let elapsed = 0;
    try { elapsed = await page.evaluate(() => performance.now()); } catch { /* closing */ }
    const now = SERVER_AT + elapsed;
    await r.fulfill({ status: 200, contentType: 'application/json', headers: { 'cache-control': 'no-store' },
      body: JSON.stringify({ schemaVersion: 1, timeZone: 'Africa/Accra', target: '2027-01-01T00:00:00.000Z', serverTime: new Date(now).toISOString(), remainingMs: Math.max(0, T - now), passed: now >= T }) }).catch(() => undefined);
  });
  await page.route(`${FOOTAGE_PREFIX}**`, async route => {
    const rel = route.request().url().slice(FOOTAGE_PREFIX.length).split('?')[0];
    const file = path.join(FOOTAGE_DIR, path.basename(rel));
    if (!fs.existsSync(file)) return route.fulfill({ status: 404, body: '' });
    const body = fs.readFileSync(file);
    const range = /bytes=(\d*)-(\d*)/.exec(route.request().headers().range || '');
    const headers = { 'access-control-allow-origin': '*', 'content-type': file.endsWith('.webm') ? 'video/webm' : 'video/mp4', 'accept-ranges': 'bytes' };
    if (range) {
      const start = Number(range[1] || 0), end = range[2] ? Math.min(Number(range[2]), body.length - 1) : body.length - 1;
      return route.fulfill({ status: 206, headers: { ...headers, 'content-range': `bytes ${start}-${end}/${body.length}` }, body: body.subarray(start, end + 1) });
    }
    return route.fulfill({ status: 200, headers, body });
  });
  await page.route('**/api/analytics/**', r => r.fulfill({ status: 204, body: '' }));
  await page.route('**/api/experiences/events', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
  await page.goto(BASE + '/countdown', { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('.cd-page', { timeout: 15_000 });
  // Frame-by-frame recording: the page only shows the reel's frame (the init script runs before <html> exists).
  await page.evaluate(() => { document.documentElement.dataset.cdCapture = ''; });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(800);

  // Every CSS animation and transition is held and set to the virtual time on each frame.
  await page.evaluate(() => {
    window.__sync = now => {
      for (const a of document.getAnimations()) {
        if (a.__t0 === undefined) a.__t0 = now - (a.currentTime || 0);
        a.pause();
        a.currentTime = Math.max(0, now - a.__t0);
      }
    };
    // The reel is one video: set it to the frame for this moment and wait until that frame has been PRESENTED
    // (requestVideoFrameCallback), not merely decoded ('seeked'). Waiting only for 'seeked' let the screenshot catch the
    // previous frame now and then, which made the v4 preview's footage stall and jump.
    window.__seek = async t => {
      const v = document.querySelector('.cd-footage video');
      if (!v || v.readyState < 1) return null;
      if (!v.paused) v.pause();
      const target = Math.min(104.99, Math.max(0, t));
      if (Math.abs(v.currentTime - target) < 0.001) return null;
      // Resolves with the media time of the frame actually PRESENTED (logged in presented.json, the proof of each frame).
      return new Promise(res => {
        let done = false;
        const finish = m => { if (!done) { done = true; res(m ?? null); } };
        if (v.requestVideoFrameCallback) v.requestVideoFrameCallback((_, meta) => finish(meta.mediaTime));
        else v.addEventListener('seeked', finish, { once: true });
        v.currentTime = target;
      });
    };
  });

  const from = Number(FROM), to = Number(TO), fps = Number(FPS);
  const frames = STILLS ? STILLS.split(',').map(Number) : Array.from({ length: Math.round((to - from) * fps) }, (_, i) => from + i / fps);
  let now = await page.evaluate(() => performance.now());
  const midnightPerf = LEAD * 1000;
  let i = 0, celebratedSeen = null;
  const presented = [];
  for (const t of frames) {
    const target = midnightPerf + t * 1000;
    if (target > now) { await page.clock.runFor(Math.round(target - now)); now = await page.evaluate(() => performance.now()); }
    if (celebratedSeen === null && await page.$('.cd-page[data-celebration]')) celebratedSeen = t;
    // The footage needs its clips loaded before midnight: wait (real time) for them once they mount.
    if (t >= -0.2) {
      for (let k = 0; k < 80; k++) {
        if (t < 0.2 && !(await page.$('.cd-footage'))) break;
        const ready = await page.evaluate(() => [...document.querySelectorAll('.cd-footage video')].map(v => v.readyState));
        if (ready.length && ready.every(r => r >= 3)) break;
        if (k === 79) console.log('footage not ready', ready);
        await new Promise(r => setTimeout(r, 100));
      }
    }
    // The reel is asked for the MIDDLE of this frame's interval: WebM stores times in whole milliseconds (frame 2 of a
    // 30 fps reel is at 67 ms), so a seek to exactly 2/30 s (66.67 ms) shows frame 1, and every third frame repeated.
    const shown = await page.evaluate(async ([n, tt]) => { window.__sync(n); return window.__seek(tt); }, [now, t + 0.5 / fps]);
    if (t >= 0 && shown !== null) presented.push([Number(t.toFixed(4)), shown]);
    if (process.env.RENDER_NO_SHOTS) { i++; continue; }
    if (STILLS) console.log(JSON.stringify({ t, ...(await page.evaluate(() => { const v = document.querySelector('.cd-footage video'); return { film: !!v, error: v?.error?.code ?? null, ready: v?.readyState ?? null, src: v?.currentSrc.split('/').pop() ?? null, fallback: !!document.querySelector('canvas') }; })) }));
    const name = STILLS ? `still-${String(t).replace('-', 'm')}.png` : `f${String(i).padStart(5, '0')}.jpg`;
    await page.screenshot({ path: path.join(OUT, name), type: STILLS ? 'png' : 'jpeg', quality: STILLS ? undefined : 92, animations: 'allow' });
    i++;
    if (i % 60 === 0) console.log(`frame ${i}/${frames.length} t=${t.toFixed(2)}`);
  }
  fs.writeFileSync(path.join(OUT, 'presented.json'), JSON.stringify(presented));
  console.log(JSON.stringify({ frames: i, celebrationFirstSeenAt: celebratedSeen, errors }));
  await browser.close();
})().catch(e => { console.error(e); process.exit(1); });
