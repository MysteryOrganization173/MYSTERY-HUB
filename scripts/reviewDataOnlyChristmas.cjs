/*
 * Emergency Data-only Christmas storefront: real-browser checks and screenshots. LOCAL ONLY: a production build served
 * on loopback, its /api proxied to local in-memory APIs (never production), synthetic accounts and orders only. No
 * payment is started and nothing is sent.
 *
 *   Local APIs (no DATABASE_URL), each `npx tsx server.ts` with PORT and:
 *     3911  PLATFORM_OPERATING_MODE=DATA_ONLY     PAYSTACK_NEW_CHECKOUT_ENABLED=false SEASONAL_EXPERIENCE=christmas-2026
 *     3912  PLATFORM_OPERATING_MODE=DATA_ONLY     PAYSTACK_NEW_CHECKOUT_ENABLED=true  SEASONAL_EXPERIENCE=christmas-2026
 *     3913  PLATFORM_OPERATING_MODE=DATA_ONLY     PAYSTACK_NEW_CHECKOUT_ENABLED=false (no season)
 *     3914  PLATFORM_OPERATING_MODE=FULL_PLATFORM PAYSTACK_NEW_CHECKOUT_ENABLED=true  SEASONAL_EXPERIENCE=christmas-2026
 *   Each needs the synthetic customers `qa-member-token` (three delivered orders) and `qa-new-token` (no orders).
 *   npx vite build && node scripts/reviewDataOnlyChristmas.cjs
 *
 *   DO_DIST  build folder (default dist)   DO_OUT  screenshots folder (default /tmp/mh-data-only)
 *   DO_SHOTS=1  write screenshots          DO_CHECKS=0  screenshots only
 *
 * Browser emulation, not physical-device testing. Exit code 1 if any check fails.
 */
const { chromium } = require('playwright');
const http = require('http');
const fs = require('fs');
const path = require('path');

const DIST = path.resolve(process.env.DO_DIST || 'dist');
const OUT = process.env.DO_OUT || '/tmp/mh-data-only';
const SHOTS = process.env.DO_SHOTS === '1';
const CHECKS = process.env.DO_CHECKS !== '0';
const APIS = { paused: 3911, open: 3912, ordinary: 3913, full: 3914 };
fs.mkdirSync(OUT, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.ico': 'image/x-icon' };
const sleep = ms => new Promise(r => setTimeout(r, ms));

const results = [];
async function check(name, fn) {
  if (!CHECKS) return;
  try { await fn(); results.push([true, name]); console.log(`PASS  ${name}`); }
  catch (e) { results.push([false, name]); console.log(`FAIL  ${name}\n      ${String(e && e.message || e).split('\n').slice(0, 4).join('\n      ')}`); }
}
const ok = (c, m) => { if (!c) throw new Error(m); };

/* One static server per API, so each browser context talks to the API it names. `holdMe` delays the session check. */
let holdMe = 0;
const servers = [];
function serve(apiPort, port) {
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'POST' && /^\/api\/(analytics|experiences)\/events/.test(url.pathname)) { req.resume(); res.writeHead(204); return res.end(); }
      const chunks = []; req.on('data', c => chunks.push(c));
      req.on('end', async () => {
        if (url.pathname === '/api/auth/me' && holdMe) await sleep(holdMe);
        const headers = { ...req.headers, host: `localhost:${apiPort}` }; delete headers['accept-encoding'];
        const up = http.request(`http://localhost:${apiPort}${req.url}`, { method: req.method, headers }, r => { res.writeHead(r.statusCode, r.headers); r.pipe(res); });
        up.on('error', () => { res.writeHead(502); res.end(); }); up.end(Buffer.concat(chunks));
      });
      return;
    }
    let file = path.join(DIST, decodeURIComponent(url.pathname));
    if (!file.startsWith(DIST + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) file = path.join(DIST, 'index.html');
    res.writeHead(200, { 'content-type': TYPES[path.extname(file)] || 'application/octet-stream', 'cache-control': 'no-store' });
    res.end(fs.readFileSync(file));
  });
  server.listen(port); servers.push(server);
  return `http://localhost:${port}`;
}
const BASE = Object.fromEntries(Object.entries(APIS).map(([k, p], i) => [k, serve(p, 4410 + i)]));

