import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { getPool, initDatabase } from '../../db/connection.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import { apiRouter } from '../../routes/api.js';
import { developerRouter, developerAdmin, developerTest, developerLive } from '../../routes/developers.js';
import { enforceOperatingMode } from '../../middleware/operatingMode.js';
import { previewVersion, testRoot } from '../../../shared/developerPreview.js';
import {
  account,
  purchase,
  post,
  transaction,
  confirm,
  settle,
  liveObservation,
  type Context,
} from '../../developer/core.js';
import { exposure, eligibleRow } from '../../developer/access.js';
import { deliver, sign, subscribe } from '../../developer/hooks.js';
import { SupplierFundingStore } from '../../db/supplierFundingStore.js';
const url = process.env.MYSTERY_COMMERCIAL_POSTGRES_URL;
test('commercial limits and mode default closed', () => {
  const ctx = {
    config: { limit: 3 },
    row: { limits: { reserved: 1000, pending: 2, delayed: 1, order: 600 }, reserved: 500 },
  } as unknown as Context;
  exposure(ctx, 500, 1, 0, true);
  for (const [amount, open, slow] of [
    [501, 1, 0],
    [499, 2, 0],
    [499, 1, 1],
    [601, 0, 0],
  ])
    assert.throws(() => exposure(ctx, amount, open, slow, true));
  assert.equal(eligibleRow({ membership: 'approved' }), false);
});
test('commercial admission, recipient evidence and reconciliation', { skip: !url }, async (t) => {
  assert.equal(process.env.DATABASE_URL, undefined);
  assertSafeTestDatabase({ NODE_ENV: 'test', DATABASE_URL: url, MYSTERY_TEST_DATABASE_OPT_IN: 'true' });
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: url,
    DATABASE_SSL: 'false',
    MYSTERY_TEST_DATABASE_OPT_IN: 'true',
    PLATFORM_OPERATING_MODE: 'DATA_ONLY',
    VITE_WEBSITE_PRESENTATION: 'DATA_ONLY_WEBSITE',
  });
  const pool = getPool()!;
  t.after(async () => {
    await pool.end();
  });
  assert.equal((await pool.query("SELECT to_regclass('public.users') AS name")).rows[0].name, null);
  await initDatabase();
  await initDatabase();
  const app = express();
  app.use(enforceOperatingMode, express.json());
  app.use(testRoot, developerTest);
  app.use('/api/developers/live/v1', developerLive);
  app.use('/api/developers', developerRouter);
  app.use('/api/admin/developers', developerAdmin);
  app.use('/api', apiRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  t.after(() => {
    server.close();
  });
  const host = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  async function call(path: string, token = '', body?: unknown, status = 200) {
    const res = await fetch(host + path, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json();
    assert.equal(res.status, status, path + ' ' + (data.error || ''));
    return data;
  }
  const root = '/api/developers/',
    adm = '/api/admin/developers/',
    auth = '/api/auth/';
  const sender = '0240000001',
    password = randomUUID();
  const create = (phone: string) =>
    call(auth + 'register', '', { name: 'Synthetic tester', identifier: phone, password }, 201);
  const a = await create(sender),
    b = await create('0240000002'),
    staff = await create('0240000003');
  await pool.query("UPDATE users SET role='admin' WHERE id=$1", [staff.user.id]);
  const customer = (await call(auth + 'login', '', { identifier: sender, password })).token;
  const terms = { accepted: true, terms: previewVersion };
  await call(root + 'profile', '', undefined, 401);
  await call(adm, customer, undefined, 403);
  await call(root + 'activate', customer, terms, 403);
  await call(root + 'keys/create', customer, { label: 'Example' }, 403);
  const { code } = await call(root + 'verification', customer, {});
  await call(adm + 'verify', staff.token, { code, sender: '0240000002' }, 409);
  await call(adm + 'verify', staff.token, { code, sender });
  await call(adm + 'verify', staff.token, { code, sender }, 409);
  assert.equal((await call(root + 'profile', a.token)).verified, true);
  await call(root + 'activate', customer, { ...terms, terms: 'old' }, 422);
  const [one, two] = await Promise.all([
    call(root + 'activate', a.token, terms),
    call(root + 'activate', customer, terms),
  ]);
  assert.equal(one.accepted_at, two.accepted_at);
  assert.ok(one.active);
  const owner = a.user.id;
  const workspace = (q: any, status = 200) =>
    call(root + 'workspace', customer, { env: 'live', password, ...q }, status);
  const admin = (q: any, status = 200) =>
    call(adm + 'operations', staff.token, { env: 'live', owner, password, ...q }, status);
  Object.assign(process.env, {
    DEVELOPER_LIVE: 'true',
    DEVELOPER_TERMS_VERSION: 'pilot-1',
    DEVELOPER_TERMS_URL: 'https://example.org/test',
    DEVELOPER_LIVE_KEYS: 'true',
    DEVELOPER_LIVE_ORDERS: 'true',
    DEVELOPER_WEBHOOKS: 'true',
    DEVELOPER_HOOK_MASTER: randomUUID(),
  });
  const request = { action: 'terms', version: 'pilot-1', accepted: true };
  const keyReq = { environment: 'live', label: 'Synthetic', password };
  const issue = (status = 200) => call(root + 'keys/create', customer, keyReq, status);
  const live = async (token: string, route: string, status = 200, body?: object) => {
    const res = await fetch(host + root + 'live/v1/' + route, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.status, status, route);
    return res.json();
  };
  await t.test(
    'disabled, pilot and unrestricted modes are distinct and staff authorization is mandatory',
    async () => {
      await workspace(request, 403);
      process.env.DEVELOPER_COMMERCIAL_MODE = 'pilot';
      await issue(403);
      await workspace(request, 403);
      await workspace({ action: 'deposit', amount: 500, method: 'manual', fee: 0 }, 403);
      const profile = await admin({ action: 'commercialDetail' });
      const control = {
        ...profile.control,
        membership: 'approved',
        limits: { order: 500, daily: 1000, rate: 5 },
      };
      const save = { action: 'commercialSave', revision: profile.revision, control };
      await call(adm + 'operations', customer, { ...save, env: 'live', owner }, 403);
      await admin({ ...save, password: 'incorrect' }, 403);
      const approved = await admin(save);
      assert.equal(approved.control.membership, 'approved');
      await admin(save, 409);
      await workspace(request);
      const { secret } = await issue();
      await live(secret, 'ping');
      await live(secret, 'recipients/check', 422, {
        scenario: 'success',
        package_id: 'mtn-standard-1gb',
        recipient: sender,
      });
      await live(secret, 'recipients/check', 503, { package_id: 'mtn-standard-1gb', recipient: sender });
      await live(secret, 'orders/' + randomUUID() + '/confirm', 422, { recipient: sender });
      await live(secret, 'orders');
      await live(secret, 'ping', 429);
      process.env.DEVELOPER_COMMERCIAL_MODE = 'disabled';
      await live(secret, 'ping', 403);
      process.env.DEVELOPER_COMMERCIAL_MODE = 'general';
      assert.equal(eligibleRow({ membership: 'standard' }), true);
      assert.equal(eligibleRow({ membership: 'revoked' }), false);
      process.env.DEVELOPER_COMMERCIAL_MODE = 'pilot';
      const removed = await admin({
        ...save,
        revision: approved.revision,
        control: { ...control, membership: 'standard' },
      });
      await live(secret, 'ping', 401);
      await issue(403);
      await admin({ ...save, revision: removed.revision, control: { ...control, limits: { order: 500 } } });
      assert.equal((await admin({ action: 'commercialList' })).items.length, 1);
    },
  );
  const product = 'mtn-standard-1gb';
  const body = { recipient: sender, package_id: product, version: 1 };
  function simulate(ctx: Context, state = 'unverified') {
    Object.assign(ctx.config, {
      cost: 370,
      qualified: true,
      purchases: true,
      verification: true,
      delayed: true,
      automatic: true,
    });
    ctx.row.offer = {
      candidate: { recipient: '+233240000001' },
      packageId: product,
      state,
      delayed: ['unverified', 'pending'].includes(state),
      product: { costMinor: 370 },
      mappingVersion: 'fixture-v1',
      observedAt: Date.now(),
    };
  }
  const run = <T>(fn: (ctx: Context) => Promise<T>, state?: string) =>
    transaction(async (c) => {
      const ctx = await account(c, owner, 'live');
      simulate(ctx, state);
      return fn(ctx);
    });
  await run((ctx) => post(ctx, 'credit', 3000, randomUUID()));
  const original = SupplierFundingStore.checkDeveloperCapacity;
  t.after(() => {
    SupplierFundingStore.checkDeveloperCapacity = original;
  });
  SupplierFundingStore.checkDeveloperCapacity = async () => {};
  await t.test(
    'qualified evidence, outage, pending, stale quote, stricter policy and duplicate confirmation',
    async () => {
      for (const state of ['unknown', 'unavailable', 'suspended', 'ineligible', 'invalid'])
        await assert.rejects(run((ctx) => purchase(ctx, body, randomUUID()), state));
      await assert.rejects(
        run(async (ctx) => {
          ctx.row.offer.observedAt -= 65000;
          return liveObservation(ctx, '+233240000001', product);
        }),
      );
      await assert.rejects(run((ctx) => purchase(ctx, { ...body, policy: 'verified_only' }, randomUUID())));
      const pending = await run((ctx) => purchase(ctx, body, 'pending-001'), 'pending');
      assert.ok('id' in pending);
      assert.equal(pending.financial, 'not_charged');
      await assert.rejects(run((ctx) => confirm(ctx, pending.id), 'verified'));
      await assert.rejects(
        run(async (ctx) => {
          ctx.config.price++;
          return confirm(ctx, pending.id);
        }, 'pending'),
      );
      await pool.query(
        "UPDATE mysteryhub_developers.purchases SET created_at=now()-interval '6 minutes' WHERE id=$1",
        [pending.id],
      );
      await assert.rejects(run((ctx) => confirm(ctx, pending.id), 'pending'));
      const quote = await run((ctx) => purchase(ctx, body, 'confirmed-001'));
      assert.ok('id' in quote);
      const results = await Promise.all([
        run((ctx) => confirm(ctx, quote.id)),
        run((ctx) => confirm(ctx, quote.id)),
      ]);
      assert.equal(results[0].financial, 'reserved');
      assert.equal(results[1].id, quote.id);
      assert.equal(
        (
          await pool.query(
            "SELECT count(*)::int FROM mysteryhub_developers.entries WHERE reference=$1 AND kind='reserve'",
            [quote.id],
          )
        ).rows[0].count,
        1,
      );
      await assert.rejects(
        run((ctx) => purchase(ctx, { ...body, recipient: '0240000002' }, 'confirmed-001')),
      );
      const d = await admin({ action: 'commercialDetail' });
      await admin({
        action: 'commercialSave',
        control: { ...d.control, membership: 'suspended' },
        revision: d.revision,
      });
      await issue(403);
      await run(async (ctx) => {
        assert.equal(+ctx.row.reserved, 409);
        const o = (
          await ctx.c.query('SELECT * FROM mysteryhub_developers.purchases WHERE id=$1 FOR UPDATE', [
            quote.id,
          ])
        ).rows[0];
        await settle(ctx, o, 'cancelled');
        await settle(ctx, o, 'cancelled');
        assert.equal(+ctx.row.reserved, 0);
        assert.equal(+ctx.row.available, 3000);
      });
      const fresh = await admin({ action: 'commercialDetail' });
      await admin({ action: 'commercialSave', control: d.control, revision: fresh.revision });
      await run(async (ctx) => {
        ctx.row.policy = 'accept_delayed';
        const r = await purchase(ctx, body, 'automatic-01');
        assert.ok('id' in r);
        assert.equal(r.status, 'verification_pending');
      });
      await run(async (ctx) => {
        ctx.row.offer.candidate.recipient = '+233240000002';
        const r = await purchase(ctx, { ...body, recipient: '0240000002' }, 'verified-01');
        assert.ok('id' in r);
        assert.equal(r.status, 'accepted');
      }, 'verified');
    },
  );
  await t.test('webhook signatures, retries, replay identity and subscription rotation', async () => {
    const sub = await workspace({
      action: 'hook',
      url: 'https://receiver.example.org/api',
      events: ['endpoint.test'],
    });
    await workspace({ action: 'sample' });
    const ids = new Set();
    const receive = async (_: URL, raw: string, h: Record<string, string>) => {
      const ts = h['X-MH-Timestamp'];
      assert.equal(sign(sub.secret, ts, raw), h['X-MH-Signature']);
      assert.ok(Math.abs(Date.now() / 1000 - Number(ts)) < 300);
      const payload = JSON.parse(raw);
      ids.add(payload.id);
      assert.deepEqual(payload.data, { test: true });
      return 'HTTP 200';
    };
    await deliver(async () => 'HTTP 503');
    await pool.query("UPDATE mysteryhub_developers.deliveries SET next_try=now() WHERE state='queued'");
    await deliver(receive);
    const e = (await workspace({ action: 'summary', view: 'webhooks' })).events[0];
    assert.equal(e.state, 'delivered');
    assert.equal(e.attempt_history.length, 2);
    await workspace({ action: 'replay', id: e.id });
    await deliver(receive);
    assert.equal(ids.size, 1);
    await workspace({ action: 'replay', id: e.id });
    const next = await workspace({
      action: 'hook',
      url: 'https://receiver.example.org/rotate',
      events: ['endpoint.test'],
    });
    assert.notEqual(sub.secret, next.secret);
    await deliver(async () => {
      throw new Error('Cancelled event should not deliver');
    });
    assert.equal((await workspace({ action: 'summary', view: 'webhooks' })).events[0].state, 'cancelled');
  });
});
