import {deliveryReport} from '../../services/deliveryReport.js';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import pg from 'pg';
import { getPool, initDatabase } from '../../db/connection.js';
import { OrdersStore } from '../../db/ordersStore.js';
import { fundingTransaction, SupplierFundingStore as Funding, SupplierFundingUnavailable } from '../../db/supplierFundingStore.js';
import { createFundedTelecomCheckoutOnce } from '../../services/directCheckoutRecovery.js';
import { AdminOrderRecovery } from '../../services/adminOrderRecovery.js';
import { FinanceService } from '../../services/financeService.js';
import {defaultDirectRoutePolicy} from '../../../shared/directRoutePolicy.js';
import {saveDirectRoutePolicy} from '../../services/directRoutePolicy.js';
import {FinanceStore} from '../../db/financeStore.js';
import {AuthStore} from '../../db/authStore.js';
import {ServiceControlService as Control} from '../../services/serviceControlService.js';
import {AUTHORITATIVE_PRODUCTS} from '../../data/productCatalog.js';
import type {VerifiedRouteOffer} from '../directRouteSelection.js';
import { CommercialService } from '../../services/commercialService.js';
import { PaystackServerService } from '../../services/paystackService.js';
import { FulfilmentService } from '../../services/fulfilmentService.js';
import { assertSafeTestDatabase } from '../../utils/environment.js';
import type { OrderRecord } from '../../types/orders.js';
import { routingOrder } from './fixtures/routingOrder.js';

const url = process.env.MYSTERY_FUNDING_POSTGRES_URL;
const wallet = 'mysteryhub_operations.supplier_funding_wallets';
const commitments = 'mysteryhub_operations.supplier_funding_commitments';
const provider = 'success_biz_hub';

function pending(extra: Partial<OrderRecord> = {}) {
  const order = routingOrder({ status: 'pending_payment', payment_status: 'pending', paid_at: null,
    bundle_size_snapshot: '50GB', product_id: 'at-50gb', amount: 22549, supplier_cost_minor: 19500,
    supplier_offer_ref: 'ishare_data_bundle', public_reference: `MH-${randomUUID()}`, ...extra });
  const kind = order.service_type === 'instant_bundle' ? 'INSTANT_' : order.service_type === 'airtime' ? 'AIRTIME_' : '';
  return { ...order, payment_reference: `MH_PAY_${kind}AIRTELTIGO_${BigInt('0x' + order.id.replaceAll('-', '')).toString()}_100000` };
}

