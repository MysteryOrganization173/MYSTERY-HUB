// LOCAL ONLY. Mystery Hub 3.8 Sanctuary browser review: the gallery demo, three SYNTHETIC church websites created,
// saved, published and opened through the real API, and screenshots at phone and desktop widths. Run against a local
// development server (default http://localhost:3111) with a disposable database or the development store.
// Nothing leaves the machine: WhatsApp, maps and media platforms are blocked in the browser, and every church,
// number and link below is demonstration material.
//   node scripts/reviewSanctuary.cjs [outDir]
const { chromium } = require('playwright');
const fs = require('fs');
const path = require('path');

const BASE = process.env.REVIEW_BASE || 'http://localhost:3111';
const OUT = process.argv[2] || path.join(process.cwd(), 'tmp-review-sanctuary');
fs.mkdirSync(OUT, { recursive: true });
const results = [];
const ok = (name, pass, detail = '') => { results.push(!!pass); console.log(`${pass ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + String(detail).slice(0, 240) : ''}`); };
const sleep = ms => new Promise(r => setTimeout(r, ms));
const WIDTHS = (process.env.REVIEW_WIDTHS || '390,1440').split(',').map(Number);

async function api(method, url, body, token) {
  const res = await fetch(BASE + url, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const json = await res.json().catch(() => ({}));
  return { status: res.status, json };
}
// One synthetic owner per church (an owner has one website), kept in the output folder and signed in again on later
// runs so repeated reviews stay inside the server's sign-up rate limit. A fresh output folder starts new owners.
const owners = {};
async function owner(key) {
  if (owners[key]) return owners[key];
  const file = path.join(OUT, 'review-owners.json'), password = 'Review-only-9f2c!';
  const saved = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
  if (saved[key]) {
    const r = await api('POST', '/api/auth/login', { identifier: saved[key], password });
    if (r.json.token) return owners[key] = r.json.token;
  }
  const phone = '024' + String(Date.now() + Math.floor(Math.random() * 1e5)).slice(-7);
  const r = await api('POST', '/api/auth/register', { name: `Sanctuary review ${key}`, phone, password });
  if (!r.json.token) throw new Error('register failed ' + JSON.stringify(r.json).slice(0, 200));
  fs.writeFileSync(file, JSON.stringify({ ...saved, [key]: phone }));
  return owners[key] = r.json.token;
}
const PHOTO = id => `https://images.unsplash.com/photo-${id}?auto=format&fit=crop&w=1400&q=80`;

const CHURCHES = {
  welcome: {
    name: 'Example: Living Waters Chapel',
    content: {
      businessName: 'Living Waters Chapel, Tema', tagline: 'Come as you are. Leave with hope.', styleVariant: 'welcome',
      aboutText: 'Living Waters Chapel is a growing church family in Community 18, Tema. We gather to worship God, study the Bible and serve our neighbours.\n\nThis is demonstration content created for a review. It is not a real church.',
      location: 'Community 18, near the Lashibi junction, Tema', whatsapp: '+233 24 000 0000', email: 'hello@example.org',
      ctaLabel: 'Watch on YouTube', ctaTarget: 'https://www.youtube.com/@example-church', social: { facebook: 'example.church' },
      copy: { 'church.verse': '“I was glad when they said unto me, Let us go into the house of the Lord.”', 'church.verseRef': 'Psalm 122:1' },
      features: ['Services last about two hours.', 'Children’s church runs during the 10 am service.', 'Free parking behind the auditorium.', 'Twi interpretation is available on request.'],
      gallery: [PHOTO('1529070538774-1843cb3265df'), PHOTO('1445445290350-18a3b86e0b5a'), PHOTO('1478147427282-58a87a120781')],
      items: [
        { id: 'a1', name: 'English service', category: 'Sunday', tag: '7:30 am', desc: 'Worship, the Word and prayer.' },
        { id: 'a2', name: 'Celebration service', category: 'Sunday', tag: '10:00 am', desc: 'Praise, preaching and children’s church.' },
        { id: 'a3', name: 'Bible study', category: 'Wednesday', tag: '6:30 pm', desc: 'Midweek study and prayer.' },
        { id: 'a4', name: 'All-night prayer', category: 'Last Friday of the month', tag: '10 pm – 4 am', desc: 'A night of worship and intercession.' },
        { id: 'a5', name: 'Youth ministry', category: 'Youth', desc: 'Teaching and friendship for ages 13 to 25.' },
        { id: 'a6', name: 'Women of Virtue', category: 'Women', desc: 'Fellowship, prayer and mentoring for women.' },
        { id: 'a7', name: 'Mass choir', category: 'Music', desc: 'Leading the church in worship every Sunday.' },
      ],
    },
    settings: { backgroundColor: '#faf7f2', primaryColor: '#1f2a44', accentColor: '#b45309' },
  },
  gathering: {
    name: 'Example: Kingdom Life Centre',
    content: {
      businessName: 'Kingdom Life Centre', tagline: 'Raising a generation on fire for God.', styleVariant: 'gathering',
      aboutText: 'A contemporary, Spirit-filled church in East Legon. Demonstration content for a review, not a real church.',
      location: 'East Legon, off the American House road, Accra', whatsapp: '+233 20 000 0000',
      heroImage: PHOTO('1477281765962-ef34e8bb0967'), ctaLabel: 'Watch live', ctaTarget: 'https://www.facebook.com/example.church/live',
      features: ['Expect lively worship with a full band.', 'Services run for about 2 hours 30 minutes.'],
      items: [
        { id: 'b1', name: 'Encounter service', category: 'Sunday', tag: '9:00 am' },
        { id: 'b2', name: 'Fire night', category: 'Friday', tag: '7:00 pm', desc: 'Prayer, prophetic worship and the Word.' },
        { id: 'b3', name: 'Campus ministry', category: 'Students', desc: 'Fellowship on the University of Ghana campus.' },
      ],
    },
    settings: { backgroundColor: '#14123a', primaryColor: '#1f1b52', accentColor: '#a7a3ff' },
  },
  heritage: {
    name: 'Example: St Andrew’s Society',
    content: {
      businessName: 'St Andrew’s Methodist Society, Kumasi (example)', tagline: 'Worshipping God in Kumasi since 1950.', styleVariant: 'heritage',
      aboutText: 'A traditional Methodist congregation. Demonstration content for a review; the founding year and details are illustrative.',
      location: 'Adum, Kumasi', phone: '+233 32 000 0000',
      copy: { 'church.eyebrow': 'Methodist Church Ghana', 'church.itemsHeading': 'Order of worship' },
      hours: { days: [0, 1, 2, 3, 4, 5, 6].map(i => i >= 5 ? { closed: true } : { closed: false, open: '09:00', close: '16:00' }) },
      items: [
        { id: 'c1', name: 'Morning worship (English)', category: 'Sunday', tag: '7:00 am' },
        { id: 'c2', name: 'Divine service (Twi)', category: 'Sunday', tag: '9:30 am' },
        { id: 'c3', name: 'Class meeting', category: 'Tuesday', tag: '5:30 pm' },
        { id: 'c4', name: 'Singing band', category: 'Music' },
      ],
    },
    settings: { backgroundColor: '#fbf5ec', primaryColor: '#4a1020', accentColor: '#8c1c33' },
  },
};

async function publishChurch(token, key) {
  const c = CHURCHES[key];
  const created = await api('POST', '/api/websites', { templateId: 'tmpl-grace-ministry', name: c.name, businessName: c.content.businessName, starterVersion: 1 }, token);
  const site = created.json.site;
  ok(`${key}: website created from Sanctuary`, created.status < 300 && site?.template_id === 'tmpl-grace-ministry', created.status);
  // Only a brand-new website shows the starter; an owner reused from an earlier run gets their existing website back.
  if (created.status === 201) ok(`${key}: new website starts with example gatherings, no prices and the Welcome style`, (site.content_json.items || []).length > 0 && site.content_json.items.every(i => i.isExample && !i.price) && site.content_json.styleVariant === 'welcome');
  else console.log(`SKIP  ${key}: starter check (owner reused from an earlier run)`);
  const saved = await api('PATCH', `/api/websites/${site.id}`, { content: c.content, settings: c.settings, expectedUpdatedAt: site.updated_at }, token);
  ok(`${key}: church content saves through the validated draft`, saved.status === 200, JSON.stringify(saved.json).slice(0, 200));
  const reread = await api('GET', `/api/websites/${site.id}`, null, token);
  const back = reread.json.site?.content_json || {};
  ok(`${key}: times, days, features and copy survive reload`, JSON.stringify(back.items?.map(i => [i.category, i.tag])) === JSON.stringify(c.content.items.map(i => [i.category, i.tag])) && JSON.stringify(back.features || []) === JSON.stringify(c.content.features || []) && back.styleVariant === c.content.styleVariant);
  const pub = await api('POST', `/api/websites/${site.id}/publish`, { expectedUpdatedAt: reread.json.site.updated_at }, token);
  ok(`${key}: publishes`, pub.status === 200, JSON.stringify(pub.json).slice(0, 220));
  return pub.json.site || reread.json.site;
}

(async () => {
  const browser = await chromium.launch();
  const shoot = async (url, name, check) => {
    for (const width of WIDTHS) {
      const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: Number(process.env.REVIEW_SCALE || 1) });
      await ctx.route(/wa\.me|whatsapp|google\.com\/maps|youtube|facebook|paystack/, r => r.abort());
      const page = await ctx.newPage();
      await page.goto(BASE + url, { waitUntil: 'networkidle' }).catch(() => {});
      await page.waitForSelector('.sc', { timeout: 20000 }).catch(() => {});
      await page.evaluate(async () => { for (let y = 0; y < document.body.scrollHeight; y += 600) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 120)); } window.scrollTo(0, 0); });
      await sleep(800);
      ok(`${name} @${width}: Sanctuary renders`, await page.locator('.sc').count() === 1);
      ok(`${name} @${width}: no horizontal overflow`, await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1));
      if (check) await check(page, width);
      await page.screenshot({ path: path.join(OUT, `${name}-${width}.jpg`), type: 'jpeg', quality: 72 });
      await page.screenshot({ path: path.join(OUT, `${name}-${width}-full.jpg`), type: 'jpeg', quality: 62, fullPage: true });
      await ctx.close();
    }
  };
  await shoot('/?isolated_template_preview=tmpl-grace-ministry', 'gallery-demo', async page => {
    const text = await page.locator('.sc').innerText();
    ok('demo: no giving, tithe, livestream player or private prayer claims', !/tithe|donat|MoMo|giving|prayer request|confidential/i.test(text));
    ok('demo: times show up front', /7:30 am/.test(await page.locator('.sc-times').innerText().catch(() => '')));
  });
  const published = {};
  for (const key of Object.keys(CHURCHES)) {
    const token = await owner(key);
    const site = published[key] = await publishChurch(token, key);
    await shoot(`/sites/${site.slug}`, `church-${key}`, async (page, width) => {
      const text = await page.locator('.sc').innerText();
      ok(`${key} @${width}: no example labels or demo wording on the published site`, !/Example (photos|links)|Each church adds/.test(text));
      ok(`${key} @${width}: no price-style text`, !/GH₵|Price on request/.test(text));
      if (key === 'gathering') {
        ok(`gathering @${width}: empty Photos and scripture stay hidden from visitors`, !(await page.locator('#photos').isVisible()) && !(await page.locator('.sc-verse').isVisible()));
      }
      const external = await page.$$eval('a[target=_blank]', as => as.every(a => /noopener/.test(a.rel)));
      ok(`${key} @${width}: external links open safely`, external);
    });
  }
  // The owner's editor on the first church: canvas, the services list and the design panel.
  const token = await owner('welcome');
  const site = published.welcome;
  for (const width of WIDTHS) {
    const ctx = await browser.newContext({ viewport: { width, height: width < 600 ? 844 : 900 }, deviceScaleFactor: Number(process.env.REVIEW_SCALE || 1) });
    await ctx.route(/wa\.me|whatsapp|google\.com\/maps|youtube|facebook|paystack/, r => r.abort());
    await ctx.addInitScript(t => { try { localStorage.setItem('mystery_hub_session_token', t); } catch {} }, token);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/website-builder/edit/${site.id}`, { waitUntil: 'networkidle' }).catch(() => {});
    const frame = page.frameLocator('iframe').first();
    const ready = await frame.locator('.sc').waitFor({ timeout: 25000 }).then(() => true).catch(() => false);
    await sleep(1200);
    ok(`editor @${width}: the church canvas loads in the editor`, ready);
    await page.screenshot({ path: path.join(OUT, `editor-${width}.jpg`), type: 'jpeg', quality: 72 });
    if (ready) {
      await frame.locator('.sc-row').first().click().catch(() => {});
      await sleep(1200);
      await page.screenshot({ path: path.join(OUT, `editor-${width}-service.jpg`), type: 'jpeg', quality: 72 });
      const panel = await page.locator('.visual-context-fields').innerText().catch(() => '');
      ok(`editor @${width}: a service is edited as day and time, with no price field`, /Day or group/.test(panel) && /Time/.test(panel) && !/Price/.test(panel), panel.slice(0, 160));
      await page.getByRole('button', { name: 'Done' }).first().click().catch(() => {});
      await sleep(500);
      await page.getByRole('button', { name: /^Design$/ }).first().click().catch(() => {});
      await sleep(1200);
      const styles = await page.locator('[data-store-look] [role=radio]').count();
      ok(`editor @${width}: Design offers the three church styles`, styles === 3, styles);
      await page.screenshot({ path: path.join(OUT, `editor-${width}-design.jpg`), type: 'jpeg', quality: 72 });
      // A region edited in one place names that place: the photos open Images, Plan your visit opens its own area.
      await page.getByRole('button', { name: 'Done' }).first().click().catch(() => {});
      await sleep(500);
      await frame.locator('.sc-photos').first().click({ position: { x: 4, y: 4 } }).catch(() => {});
      await sleep(900);
      const notice = await page.locator('.visual-context-panel.is-notice').innerText().catch(() => '');
      ok(`editor @${width}: tapping the photos explains where flyers are changed`, /Photos & flyers/.test(notice) && /Open Images/.test(notice), notice.slice(0, 120));
      await page.screenshot({ path: path.join(OUT, `editor-${width}-photos-notice.jpg`), type: 'jpeg', quality: 72 });
      await page.getByRole('button', { name: 'Close' }).first().click().catch(() => {});
      await sleep(400);
      await frame.locator('#visit [data-visual-area="visit"]').first().click({ position: { x: 4, y: 4 } }).catch(() => {});
      await sleep(700);
      await page.getByRole('button', { name: 'Open Plan your visit' }).first().click().catch(() => {});
      await sleep(900);
      const area = await page.locator('[data-expect-editor]').innerText().catch(() => '');
      ok(`editor @${width}: Plan your visit opens What to expect with the saved notes`, /What to expect/.test(area) && (await page.locator('[data-expect-editor] input').count()) === CHURCHES.welcome.content.features.length, area.slice(0, 120));
      ok(`editor @${width}: church settings show office hours, not shop policies`, (await page.getByText('Church office hours').count()) > 0 && (await page.getByText(/returns/i).count()) === 0);
      await page.screenshot({ path: path.join(OUT, `editor-${width}-visit.jpg`), type: 'jpeg', quality: 72 });
    }
    await ctx.close();
  }
  // The same empty parts appear on the owner's editing canvas, ready to tap.
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 } });
    await ctx.addInitScript(t => { try { localStorage.setItem('mystery_hub_session_token', t); } catch {} }, owners.gathering);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/website-builder/edit/${published.gathering.id}`, { waitUntil: 'networkidle' }).catch(() => {});
    const frame = page.frameLocator('iframe').first();
    await frame.locator('.sc').waitFor({ timeout: 25000 }).catch(() => {});
    await sleep(800);
    ok('editor: empty Photos and scripture are shown on the canvas to fill in', await frame.locator('#photos').isVisible() && await frame.locator('.sc-verse').isVisible());
    await frame.locator('#photos').scrollIntoViewIfNeeded().catch(() => {});
    await page.screenshot({ path: path.join(OUT, 'editor-1280-empty-parts.jpg'), type: 'jpeg', quality: 72 });
    await ctx.close();
  }
  // Business Workspace: the church shortcuts open the editor on the matching area (same draft and publish steps).
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: Number(process.env.REVIEW_SCALE || 1) });
    await ctx.addInitScript(t => { try { localStorage.setItem('mystery_hub_session_token', t); } catch {} }, token);
    const page = await ctx.newPage();
    await page.goto(`${BASE}/my-business`, { waitUntil: 'networkidle' }).catch(() => {});
    const card = page.locator('[data-church-shortcuts]');
    const shown = await card.waitFor({ timeout: 20000 }).then(() => true).catch(() => false);
    ok('workspace: church Overview offers the weekly shortcuts', shown && /Service times/.test(await card.innerText()), shown ? (await card.innerText()).replace(/\s+/g, ' ').slice(0, 200) : 'not shown');
    if (shown) {
      await card.scrollIntoViewIfNeeded();
      await page.screenshot({ path: path.join(OUT, 'workspace-390.jpg'), type: 'jpeg', quality: 72 });
      await card.getByRole('button', { name: /Programme flyers/ }).click();
      const opened = await page.waitForURL(/website-builder\/edit\//, { timeout: 20000 }).then(() => true).catch(() => false);
      await sleep(1500);
      ok('workspace: the flyers shortcut opens the editor on Images', opened && (await page.getByText('Images & Media').count()) > 0);
      await page.screenshot({ path: path.join(OUT, 'workspace-390-opened.jpg'), type: 'jpeg', quality: 72 });
    }
    await ctx.close();
  }
  await browser.close();
  console.log(`\n${results.filter(Boolean).length}/${results.length} checks passed`);
  process.exitCode = results.every(Boolean) ? 0 : 1;
})().catch(error => { console.error(error); process.exitCode = 1; });
