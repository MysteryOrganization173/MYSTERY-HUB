import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { AuthStore } from '../../db/authStore.js';
import { FinanceStore } from '../../db/financeStore.js';
import { enforceOperatingMode } from '../../middleware/operatingMode.js';
import { adminServiceControlRouter } from '../../routes/serviceControlApi.js';
import { mountDatabaseMode } from '../../services/databaseReadiness.js';
import { recoverySeasonalStatus } from '../../routes/seasonalApi.js';
import { operatingStatus } from '../../services/operatingMode.js';
import { websitePresentation } from '../../services/websitePresentation.js';
import { resolveStorefrontStatus } from '../../../src/utils/storefrontStatus.js';
import { websiteInformationPath } from '../../../shared/websitePresentation.js';

const status = { mode: 'FULL_PLATFORM', revision: 'fixture', newPaystackPayments: false, databaseAvailable: true };

test('website visibility can change independently of readiness and payment authority', () => {
  for (const raw of [undefined, null, 'bad JSON', {...status, databaseAvailable: false}, {...status, presentation: 'bad'}, {...status, revision: 'unavailable'}]) {
    const result = resolveStorefrontStatus(raw, undefined);
    assert.equal(result.presentation, 'FULL_WEBSITE');
    assert.deepEqual(result.operating, { mode: 'DATA_ONLY', revision: 'unavailable', newPaystackPayments: false });
  }
  for (const presentation of ['FULL_WEBSITE', 'DATA_ONLY_WEBSITE'] as const) {
    const healthy = resolveStorefrontStatus({...status, presentation}, undefined);
    assert.equal(healthy.presentation, presentation);
    assert.equal(healthy.operating.mode, 'FULL_PLATFORM');
    assert.equal(healthy.operating.newPaystackPayments, false);
    const unavailable = resolveStorefrontStatus(null, presentation);
    assert.equal(unavailable.presentation, presentation);
    assert.equal(unavailable.operating.mode, 'DATA_ONLY');
  }
  assert.equal(resolveStorefrontStatus({...status, presentation: 'DATA_ONLY_WEBSITE'}, 'FULL_WEBSITE').presentation, 'FULL_WEBSITE');
  assert.equal(resolveStorefrontStatus({...status, presentation: 'FULL_WEBSITE'}, 'typo').presentation, 'DATA_ONLY_WEBSITE');
  const recovery = resolveStorefrontStatus({...status, presentation: 'FULL_WEBSITE', provisionalRecovery: true}, 'FULL_WEBSITE');
  assert.equal(recovery.provisionalRecovery, true);
  assert.equal(recovery.operating.revision, 'unavailable');
  assert.equal(resolveStorefrontStatus({...status, presentation: 'FULL_WEBSITE'}, 'FULL_WEBSITE', true).provisionalRecovery, true);
});

test('only public storefront pages gain visibility, while owner previews retain their gate', () => {
  for (const path of ['/app', '/app/', '/app/index.html']) {
    assert.equal(websiteInformationPath('DATA_ONLY_WEBSITE', path, new URLSearchParams()), true, path);
    assert.equal(websiteInformationPath('DATA_ONLY_WEBSITE', path, new URLSearchParams('owner_preview=1')), false, path);
  }
  assert.equal(websiteInformationPath('DATA_ONLY_WEBSITE', '/app/private', new URLSearchParams()), false);
  for (const path of ['/about', '/website-builder', '/marketplace', '/creative-studio', '/results-checkers', '/airtime', '/afa']) {
    assert.equal(websiteInformationPath('FULL_WEBSITE', path, new URLSearchParams()), true, path);
    assert.equal(websiteInformationPath('DATA_ONLY_WEBSITE', path, new URLSearchParams()), false, path);
  }
  for (const path of ['/website-builder/edit/a', '/sites/private', '/my-business/orders', '/wallet', '/marketplace/item', '/g/private', '/countdown']) {
    assert.equal(websiteInformationPath('FULL_WEBSITE', path, new URLSearchParams()), false, path);
  }
  for (const param of ['owner_preview', 'isolated_template_preview', 'preview_template_id', 'editor_site', 'editor_channel']) {
    assert.equal(websiteInformationPath('FULL_WEBSITE', '/website-builder', new URLSearchParams({[param]: 'test'})), false, param);
  }
});