test('native PostgreSQL supplier funding and late-payment safety', { skip: !url }, async t => {
  assert.equal(process.env.DATABASE_URL, undefined);
  assertSafeTestDatabase({ NODE_ENV: 'test', DATABASE_URL: url, MYSTERY_TEST_DATABASE_OPT_IN: 'true' });
  const observer = new pg.Pool({ connectionString: url, ssl: false });
  const other = new pg.Pool({ connectionString: url, ssl: false });
  const env = { ...process.env };
  const originalFetch = globalThis.fetch;
  const originalRefundLookup = PaystackServerService.fetchRefundTransaction;
  const originalPreflight = FulfilmentService.preflightExistingData;
  const sbh = FulfilmentService.getProvider();
  const origPlace = sbh.client.createOrder;
  const origBalance = sbh.getBalance;
  const origCatalog = sbh.getRawCatalog;
  const origResolve = sbh.resolvePackage;
  const origService = sbh.checkServicesAvailable;
  try {
    assert.equal((await observer.query("SELECT to_regclass('public.orders') AS orders")).rows[0].orders, null);
    Object.assign(process.env, { DATABASE_URL: url, DATABASE_SSL: 'false', NODE_ENV: 'test', MYSTERY_TEST_DATABASE_OPT_IN: 'true',
      PAYSTACK_SECRET_KEY: 'synthetic-fixture', SUCCESS_BIZ_HUB_FULFILLMENT_ENABLED: 'true', SUCCESS_BIZ_HUB_API_KEY: 'synthetic-fixture' });
    await initDatabase();
    let paystackPosts = 0;
    globalThis.fetch = async (input, init) => {
      assert.equal(String(input), 'https://api.paystack.co/transaction/initialize', 'External I/O is blocked');
      assert.equal(init?.method, 'POST');
      paystackPosts++;
      const body = JSON.parse(String(init.body));
      return Response.json({ status: true, data: { reference: body.reference, access_code: 'synthetic', authorization_url: 'https://fixture.invalid' } });
    };
    const initialize = (order: OrderRecord) => PaystackServerService.initializeTransaction({ email: order.customer_email!, amountPesewas: order.amount, reference: order.payment_reference });
    const observe = (balancePesewas: number) => Funding.observe(provider, async () => ({ currency: 'GHS', balancePesewas }));
    const qualify = () => observer.query(`UPDATE ${wallet} SET opening_exposure_minor=0,qualification_reference='isolated-baseline' WHERE provider=$1`, [provider]);
    const available = async () => (await Funding.snapshot()).wallets[0]?.availableMinor;
    async function reset() {
      // Synthetic database. Keep orders, matching production's no-deletion policy.
      await observer.query(`TRUNCATE ${commitments}, ${wallet}`);
      await observe(20000);
      await qualify();
    }
    const markPaid = (order: OrderRecord) => OrdersStore.markOrderPaid(order.payment_reference, new Date().toISOString(), 'Synthetic exact verified payment');
    const claim = async (order: OrderRecord) => {
      const paid = (await markPaid(order)).order;
      assert.ok(paid);
      await Funding.promoteLatePayment(paid);
      const claimed = await OrdersStore.claimOrderForSupplierDispatch(order.id);
      assert.ok(claimed);
      return claimed;
    };

    await t.test('unmigrated baseline: individually affordable checkouts can commit GH₵390 of a GH₵200 wallet', async () => {
      delete process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;
      const both = await Promise.all([pending(), pending()].map(async order => {
        // The existing check looks only at the standalone provider balance.
        const observed = await observe(20000);
        assert.ok(observed.balancePesewas >= order.supplier_cost_minor!);
        await OrdersStore.createOrder(order);
        assert.ok((await initialize(order)).success);
        return order;
      }));
      assert.equal(both.reduce((total, o) => total + o.supplier_cost_minor!, 0), 39000);
      assert.equal(paystackPosts, 2);
    });

    const ddl = await readFile(new URL('../../db/supplierFundingV1.sql', import.meta.url), 'utf8');
    // Roles are synthetic and scoped to this container's cluster.
    for (const role of ['anon', 'authenticated', 'service_role']) {
      if (!(await observer.query('SELECT 1 FROM pg_roles WHERE rolname=$1', [role])).rowCount) await observer.query(`CREATE ROLE ${role}`);
    }
    await observer.query(ddl);
    await observer.query(ddl);
    process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED = 'true';

    await t.test('migration permissions and unqualified activation fail closed', async () => {
      for (const role of ['anon', 'authenticated', 'service_role']) {
        const privileges = await observer.query('SELECT has_table_privilege($1,$2,\'SELECT\') AS can_read, has_table_privilege($1,$2,\'UPDATE\') AS can_write', [role, commitments]);
        assert.deepEqual(privileges.rows[0], { can_read: false, can_write: false });
      }
      assert.equal((await Funding.snapshot()).state, 'awaiting_observation');
      await observe(20000);
      assert.equal((await Funding.snapshot()).state, 'awaiting_qualification');
      const noFunding = pending();
      await assert.rejects(OrdersStore.createOrder(noFunding), SupplierFundingUnavailable);
      assert.equal(await OrdersStore.findOrder(noFunding.id), null);
      await qualify();
    });

    await t.test('native funded direct guest choice persists the chosen offer, price and policy and preserves other supplier float', async () => {
      await reset();
      const admin='routing-fixture-admin';
      await AuthStore.createUser({id:admin,name:'Synthetic',email:null,phone:null,passwordHash:'fixture',role:'admin'});
      const settings=defaultDirectRoutePolicy();
      settings.costs.paystack={bps:195,fixedMinor:0};settings.costs.wallet={bps:0,fixedMinor:0};
      const policy=await saveDirectRoutePolicy(admin,{policy:settings,confirmed:true});
      await FinanceStore.transaction(admin,tx=>tx.saveConfig('direct-pricing',{version:'fixture',products:{},reserveConfigured:true,reserveBps:0,reserveFixedMinor:0}));
      const input=pending({product_id:'mtn-1gb',network:'mtn',bundle_size_snapshot:'1GB',amount:549,supplier_offer_ref:'fixture-mtn',supplier_cost_minor:390});
      const offer: VerifiedRouteOffer={provider,productId:input.product_id,network:'mtn',recipient:input.recipient_phone,packageId:'fixture-1gb',offerRef:'fixture-mtn',costMinor:390,observedAt:Date.now()};
      const prepared=await CommercialService.prepare(input,{},undefined,[offer]);
      assert.equal(prepared.commercial_context?.routeDecision?.contributionMinor,148);
      assert.ok((await OrdersStore.createOrderWithMtnDuplicateCheck(prepared)).success);
      assert.deepEqual((await OrdersStore.findOrder(input.id))?.commercial_context,prepared.commercial_context);
      await Funding.observe('telcogh',async()=>({currency:'GHS',balancePesewas:1390}));
      await observer.query(`UPDATE ${wallet} SET opening_exposure_minor=0,qualification_reference='fixture' WHERE provider='telcogh'`);
      const budgets=(await Funding.snapshot()).wallets;
      assert.equal(budgets.find(w=>w.provider==='telcogh')?.availableMinor,'1390');
      assert.equal(budgets.find(w=>w.provider===provider)?.availableMinor,'19610');
      policy.networks.mtn.paused=[provider];
      await saveDirectRoutePolicy(admin,{policy,confirmed:true});
      // Old preflight cannot reserve under the new revision even when the balance still suffices.
      const stale={...prepared,id:randomUUID(),payment_reference:'fixture-stale',public_reference:'fixture-stale'};
      await assert.rejects(OrdersStore.createOrderWithMtnDuplicateCheck(stale),SupplierFundingUnavailable);
      assert.equal(await OrdersStore.findOrder(stale.id),null);
      assert.equal((await Funding.snapshot()).wallets.find(w=>w.provider===provider)?.openCount,'1');
    });

    await t.test('native one-shot MTN restoration, shared lease and revocation by a later manual pause', async t => {
      await reset();
      Control.useShippedDefaultsForTests(true);
      const admin='routing-fixture-admin';
      const save=async(state:string,arm=false)=>Control.saveControl(admin,{scope:'data:mtn',state,title:'MTN service update',message:'Network update.',existingOrders:'',
        expectedVersion:(await Control.admin()).controls.version,confirmed:true,autoRestore:arm});
      await assert.rejects(save('maintenance',true),/requires a qualified/);
      const config=(await observer.query("SELECT value FROM finance_config WHERE id='direct-supplier-routing-v1'")).rows[0].value;
      config.networks.mtn.paused=[];
      const policy=await saveDirectRoutePolicy(admin,{policy:config,confirmed:true});
      const revision=await FinanceStore.read(admin,tx=>Control.restorationRevision(tx));
      let pause:Promise<void>=Promise.resolve(), started=()=>{}, reads=0;
      t.mock.method(Control,'restorationReader',()=>async()=>{
        reads++;started();await pause;return {provider:'success_biz_hub',policyRevision:policy.revision,commercialRevision:revision,
          observedAt:Date.now(),orderAdmissionConfirmed:true,deliveryResumptionConfirmed:true,financialRecoveryQualified:true,verificationAvailable:true,
          products:Object.values(AUTHORITATIVE_PRODUCTS).filter(p=>p.isActive&&p.network==='mtn').map(p=>({id:p.id,costMinor:400,commerciallySupported:true}))};
      });
      try {
        await save('maintenance',true);
        const result=await Promise.all([Control.tryMtnRestoration(),Control.tryMtnRestoration()]);
        assert.equal(result.filter(Boolean).length,1);assert.equal(reads,1);
        assert.equal((await Control.publicStatus()).controls.find(c=>c.scope==='data:mtn')?.state,'delayed');
        await save('maintenance',true);
        let release!:()=>void;
        pause=new Promise<void>(r=>{release=r;});
        const checking=new Promise<void>(r=>{started=r;});const work=Control.tryMtnRestoration();
        await checking;await save('suspended');release();assert.equal(await work,false);
        assert.equal((await Control.publicStatus()).controls.find(c=>c.scope==='data:mtn')?.state,'suspended');
        assert.equal(await Control.tryMtnRestoration(),false);
        assert.equal((await observer.query("SELECT count(*)::int AS count FROM admin_audit_log WHERE action='service_control_automatic_restoration'")).rows[0].count,1);
      } finally {Control.useShippedDefaultsForTests(false);}
    });
    await t.test('wallet-wide serialization across separate app-style transactions and shared services', async () => {
      await reset();
      const first = pending();
      const second = pending({ service_type: 'instant_bundle', supplier_offer_ref: 'synthetic-instant', product_id: 'instant-synthetic' });
      const reserve = async (pool: pg.Pool, order: OrderRecord) => {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await OrdersStore.createOrder(order, client);
          await Funding.reserve(client, order); // Explicit retry within the same transaction.
          await client.query('COMMIT');
          return order;
        } catch (error) {
          await client.query('ROLLBACK');
          throw error;
        } finally { client.release(); }
      };
      const attempts = await Promise.allSettled([reserve(observer, first), reserve(other, second)]);
      const admitted = attempts.filter(a => a.status === 'fulfilled');
      assert.equal(admitted.length, 1);
      const failed = attempts.find(a => a.status === 'rejected');
      assert.ok(failed?.reason instanceof SupplierFundingUnavailable);
      const winner = admitted[0].value;
      const loser = winner.id === first.id ? second : first;
      assert.equal(await OrdersStore.findOrder(loser.id), null);
      assert.equal(await available(), '500');
      paystackPosts = 0;
      const initialized = await Promise.all([initialize(winner), initialize(winner)]);
      assert.equal(initialized.filter(r => r.success).length, 1);
      assert.equal(paystackPosts, 1);
      assert.equal(await Funding.canPresentPayment(winner), true);
      await observe(19000);
      assert.equal(await Funding.canPresentPayment(winner), false);
      assert.equal(paystackPosts, 1);
    });

    await t.test('zero SBH reserve, exact Airtime boundary, stale and unavailable evidence, TELCOGH inactive', async () => {
      await reset();
      const order = pending({ service_type: 'airtime', face_value_minor: 20000, supplier_cost_minor: null, supplier_offer_ref: 'sbh_airtime' });
      await OrdersStore.createOrder(order);
      assert.equal(await available(), '0');
      await assert.rejects(OrdersStore.createOrder(pending()), SupplierFundingUnavailable);
      await assert.rejects(OrdersStore.createOrder(pending({ supplier_provider: 'telcogh' })), SupplierFundingUnavailable);
      await observer.query(`UPDATE ${wallet} SET observed_at=clock_timestamp()-interval '31 seconds'`);
      assert.equal(await available(), null);
      await assert.rejects(OrdersStore.createOrder(pending()), SupplierFundingUnavailable);
      await assert.rejects(Funding.observe(provider, async () => { throw new Error('Synthetic outage'); }), SupplierFundingUnavailable);
    });

    await t.test('out-of-order balance reads retain the newer observation and reflect external spending', async () => {
      await reset();
      let entered!: () => void, unblock!: () => void;
      const started = new Promise<void>(resolve => { entered = resolve; });
      const wait = new Promise<void>(resolve => { unblock = resolve; });
      const earlier = Funding.observe(provider, async () => { entered(); await wait; return { currency: 'GHS', balancePesewas: 20000 }; });
      await started;
      await observe(1000);
      unblock();
      await earlier;
      assert.equal(await available(), '1000');
      await assert.rejects(OrdersStore.createOrder(pending()), SupplierFundingUnavailable);
    });

    await t.test('checkout identity survives concurrent Instant/Airtime retries; references are not returned across accounts', async () => {
      await reset();
      const key = randomUUID();
      const make = () => pending({ service_type: 'instant_bundle', supplier_offer_ref: 'synthetic-instant', product_id: 'instant-synthetic' });
      const outcomes = await Promise.allSettled([createFundedTelecomCheckoutOnce(make(), key), createFundedTelecomCheckoutOnce(make(), key)]);
      assert.equal(outcomes.filter(r => r.status === 'fulfilled').length, 1);
      const rejected = outcomes.find(r => r.status === 'rejected');
      assert.ok(rejected?.reason.existingOrderReference);
      await assert.rejects(createFundedTelecomCheckoutOnce({ ...make(), customer_email: 'different@example.test' }, key), error => {
        assert.equal((error as { existingOrderReference?: string }).existingOrderReference, undefined); return true;
      });
      assert.equal(await available(), '500');
    });

    await t.test('transaction rollback releases capacity; contention fails closed', async () => {
      await reset();
      const order = pending();
      await assert.rejects(fundingTransaction(async client => { await OrdersStore.createOrder(order, client); throw Error('rollback'); }), /rollback/);
      assert.equal(await OrdersStore.findOrder(order.id), null);
      assert.equal(await available(), '20000');
      const holder = await observer.connect();
      try {
        await holder.query('BEGIN');
        await holder.query(`SELECT 1 FROM ${wallet} FOR UPDATE`);
        await assert.rejects(OrdersStore.createOrder(order), SupplierFundingUnavailable);
      } finally { await holder.query('ROLLBACK'); holder.release(); }
      assert.equal(await OrdersStore.findOrder(order.id), null);
    });

    await t.test('browser cancellation preserves reservations; exact terminal verification releases once and late payment reacquires once', async () => {
      await reset();
      const order = pending();
      await OrdersStore.createOrder(order);
      assert.ok((await initialize(order)).success);
      await OrdersStore.cancelOrder(order.id);
      assert.equal(await available(), '500');
      const evidence = { isVerified: false, status: 'abandoned' as const, amountPesewas: order.amount, reference: order.payment_reference, currency: 'GHS' };
      await CommercialService.paymentFailed(order, { ...evidence, amountPesewas: 1 });
      assert.equal(await available(), '500');
      await Promise.all([CommercialService.paymentFailed(order, evidence), CommercialService.paymentFailed(order, evidence)]);
      assert.equal(await available(), '20000');
      const queued = await claim(order);
      await observe(20000);
      const results = await Promise.all([Funding.beginAttempt(queued, 19500, 'ishare_data_bundle'), Funding.beginAttempt(queued, 19500, 'ishare_data_bundle')]);
      assert.deepEqual(results.slice().sort(), [false, true]);
      const saved = await OrdersStore.findOrder(order.id);
      assert.equal(saved?.payment_status, 'success');
      assert.equal(saved?.failure_reason, 'supplier_submission_uncertain');
      assert.equal(await available(), '500');
      assert.equal(await Funding.beginAttempt(queued, 19500, 'ishare_data_bundle'), false);
      await OrdersStore.cancelOrder(order.id);
      assert.equal((await OrdersStore.findOrder(order.id))?.payment_status, 'success');
    });

    await t.test('uninitialized expiry blocks a delayed initializer and keeps the exact late payment visible when unfunded', async () => {
      await reset();
      const order = pending();
      await OrdersStore.createOrder(order);
      await observer.query(`UPDATE ${commitments} SET reserved_at=clock_timestamp()-interval '31 minutes' WHERE order_id=$1`, [order.id]);
      assert.equal(await Funding.releaseUnstarted(order), true);
      assert.equal(await Funding.releaseUnstarted(order), false);
      assert.equal((await initialize(order)).success, false);
      const queued = await claim(order);
      await observe(1000);
      await assert.rejects(Funding.beginAttempt(queued, 19500, 'ishare_data_bundle'), SupplierFundingUnavailable);
      const held = await Funding.holdUnattempted(queued);
      assert.equal(held?.payment_status, 'success');
      assert.equal(held?.status, 'paid');
      assert.equal(held?.failure_reason, 'supplier_funding_unavailable');
      assert.equal(await OrdersStore.claimOrderForSupplierDispatch(order.id), null);
      assert.equal((await observer.query(`SELECT attempted_at FROM ${commitments} WHERE order_id=$1`, [order.id])).rows[0].attempted_at, null);
    });

    await t.test('confirmed debit remains committed until a causally newer wallet read and is never subtracted twice', async () => {
      await reset();
      const order = pending();
      await OrdersStore.createOrder(order);
      const queued = await claim(order);
      assert.ok(await Funding.beginAttempt(queued, 19500, 'ishare_data_bundle'));
      await OrdersStore.saveSupplierSubmission(order.id, 'supplier-receipt', 19500, 'ishare_data_bundle', 'submitted', {}, true);
      await observe(500);
      assert.equal(await available(), '-19000'); // Balance movement alone is insufficient evidence.
      const proof = { orderId: order.id, provider, supplierOrderId: 'supplier-receipt', debitMinor: 19500, evidenceReference: 'fixture-debit' };
      assert.equal(await Funding.recordConfirmedDeduction({ ...proof, supplierOrderId: 'wrong' }), false);
      assert.equal(await Funding.recordConfirmedDeduction({ ...proof, debitMinor: 1 }), false);
      assert.equal(await available(), '-19000');
      assert.equal(await Funding.recordConfirmedDeduction(proof), true);
      assert.equal(await Funding.recordConfirmedDeduction(proof), false);
      assert.equal(await available(), '-19000');
      await observe(500);
      assert.equal(await available(), '500');
      await observe(600);
      assert.equal(await available(), '600');
    });


    await t.test('underfunded Wallet checkout rolls back the debit, order and idempotency operation together', async () => {
      await reset();
      const buyer = 'synthetic-wallet-buyer';
      await observer.query("INSERT INTO users(id,name,email,password_hash,role,status) VALUES($1,'Synthetic Buyer','wallet@example.test','fixture','customer','active')", [buyer]);
      await observer.query('INSERT INTO finance_accounts(user_id,wallet_minor) VALUES($1,30000)', [buyer]);
      await observe(1000);
      const order = pending({ user_id: buyer });
      await assert.rejects(FinanceService.payOrder(order, randomUUID()), SupplierFundingUnavailable);
      assert.equal(await OrdersStore.findOrder(order.id), null);
      assert.equal((await observer.query('SELECT wallet_minor FROM finance_accounts WHERE user_id=$1', [buyer])).rows[0].wallet_minor, '30000');
      assert.equal((await observer.query('SELECT 1 FROM finance_ledger WHERE user_id=$1', [buyer])).rowCount, 0);
      assert.equal((await observer.query('SELECT 1 FROM finance_operations WHERE user_id=$1', [buyer])).rowCount, 0);
    });

    await t.test('authoritative late payment enters Admin review and can be recovered after capacity returns', async () => {
      await reset();
      let balancePesewas = 20000, supplierPosts = 0;
      const actor = 'synthetic-funding-admin';
      await observer.query("INSERT INTO users(id,name,email,password_hash,role,status) VALUES($1,'Synthetic Admin','admin@example.test','fixture','admin','active')", [actor]);
      sbh.getBalance = async () => ({ providerName: 'synthetic', currency: 'GHS', balancePesewas, balanceGhc: balancePesewas / 100 });
      sbh.getRawCatalog = async () => [];
      sbh.resolvePackage = async () => ({ resolved: { offerSlug: 'ishare_data_bundle', sizeLabel: '50GB', supplierCostMinor: 19500,
        offer: { name: 'Synthetic iShare', network: 'airteltigo', kind: 'data', packages: [] }, package: { sizeLabel: '50GB', priceMinor: 19500 } } });
      sbh.checkServicesAvailable = async () => ({ available: true });
      sbh.client.createOrder = async () => {
        supplierPosts++;
        return { status: 'success', data: { publicId: 'synthetic-paid-supplier', status: 'pending' } };
      };
      FulfilmentService.preflightExistingData = async () => ({ allowed: true });
      const order = pending();
      PaystackServerService.fetchRefundTransaction = async reference => ({ transactionId: 123, domain: 'live', currency: 'GHS', status: 'success', reference, amountPesewas: order.amount });
      await OrdersStore.createOrder(order);
      assert.equal((await initialize(order)).success, true);
      await OrdersStore.cancelOrder(order.id);
      await Funding.releaseUnpaid(order, 'paystack_abandoned');
      await OrdersStore.createOrder(pending({ supplier_cost_minor: 15000 })); // Global exposure, despite sufficient raw balance for this order.
      await FulfilmentService.processPaidOrder(order.payment_reference, new Date().toISOString(), 'Synthetic verified late success');
      let held = (await OrdersStore.findOrder(order.id))!;
      assert.equal(held.status, 'paid');
      assert.equal(held.payment_status, 'success');
      assert.equal(held.failure_reason, 'supplier_funding_unavailable');
      assert.equal(supplierPosts, 0);
      const request = (current: OrderRecord) => ({ confirmed: true, requestId: randomUUID(), expectedUpdatedAt: new Date(current.updated_at).toISOString(), note: 'Synthetic authorization after funding review.' });
      const first = request(held);
      await AdminOrderRecovery.recover(order.id, actor, first);
      assert.equal(supplierPosts, 0);
      assert.equal((await AdminOrderRecovery.inspect(order.id)).eligible, true);
      await AdminOrderRecovery.recover(order.id, actor, first);
      assert.equal(supplierPosts, 0);
      held = (await OrdersStore.findOrder(order.id))!;
      balancePesewas = 40000;
      await AdminOrderRecovery.recover(order.id, actor, request(held));
      assert.equal(supplierPosts, 1);
      assert.equal((await OrdersStore.findOrder(order.id))?.supplier_order_id, 'synthetic-paid-supplier');
      await FulfilmentService.processPaidOrder(order.payment_reference, new Date().toISOString(), 'Synthetic duplicate webhook');
      assert.equal(supplierPosts, 1);
    });

    await t.test('dispatch persists uncertainty before a lost supplier response and another dispatch cannot submit', async () => {
      await reset();
      sbh.getBalance = async () => ({ providerName: 'synthetic', currency: 'GHS', balancePesewas: 20000, balanceGhc: 200 });
      sbh.getRawCatalog = async () => [];
      sbh.resolvePackage = async () => ({ resolved: { offerSlug: 'ishare_data_bundle', sizeLabel: '50GB', supplierCostMinor: 19500, offer: { name: 'Synthetic iShare', network: 'airteltigo', kind: 'data', packages: [] }, package: { sizeLabel: '50GB', priceMinor: 19500 } } });
      sbh.checkServicesAvailable = async () => ({ available: true });
      let supplierPosts = 0;
      sbh.client.createOrder = async () => {
        supplierPosts++;
        assert.equal((await OrdersStore.findOrder(order.id))?.failure_reason, 'supplier_submission_uncertain');
        throw Error('Synthetic response lost');
      };
      const order = pending();
      await OrdersStore.createOrder(order);
      const queued = await claim(order);
      await Promise.all([FulfilmentService.dispatchClaimedOrder(queued), FulfilmentService.dispatchClaimedOrder(queued)]);
      assert.equal(supplierPosts, 1);
      const stored = await OrdersStore.findOrder(order.id);
      assert.equal(stored?.status, 'queued');
      assert.equal(stored?.manual_review, true);
      assert.equal(stored?.supplier_provider, provider);
      assert.equal(stored?.supplier_order_id, null);
      assert.equal(await available(), '500');
    });
    await t.test('seven-day delivery history excludes unpaid sales and separates remedies without exposing customer details', async()=>{
      const c=await other.connect();
      try{
        await c.query('BEGIN');
        const paidAt=new Date(Date.now()-3600000).toISOString();
        const rows=Array.from({length:9},()=>routingOrder({network:'telecel',service_type:'instant_bundle',payment_provider:'paystack'}));
        // Only use isolated disposable data. Stage these on this connection and roll them back.
        await c.query(`CREATE TEMP TABLE orders (LIKE public.orders INCLUDING DEFAULTS) ON COMMIT DROP`);
        for(const [i,row] of rows.entries()){
          const resolution=i===3?{stage:'resolved',outcome:'wallet_refund'}:i===4?{stage:'resolved',outcome:'manual_fulfillment'}:null;
          await c.query(`INSERT INTO orders(id,public_reference,customer_email,customer_phone,recipient_phone,network,service_type,
              product_id,product_name_snapshot,bundle_size_snapshot,amount,currency,status,payment_provider,payment_reference,
              payment_status,supplier_provider,created_at,updated_at,paid_at,delivered_at,resolution_json,manual_review)
            VALUES ($1,$2,$3,$4,$4,'telecel','instant_bundle','test','Test','1GB',500,'GHS',$5,'paystack',$6,$7,
              'success_biz_hub',now(),now(),$8::timestamptz,$8::timestamptz+($9::int*interval '1 second'),$10,$11)`,
            [row.id,row.public_reference,'test@example.test',row.recipient_phone,i===2?'queued':'delivered',
              row.payment_reference,i===7?'pending':'success',i===8?'2020-01-01':paidAt,
              i===0?60:i===1?180:i===5?-1:i===2?null:1,resolution,i===6]);
        }
        const {groups}=await deliveryReport(c);
        assert.equal(groups.length,1);
        const {oldest_open,...facts}=groups[0];
        assert.equal(new Date(oldest_open).toISOString(),paidAt);
        assert.deepEqual(facts,{provider:'success_biz_hub',network:'telecel',service:'instant_bundle',paid:7,
          delivered:2,pending:1,review:2,refunded:1,remedied:1,median_seconds:120,p90_seconds:168});
      }finally{await c.query('ROLLBACK');c.release();}
    });
  } finally {
    sbh.client.createOrder = origPlace;
    sbh.getBalance = origBalance;
    sbh.getRawCatalog = origCatalog;
    sbh.resolvePackage = origResolve;
    sbh.checkServicesAvailable = origService;
    globalThis.fetch = originalFetch;
    PaystackServerService.fetchRefundTransaction = originalRefundLookup;
    FulfilmentService.preflightExistingData = originalPreflight;
    await getPool()?.end();
    await Promise.all([observer.end(), other.end()]);
    for (const key of Object.keys(process.env)) if (!(key in env)) delete process.env[key];
    Object.assign(process.env, env);
  }
});