const MEMBERS = {
  member: { token: 'qa-member-token', user: { id: 'qa-member', name: 'Akosua Mensah', email: 'akosua@fixture.test', phone: '+233241112233', role: 'customer' } },
  fresh: { token: 'qa-new-token', user: { id: 'qa-new', name: 'Kwame Boateng', email: 'kwame@fixture.test', phone: '+233201234500', role: 'customer' } },
};

let browser;
async function open({ api: apiName = 'paused', width = 390, height = 844, who = null, route = '/', motion = 'reduce' } = {}) {
  const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: motion });
  // Cloudinary, fonts and Paystack are outside this check; a failure there must never break the page.
  await context.route(/res\.cloudinary\.com|paystack/, r => r.abort());
  if (who) await context.addInitScript(([t, u]) => { localStorage.setItem('mystery_hub_session_token', t); localStorage.setItem('mystery_hub_user', u); }, [MEMBERS[who].token, JSON.stringify(MEMBERS[who].user)]);
  const page = await context.newPage();
  const api = [];
  page.on('response', r => { const u = new URL(r.url()); if (u.pathname.startsWith('/api/')) api.push({ path: u.pathname, status: r.status(), method: r.request().method() }); });
  const errors = []; page.on('pageerror', e => errors.push(String(e)));
  await page.goto(BASE[apiName] + route, { waitUntil: 'networkidle' });
  await sleep(600);
  return { context, page, api, errors };
}

const FORBIDDEN_HREF = /^\/(?:website-builder|marketplace|earn|wallet|countdown|greetings|g\/|afa|airtime|creative-studio|services|about|app|sites|results-checkers|business|c\/)/i;
const FORBIDDEN_TEXT = /Website Builder|Marketplace|Airtime|Mystery Earn|\bWallet\b|Creative Studio|Mystery Greetings|AFA|Mystery AI|Refer friends|Coming soon/;
async function surfaceAudit(page, label) {
  const found = await page.evaluate(() => {
    const visible = el => { const r = el.getBoundingClientRect(); const s = getComputedStyle(el); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
    const hrefs = [...document.querySelectorAll('a[href]')].map(a => a.getAttribute('href'));
    // A bundle row wider than the panel that holds it (its price or button pushed past the panel's edge).
    const spill = [...document.querySelectorAll('[role="button"].mh-press')].filter(visible).filter(el => { const r = el.getBoundingClientRect(), p = el.parentElement.getBoundingClientRect(); return r.right > p.right + 1 || el.scrollWidth > el.clientWidth + 1; }).map(el => `${Math.round(el.getBoundingClientRect().right - el.parentElement.getBoundingClientRect().right)}px/${el.scrollWidth - el.clientWidth}px ${el.getAttribute("aria-label").slice(0, 30)} row=${Math.round(el.getBoundingClientRect().width)} kids=${[...el.children].map(c => Math.round(c.getBoundingClientRect().width)).join("+")}`);
    return { hrefs, spill, text: document.body.innerText, overflow: document.documentElement.scrollWidth - window.innerWidth,
      smallTargets: [...document.querySelectorAll('header a, header button, nav a, nav button')].filter(visible).map(el => { const r = el.getBoundingClientRect(); return { t: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 30), h: Math.round(r.height), w: Math.round(r.width) }; }).filter(x => x.h < 44 || x.w < 44) };
  });
  const bad = found.hrefs.filter(h => h && h.startsWith('/') && FORBIDDEN_HREF.test(h));
  ok(!bad.length, `${label}: suspended links ${bad.join(', ')}`);
  const words = found.text.match(FORBIDDEN_TEXT);
  ok(!words, `${label}: suspended wording "${words && words[0]}"`);
  ok(found.overflow <= 0, `${label}: horizontal overflow ${found.overflow}px`);
  ok(!found.spill.length, `${label}: bundle rows wider than their panel: ${found.spill.slice(0, 2).join(' | ')}`);
  return found;
}
const suspendedCalls = api => api.filter(c => c.status === 503);

