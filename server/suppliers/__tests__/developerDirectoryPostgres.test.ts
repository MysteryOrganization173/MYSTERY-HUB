import { account } from '../../developer/core.js';
import { logRequest } from '../../developer/api.js';
import { consoleAction } from '../../developer/operations.js';
import { dashboard } from '../../developer/metrics.js';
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

  await t.test(
    'dashboard counts admitted traffic beyond retained diagnostics and persists checklist progress',
    async () => {
      const c = await db.connect();
      try {
        const id = first.user.id;
        const load = () => account(c, id, 'test');
        const read = async () => dashboard(await load(), 7);
        const original = await read();
        assert.equal(+original.usage.requests, 0);
        assert.equal(!!original.health.requested, false);
        await logRequest(c, id, 'Playground', randomUUID(), 'ping', 200, 'test');
        assert.equal(!!(await read()).health.requested, false);
        await logRequest(c, id, 'Playground', randomUUID(), 'submit', 429, 'test');
        await logRequest(c, id, 'Playground', randomUUID(), 'submit', 503, 'test');
        await logRequest(c, id, 'Live fixture', randomUUID(), 'ping', 200, 'live');
        for (let i = 0; i < 121; i++) {
          const trace = randomUUID();
          await logRequest(c, id, 'Test fixture', trace, 'ping', 503, 'test');
          if (i !== 120)
            await c.query('UPDATE mysteryhub_developers.activity SET status=$1,duration_ms=1 WHERE id=$2', [
              i === 0 ? 503 : 200,
              trace,
            ]);
        }
        const current = await read();
        assert.equal(+current.usage.requests, 124);
        assert.equal(+current.usage.external, 121);
        assert.equal(+current.usage.playground, 3);
        assert.equal(+current.usage.successful, 120);
        assert.equal(+current.usage.failures, 2);
        assert.equal(+current.usage.limited, 1);
        assert.equal(+current.usage.unresolved, 1);
        assert.equal(current.requests.length, 10);
        assert.equal(current.health.requested, true);
        assert.equal(
          (
            await c.query(
              "SELECT id FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment='test' AND prefix<>'Playground'",
              [id],
            )
          ).rowCount,
          100,
        );
        await c.query('DELETE FROM mysteryhub_developers.activity WHERE user_id=$1', [id]);
        await consoleAction(await load(), { action: 'summary', view: 'ledger' });
        await consoleAction(await load(), { action: 'summary', view: 'webhooks' });
        await consoleAction(await load(), { action: 'checklist', hidden: true });
        const later = await read();
        assert.equal(later.health.hidden, true);
        assert.equal(later.health.requested, true);
        assert.equal(later.health.webhooks, true);
        assert.equal(later.health.ledger, true);
        assert.equal(+later.usage.requests, 124);
        assert.equal(later.requests.length, 0);
        await consoleAction(await load(), { action: 'checklist', hidden: false });
        assert.equal((await read()).health.hidden, false);
        const other = await dashboard(await account(c, id, 'live'), 7);
        assert.equal(+other.usage.requests, 1);
        assert.equal(other.health.hidden, false);
        assert.equal(other.health.ledger, false);
      } finally {
        c.release();
      }
    },
  );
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
    if (env === 'test')
      await db.query(
        `UPDATE mysteryhub_developers.purchases SET product_snapshot=$1,eligibility_state=$2,eligibility_at=created_at WHERE id=$3`,
        [
          {
            network: who === first ? 'demo-north' : 'demo-south',
            allowance: who === first ? 1 : 2,
            unit: 'GB',
          },
          delayed ? 'unverified' : 'verified',
          id,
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
      assert.equal(cohort.rows[0].latest_observation, 'unverified');
      assert.ok(cohort.rows[0].observed_at);
      const historical = await call(owner, { env: 'live', verification: 'unknown' });
      assert.equal(historical.totals.unknown_volume, 1);
      assert.equal(historical.rows[0].networks, 'unknown');
      assert.equal(historical.rows[0].observed_at, null);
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

  await t.test(
    'historical allowance and evidence are independent of catalogue and delivery state',
    async () => {
      const historical = await add(first, '0241134711', 'delivered', 'debited', 'live');
      await db.query(
        "UPDATE mysteryhub_developers.purchases SET package='retired_package', product_snapshot=$1,eligibility_state='pending',eligibility_at=created_at WHERE id=$2",
        [{ network: 'archived-network', allowance: 1.25, unit: 'GB' }, historical],
      );
      const record = await call(owner, { env: 'live', search: '4711' });
      assert.equal(record.rows[0].latest_observation, 'pending');
      assert.equal(record.rows[0].networks, 'archived-network');
      assert.equal(+record.rows[0].delivered_gb, 1.25);
      assert.equal(record.totals.unknown_volume, 0);
      assert.equal((await call(owner, { env: 'test', search: '4711' })).rows.length, 0);
    },
  );
  await t.test('a filtered export spans pages without logging search terms or phone numbers', async () => {
    await db.query(
      `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,scenario,delayed,policy,status,financial)
 SELECT gen_random_uuid(),$1,'test',1,'fixture'||n,'fixture','02490000'||lpad(n::text,2,'0'),'test_001',409,1,'fixture',false,'verified_only','delivered','debited' FROM generate_series(1,31) AS n`,
      [first.user.id],
    );
    await db.query(
      `UPDATE mysteryhub_developers.purchases SET product_snapshot='{"network":"demo-north","allowance":1.5,"unit":"GB"}' WHERE intent LIKE 'fixture%'`,
    );
    const q = { network: 'demo-north', status: 'delivered', source: first.user.id };
    const snapshot = await call(owner, q);
    assert.equal(snapshot.rows.length, 25);
    assert.equal(snapshot.totals.delivered_gb, 47.5);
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
