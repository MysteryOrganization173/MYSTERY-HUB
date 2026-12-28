import { test } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { randomUUID } from 'node:crypto';
import { getPool, initDatabase } from '../../db/connection.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import { apiRouter } from '../../routes/api.js';
import { developerAdmin } from '../../routes/developers.js';
import { enforceOperatingMode } from '../../middleware/operatingMode.js';
import { directoryAccess, directoryCsv } from '../../developer/directory.js';

test('CSV cells cannot execute spreadsheet expressions or split rows', () => {
  const csv = directoryCsv([
    { recipient: '+233241234567', developer: '  =1+2', name: '"\n@command', network: '-1', orders: 42 },
  ]);
  assert.match(csv, /"'\+233241234567"/);
  assert.match(csv, /"'  =1\+2"/);
  assert.match(csv, /"'-1"/);
  assert.equal(csv.split('\n').length, 2);
});
test('a customer cannot acquire staff directory access through an allowlist', () => {
  process.env.DEVELOPER_RECIPIENT_OWNER_IDS = 'someone';
  assert.equal(
    directoryAccess({ id: 'someone', role: 'customer', status: 'active', must_change_password: false }).view,
    false,
  );
  assert.equal(
    directoryAccess({ id: 'someone', role: 'admin', status: 'disabled', must_change_password: false }).view,
    false,
  );
  assert.equal(
    directoryAccess({ id: 'someone', role: 'admin', status: 'active', must_change_password: true }).view,
    false,
  );
  delete process.env.DEVELOPER_RECIPIENT_OWNER_IDS;
});