async function shot(page, name, opts = {}) { if (SHOTS) await page.screenshot({ path: path.join(OUT, name + '.jpg'), type: 'jpeg', quality: 82, ...opts }); }

(async () => {
  browser = await chromium.launch();
  const WIDTHS = [360, 390, 430, 768, 1280, 1440];

  // Guest homepage, seasonal and payments paused, at every width.
  for (const width of WIDTHS) {
    const { context, page, api, errors } = await open({ width, height: width < 768 ? 844 : 900 });
    await check(`guest home ${width}px: Data-only surface, no overflow, no suspended reads`, async () => {
      await surfaceAudit(page, `guest ${width}`);
      ok(!suspendedCalls(api).length, 'suspended calls ' + JSON.stringify(suspendedCalls(api)));
      ok(!errors.length, errors.join('; '));
      ok(await page.locator('text=New payments are temporarily unavailable').first().isVisible(), 'payment pause not shown');
    });
    await shot(page, `guest-home-${width}`, { fullPage: true });
    await context.close();
  }

  // Signed-in homepage (orders) and a new account (no orders), seasonal.
  for (const [who, width] of [['member', 390], ['member', 1440], ['fresh', 390], ['fresh', 1440], ['member', 360], ['member', 768]]) {
    const { context, page, api, errors } = await open({ width, height: width < 768 ? 844 : 900, who });
    await check(`${who} home ${width}px: personal, Data-only, no suspended reads`, async () => {
      await surfaceAudit(page, `${who} ${width}`);
      ok(!suspendedCalls(api).length, 'suspended calls ' + JSON.stringify(suspendedCalls(api)));
      ok(!api.some(c => /websites|wallet|finance|referr|marketplace|earn/.test(c.path)), 'unrelated account reads ' + api.map(c => c.path).join(' '));
      ok(!errors.length, errors.join('; '));
      ok(await page.locator('h1', { hasText: MEMBERS[who].user.name.split(' ')[0] }).first().isVisible(), 'name not shown in the heading');
      if (who === 'member') ok(await page.getByText('MH-QA-1001').first().isVisible(), 'latest order missing');
    });
    await shot(page, `${who}-home-${width}`, { fullPage: true });
    await context.close();
  }

  // Session check in progress: no guest page flashes for a returning customer.
  holdMe = 2500;
  {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: SHOTS ? 2 : 1, reducedMotion: 'reduce' });
    await context.addInitScript(([t, u]) => { localStorage.setItem('mystery_hub_session_token', t); localStorage.setItem('mystery_hub_user', u); }, [MEMBERS.member.token, JSON.stringify(MEMBERS.member.user)]);
    const page = await context.newPage();
    await page.goto(BASE.paused + '/', { waitUntil: 'domcontentloaded' });
    await sleep(1200);
    await check('auth loading: no guest homepage shown to a returning customer', async () => {
      ok(!(await page.locator('#xd-hero-title, #home-headline').count()), 'guest hero visible during session check');
    });
    await shot(page, 'auth-loading-390');
    await context.close();
  }
  holdMe = 0;

  // Navigation: desktop header, account menu, phone menu.
  {
    const { context, page } = await open({ width: 1440, height: 900, who: 'member' });
    await shot(page, 'nav-desktop-member-1440', { clip: { x: 0, y: 0, width: 1440, height: 120 } });
    const account = page.getByRole('button', { name: /account navigation|account menu|Akosua/i }).first();
    if (await account.isVisible().catch(() => false)) { await account.click(); await sleep(300); await shot(page, 'nav-desktop-account-1440', { clip: { x: 840, y: 0, width: 600, height: 460 } }); }
    await check('desktop account menu: Data-only destinations only', async () => { await surfaceAudit(page, 'account menu'); });
    await context.close();
  }
  {
    const { context, page } = await open({ width: 1440, height: 900 });
    await shot(page, 'nav-desktop-guest-1440', { clip: { x: 0, y: 0, width: 1440, height: 120 } });
    await context.close();
  }
  for (const who of [null, 'member']) {
    const { context, page } = await open({ width: 390, height: 844, who });
    const trigger = page.locator('button[aria-controls="mobile-menu"], button[aria-controls="data-menu"]').first();
    await check(`phone menu (${who || 'guest'}): opens, traps the page, closes with Escape`, async () => {
      ok(await trigger.isVisible(), 'menu button missing');
      await trigger.click(); await sleep(350);
      await shot(page, `nav-mobile-${who || 'guest'}-390`);
      await surfaceAudit(page, 'phone menu');
      ok(await trigger.getAttribute('aria-expanded') === 'true', 'aria-expanded not true');
      await page.keyboard.press('Escape'); await sleep(200);
      ok(await trigger.getAttribute('aria-expanded') === 'false', 'Escape did not close the menu');
      ok(await page.evaluate(() => document.activeElement && document.activeElement.getAttribute('aria-expanded') === 'false'), 'focus did not return to the menu button');
    });
    await context.close();
  }

  // Data storefront, Orders, Help, footer.
  for (const [route, name] of [['/data', 'data'], ['/orders', 'orders'], ['/help', 'help']]) {
    for (const width of [390, 1440]) {
      const { context, page, api, errors } = await open({ width, height: width < 768 ? 844 : 900, route });
      await check(`${name} ${width}px: Data-only, no overflow, no suspended reads`, async () => {
        await surfaceAudit(page, `${name} ${width}`);
        ok(!suspendedCalls(api).length, 'suspended calls ' + JSON.stringify(suspendedCalls(api)));
        ok(!errors.length, errors.join('; '));
      });
      await shot(page, `${name}-${width}`, { fullPage: name !== 'help' });
      if (name === 'data') {
        const footer = page.locator('footer').first();
        await footer.scrollIntoViewIfNeeded(); await sleep(300);
        if (SHOTS) await footer.screenshot({ path: path.join(OUT, `footer-${width}.jpg`), type: 'jpeg', quality: 82 });
      }
      await context.close();
    }
  }

  // December presentation: the campaign prices the server applies, on the homepage tray.
  {
    const { context, page } = await open({ width: 1440, height: 900 });
    const tray = page.locator('.xd-data, .home-bundles').first();
    if (await tray.count()) { await tray.scrollIntoViewIfNeeded(); await sleep(300); if (SHOTS) await tray.screenshot({ path: path.join(OUT, 'december-1440.jpg'), type: 'jpeg', quality: 82 }); }
    await context.close();
  }

  // Payments available (operator restored new payments), ordinary fallback (no season), and FULL_PLATFORM.
  for (const [apiName, width] of [['open', 390], ['open', 1440], ['ordinary', 390], ['ordinary', 1440]]) {
    for (const who of [null, 'member']) {
      const { context, page, api, errors } = await open({ api: apiName, width, height: width < 768 ? 844 : 900, who });
      await check(`${apiName} ${who || 'guest'} home ${width}px`, async () => {
        await surfaceAudit(page, `${apiName} ${who || 'guest'} ${width}`);
        ok(!suspendedCalls(api).length, 'suspended calls ' + JSON.stringify(suspendedCalls(api)));
        ok(!errors.length, errors.join('; '));
        const paused = await page.locator('text=New payments are temporarily unavailable').count();
        ok(apiName === 'open' ? paused === 0 : paused > 0, 'payment message does not match the server state');
      });
      await shot(page, `${apiName}-${who || 'guest'}-home-${width}`, { fullPage: true });
      await context.close();
    }
  }
  for (const who of [null, 'member']) {
    const { context, page, errors } = await open({ api: 'full', width: 1440, height: 900, who });
    await check(`FULL_PLATFORM ${who || 'guest'}: the full seasonal homepage and navigation return`, async () => {
      ok(!errors.length, errors.join('; '));
      const text = await page.evaluate(() => document.body.innerText);
      ok(/Website Builder/.test(text) && /Marketplace/.test(text), 'full-platform destinations missing');
    });
    await shot(page, `full-${who || 'guest'}-home-1440`, { fullPage: false });
    await context.close();
  }

  await browser.close();
  servers.forEach(s => s.close());
  const failed = results.filter(r => !r[0]);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);
  process.exitCode = failed.length ? 1 : 0;
})().catch(e => { console.error(e); process.exit(1); });
