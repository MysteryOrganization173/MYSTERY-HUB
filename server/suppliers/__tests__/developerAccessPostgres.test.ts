import {
  createDeveloperOtpProvider,
  developerOtpMessage,
  developerOtpProvider,
  OtpProviderError,
} from '../../sms/developerOtp.js';
import { updateAccountProfile } from '../../services/accountSecurity.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { getPool, initDatabase } from '../../db/connection.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import { AuthStore } from '../../db/authStore.js';
import { apiRouter } from '../../routes/api.js';
import { developerRouter, developerTest, developerAdmin } from '../../routes/developers.js';
import { enforceOperatingMode } from '../../middleware/operatingMode.js';
import { previewVersion, testRoot } from '../../../shared/developerPreview.js';
import { randomUUID } from 'node:crypto';
const url = process.env.MYSTERY_DEVELOPER_POSTGRES_URL;
test('isolated PostgreSQL developer journey and authorization boundaries', { skip: !url }, async (t) => {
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
  const issue = async (token: string) =>
    (await call(root + 'keys/create', token, { label: 'Integration' })).secret;
  const secret = await issue(customer);
  await call(testRoot + '/ping', 'malformed', undefined, 401);
  await call(testRoot + '/ping', customer, undefined, 401);
  for (const op of ['ping', 'networks', 'packages'])
    assert.equal((await call(testRoot + '/' + op, secret)).environment, 'test');
  await call(auth + 'me', secret, undefined, 401);
  await call('/api/payments/initialize', secret, {}, 401);
  await call(root + 'profile', secret, undefined, 401);
  const p = await call(root + 'profile', customer);
  assert.equal(p.activity.length, 3);
  assert.ok(p.keys[0].last_used_at);
  assert.equal(JSON.stringify(p).includes(secret), false);
  const id = p.keys[0].id;
  const other = await call(root + 'verification', b.token, {});
  await call(adm + 'verify', staff.token, { code: other.code, sender: '0240000002' });
  await call(root + 'activate', b.token, terms);
  assert.deepEqual((await call(root + 'profile', b.token)).activity, []);
  await call(root + 'keys/revoke', b.token, { id }, 404);
  await call(root + 'keys/replace', b.token, { id, label: 'Other' }, 404);
  await call(root + 'keys/replace', customer, { id, label: '' }, 422);
  await call(testRoot + '/ping', secret);
  const replacement = (await call(root + 'keys/replace', customer, { id, label: 'Next' })).secret;
  await call(testRoot + '/ping', secret, undefined, 401);
  await call(testRoot + '/ping', replacement);
  const inspect = await call(adm + 'inspect', staff.token, { id: p.id });
  assert.equal(JSON.stringify(inspect).includes(replacement), false);
  await call(root + 'keys/revoke', customer, { id: inspect.keys[0].id });
  await call(testRoot + '/ping', replacement, undefined, 401);
  const next = await issue(a.token);
  const suspend = (suspended: boolean) =>
    call(adm + 'access', staff.token, { id: p.id, suspended, reason: 'Synthetic test' });
  await suspend(true);
  await call(testRoot + '/ping', next, undefined, 401);
  await call(root + 'activate', a.token, terms, 403);
  assert.equal((await call(auth + 'me', a.token)).user.role, 'customer');
  await suspend(false);
  await call(testRoot + '/ping', next, undefined, 401);
  const key = await issue(b.token);
  for (let n = 0; n < 30; n++) await call(testRoot + '/ping', key);
  await call(testRoot + '/ping', key, undefined, 429);
  for (const phone of ['0240000009', '0240000002'])
    await updateAccountProfile(b.user.id, { phone, currentPassword: password }, { token: b.token });
  await call(testRoot + '/ping', key, undefined, 401);
  assert.equal((await call(root + 'profile', b.token)).verified, false);
  assert.equal((await pool.query('SELECT 1 FROM orders')).rowCount, 0);
  assert.equal((await pool.query('SELECT 1 FROM finance_ledger')).rowCount, 0);
  assert.equal((await pool.query("SELECT 1 FROM admin_audit_log WHERE entity_type='developer'")).rowCount, 4);
  assert.ok(await AuthStore.findSessionByToken(customer));
  await t.test('Arkesel OTP wire contract and Main Balance guard', async () => {
    const env = {
      NODE_ENV: 'test',
      ARKESEL_API_KEY: 'fixture',
      ARKESEL_SENDER_ID: 'MysteryHub',
      ARKESEL_SENDER_APPROVED: 'true',
      DEVELOPER_OTP_ENABLED: 'true',
      DEVELOPER_OTP_MIN_MAIN_GHS: '5',
    };
    let balance = 'GHS 4',
      responseCode = '1000',
      count = 0;
    const adapter = createDeveloperOtpProvider(async (url, options) => {
      assert.equal((options?.headers as Record<string, string>)['api-key'], 'fixture');
      if (String(url).endsWith('/balance-details'))
        return Response.json({ status: 'success', data: { sms_balance: 100, main_balance: balance } });
      count++;
      const body = JSON.parse(String(options?.body));
      assert.equal(body.number, '233240000001');
      if (String(url).endsWith('/generate')) {
        assert.deepEqual(body, {
          expiry: 5,
          length: 6,
          medium: 'sms',
          type: 'numeric',
          number: '233240000001',
          sender_id: 'MysteryHub',
          message: developerOtpMessage,
        });
        assert.ok(developerOtpMessage.replace('%otp_code%', '000001').length < 160);
      } else assert.equal(body.code, '000001');
      return Response.json({ code: responseCode, message: 'Provider prose must not determine success' });
    }, env);
    await assert.rejects(
      adapter.send('+233240000001', async () => {}),
      { reason: 'credit' },
    );
    assert.equal(count, 0);
    balance = 'GHS 10';
    await adapter.send('+233240000001', async () => {});
    responseCode = '1008';
    await assert.rejects(
      adapter.send('+233240000001', async () => {}),
      { reason: 'credit' },
    );
    responseCode = '1104';
    assert.equal(await adapter.verify('+233240000001', '000001'), 'wrong');
    responseCode = '1105';
    assert.equal(await adapter.verify('+233240000001', '000001'), 'expired');
    responseCode = '1100';
    assert.equal(await adapter.verify('+233240000001', '000001'), 'ok');
  });
  await t.test('durable SMS challenges and activation with isolated accounts', async (t) => {
    const c = await create('0240000004'),
      d = await create('0240000005');
    const send = (token: string, status = 200) => call(root + 'verification/sms', token, {}, status);
    const verify = (token: string, code = '000001', status = 200) =>
      call(root + 'verification/confirm', token, { code }, status);
    const age = (id: string, interval: string) =>
      pool.query(
        `
      UPDATE mysteryhub_developers.otp_requests SET created_at=now()-$2::interval WHERE user_id=$1`,
        [id, interval],
      );
    t.mock.method(developerOtpProvider, 'ready', () => true);
    let transport = 'ok',
      sent = 0,
      verified = 0;
    t.mock.method(developerOtpProvider, 'send', async (phone: string, assertCurrent: () => Promise<void>) => {
      await assertCurrent();
      assert.match(phone, /^\+233/);
      sent++;
      if (transport === 'credit') throw new OtpProviderError('credit');
      if (transport === 'offline') throw new Error('unreachable');
    });
    t.mock.method(developerOtpProvider, 'verify', async (phone: string, code: string) => {
      assert.match(phone, /^\+233/);
      verified++;
      return code === '000001' ? 'ok' : 'wrong';
    });
    await send('', 401);
    await send(customer, 409);
    assert.equal((await call(root + 'profile', customer)).verified, true);
    const raced = await Promise.allSettled([send(c.token), send(c.token)]);
    assert.equal(raced.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(sent, 1);
    await send(c.token, 429);
    await verify(d.token, '000001', 422);
    assert.equal(verified, 0);
    for (let i = 0; i < 4; i++) await verify(c.token, '444444', 422);
    await verify(c.token, '444444', 429);
    await verify(c.token, '000001', 429);
    assert.equal(verified, 5);
    await age(c.user.id, '61 seconds');
    await send(c.token);
    const confirmation = await Promise.allSettled([verify(c.token), verify(c.token)]);
    assert.equal(confirmation.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(verified, 6);
    await verify(c.token, '000001', 409);
    await call(root + 'activate', c.token, terms);
    const key = await issue(c.token);
    await call(testRoot + '/ping', key);
    await send(staff.token);
    await verify(staff.token);
    await call(root + 'activate', staff.token, terms);
    assert.equal((await call(auth + 'me', staff.token)).user.role, 'admin');
    await send(d.token);
    await age(d.user.id, '301 seconds');
    await verify(d.token, '000001', 422);
    transport = 'credit';
    await send(d.token, 503);
    await send(d.token, 429);
    await age(d.user.id, '61 seconds');
    transport = 'offline';
    await send(d.token, 503);
    await age(d.user.id, '61 seconds');
    await send(d.token, 429);
    const fallback = await call(root + 'verification', d.token, {});
    await call(adm + 'verify', staff.token, { code: fallback.code, sender: '0240000005' });
    await call(root + 'activate', d.token, terms);
    const e = await create('0240000006');
    transport = 'ok';
    await send(e.token);
    for (const phone of ['0240000007', '0240000006']) {
      await updateAccountProfile(e.user.id, { phone, currentPassword: password }, { token: e.token });
    }
    await verify(e.token, '000001', 422);
    const f = await create('0240000008');
    const ip = (
      await pool.query('SELECT ip_digest FROM mysteryhub_developers.otp_requests WHERE user_id=$1', [
        e.user.id,
      ])
    ).rows[0].ip_digest;
    await pool.query(
      `
      INSERT INTO mysteryhub_developers.otp_requests(id,user_id,contact_digest,ip_digest,created_at)
      SELECT gen_random_uuid(),'ip-budget:'||n,'fixture:'||n,$1,now()-interval '1 hour' FROM generate_series(1,10) n`,
      [ip],
    );
    const submissions = sent;
    await send(f.token, 429);
    assert.equal(sent, submissions);
    await pool.query(
      "UPDATE mysteryhub_developers.otp_requests SET created_at=now()-interval '25 hours' WHERE user_id LIKE 'ip-budget:%'",
    );
    // Synthetic reservations prove the persisted pool-wide budget applies across accounts and addresses.
    await pool.query(`
      INSERT INTO mysteryhub_developers.otp_requests(id,user_id,contact_digest,ip_digest)
      SELECT gen_random_uuid(),'synthetic:'||n,'synthetic:'||n,'synthetic:'||n FROM generate_series(1,30) n`);
    await send(f.token, 429);
    assert.equal(
      (await pool.query('SELECT 1 FROM mysteryhub_developers.otp_requests WHERE user_id=$1', [f.user.id]))
        .rowCount,
      0,
    );
  });
});
