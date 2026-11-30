/* Palette stills of the real page at chosen moments (LOCAL ONLY, synthetic time). node stills-page.cjs OUT_DIR */
const { chromium } = require('playwright');
const path = require('path'); const fs = require('fs');
const T = Date.parse('2027-01-01T00:00:00.000Z'), DAY = 864e5, HOUR = 36e5, MIN = 6e4;
const STATES = [['christmas', T - (6 * DAY + 5 * HOUR + 12 * MIN + 9e3)], ['new-years-eve', T - (6 * HOUR + 14 * MIN + 30e3)], ['final-minute', T - 47e3], ['welcome', T + 3 * HOUR]];
const SIZES = [['tv', 1920, 1080, 1], ['phone', 390, 844, 2]];
(async () => {
  const OUT = process.argv[2]; fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch();
  for (const [label, w, h, dsf] of SIZES) for (const [name, at] of STATES) {
    const mobile = w < 1000;
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: dsf, isMobile: mobile, hasTouch: mobile });
    const page = await ctx.newPage();
    await page.clock.install({ time: new Date('2026-06-01T10:00:00Z') }); await page.clock.pauseAt(new Date('2026-06-01T10:00:01Z'));
    await page.route('**/api/experiences/countdown', async r => { let e = 0; try { e = await page.evaluate(() => performance.now()); } catch {} const now = at + e;
      await r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ schemaVersion: 1, timeZone: 'Africa/Accra', target: '2027-01-01T00:00:00.000Z', serverTime: new Date(now).toISOString(), remainingMs: Math.max(0, T - now), passed: now >= T }) }); });
    await page.route('**/api/analytics/**', r => r.fulfill({ status: 204, body: '' }));
    await page.route('**/api/experiences/events', r => r.fulfill({ status: 503, contentType: 'application/json', body: '{}' }));
    await page.goto('http://localhost:4173/countdown', { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('.cd-page'); await page.evaluate(() => document.fonts.ready);
    for (let i = 0; i < 12; i++) await page.clock.runFor(500);
    await page.evaluate(() => document.getAnimations().forEach(a => a.finish?.()));
    await page.waitForTimeout(300);
    await page.screenshot({ path: path.join(OUT, `${name}-${label}-${w}x${h}.png`) });
    console.log(name, label, await page.evaluate(() => document.querySelector('.cd-page').dataset.stage));
    await ctx.close();
  }
  await browser.close();
})();
