import assert from 'node:assert/strict';
import { test } from 'node:test';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { articles, families } from '../../../src/developers/content.js';
import {
  base,
  developerPath,
  reference,
  sandbox,
  pricing,
  product,
  pageNames,
} from '../../../src/developers/routes.js';
import { initial, simulate, rate, example, operations, request } from '../../../src/developers/model.js';
import { resolveStorefrontStatus } from '../../../src/utils/storefrontStatus.js';
import { websiteInformationPath } from '../../../shared/websitePresentation.js';
import { enforceOperatingMode } from '../../middleware/operatingMode.js';

const pages = [base, reference, sandbox, pricing, product, ...articles.map((a) => a.url)];
test('only explicit data pages in restricted presentation, no owner or editor previews', () => {
  const offline = resolveStorefrontStatus(undefined, undefined);
  assert.equal(offline.operating.newPaystackPayments, false);
  assert.equal(new Set(pages).size, pages.length);
  for (const path of [...pages, ...families.slice(1).map((f) => base + '/apis/' + f.slug)]) {
    const query = new URLSearchParams();
    assert.equal(developerPath(offline.presentation, path, query), true, path);
    assert.equal(developerPath('DATA_ONLY_WEBSITE', path + '/', query), pages.includes(path), path);
    assert.equal(websiteInformationPath('FULL_WEBSITE', path, query), false, path);
    for (const key of [
      'owner_preview',
      'isolated_template_preview',
      'preview_template_id',
      'editor_channel',
      'editor_site',
    ])
      for (const mode of ['FULL_WEBSITE', 'DATA_ONLY_WEBSITE'] as const)
        assert.equal(developerPath(mode, path, new URLSearchParams({ [key]: 'test' })), false);
  }
  for (const path of [
    '/developers/wallet',
    '/developers/apis',
    '/developers/docs/unknown',
    '/developers/api/orders',
    '/api/developers',
  ])
    assert.equal(developerPath('FULL_WEBSITE', path, new URLSearchParams()), false);
});
test('data-only server opens just public developer HTML reads', async (t) => {
  process.env.PLATFORM_OPERATING_MODE = 'DATA_ONLY';
  process.env.VITE_WEBSITE_PRESENTATION = 'DATA_ONLY_WEBSITE';
  const app = express();
  app.use(enforceOperatingMode);
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  t.after(() => {
    server.close();
    delete process.env.PLATFORM_OPERATING_MODE;
    delete process.env.VITE_WEBSITE_PRESENTATION;
  });
  await new Promise<void>((resolve) => server.once('listening', resolve));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  for (const path of Object.keys(pageNames)) {
    for (const method of ['GET', 'HEAD'])
      assert.equal((await fetch(origin + path, { method })).status, 204, path);
    assert.equal((await fetch(origin + path, { method: 'POST' })).status, 404, path);
  }
  for (const path of [
    base + '?owner_preview=1',
    base + '/console/private',
    ...families.slice(1).map((f) => base + '/apis/' + f.slug),
  ])
    assert.equal((await fetch(origin + path)).status, 404, path);
  for (const path of ['/api/developers/orders', '/api/developers/balance', '/api/finance/topups', '/wallet'])
    assert.equal((await fetch(origin + path)).status, 503, path);
});
test('simulator accepts once, replays safely and settles only on a status check', () => {
  const start = initial();
  for (const reason of ['invalid', 'insufficient', 'missing', 'duplicate'] as const) {
    const r = simulate(start, 'order', reason);
    assert.ok(r.code >= 400);
    assert.equal(r.next, start);
  }
  for (const outcome of ['success', 'failed', 'uncertain', 'pending'] as const) {
    const placed = simulate(start, 'order', outcome).next;
    assert.equal(placed.balance, 75);
    assert.equal(placed.orders[0].status, outcome === 'uncertain' ? 'unknown' : 'pending');
    assert.equal(simulate(placed, 'order', 'duplicate', 'Telecel').next, placed);
    const checked = simulate(placed, 'status').next;
    assert.equal(checked.balance, outcome === 'failed' ? 100 : 75);
    assert.equal(
      checked.orders[0].status,
      { failed: 'failed', success: 'delivered', uncertain: 'unknown', pending: 'pending' }[outcome],
    );
    assert.equal(simulate(checked, 'status').next, checked);
    assert.equal(simulate(checked, 'order', 'duplicate').next, checked);
    assert.deepEqual(simulate(checked, 'event').data, simulate(checked, 'event').body);
  }
  assert.deepEqual(start, initial());
  let state = start;
  for (let i = 0; i < 4; i++) state = simulate(state, 'order').next;
  assert.equal(state.balance, 0);
  assert.equal(simulate(state, 'order').code, 409);
  assert.equal(simulate(state, 'order', 'duplicate').next, state);
});
test('illustrations use reserved host and preview rate stays separate', () => {
  assert.equal(rate, 'GH₵4.09');
  for (const [op] of operations)
    for (const lang of ['cURL', 'JavaScript', 'Python'])
      assert.match(request(example(op), lang), /https:\/\/example\.invalid\/example\//);
});

test('settling an earlier failed purchase returns credits only once and keeps the newest order intact', () => {
  const first = simulate(initial(), 'order', 'failed').next;
  const both = simulate(first, 'order', 'success').next;
  const track = (s: typeof both) => simulate(s, 'status', 'success', 'MTN', first.orders[0].id).next;
  const checked = track(both);
  assert.equal(checked.balance, 75);
  assert.equal(checked.orders[0].status, 'failed');
  assert.equal(checked.orders[1], both.orders[1]);
  assert.equal(track(checked), checked);
});