test('presentation Admin requires an active admin and a revision, rejects failed storage, and preserves API gates', async t => {
  const app = express();
  const ready = mountDatabaseMode(app, {maintenance: false, expectedName: 'synthetic_test'}, async () => false);
  assert.equal(await ready(), false);
  app.use(enforceOperatingMode, express.json());
  app.use('/api/admin/service-control', adminServiceControlRouter);
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const call = (path: string, token?: string, body?: object) => fetch(origin + path, {
    method: body ? 'POST' : 'GET',
    headers: { ...(token ? {authorization: 'Bearer ' + token} : {}), ...(body ? {'content-type': 'application/json'} : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  for (const role of ['admin', 'customer'] as const) {
    await AuthStore.createUser({id: 'storefront-' + role, name: 'Synthetic user', email: role + '@example.test', phone: null, passwordHash: 'synthetic', role});
    await AuthStore.createSession('storefront-' + role, 'synthetic-' + role);
  }
  process.env.PLATFORM_OPERATING_MODE = 'DATA_ONLY';
  process.env.PAYSTACK_NEW_CHECKOUT_ENABLED = 'false';
  t.after(() => {
    delete process.env.PLATFORM_OPERATING_MODE;
    delete process.env.PAYSTACK_NEW_CHECKOUT_ENABLED;
    delete process.env.VITE_WEBSITE_PRESENTATION;
  });
  const endpoint = '/api/admin/service-control/website-presentation';
  const input = {presentation: 'DATA_ONLY_WEBSITE', confirmation: 'DATA_ONLY_WEBSITE', expectedRevision: 'default'};
  assert.equal((await call(endpoint, undefined, input)).status, 401);
  assert.equal((await call(endpoint, 'synthetic-customer', input)).status, 403);
  assert.equal((await call('/website-builder')).status, 204);
  assert.equal((await call('/website-builder?owner_preview=1')).status, 503);
  assert.equal((await call('/website-builder', undefined, {})).status, 503);
  assert.equal((await call('/api/marketplace/products?presentation=FULL_WEBSITE')).status, 503);
  assert.equal((await call('/api/finance/transfer', undefined, {})).status, 503);
  assert.equal((await call(endpoint, 'synthetic-admin', {...input, confirmation: 'yes'})).status, 400);
  assert.equal((await call(endpoint, 'synthetic-admin', {...input, newPaystackPayments: true})).status, 400);
  const before = await operatingStatus();
  const response = await call(endpoint, 'synthetic-admin', input);
  assert.equal(response.status, 200);
  const saved = await response.json();
  assert.equal(saved.presentation, 'DATA_ONLY_WEBSITE');
  assert.equal((await call('/website-builder')).status, 503);
  assert.equal((await call('/data')).status, 204);
  for (const path of ['/app', '/app/', '/app/index.html']) assert.equal((await call(path)).status, 204, path);
  for (const path of ['/app?owner_preview=1', '/app?isolated_template_preview=1', '/app/private', '/wallet', '/marketplace']) assert.equal((await call(path)).status, 503, path);
  assert.equal((await call('/results-checkers?order=MH-fixture')).status, 204);
  assert.equal((await call(endpoint, 'synthetic-admin', input)).status, 409);
  assert.deepEqual(await operatingStatus(), before);
  assert.equal(before.newPaystackPayments, false);
  process.env.VITE_WEBSITE_PRESENTATION = 'FULL_WEBSITE';
  assert.equal(await websitePresentation(false), 'FULL_WEBSITE');
  assert.equal((await call('/website-builder')).status, 204);
  assert.equal((await call(endpoint, 'synthetic-admin', {...input, expectedRevision: saved.revision})).status, 409);
  delete process.env.VITE_WEBSITE_PRESENTATION;
  const failedRead = t.mock.method(FinanceStore, 'readConfig', async () => { throw new Error('database down'); });
  assert.equal((await call(endpoint, 'synthetic-admin')).status, 503);
  failedRead.mock.restore();
  const failedSave = t.mock.method(FinanceStore, 'transaction', async () => { throw new Error('database down'); });
  const failed = await call(endpoint, 'synthetic-admin', {presentation: 'FULL_WEBSITE', confirmation: 'FULL_WEBSITE', expectedRevision: saved.revision});
  assert.equal(failed.status, 503);
  assert.match((await failed.json()).error, /Nothing was changed/);
  failedSave.mock.restore();
  assert.equal(await websitePresentation(), 'DATA_ONLY_WEBSITE');
});

test('database maintenance intercepts presentation and protected routes before app middleware', async () => {
  const app = express();
  mountDatabaseMode(app, {maintenance: true, expectedName: 'synthetic_test'}, async () => false);
  app.use(enforceOperatingMode);
  app.all('*', (_req, res) => res.sendStatus(204));
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  try {
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    for (const path of ['/website-builder','/wallet','/api/operating-mode','/api/admin/service-control/website-presentation','/api/webhooks/paystack']) {
      const result = await fetch(origin + path);
      assert.equal(result.status, 503, path);
      assert.ok(result.headers.get('retry-after'), path);
    }
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});


test('recovery seasonal status serves calendar only, while protected requests remain closed', async t => {
  const saved = process.env.SEASONAL_EXPERIENCE;
  process.env.SEASONAL_EXPERIENCE = 'christmas-2026';
  t.after(() => { if (saved === undefined) delete process.env.SEASONAL_EXPERIENCE; else process.env.SEASONAL_EXPERIENCE = saved; });
  const app = express();
  app.get('/api/seasonal/status', recoverySeasonalStatus);
  mountDatabaseMode(app, { maintenance: true, expectedName: undefined, offlineStorefront: true }, async () => { throw new Error('Unexpected DB probe'); });
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>(resolve => server.once('listening', resolve));
  t.after(() => new Promise<void>(resolve => server.close(() => resolve())));
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const response = await fetch(origin + '/api/seasonal/status');
  assert.equal(response.status, 200);
  const season = await response.json();
  assert.equal(season.scheduledPack, 'christmas-2026');
  assert.equal(season.greetings.createPath, null);
  for (const [path, method] of [['/api/seasonal/status','POST'], ['/api/auth/login','POST'], ['/api/webhooks/paystack','POST'], ['/api/orders/my-orders','GET']]) {
    assert.equal((await fetch(origin + path, { method })).status, 503, path);
  }
  assert.equal((await fetch(origin + '/ready')).status, 503);
});
