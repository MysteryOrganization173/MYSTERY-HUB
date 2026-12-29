import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, directory, head, remember, resolveTool, search } from '../../../src/tools/registry';
import { discovery, toolsHtml } from '../../../src/tools/discovery';
import { change, filename, groups, initial, layout, move, validate } from '../../../src/tools/model';
import { readFileSync } from 'node:fs';

const pages = [1, 2, 3].map((n) => ({ source: 0, n, key: n, angle: 0 }));
test('Only available tools participate and ids, paths and titles are unique', () => {
  assert.equal(catalog.length, 8);
  for (const key of ['id', 'path', 'title', 'description'] as const)
    assert.equal(new Set(catalog.map((t) => t[key])).size, catalog.length);
  for (const t of catalog) {
    assert.equal(resolveTool(t.path + '/'), t);
    assert.ok(t.related.every((id) => catalog.some((tool) => tool.id === id)));
  }
  assert.equal(resolveTool('/tools/merge-pdf/project'), undefined);
});
test('Search ranks common phrases and tolerates small typos', () => {
  for (const [i, phrases] of [
    ['pictures to pdf', 'turn pictures into PDF', 'photos into document', 'make assignment pdf'],
    ['join documents', 'combine pdfs', 'combine certificates', 'merg pdf', 'megre pdf'],
    ['cut pdf'],
    ['turn pdf into pictures', 'change pdf to picture'],
    ['change page order', 'arrange my documents'],
    ['turn sideways', 'turn pdf sideways'],
    ['extract page'],
    ['remove page'],
  ].entries())
    for (const phrase of phrases) assert.equal(search(phrase)[0]?.id, catalog[i].id, phrase);
  for (const brand of ['Mystery Tools', 'MysteryTools', 'MTools', 'M Tools', 'M2s', 'Mystery Hub Tools'])
    assert.equal(search(brand).length, 8);
  assert.equal(search('make photo 50kb').length, 0);
});
test('Recent tools move to front and favourites toggle', () => {
  assert.deepEqual(remember(['rotate-pdf', 'merge-pdf'], 'merge-pdf'), ['merge-pdf', 'rotate-pdf']);
  assert.deepEqual(remember(['rotate-pdf'], 'rotate-pdf', true), []);
});
test('Split groups use one-based inclusive page numbers', () => {
  assert.deepEqual(groups('1, 3 - 5', 5), [[0], [2, 3, 4]]);
  assert.deepEqual(groups('2', 3, 'Every N pages'), [[0, 1], [2]]);
  assert.deepEqual(groups('', 2, 'Single pages'), [[0], [1]]);
});
test('Invalid and overlapping ranges and bad intervals fail', () => {
  for (const bad of ['', '3-1', '1,', '2,2', '1-3,3-4', '0', '0-2', '5', '1.5', 'a'])
    assert.throws(() => groups(bad, 4));
  for (const bad of ['0', '-1', '1.2', '6', '']) assert.throws(() => groups(bad, 5, 'Every N pages'));
});
test('Reorder, duplicate, delete and rotate without changing source', () => {
  const moved = move(pages, 2, 0);
  const copy = change(moved, [3], 'Duplicate');
  assert.deepEqual(
    copy.map((p) => p.n),
    [3, 3, 1, 2],
  );
  assert.equal(new Set(copy.map((p) => p.key)).size, 4);
  const turned = change(copy, [3], 'Rotate', 270);
  assert.equal(turned[1].angle, 0);
  assert.equal(change(turned, [3], 'Rotate')[0].angle, 0);
  assert.deepEqual(
    change(turned, [3], 'Remove'),
    moved.map((p, i) => (i ? p : copy[1])),
  );
  assert.deepEqual(
    pages.map((p) => p.n),
    [1, 2, 3],
  );
});
test('Safe output stems and header checks', () => {
  assert.equal(filename(' exam/1.PDF '), 'exam-1');
  assert.equal(filename('   '), 'Mystery Tools');
  assert.throws(() => validate(new Uint8Array(), false), /empty/);
  assert.throws(() => validate(new TextEncoder().encode('<svg>'), true), /JPG/);
  assert.equal(validate(new Uint8Array([255, 216, 255]), true), 'jpeg');
  assert.throws(() => validate(new Uint8Array([255, 216, 255]), false), /valid PDF/);
});
test('Fit, fill and orientation preserve proportions', () => {
  const fit = layout(600, 200, initial);
  assert.equal(fit.width, 841.89);
  assert.equal(fit.w, fit.width - 28);
  assert.ok(Math.abs(fit.w / fit.h - 3) < 1e-10);
  const fill = layout(600, 200, { ...initial, fit: 'Fill', direction: 'Portrait', margin: 'None' });
  assert.ok(fill.w > fill.width);
  assert.ok(Math.abs(fill.h - fill.height) < 1e-10);
});
const full = { VITE_WEBSITE_PRESENTATION: 'FULL_WEBSITE', VITE_TOOLS_ENABLED: 'true' };
test('Discovery fails closed for recovery, disabled and data-only builds', () => {
  for (const env of [
    {},
    { ...full, VITE_TOOLS_ENABLED: 'false' },
    { ...full, VITE_DATABASE_PROVISIONAL_RECOVERY: 'true' },
    { ...full, VITE_WEBSITE_PRESENTATION: 'DATA_ONLY_WEBSITE' },
  ]) {
    assert.doesNotMatch(discovery(env).sitemap, /tools/);
  }
  const { paths, sitemap } = discovery(full);
  assert.doesNotMatch(sitemap, /admin|orders<\/loc>.*private|wallet|console|checkout|account\//);
  assert.equal(paths.length, new Set(paths).size);
  assert.ok(paths.includes('/developers/docs'));
});
test('Visible HTML, social metadata and JSON-LD use the registry', () => {
  for (const t of [directory, ...catalog]) {
    const html = toolsHtml(readFileSync('index.html', 'utf8'), t, true);
    assert.equal(html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1], t.name);
    assert.ok(html.includes('rel="canonical" href="' + head(t).url + '"'));
    assert.ok(html.includes('property="og:url" content="' + head(t).url + '"'));
    assert.ok(discovery(full).paths.includes(t.path));
    const graph = JSON.parse(html.match(/<script id="mt-schema"[^>]*>(.*?)<\/script>/)![1]);
    assert.equal(graph['@graph'][0].itemListElement.at(-1).item, head(t).url);
  }
});

import { allowTools } from '../../../src/tools/routes';
import { resolveStorefrontStatus } from '../../../src/utils/storefrontStatus';

test('Presentation gates new Tools access independently of payments, without dropping active projects on transient outages', () => {
  const full = {
    mode: 'DATA_ONLY',
    databaseAvailable: true,
    revision: 'fixture',
    newPaystackPayments: false,
    presentation: 'FULL_WEBSITE',
  };
  const status = resolveStorefrontStatus(full, undefined);
  assert.equal(allowTools(status, undefined), true);
  const outage = resolveStorefrontStatus(undefined, undefined);
  assert.equal(allowTools(outage, undefined), false);
  assert.equal(allowTools(outage, undefined, true), true);
  assert.equal(allowTools(outage, 'FULL_WEBSITE'), true);
  for (const deployed of [undefined, 'FULL_WEBSITE']) {
    const restricted = resolveStorefrontStatus({ ...full, presentation: 'DATA_ONLY_WEBSITE' }, deployed);
    assert.equal(allowTools(restricted, deployed, true), false);
    assert.equal(allowTools(resolveStorefrontStatus(full, deployed, true), deployed, true), false);
  }
});