const url = process.env.MYSTERY_DIRECTORY_POSTGRES_URL;
test('private recipient directory on isolated PostgreSQL', { skip: !url }, async (t) => {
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
  for (const role of ['OWNER', 'REVEAL', 'EXPORT', 'VIEW'])
    delete process.env['DEVELOPER_RECIPIENT_' + role + '_IDS'];
  const db = getPool()!;
  t.after(async () => {
    await db.end();
  });
  assert.equal((await db.query("SELECT to_regclass('public.users') AS name")).rows[0].name, null);
  await initDatabase();
  const app = express();
  app.use(enforceOperatingMode, express.json());
  app.use('/api/admin/developers', developerAdmin);
  app.use('/api', apiRouter);
  const server = app.listen(0, '127.0.0.1');
  await new Promise<void>((r) => server.once('listening', r));
  t.after(() => {
    server.close();
  });
  const local = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  const create = async (name: string, n: string) => {
    const res = await fetch(local + '/api/auth/register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name, identifier: n, password: randomUUID() }),
    });
    assert.equal(res.status, 201);
    return res.json();
  };
  const owner = await create('Owner fixture', '0241234501'),
    staff = await create('Staff fixture', '0241234502'),
    first = await create('North test', '0241234503'),
    second = await create('South test', '0241234504');
  await db.query("UPDATE users SET role='admin' WHERE id IN ($1,$2)", [owner.user.id, staff.user.id]);
  await db.query(
    'INSERT INTO mysteryhub_developers.profiles(user_id,contact_digest) VALUES ($1::text,$1::text),($2::text,$2::text)',
    [first.user.id, second.user.id],
  );
  await db.query(
    "INSERT INTO mysteryhub_developers.accounts(owner,environment) VALUES ($1,'test'),($2,'test'),($1,'live')",
    [first.user.id, second.user.id],
  );
  async function call(as: any, params: object = {}, expected = 200) {
    const r = await fetch(local + '/api/admin/developers/operations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...(as ? { Authorization: 'Bearer ' + as.token } : {}) },
      body: JSON.stringify({ action: 'directory', env: 'test', ...params }),
    });
    const data = await r.json();
    assert.equal(r.status, expected, data.error);
    if (r.ok) assert.match(r.headers.get('cache-control') || '', /no-store/);
    return data;
  }
  const add = async (
    who: any,
    phone: string,
    status: string,
    financial: string,
    env = 'test',
    epoch = 1,
    delayed = false,
  ) => {
    const id = randomUUID();
    await db.query(
      `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,scenario,delayed,policy,status,financial)
 VALUES($1,$2,$3,$4,$1::uuid::text,'fixture',$5,$6,$7,1,'fixture',$8,'confirm_unverified',$9,$10)`,
      [
        id,
        who.user.id,
        env,
        epoch,
        phone,
        env === 'live' ? 'mtn-standard-1gb' : who === first ? 'test_001' : 'test_002',
        who === first ? 409 : 850,
        delayed,
        status,
        financial,
      ],
    );
    return id;
  };
  const linked = await add(first, '0241234567', 'delivered', 'debited');
  await add(second, '+233241234567', 'delivered', 'debited');
  await add(second, '233241234567', 'verification_pending', 'reserved', 'test', 1, true);
  await add(first, '0240000000', 'confirmation_required', 'not_charged');
  await add(first, '0240000001', 'delivered', 'debited', 'test', 0);
  const other = await add(first, '0240000002', 'delivered', 'debited', 'live');
  await add(first, '0240000003', 'refunded', 'refunded');
  await db.query("UPDATE users SET name='024 123 4567' WHERE id=$1", [second.user.id]);
  await db.query(
    `INSERT INTO mysteryhub_developers.deliveries(id,owner,environment,epoch,event,reference,payload,state)
 VALUES(gen_random_uuid(),$1,'test',1,'order.delivered',$2,'{"recipient":"0241234567"}','simulated'),
 (gen_random_uuid(),$1,'live',1,'order.failed',$2,'{}','simulated')`,
    [first.user.id, linked],
  );
  await db.query(
    `INSERT INTO mysteryhub_developers.entries(id,owner,environment,epoch,reference,kind,amount,available_delta,reserved_delta,available,reserved,actor)
 VALUES(gen_random_uuid(),$1,'test',1,$2,'capture',409,0,-409,0,0,'fixture')`,
    [first.user.id, linked],
  );
  await t.test(
    'authenticated staff need a separate grant and masked users cannot infer full numbers',
    async () => {
      await call(null, {}, 401);
      await call(first, {}, 403);
      await call(staff, { permissions: { view: true }, reveal: true }, 403);
      process.env.DEVELOPER_RECIPIENT_VIEW_IDS = staff.user.id;
      const masked = await call(staff, { search: '4567' });
      assert.equal(masked.rows.length, 1);
      assert.equal(masked.rows[0].recipient, '+233 ••••• 4567');
      const detail = await call(staff, { mode: 'detail', reference: linked });
      assert.doesNotMatch(JSON.stringify([masked, detail]), /241234567|024 123 4567|payload/);
      assert.equal((await call(staff, { source: '024 123 4567' })).rows.length, 0);
      assert.equal((await call(staff, { mode: 'summary' })).csv.includes('241234567'), false);
      await call(staff, { mode: 'detail', reference: linked, reveal: true }, 403);
      process.env.DEVELOPER_RECIPIENT_EXPORT_IDS = staff.user.id;
      await call(staff, { mode: 'export' }, 403);
      delete process.env.DEVELOPER_RECIPIENT_EXPORT_IDS;
      await call(staff, { search: '0241234567' }, 403);
      await call(staff, { mode: 'export' }, 403);
      await call(staff, { reveal: true }, 403);
      process.env.DEVELOPER_RECIPIENT_REVEAL_IDS = staff.user.id;
      assert.equal(
        (await call(staff, { search: '233241234567', reveal: true })).rows[0].recipient,
        '+233241234567',
      );
      await call(staff, { mode: 'export' }, 403);
    },
  );
  process.env.DEVELOPER_RECIPIENT_OWNER_IDS = owner.user.id;
  await t.test(
    'isolates environments and archived periods, normalizes phone variants and aggregates charges',
    async () => {
      const r = await call(owner);
      assert.equal(r.totals.recipients, 2);
      assert.equal(r.totals.orders, 4);
      assert.equal(r.totals.delivered_gb, 3);
      assert.equal(r.totals.captured_minor, '1259');
      assert.equal(r.totals.pending, 1);
      assert.equal(r.totals.failed, 1);
      const cohort = await call(owner, {
        minimum: 2,
        pending: true,
        search: '024 123 4567',
        reveal: true,
        recent: true,
      });
      assert.equal(cohort.rows[0].developers, 2);
      assert.equal(cohort.rows[0].orders, 3);
      assert.equal(cohort.rows[0].latest_observation, 'delayed');
      assert.equal(
        (await call(owner, { source: 'north', network: 'demo-north', status: 'delivered' })).totals.orders,
        1,
      );
      assert.equal((await call(owner, { verification: 'delayed' })).totals.orders, 1);
      assert.equal((await call(owner, { to: '2001-01-01' })).rows.length, 0);
      await call(owner, { to: '2026-02-31' }, 422);
      assert.equal((await call(owner, { env: 'live' })).totals.recipients, 1);
      await call(owner, { mode: 'detail', reference: other }, 404);
      const details = await call(owner, { mode: 'detail', reference: linked, reveal: true });
      assert.equal(details.rows.length, 3);
      assert.equal(+details.delayed_pending, 1);
      const order = details.rows.find((row: { id: string }) => row.id === linked);
      assert.deepEqual(
        order.events.map((item: { event: string }) => item.event),
        ['order.delivered'],
      );
      assert.equal(order.entries[0].kind, 'capture');
      assert.equal(r.totals.delayed_recipients, 1);
      assert.equal((await call(owner, { repeat: true })).totals.recipients, 1);
      await call(owner, { env: 'prod' }, 422);
      await call(owner, { page: -1 }, 422);
      await call(owner, { mode: 'detail', reference: '0241234567' }, 422);
    },
  );
  await t.test('a filtered export spans pages without logging search terms or phone numbers', async () => {
    await db.query(
      `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,scenario,delayed,policy,status,financial)
 SELECT gen_random_uuid(),$1,'test',1,'fixture'||n,'fixture','02490000'||lpad(n::text,2,'0'),'test_001',409,1,'fixture',false,'verified_only','delivered','debited' FROM generate_series(1,31) AS n`,
      [first.user.id],
    );
    const q = { network: 'demo-north', status: 'delivered', source: first.user.id };
    assert.equal((await call(owner, q)).rows.length, 25);
    assert.equal((await call(owner, { ...q, page: 2 })).rows.length, 7);
    const report = await call(owner, { ...q, mode: 'export', page: 2 });
    assert.equal(report.csv.split('\r\n').length, 33);
    assert.equal(report.count, 32);
    assert.match(report.csv, /\+233241234567/);
    process.env.DEVELOPER_RECIPIENT_EXPORT_IDS = staff.user.id;
    assert.equal((await call(staff, { ...q, mode: 'export' })).count, 32);
    delete process.env.DEVELOPER_RECIPIENT_REVEAL_IDS;
    await call(staff, { mode: 'export' }, 403);
    const stats = await call(owner, { mode: 'summary' });
    assert.ok(!stats.csv.includes('241234567'));
    const logs = await db.query(
      "SELECT action,metadata_safe_json,entity_id FROM admin_audit_log WHERE entity_type='developer_directory'",
    );
    assert.ok(logs.rows.some((r) => r.action === 'developer.recipients.export'));
    assert.doesNotMatch(JSON.stringify(logs.rows), /241234567|024 123 4567/);
  });
  await t.test('oversized exports fail without silently truncating results', async () => {
    await db.query(
      `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,scenario,delayed,policy,status,financial)
 SELECT gen_random_uuid(),$1,'test',1,'batch'||n,'fixture','054'||lpad(n::text,7,'0'),'test_001',409,1,'fixture',false,'verified_only','delivered','debited' FROM generate_series(1,5001) AS n`,
      [first.user.id],
    );
    assert.equal((await call(owner, { mode: 'export' }, 422)).code, 'export_size');
    await db.query("UPDATE users SET role='customer' WHERE id=$1", [owner.user.id]);
    await call(owner, { reveal: true }, 403);
  });
});
