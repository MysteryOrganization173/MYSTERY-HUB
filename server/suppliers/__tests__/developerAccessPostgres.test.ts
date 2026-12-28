import { depositFee, money, pesewas } from '../../../shared/developerMoney.js';
import { destination, publicAddress } from '../../developer/hooks.js';
import { paymentMatches } from '../../developer/funding.js';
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
test('developer currency uses integer pesewas and fees apply only to eligible Mobile Money deposits', () => {
  assert.equal(pesewas('4.09'), 409);
  assert.equal(pesewas('0.01'), 1);
  assert.equal(pesewas('1000000.00'), 100000000);
  for (const invalid of ['1000000.01', '0', '1.999', '-1', '2e2', '']) assert.equal(pesewas(invalid), null);
  assert.equal(money('409'), 'GH₵4.09');
  assert.equal(depositFee(10000, 'mobile_money', false), 0);
  for (const method of ['manual', 'card']) assert.equal(depositFee(10000, method, true), 0);
  assert.equal(depositFee(10000, 'mobile_money', true), 200);
  assert.equal(depositFee(25, 'mobile_money', true), 1);
});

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
  await t.test('developer commerce isolation, reservations, proof, refunds and recovery', async () => {
    const merchant = await create('0240000019');
    const customer = merchant.token;
    const p = merchant.user;
    const challenge = await call(root + 'verification', customer, {});
    await call(adm + 'verify', staff.token, { code: challenge.code, sender: '0240000019' });
    await call(root + 'activate', customer, terms);
    const workspace = (body: any, status = 200) =>
      call(root + 'workspace', customer, { env: 'test', ...body }, status);
    const ops = (body: any, status = 200) =>
      call(adm + 'operations', staff.token, { env: 'test', ...body }, status);
    await call(adm + 'operations', customer, { env: 'test', action: 'summary' }, 403);
    const state = await ops({ action: 'summary' });
    await ops({ action: 'controls', revision: state.config.revision, opening: 1000 });
    await workspace({ action: 'reset', confirm: 'RESET' });
    const overview = (days = 7) => workspace({ action: 'summary', view: 'overview', days });
    const empty = await overview(30);
    assert.equal(empty.days, 30);
    assert.equal(empty.health.ordered, false);
    assert.equal(+empty.health.keys, 0);
    assert.deepEqual(empty.series, []);
    assert.deepEqual(empty.requests, []);
    assert.equal(empty.funding.fee, false);
    assert.equal(empty.funding.receiver.number, 'DEMO ONLY');
    assert.equal(+state.metrics.credited, 0);
    assert.equal(state.metrics.supplier_cost, null);
    const fresh = await issue(customer);
    const read = (op: string) => call(testRoot + '/' + op, fresh);
    const api = async (path: string, body: any, key: string, status = 200) => {
      const response = await fetch(host + testRoot + '/' + path, {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + fresh,
          'Content-Type': 'application/json',
          'Idempotency-Key': key,
        },
        body: JSON.stringify(body),
      });
      const data = await response.json();
      if (status) assert.equal(response.status, status, JSON.stringify(data));
      return data;
    };
    const start = await read('balance');
    assert.equal(start.available_minor, 1000);
    const product = (await read('packages')).packages[0];
    const body = { recipient: '0241234567', package_id: product.id, version: product.version };
    const key = randomUUID();
    const same = await Promise.all([
      api('orders', { ...body, scenario: 'unverified' }, key),
      api('orders', { ...body, scenario: 'unverified' }, key),
    ]);
    assert.equal(same[0].id, same[1].id);
    assert.equal(same[0].status, 'confirmation_required');
    assert.equal((await read('balance')).reserved_minor, 0);
    await api('orders', body, key, 409);
    const requests = await Promise.all(
      Array.from({ length: 10 }, (_, n) =>
        api('orders', { ...body, recipient: '024123456' + n, scenario: 'timeout' }, randomUUID(), 0),
      ),
    );
    assert.equal(requests.filter((r) => r.status === 'under_review').length, 2);
    assert.equal(requests.filter((r) => r.code === 'insufficient_balance').length, 8);
    const left = await read('balance');
    assert.equal(left.available_minor, 182);
    assert.equal(left.reserved_minor, 818);
    const held = await overview();
    assert.equal(+held.health.keys, 1);
    assert.equal(+held.health.outstanding, 2);
    assert.equal(held.series.reduce((n: number, r: any) => n + r.review, 0), 2);
    await workspace({ action: 'reset', confirm: 'RESET' });
    await workspace({ action: 'inspect', id: same[0].id }, 404);
    const failed = await api('orders', { ...body, scenario: 'failed' }, randomUUID());
    assert.equal(failed.financial, 'refunded');
    assert.equal((await read('balance')).available_minor, 1000);
    const intent = await api('orders', { ...body, scenario: 'unverified' }, randomUUID());
    const accepted = await api('orders/' + intent.id + '/confirm', {}, randomUUID());
    assert.equal(accepted.financial, 'reserved');
    await pool.query(
      "UPDATE mysteryhub_developers.purchases SET next_check=now()-interval '1 second' WHERE id=$1",
      [intent.id],
    );
    assert.equal((await read('orders/' + intent.id)).status, 'delivered');
    const manual = await workspace({ action: 'deposit', method: 'manual', amount: 10000, fee: 0 });
    const evidence = { transaction: 'TX123456', payer: '0240000001' };
    await workspace({ action: 'transfer', id: manual.id, ...evidence });
    const approval = {
      action: 'review',
      owner: p.id,
      id: manual.id,
      decision: 'approve',
      matched: true,
      amount: 10000,
      transaction: evidence.transaction,
      payer: '+233240000001',
    };
    const hold = { action: 'review', owner: p.id, id: manual.id, decision: 'under_review' };
    await ops(hold);
    const depositRecord = async (id: string) =>
      (await workspace({ action: 'summary', view: 'balance' })).deposits.find((r: any) => r.id === id);
    assert.match((await depositRecord(manual.id)).reason, /under review/);
    await ops({ ...hold, reason: 'A' });
    assert.equal((await depositRecord(manual.id)).reason, 'A');
    await ops({ ...approval, payer: '0240000002' }, 409);
    await ops({ ...approval, matched: false }, 409);
    await ops({ ...approval, transaction: 'TX123457' }, 409);
    await ops({ ...approval, amount: 9999 }, 409);
    const localApproval = { ...approval, payer: '024 000 0001', transaction: 'tx-123456' };
    const reviews = await Promise.allSettled([ops(localApproval), ops(localApproval)]);
    assert.equal(reviews.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal((await depositRecord(manual.id)).reason, null);
    const second = await workspace({ action: 'deposit', method: 'manual', amount: 10000, fee: 0 });
    await workspace({ action: 'transfer', id: second.id, ...evidence });
    await ops({ ...approval, id: second.id }, 409);
    await ops({ ...hold, id: second.id, decision: 'rejected' });
    assert.match((await depositRecord(second.id)).reason, /declined/);
    await ops({ ...approval, id: second.id }, 409);
    const summary = await workspace({ action: 'summary' });
    assert.equal(summary.balance.available_minor, 10591);
    assert.ok(summary.events.some((e: any) => e.event === 'order.refunded'));
    assert.equal(summary.entries.filter((e: any) => e.kind === 'credit').length, 1);
    assert.equal((await workspace({ action: 'summary', env: 'live' })).balance.available_minor, 0);
    await workspace({ action: 'deposit', method: 'manual', amount: 10000, fee: 0, env: 'live' }, 403);
    await assert.rejects(
      pool.query('DELETE FROM mysteryhub_developers.entries WHERE owner=$1', [p.id]),
      /immutable/,
    );
    assert.equal((await pool.query('SELECT 1 FROM orders')).rowCount, 0);
    assert.equal((await pool.query('SELECT 1 FROM finance_ledger')).rowCount, 0);
    for (const ip of [
      '127.0.0.1',
      '10.0.0.4',
      '169.254.169.254',
      '::1',
      '100.64.0.1',
      '192.168.1.1',
      '224.0.0.1',
    ])
      assert.equal(publicAddress(ip), false);
    for (const url of [
      'http://demo.org',
      'https://127.0.0.1',
      'https://example.org:81',
      'https://user@host.com',
    ])
      assert.throws(() => destination(url));
    assert.equal(
      summary.entries.reduce((sum: number, e: any) => sum + e.available_delta, 0),
      summary.balance.available_minor,
    );
    assert.equal(
      summary.entries.reduce((sum: number, e: any) => sum + e.reserved_delta, 0),
      summary.balance.reserved_minor,
    );
    for (const [scenario, code] of Object.entries({
      unavailable: 'verification_unavailable',
      suspended: 'recipient_restricted',
      ineligible: 'ineligible',
      rate_limit: 'rate_limited',
      maintenance: 'maintenance',
    })) {
      assert.equal(
        (
          await workspace(
            { action: 'play', route: 'recipients/check', input: { ...body, scenario } },
            scenario === 'rate_limit'
              ? 429
              : scenario === 'suspended'
                ? 409
                : scenario === 'ineligible'
                  ? 422
                  : 503,
          )
        ).code,
        code,
      );
    }
    await workspace(
      { action: 'play', route: 'submit', input: { ...body, version: 0 }, key: randomUUID() },
      409,
    );
    assert.equal((await workspace({ action: 'play', route: 'lookup', id: intent.id })).financial, 'debited');
    assert.equal((await workspace({ action: 'summary' })).balance.available_minor, 10591);
    const success = await workspace({ action: 'play', route: 'lookup', id: intent.id });
    assert.equal(success.success, true);
    assert.equal(success.environment, 'test');
    assert.ok(success.requestId);
    const pkg = await workspace({ action: 'play', route: 'package', id: product.id });
    assert.equal(pkg.id, product.id);
    const error = await workspace({ action: 'play', route: 'package', id: 'absent' }, 404);
    assert.equal(error.code, 'package_missing');
    assert.equal(error.success, false);
    assert.ok(error.requestId);
    const malformed = '-'.repeat(36);
    await workspace({ action: 'inspect', id: malformed }, 422);
    await workspace({ action: 'play', route: 'lookup', id: malformed }, 422);
    const trace = await workspace({ action: 'inspect', id: intent.id });
    assert.equal(trace.order.id, intent.id);
    assert.equal(trace.order.recipient_suffix, '4567');
    assert.ok(!JSON.stringify(trace).includes(body.recipient));
    assert.ok(trace.requests.some((r: any) => r.id === success.requestId));
    assert.deepEqual(trace.entries.map((r: any) => r.kind), ['reserve', 'capture']);
    assert.ok(trace.events.some((e: any) => e.event === 'order.delivered'));
    await call(root + 'workspace', a.token, { action: 'inspect', env: 'test', id: intent.id }, 404);
    await workspace({ action: 'inspect', env: 'live', id: intent.id }, 404);
    await workspace({ action: 'play', route: 'lookup', env: 'live', id: intent.id }, 403);
    const snapshot = await overview(99);
    assert.equal(snapshot.days, 7);
    assert.equal(snapshot.health.ordered, true);
    assert.equal(+snapshot.health.outstanding, 0);
    assert.equal(snapshot.series.reduce((n: number, r: any) => n + Number(r.spent), 0), 409);
    assert.equal(snapshot.requests.find((r: any) => r.id === error.requestId)?.status, 404);
    assert.equal(snapshot.balance.available_minor, 10591);
    assert.deepEqual(snapshot.deposits, []);
    const { config: cfg, metrics } = await ops({ action: 'summary' });
    assert.equal(+metrics.orders, 2);
    assert.equal(+metrics.captured, 818);
    assert.equal(+metrics.refunds, 409);
    assert.equal(+metrics.credited, 10000);
    assert.equal(+metrics.reviews, 0);
    assert.equal(metrics.gross, null);
    const play = { action: 'play', route: 'submit', input: body, key: randomUUID() };
    const purchase = await workspace(play);
    assert.equal(purchase.status, 'delivered');
    assert.equal((await workspace(play)).id, purchase.id);
    const rejected = await workspace(
      { ...play, key: randomUUID(), input: { ...body, scenario: 'insufficient' } },
      409,
    );
    assert.equal(rejected.code, 'insufficient_balance');
    const after = await overview(1);
    assert.equal(after.balance.available_minor, 10591 - purchase.amount_minor);
    assert.equal(after.orders.length, 3);
    assert.ok(after.requests.some((r: any) => r.id === rejected.requestId && r.status === 409));
    await workspace({ action: 'deposit', method: 'mobile_money', amount: 10000, fee: 200 }, 409);
    await ops({ action: 'controls', revision: cfg.revision, paystack: false });
    await workspace({ action: 'deposit', amount: 10000, fee: 0, method: 'card' }, 403);
    const charge = {
      status: 'success',
      channel: 'mobile_money',
      domain: 'live',
      reference: 'MH-DEP-example',
      currency: 'GHS',
      amount: 10200,
      id: 9,
      metadata: { owner: p.id, purpose: 'developer_funding' },
    };
    const d = { amount: 10000, fee: 200, id: charge.reference, method: 'mobile_money', owner: p.id };
    assert.ok(paymentMatches(d, charge));
    for (const change of [
      { channel: 'card' },
      { currency: 'USD' },
      { domain: 'test' },
      { amount: 10000 },
      { reference: 'retail' },
      { metadata: {} },
    ])
      assert.equal(paymentMatches(d, { ...charge, ...change }), false);
  });
});
