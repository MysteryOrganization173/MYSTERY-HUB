import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { getPool, initDatabase } from '../../db/connection.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import { canonicalGhanaPhone } from '../../utils/phone.js';
import { previewVersion } from '../../../shared/developerPreview.js';
import { transaction, post, sha, account, purchase, confirm, type Context } from '../../developer/core.js';
import {
  dispatch,
  nextPollSeconds,
  recipientDecision,
  supplierReady,
  investigate,
  investigationList,
  type SupplierDriver,
  type SupplierOffer,
} from '../../developer/supplier.js';
import { SupplierFundingStore } from '../../db/supplierFundingStore.js';
import { TelcoghError } from '../telcogh/client.js';
test('unqualified supplier and unknown verification evidence stay closed', () => {
  assert.equal(supplierReady().mapping, false);
  for (const state of ['unknown', 'unavailable', 'suspended', 'invalid', 'ineligible', 'verified'] as const)
    assert.equal(recipientDecision(state, true).delayed, false);
  for (const state of ['pending', 'unverified'] as const) {
    assert.equal(recipientDecision(state, true).delayed, true);
    assert.equal(recipientDecision(state, false).delayed, false);
  }
});
test('reconciliation keeps scheduling beyond day three with bounded backoff', () => {
  for (const [minutes, seconds] of [
    [0, 60],
    [5, 300],
    [30, 900],
    [120, 3600],
    [720, 10800],
    [2880, 21600],
    [4320, 43200],
    [100000, 43200],
  ]) {
    assert.equal(nextPollSeconds(minutes * 60000, 0, 0), seconds);
    assert.ok(nextPollSeconds(minutes * 60000, 0, 1) > seconds);
  }
  assert.equal(nextPollSeconds(300, 4, 0), 960);
});
const url = process.env.MYSTERY_DEV_SUPPLIER_POSTGRES_URL;
test('developer supplier claims, holds and evidence in isolated PostgreSQL', { skip: !url }, async (t) => {
  assert.equal(process.env.DATABASE_URL, undefined);
  assertSafeTestDatabase({ NODE_ENV: 'test', DATABASE_URL: url, MYSTERY_TEST_DATABASE_OPT_IN: 'true' });
  Object.assign(process.env, {
    DATABASE_URL: url,
    DATABASE_SSL: 'false',
    NODE_ENV: 'test',
    MYSTERY_TEST_DATABASE_OPT_IN: 'true',
    DEVELOPER_LIVE: 'true',
    DEVELOPER_LIVE_ORDERS: 'true',
    DEVELOPER_COMMERCIAL_MODE: 'pilot',
    DEVELOPER_TERMS_VERSION: 'fixture',
    DEVELOPER_TERMS_URL: 'https://example.test/terms',
    SUPPLIER_FUNDING_ADMISSION_ENABLED: 'true',
    DEVELOPER_TELCOGH_RESERVE_MINOR: '100',
    DEVELOPER_DISPATCH_PAUSED: 'false',
  });
  const db = getPool()!;
  t.after(async () => {
    await db.end();
  });
  assert.equal((await db.query("SELECT to_regclass('public.users') AS name")).rows[0].name, null);
  await initDatabase();
  await db.query(await readFile(new URL('../../db/supplierFundingV1.sql', import.meta.url), 'utf8'));
  const actor = 'admin-test',
    owner = 'pilot-a',
    phone = canonicalGhanaPhone('0241234567')!,
    pid = 'mtn-standard-1gb';
  await db.query("INSERT INTO users(id,name,password_hash,role) VALUES($1,'Staff','none','admin')", [actor]);
  const live = <T>(fn: (ctx: Context) => Promise<T>, user = owner) =>
    transaction(async (c) => fn(await account(c, user, 'live')));
  for (const [id, mobile] of [
    [owner, phone],
    ['pilot-b', canonicalGhanaPhone('0241234568')!],
  ]) {
    await db.query(
      "INSERT INTO users(id,name,password_hash,role,phone) VALUES($1,'Tester','none','customer',$2)",
      [id, mobile],
    );
    await db.query(
      'INSERT INTO mysteryhub_developers.profiles(user_id,contact_digest,verified_at,terms,accepted_at) VALUES($1,$2,now(),$3,now())',
      [id, sha('developer-contact:' + mobile), previewVersion],
    );
    await db.query(
      "INSERT INTO mysteryhub_developers.accounts(owner,environment,terms,membership) VALUES($1,'live','fixture','approved')",
      [id],
    );
    await live((ctx) => post(ctx, 'credit', 10000, 'deposit-' + id), id);
  }
  await db.query("UPDATE mysteryhub_developers.controls SET settings=$1 WHERE environment='live'", [
    { purchases: true, verified: true, verification: true, confirmation: true, delayed: true, cost: 400 },
  ]);
  const wallet = 'mysteryhub_operations.supplier_funding_wallets';
  await db.query(
    `INSERT INTO ${wallet}(provider,currency,reserve_minor,opening_exposure_minor,qualification_reference,observed_at,observed_minor) VALUES('telcogh','GHS',0,0,'fixture',now(),500)`,
  );
  const cash = async (amount = 100000) =>
    db.query(`UPDATE ${wallet} SET observed_minor=$1,observed_at=clock_timestamp()`, [amount]);
  const offer = (recipient: string, delayed = false): SupplierOffer => ({
    packageId: pid,
    candidate: { recipient },
    product: {
      productId: 1,
      network: 'mtn',
      name: 'Fixture',
      size: '1GB',
      validity: 'fixture',
      costMinor: 400,
    },
    state: delayed ? 'pending' : 'verified',
    delayed,
    mappingVersion: 'fixture',
    observedAt: Date.now(),
  });
  const create = (delayed = false, user = owner, recipient = phone) =>
    live(async (ctx) => {
      ctx.config.qualified = true;
      ctx.row.offer = offer(recipient, delayed);
      const p = await purchase(ctx, { package_id: pid, recipient, version: 1 }, randomUUID());
      assert.ok('id' in p);
      if (delayed) {
        assert.equal(p.financial, 'not_charged');
        await confirm(ctx, p.id);
      }
      return p.id as string;
    }, user);
  const table = 'mysteryhub_developers.purchases';
  const row = async (id: string) => (await db.query('SELECT * FROM ' + table + ' WHERE id=$1', [id])).rows[0];
  const due = (id: string) => db.query('UPDATE ' + table + ' SET next_check=now() WHERE id=$1', [id]);
  const journal = async (id: string) =>
    (
      await db.query(
        'SELECT kind FROM mysteryhub_developers.entries WHERE reference=$1 ORDER BY created_at',
        [id],
      )
    ).rows.map((e) => e.kind);
  const driver: SupplierDriver = {
    quote: async (n) => offer(n),
    submit: async () => ({ reference: randomUUID() }),
    status: async () => 'delivered',
  };
  const resolve = (id: string, decision: string, extra: Record<string, any> = {}, user = owner) =>
    live(
      (ctx) =>
        investigate(
          ctx,
          { id, decision, matched: true, source: 'provider_support', evidence: randomUUID(), ...extra },
          actor,
        ),
      user,
    );
  await t.test(
    'one affordable wallet commitment across two concurrent developers, stale observation blocked',
    async () => {
      const both = await Promise.allSettled([
        create(),
        create(false, 'pilot-b', canonicalGhanaPhone('0241234568')!),
      ]);
      assert.equal(both.filter((x) => x.status === 'fulfilled').length, 1);
      const order = (await db.query('SELECT id,owner FROM ' + table + " WHERE financial='reserved'")).rows[0];
      const capacity = await transaction((c) => SupplierFundingStore.developerCapacity(c));
      assert.equal(capacity.capacity, '0');
      const retailCapacity = async () => (await SupplierFundingStore.snapshot()).wallets.find(w => w.provider === 'telcogh');
      assert.equal((await retailCapacity())?.developerCommittedMinor, '400');
      assert.equal((await retailCapacity())?.availableMinor, '100', 'retail sees developer reservations without the developer-only floor');
      await resolve(order.id, 'cancel_unsent', { confirmed: true }, order.owner);
      assert.equal((await retailCapacity())?.availableMinor, '500');
      await db.query('UPDATE ' + wallet + " SET observed_at=now()-interval '1 hour'");
      assert.equal((await retailCapacity())?.availableMinor, null);
      await assert.rejects(create(), /temporarily unavailable/);
      await cash();
    },
  );
  await t.test(
    'atomic single submission, lost response, proof-assisted recovery, multi-day monitoring during pause',
    async () => {
      const id = await create(true);
      await due(id);
      let attempts = 0;
      const interrupted: SupplierDriver = {
        ...driver,
        quote: async (n) => offer(n, true),
        submit: async () => {
          attempts++;
          throw Error('lost');
        },
      };
      await Promise.all([dispatch(interrupted), dispatch(interrupted)]);
      assert.equal(attempts, 1);
      assert.equal((await row(id)).status, 'under_review');
      assert.equal(await dispatch(interrupted), false);
      assert.deepEqual(await journal(id), ['reserve']);
      const queue = await transaction((c) => investigationList(c, 'live', {}));
      assert.equal(queue.cases[0].missing, true);
      await assert.rejects(resolve(id, 'failed', { matched: false }), /independent/);
      const proof = { reference: 'recovered', evidence: randomUUID() };
      await resolve(id, 'attach', proof);
      assert.equal((await resolve(id, 'attach', proof)).replayed, true);
      await assert.rejects(resolve(id, 'failed', { reference: 'stale' }), /current supplier/);

      await db.query(`UPDATE ${table} SET attempted_at=now()-interval '4 days',checks=19 WHERE id=$1`, [id]);
      process.env.DEVELOPER_DISPATCH_PAUSED = 'true';
      process.env.DEVELOPER_LIVE = 'false';
      await dispatch({ ...driver, status: async () => 'processing' });
      const waiting = await row(id);
      assert.equal(waiting.financial, 'reserved');
      assert.equal(waiting.checks, 20);
      assert.ok(waiting.next_check > Date.now() + 11 * 3600000);
      await due(id);
      await dispatch(driver);
      assert.equal((await row(id)).status, 'delivered');
      assert.deepEqual(await journal(id), ['reserve', 'capture']);
      await assert.rejects(resolve(id, 'failed', { reference: 'recovered' }), /closed/);
      process.env.DEVELOPER_DISPATCH_PAUSED = 'false';
      process.env.DEVELOPER_LIVE = 'true';
    },
  );
  await t.test(
    'restart recovers expired lease, respects rate limit and outages, only confirmed failure refunds',
    async () => {
      await cash();
      const id = await create();
      await db.query(
        `UPDATE ${table} SET supplier_lease=$2,next_check=now()-interval '5 minutes' WHERE id=$1`,
        [id, randomUUID()],
      );
      await dispatch(driver);
      assert.ok((await row(id)).supplier_ref);
      for (const reason of ['rate_limited', 'unavailable'] as const) {
        await due(id);
        await dispatch({
          ...driver,
          status: async () => {
            throw new TelcoghError(reason);
          },
        });
        assert.equal((await row(id)).supplier_last_result, reason);
        if (reason === 'rate_limited') {
          await due(id);
          assert.equal(await dispatch(driver), false);
          await db.query('UPDATE mysteryhub_developers.controls SET supplier_retry_at=NULL');
        }
      }
      await due(id);
      await dispatch({ ...driver, status: async () => 'failed' });
      assert.deepEqual(await journal(id), ['reserve', 'capture', 'refund']);
    },
  );
  await t.test('changed cost or absent stock cancels only before the latch', async () => {
    await cash();
    const changed = await create();
    await due(changed);
    await dispatch({
      ...driver,
      quote: async (n) => {
        const o = offer(n);
        o.product.costMinor = 401;
        return o;
      },
    });
    assert.deepEqual(await journal(changed), ['reserve', 'release']);
    const noStock = await create();
    for (let i = 0; i < 3; i++) {
      await due(noStock);
      await dispatch({
        ...driver,
        quote: async () => {
          throw new TelcoghError('unqualified_product');
        },
      });
    }
    assert.deepEqual(await journal(noStock), ['reserve', 'release']);
  });
  await t.test('manual evidence on a crashed submission cannot conflict or repeat settlement', async () => {
    await cash();
    const id = await create();
    await db.query(
      `UPDATE ${table} SET supplier_lease=$2,attempted_at=now()-interval '5 minutes',next_check=NULL,status='under_review' WHERE id=$1`,
      [id, randomUUID()],
    );
    await assert.rejects(resolve(id, 'cancel_unsent', { confirmed: true }), /unattempted/);
    const results = await Promise.allSettled([
      resolve(id, 'delivered', { reference: 'recovered-two' }),
      resolve(id, 'failed'),
    ]);
    assert.equal(results.filter((x) => x.status === 'fulfilled').length, 1);
    assert.equal((await journal(id)).filter((k) => k === 'capture').length, 1);
  });
});
