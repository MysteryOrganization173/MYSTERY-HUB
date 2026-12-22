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
});
