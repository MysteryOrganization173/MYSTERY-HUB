import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac, randomUUID } from 'node:crypto';
import { getPool, initDatabase } from '../../db/connection.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import { AdminAssistedStore } from '../../db/adminAssistedStore.js';
import { OrdersStore } from '../../db/ordersStore.js';
import { paymentOrder } from './paymentFixtures.js';
import { handlePaystackWebhook } from '../../routes/api.js';
import { deposit, evidence, review, verifyDeposit, initialize } from '../../developer/funding.js';
import { financeAction, flagGatewayDispute, inspectFinance } from '../../developer/finance.js';
import { account, transaction, post, settle, sha, type Context } from '../../developer/core.js';
import { previewVersion } from '../../../shared/developerPreview.js';

const url = process.env.MYSTERY_FINANCE32_POSTGRES_URL;
test('cross-channel claims, reconciliation and financial disputes', { skip: !url }, async (t) => {
  assert.equal(process.env.DATABASE_URL, undefined);
  assertSafeTestDatabase({ NODE_ENV: 'test', DATABASE_URL: url, MYSTERY_TEST_DATABASE_OPT_IN: 'true' });
  Object.assign(process.env, {
    NODE_ENV: 'test',
    DATABASE_URL: url,
    DATABASE_SSL: 'false',
    MYSTERY_TEST_DATABASE_OPT_IN: 'true',
    DEVELOPER_COMMERCIAL_MODE: 'pilot',
    DEVELOPER_TERMS_VERSION: 'test-only',
    DEVELOPER_TERMS_URL: 'https://example.test/terms',
    DEVELOPER_LIVE: 'true',
    DEVELOPER_MANUAL_AUTHORIZED: 'true',
  });
  const db = getPool()!;
  t.after(async () => {
    await db.end();
  });
  assert.equal((await db.query("SELECT to_regclass('public.users') AS name")).rows[0].name, null);
  await initDatabase();
  await initDatabase();
  const owner = 'fixture-owner',
    actor = 'fixture-staff';
  const phone = '+233241234567';
  await db.query(
    "INSERT INTO users(id,name,password_hash,role,phone) VALUES($1,'Synthetic','fixture','customer',$3),($2,'Reviewer','fixture','admin',NULL)",
    [owner, actor, phone],
  );
  await db.query(
    'INSERT INTO mysteryhub_developers.profiles(user_id,contact_digest,verified_at,accepted_at,terms) VALUES($1,$2,now(),now(),$3)',
    [owner, sha('developer-contact:' + phone), previewVersion],
  );
  await db.query(
    "INSERT INTO mysteryhub_developers.accounts(owner,environment,terms,membership) VALUES($1,'live','test-only','approved')",
    [owner],
  );
  await db.query("UPDATE mysteryhub_developers.controls SET settings=$1 WHERE environment='live'", [
    { manual: true, receiver: { number: '0241111111', name: 'Demo' } },
  ]);
  const live = <T>(fn: (ctx: Context) => Promise<T>) =>
    transaction(async (c) => fn(await account(c, owner, 'live')));
  const record = async (code: string) => {
    return live(async (ctx) => {
      const d = await deposit(ctx, { method: 'manual', amount: 10000, fee: 0 });
      const body = {
        id: d.id,
        transaction: code,
        payer: phone,
        amount: 10000,
        decision: 'approve',
        matched: true,
      };
      await evidence(ctx, body);
      return body;
    });
  };
  const assisted = async (ref: string) =>
    AdminAssistedStore.transaction(async (client) => {
      const order = paymentOrder({
        amount: 10000,
        payment_provider: 'admin_external',
        payment_status: 'recorded',
      });
      const id = randomUUID();
      await client!.query(
        "INSERT INTO admin_assisted_quotes(id,actor_id,snapshot,expires_at) VALUES($1,$2,'{}',now())",
        [id, actor],
      );
      await OrdersStore.createOrder(order, client);
      await AdminAssistedStore.append(
        {
          source: 'admin_external',
          actor_id: actor,
          quote_id: id,
          request_id: randomUUID(),
          input_hash: id,
          order_id: order.id,
          snapshot: { externalReference: ref, externalReceivedMinor: 10000 } as any,
          created_at: new Date().toISOString(),
        },
        client,
      );
    });
  const administer = (mode: string, id: string, evidence: string, amount = 10000) =>
    live((ctx) => financeAction(ctx, { mode, id, evidence, confirmed: true, amount }, actor));
  await t.test(
    'assisted then deposit, deposit then assisted, canonicalization and Test namespace isolation',
    async () => {
      await assisted('Tx-001 234');
      const first = await record('tx001234');
      await assert.rejects(
        live((ctx) => review(ctx, first, actor)),
        /Already claimed/,
      );
      const second = await record('tx001235');
      await assert.rejects(
        live((ctx) => review(ctx, second, owner)),
        /another account/,
      );
      await live((ctx) => review(ctx, second, actor));
      await assert.rejects(assisted('TX001-235'), /already claimed/);
      await assert.rejects(AdminAssistedStore.externalOrderId('tx 00 1235'), /prior claim/);
      await transaction(async (c) => {
        const test = await account(c, owner, 'test');
        const d = await deposit(test, { method: 'manual', amount: 10000, fee: 0 });
        await evidence(test, { ...first, id: d.id });
        await review(test, { ...first, id: d.id }, actor);
      });
    },
  );
  await t.test('a concurrent retail and developer claim yields one committed benefit', async () => {
    const b = await record('TXX777');
    const result = await Promise.allSettled([assisted('txx-777'), live((ctx) => review(ctx, b, actor))]);
    assert.equal(result.filter((x) => x.status === 'fulfilled').length, 1);
    const n = await db.query(
      `SELECT (SELECT count(*) FROM admin_assisted_orders WHERE snapshot->>'externalReference'='txx-777')+(SELECT count(*) FROM mysteryhub_developers.deposits WHERE evidence='TXX777' AND status='approved') AS n`,
    );
    assert.equal(n.rows[0].n, '1');
  });
  await t.test(
    'a contested payment freezes spending, preserves holds and requires evidence to correct',
    async () => {
      const d = await record('DEV909');
      await live((ctx) => review(ctx, d, actor));
      const id = randomUUID();
      const amount = await live(async (ctx) => {
        const amount = Number(ctx.row.available);
        await ctx.c.query(
          `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,scenario,delayed,policy,status,financial)
   VALUES($1,$2,'live',1,'fixture','fixture',$3,'mtn-standard-1gb',$4,1,'success',false,'verified_only','accepted','reserved')`,
          [id, owner, phone, amount],
        );
        await post(ctx, 'reserve', amount, id);
        return amount;
      });
      const frozen = await administer('dispute', d.id, 'C-1');
      assert.ok(frozen.hold && frozen.audit.consistent);
      await assert.rejects(administer('reverse', d.id, 'C-2'), /shortfall/);
      await live(async (ctx) => {
        const order = (
          await ctx.c.query('SELECT * FROM mysteryhub_developers.purchases WHERE id=$1 FOR UPDATE', [id])
        ).rows[0];
        await settle(ctx, order, 'delivered');
        await settle(ctx, order, 'delivered');
      });
      await assert.rejects(administer('refund', id, 'C-3', amount - 1), /exact amount/);
      await Promise.all([administer('refund', id, 'C-3', amount), administer('refund', id, 'C-3', amount)]);
      await assert.rejects(administer('refund', id, 'C-4', amount), /unreimbursed/);
      const reversed = await administer('reverse', d.id, 'C-5');
      assert.ok(!reversed.hold && reversed.audit.consistent);
      assert.equal(reversed.audit.reversed, '10000');
      await administer('reverse', d.id, 'C-5');
      await assert.rejects(administer('reverse', d.id, 'C-6'), /Refresh/);
      const restored = await administer('recover', d.id, 'C-7');
      assert.equal(+restored.audit.available, amount);
      assert.ok((await administer('late_delivery', id, 'C-8', amount)).audit.consistent);
      await assert.rejects(
        db.query('UPDATE mysteryhub_developers.financial_cases SET amount=3'),
        /immutable/,
      );
    },
  );
  await t.test(
    'gateway failure, abandonment, late success during pause, repeated callbacks and signed dispute signal',
    async () => {
      const id = 'MH-DEP-' + randomUUID();
      await db.query(
        "INSERT INTO mysteryhub_developers.deposits(id,owner,environment,epoch,method,amount,fee,status) VALUES($1,$2,'live',1,'mobile_money',10000,200,'pending')",
        [id, owner],
      );
      const before = await live(inspectFinance);
      const charge = {
        id: 1001,
        reference: id,
        amount: 10200,
        currency: 'GHS',
        channel: 'mobile_money',
        domain: 'live',
        status: 'abandoned',
        metadata: { owner, purpose: 'developer_funding' },
      };
      process.env.DEVELOPER_LIVE = 'false';
      process.env.PAYSTACK_NEW_CHECKOUT_ENABLED = 'false';
      process.env.PAYSTACK_SECRET_KEY = 'sk_live_synthetic_fixture_only';
      const original = globalThis.fetch;
      globalThis.fetch = async () => Response.json({ status: true, data: charge });
      try {
        await assert.rejects(verifyDeposit(id, 'different'), /not found/);
        for (const status of ['abandoned', 'failed']) {
          charge.status = status;
          assert.equal((await verifyDeposit(id)).status, status);
        }
        charge.status = 'success';
        for (const mismatch of [
          { amount: 10000 },
          { currency: 'USD' },
          { channel: 'card' },
          { reference: 'another' },
          { domain: 'test' },
          { id: 0 },
          { metadata: { owner, purpose: 'retail' } },
          { metadata: { owner: 'someone-else', purpose: 'developer_funding' } },
        ]) {
          globalThis.fetch = async () => Response.json({ status: true, data: { ...charge, ...mismatch } });
          await assert.rejects(verifyDeposit(id), /pending/);
          assert.equal((await live(inspectFinance)).audit.available, before.audit.available);
        }
        globalThis.fetch = async () => Response.json({ status: true, data: charge });
        await Promise.all([verifyDeposit(id), verifyDeposit(id), verifyDeposit(id, owner)]);
        const end = await live(inspectFinance);
        assert.equal(+end.audit.available - Number(before.audit.available), 10000);
        await flagGatewayDispute({ id: 3, transaction: charge });
        await flagGatewayDispute({ id: 3, transaction: charge });
        assert.equal((await live(inspectFinance)).hold, true);
        await administer('clear', id, 'C-9');
        await flagGatewayDispute({ id: 3, transaction: charge });
        assert.equal((await live(inspectFinance)).hold, false);
        assert.equal((await live(inspectFinance)).audit.consistent, true);
      } finally {
        globalThis.fetch = original;
      }
    },
  );

  await t.test(
    'signed callbacks persist an early dispute, reject forged messages and retry transient failures',
    async () => {
      const id = 'MH-DEP-' + randomUUID();
      await db.query(
        "INSERT INTO mysteryhub_developers.deposits(id,owner,environment,epoch,method,amount,fee,status) VALUES($1,$2,'live',1,'card',10000,0,'pending')",
        [id, owner],
      );
      const before = await live(inspectFinance);
      const charge = {
        id: 1002,
        reference: id,
        amount: 10000,
        currency: 'GHS',
        channel: 'card',
        domain: 'live',
        status: 'success',
        metadata: { owner, purpose: 'developer_funding' },
      };
      const original = globalThis.fetch;
      const notify = async (event: string, data: object, signed = true) => {
        const body = { event, data };
        const rawBody = Buffer.from(JSON.stringify(body));
        const signature = signed
          ? createHmac('sha512', process.env.PAYSTACK_SECRET_KEY!).update(rawBody).digest('hex')
          : '';
        let status = 0;
        const res = {
          sendStatus: (n: number) => {
            status = n;
          },
          status: (n: number) => {
            status = n;
            return res;
          },
          json: () => {},
        };
        await handlePaystackWebhook(
          { body, rawBody, headers: { 'x-paystack-signature': signature } } as any,
          res as any,
        );
        return status;
      };
      try {
        globalThis.fetch = async () => Response.json({ status: false }, { status: 503 });
        const dispute = { id: 7, transaction: charge };
        assert.equal(await notify('charge.success', charge, false), 401);
        assert.equal(await notify('charge.dispute.create', dispute, false), 401);
        assert.equal(await notify('charge.dispute.create', dispute), 200);
        assert.equal(await notify('charge.success', charge), 503);
        assert.equal((await live(inspectFinance)).audit.available, before.audit.available);
        globalThis.fetch = async () => Response.json({ status: true, data: charge });
        assert.deepEqual(
          await Promise.all([notify('charge.success', charge), notify('charge.success', charge)]),
          [200, 200],
        );
        const end = await live(inspectFinance);
        assert.ok(end.hold && end.audit.consistent);
        assert.equal(+end.audit.available - Number(before.audit.available), 10000);
        await administer('clear', id, 'resolution-7');
        assert.equal(await notify('charge.dispute.create', dispute), 200);
        assert.equal((await live(inspectFinance)).hold, false);
      } finally {
        globalThis.fetch = original;
      }
    },
  );
  await t.test(
    'pre-approved checkout request binds channel, gross, owner, purpose and safe return destination',
    async () => {
      const original = globalThis.fetch;
      const oldEnv = process.env.NODE_ENV;
      const d = {
        id: 'MH-DEP-' + randomUUID(),
        method: 'mobile_money',
        amount: 10000,
        fee: 200,
        owner,
        environment: 'live',
      };
      let destination = 'https://checkout.paystack.com/fixture';
      try {
        globalThis.fetch = async (target, opts) => {
          assert.equal(target, 'https://api.paystack.co/transaction/initialize');
          assert.equal(opts?.redirect, 'error');
          assert.deepEqual(JSON.parse(String(opts?.body)), {
            email: 'demo@example.test',
            amount: 10200,
            currency: 'GHS',
            reference: d.id,
            channels: ['mobile_money'],
            metadata: { purpose: 'developer_funding', owner },
            callback_url: 'https://mysterybundlehub.com/developers/console#balance',
          });
          return Response.json({ status: true, data: { reference: d.id, authorization_url: destination } });
        };
        await assert.rejects(initialize(d, 'demo@example.test'), /commercial authorization/);
        Object.assign(process.env, {
          NODE_ENV: 'production',
          DEVELOPER_LIVE: 'true',
          DEVELOPER_PAYSTACK_AUTHORIZED: 'true',
          PAYSTACK_NEW_CHECKOUT_ENABLED: 'true',
        });
        assert.equal((await initialize(d, 'demo@example.test')).url, destination);
        for (const next of [
          'https://checkout.paystack.com.evil.example/',
          'https://example@checkout.paystack.com/bad',
          'http://checkout.paystack.com/',
        ]) {
          destination = next;
          await assert.rejects(initialize(d, 'demo@example.test'), /Review/);
        }
      } finally {
        globalThis.fetch = original;
        process.env.NODE_ENV = oldEnv;
        delete process.env.DEVELOPER_PAYSTACK_AUTHORIZED;
        delete process.env.PAYSTACK_NEW_CHECKOUT_ENABLED;
      }
    },
  );
});
