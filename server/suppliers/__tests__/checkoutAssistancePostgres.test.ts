import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {getPool,initDatabase} from '../../db/connection.js';
import {assertSafeTestDatabase} from '../../utils/environment.js';
import {SupplierFundingStore} from '../../db/supplierFundingStore.js';
import {lockAssistedRecipient} from '../../db/assistedOrderConcurrency.js';
import {FinanceStore} from '../../db/financeStore.js';
import {AdminAssistedOrders} from '../../services/adminAssistedOrders.js';
import {PaystackServerService} from '../../services/paystackService.js';
import {CommercialService} from '../../services/commercialService.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {guestCheckoutId} from '../../services/directCheckoutRecovery.js';
import {requestAssistance,listAssistance,assistanceSummary,assistanceForOrder,updateAssistance,ensureNoConflictingPayment,resolveAssistance} from '../../services/checkoutAssistance.js';
import {paymentOrder} from './paymentFixtures.js';

const url=process.env.MYSTERY_ASSISTANCE_POSTGRES_URL;
test('native checkout assistance migration and durable payment-safe cases',{skip:!url},async t=>{
 assert.equal(process.env.DATABASE_URL,undefined);
 assertSafeTestDatabase({NODE_ENV:'test',DATABASE_URL:url,MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 Object.assign(process.env,{NODE_ENV:'test',DATABASE_URL:url,DATABASE_SSL:'false',MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 const db=getPool()!;
 try {
  assert.equal((await db.query("SELECT to_regclass('public.users') AS table_name")).rows[0].table_name,null);
  assert.equal((await db.query('SELECT rolsuper FROM pg_roles WHERE rolname=current_user')).rows[0].rolsuper,false);
  await initDatabase();
  assert.equal((await db.query("SELECT to_regclass('mysteryhub_operations.checkout_assistance') AS table_name")).rows[0].table_name,null);
  const sql=readFileSync('server/db/checkoutAssistance.sql','utf8');
  await db.query(sql);await db.query(sql);
  assert.equal((await db.query("SELECT relrowsecurity FROM pg_class WHERE oid='mysteryhub_operations.checkout_assistance'::regclass")).rows[0].relrowsecurity,true);
  for(const role of ['anon','authenticated','service_role']){
   const {exists}=(await db.query('SELECT EXISTS(SELECT FROM pg_roles WHERE rolname=$1)',[role])).rows[0];
   if(exists)assert.equal((await db.query("SELECT has_table_privilege($1,'mysteryhub_operations.checkout_assistance','SELECT') AS can_read",[role])).rows[0].can_read,false);
  }
  await db.query("INSERT INTO users(id,name,password_hash,role) VALUES('assist-admin','Synthetic Admin','fixture','admin'),('assist-customer','Synthetic Customer','fixture','customer')");
  const payload={productId:'at-1gb',recipient:'0261234567',reason:'verification_required',requestKey:randomUUID()};
  let guest:string;
  await t.test('guest retries share one request, safe authoritative quote and no financial state',async()=>{
   const rows=await Promise.all(Array.from({length:5},()=>requestAssistance(payload,null)));
   guest=rows[0].reference;
   assert.match(guest,/^MH-HELP-[A-F0-9]{16}$/);
   assert.equal(new Set(rows.map(r=>r.reference)).size,1);
   assert.equal(rows[0].minor,499);
   assert.equal((await listAssistance(0)).length,1);
   assert.equal((await listAssistance(0,{q:'026 123 4567',network:'airteltigo'}))[0].reference,guest);
   assert.equal((await listAssistance(0,{q:'0241111111'})).length,0);
   await assert.rejects(listAssistance(0,{from:'2026-02-31'}),/valid assistance date/);
   assert.equal((await db.query('SELECT count(*)::int AS n FROM orders')).rows[0].n,0);
   await assert.rejects(requestAssistance(payload,'assist-customer'),/changed/);
   assert.equal((await assistanceForOrder(guest,'at-1gb','+233261234567',null)).recipient,'+233261234567');
  });
  await t.test('verified guest identity anchors a pending order; manual fulfillment stays blocked after late success',async()=>{
   const attemptKey=randomUUID();
   const original=paymentOrder({id:guestCheckoutId(attemptKey)!,user_id:null,network:'airteltigo',product_id:'at-1gb',recipient_phone:'+233261234567',
     payment_reference:'MH_PAY_AIRTELTIGO_1796140800000_120000'});
   await OrdersStore.createOrder(original);
   const recorded=await requestAssistance({...payload,requestKey:randomUUID(),attemptKey},null);
   assert.equal(recorded.orderReference,original.public_reference);
   await assert.rejects(assistanceForOrder(recorded.reference,'at-1gb','+233261234567',null),/status follow-up/);
   await assert.rejects(ensureNoConflictingPayment('at-1gb','+233261234567'),/existing payment/);
   await db.query("UPDATE orders SET payment_status='success',status='paid',paid_at=now() WHERE id=$1",[original.id]);
   await assert.rejects(ensureNoConflictingPayment('at-1gb','+233261234567'),/existing payment/);
   await assert.rejects(assistanceForOrder(recorded.reference,'at-1gb','+233261234567',null),/status follow-up/);
   const forged=await requestAssistance({...payload,requestKey:randomUUID(),orderReference:original.public_reference},'assist-customer');
   assert.equal(forged.orderReference,null);
   await updateAssistance('assist-admin',recorded.reference,'follow_up');
   assert.equal((await listAssistance(0)).find(row=>row.reference===recorded.reference)?.state,'follow_up');
   await assert.rejects(updateAssistance('assist-admin',recorded.reference,'resolved'),/Invalid/);
  });
  await t.test('resolution and rollback preserve private history and linked order identity',async()=>{
   const id=(await db.query('SELECT id FROM orders LIMIT 1')).rows[0].id;
   const client=await db.connect();
   try {
    await client.query('BEGIN');await resolveAssistance(guest,id,client);await client.query('ROLLBACK');
    assert.equal((await listAssistance(0)).find(row=>row.reference===guest)?.state,'new');
    await resolveAssistance(guest,id,client);
    assert.equal((await listAssistance(0)).find(row=>row.reference===guest)?.orderId,id);
    await assert.rejects(resolveAssistance(guest,id,client),/changed/);
   }finally{client.release();}
   assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_operations')).rows[0].n,0);
  });
  await t.test('assisted and online authorize at most one Welcome entitlement under the shared native lock',async()=>{
   await db.query("UPDATE users SET phone='+233241118888',status='active' WHERE id='assist-customer'");
   const getCatalogue=AdminAssistedOrders.catalogue,preflight=FulfilmentService.preflightCheck,
     configured=FulfilmentService.getProvider().client.isConfigured,
     enabled=FulfilmentService.getProvider().client.isFulfillmentEnabled,
     dispatch=FulfilmentService.dispatchClaimedOrder;
   const retail=await CommercialService.catalog(),product=retail.products.find(p=>p.id==='at-1gb')!;
   AdminAssistedOrders.catalogue=async()=>[{id:product.id,name:'AirtelTigo 1GB',network:'airteltigo',size:'1GB',
     retailMinor:product.amountPesewas,supplierCostMinor:350,offerRef:'fixture-data',pricingRevision:retail.version}];
   const provider=FulfilmentService.getProvider();
   provider.client.isConfigured=()=>true;provider.client.isFulfillmentEnabled=()=>true;
   FulfilmentService.preflightCheck=async()=>({allowed:true,supplierCostMinor:350});
   let dispatches=0;
   FulfilmentService.dispatchClaimedOrder=async order=>{dispatches++;return {order,alreadyHandled:false};};
   try{
    const request=await requestAssistance({...payload,requestKey:randomUUID(),recipient:'0264040404',reason:'requested'},'assist-customer');
    const input={source:'admin_external',productId:'at-1gb',recipient:'0264040404',customerId:'assist-customer',
      reason:'Synthetic external test payment',externalReference:'native-welcome-receipt',externalReceivedMinor:product.amountPesewas-100,
      assistanceReference:request.reference};
    const checked=await AdminAssistedOrders.checkExternalOrder({productId:input.productId,recipient:input.recipient,
      customerId:input.customerId,assistanceReference:input.assistanceReference});
    assert.equal(checked.discountMinor,100);
    assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_accounts')).rows[0].n,0);
    const quote=await AdminAssistedOrders.quote('assist-admin',input);
    const online=paymentOrder({id:'online-welcome-race',user_id:'assist-customer',product_id:'at-1gb',network:'airteltigo',
      recipient_phone:'+233261110404',payment_reference:'MH_PAY_AIRTELTIGO_1796140800000_170000',supplier_cost_minor:350});
    const results=await Promise.allSettled([
      AdminAssistedOrders.confirm('assist-admin',{quoteId:quote.id,requestId:randomUUID(),confirmed:true}),
      FinanceStore.transaction('assist-customer',async tx=>{const prepared=await CommercialService.prepare(online,
        {expectedTotalMinor:input.externalReceivedMinor},tx);await OrdersStore.createOrder(prepared,tx.client);return prepared;}),
    ]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const ops=(await FinanceStore.adminOperations('welcome'));
    assert.equal(ops.length,1);
    assert.equal(ops[0].amount_minor,100);
    const row=(await listAssistance(0,{q:request.reference}))[0];
    const summary=await assistanceSummary();
    if(results[0].status==='fulfilled'){
      assert.equal(dispatches,1);assert.equal(row.state,'resolved');assert.equal(row.resultReference,results[0].value.order.public_reference);
      assert.equal(results[0].value.order.payment_status,'recorded');
      assert.equal(ops[0].state,'redeemed');assert.equal(summary.converted,1);assert.equal(summary.externalMinor,input.externalReceivedMinor);
    }else{
      assert.equal(dispatches,0);assert.equal(row.state,'new');assert.equal(ops[0].state,'reserved');
    }
    assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_ledger')).rows[0].n,0);
   }finally{
     AdminAssistedOrders.catalogue=getCatalogue;FulfilmentService.preflightCheck=preflight;
     provider.client.isConfigured=configured;provider.client.isFulfillmentEnabled=enabled;
     FulfilmentService.dispatchClaimedOrder=dispatch;
   }
  });
  await t.test('late online success cannot promote an expired original once the replacement commits',async()=>{
   await db.query(readFileSync('server/db/supplierFundingV1.sql','utf8'));
   const recipient='+233261255505',attemptKey=randomUUID();
   const original=paymentOrder({id:guestCheckoutId(attemptKey)!,user_id:null,network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient,
     payment_reference:'MH_PAY_AIRTELTIGO_1796140800000_190000',supplier_provider:'success_biz_hub',
     supplier_offer_ref:'fixture-data',supplier_cost_minor:390,status:'expired',payment_status:'expired',
     failure_reason:'supplier_funding_initialization_never_started',manual_review:false});
   await OrdersStore.createOrder(original);
   const saved=await requestAssistance({...payload,requestKey:randomUUID(),recipient,attemptKey},null);
   await assert.rejects(ensureNoConflictingPayment(original.product_id,recipient),/existing payment/);
   assert.equal((await assistanceForOrder(saved.reference,original.product_id,recipient,null)).attemptId,original.id);
   await db.query(`INSERT INTO mysteryhub_operations.supplier_funding_wallets(provider,currency,reserve_minor,opening_exposure_minor,qualification_reference,observed_minor,observed_at)
     VALUES('success_biz_hub','GHS',0,0,'fixture',10000,now())`);
   await db.query(`INSERT INTO mysteryhub_operations.supplier_funding_commitments(order_id,provider,currency,cost_minor,
     offer_ref,reservation_balance_minor,reservation_observed_at,released_at,release_evidence)
     VALUES($1,'success_biz_hub','GHS',390,'fixture-data',10000,now(),now(),'initialization_never_started')`,[original.id]);
   const client=await db.connect(),previous=process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;
   process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED='true';
   try {
    const replacement=paymentOrder({id:'synthetic-replacement',network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient,
      payment_provider:'admin_external',payment_status:'recorded',status:'queued',supplier_cost_minor:390,supplier_offer_ref:'fixture-data'});
    await client.query('BEGIN');
    await lockAssistedRecipient(client,original.product_id,recipient);
    await OrdersStore.createOrder(replacement,client);
    await resolveAssistance(saved.reference,replacement.id,client);
    const paid=(await OrdersStore.markOrderPaid(original.payment_reference,new Date().toISOString())).order!;
    assert.equal(paid.payment_status,'success');
    const promote=SupplierFundingStore.promoteLatePayment(paid);
    await client.query('COMMIT');
    const held=await promote;
    assert.equal(held.payment_status,'success');
    assert.equal(held.status,'expired');
    assert.equal(held.manual_review,true);
    assert.match(held.admin_note!,/Late online payment/);
    assert.equal(await OrdersStore.claimOrderForSupplierDispatch(original.id),null);
    assert.equal((await listAssistance(0,{q:saved.reference}))[0].resultReference,replacement.public_reference);
   } finally {
    if(previous===undefined)delete process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;
    else process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED=previous;
    await client.query('ROLLBACK').catch(()=>{});
    client.release();
   }
  });
  await t.test('two recent MTN cancellations are verified and audited for one standalone external authorization',async()=>{
   const recipient='+233241113129',old=new Date().toISOString();
   const originals=['customer_closed_checkout','paystack_abandoned_reconciled'].map((reason,i)=>paymentOrder({
    recipient_phone:i? '0241113129':recipient,status:'cancelled',payment_status:'cancelled',
    failure_reason:reason,created_at:old,updated_at:old,manual_review:false,
    supplier_cost_minor:390,supplier_offer_ref:'fixture-data',
   }));
   for(const order of originals)await OrdersStore.createOrder(order);
   const uncertain=paymentOrder({recipient_phone:'+233241113130',created_at:old,updated_at:old});
   await OrdersStore.createOrder(uncertain);
   const getCatalogue=AdminAssistedOrders.catalogue,preflight=FulfilmentService.preflightCheck,
     provider=FulfilmentService.getProvider(),configured=provider.client.isConfigured,enabled=provider.client.isFulfillmentEnabled,
     dispatch=FulfilmentService.dispatchClaimedOrder,oldFetch=globalThis.fetch,key=process.env.PAYSTACK_SECRET_KEY;
   const retail=await CommercialService.catalog(),product=retail.products.find(p=>p.id==='mtn-1gb')!;
   AdminAssistedOrders.catalogue=async()=>[{id:product.id,name:'MTN 1GB',network:'mtn',size:'1GB',
     retailMinor:product.amountPesewas,supplierCostMinor:390,offerRef:'fixture-data',pricingRevision:retail.version}];
   process.env.PAYSTACK_SECRET_KEY='sk_live_synthetic_fixture_only';
   provider.client.isConfigured=()=>true;provider.client.isFulfillmentEnabled=()=>true;
   FulfilmentService.preflightCheck=async()=>({allowed:true,supplierCostMinor:390});
   let dispatches=0,verified=0,firstState='pending',apiError=false,domain='live',paidTimestamp:string|null=null;
   FulfilmentService.dispatchClaimedOrder=async order=>{dispatches++;return {order,alreadyHandled:false};};
   globalThis.fetch=async (url,request)=>{
     assert.equal(request?.method,'GET');
     const order=originals.find(o=>String(url)==='https://api.paystack.co/transaction/verify/'+o.payment_reference);
     assert.ok(order,'only the exact mock verification URLs are allowed');
     verified++;
     if(apiError)return Response.json({status:false,message:'reference not found'},{status:404});
     return Response.json({status:true,data:{id:100+originals.indexOf(order),domain,
       status:order===originals[0]?firstState:'abandoned',reference:order.payment_reference,amount:order.amount,currency:'GHS',paid_at:paidTimestamp}});
   };
   try{
     const check={productId:product.id,recipient};
     await assert.rejects(AdminAssistedOrders.checkExternalOrder({...check,recipient:uncertain.recipient_phone}),/existing payment/);
     assert.equal(verified,0);
     await assert.rejects(AdminAssistedOrders.checkExternalOrder(check),/existing payment/);
     firstState='failed';apiError=true;
     await assert.rejects(AdminAssistedOrders.checkExternalOrder(check),/existing payment/);
     apiError=false;domain='test';
     await assert.rejects(AdminAssistedOrders.checkExternalOrder(check),/existing payment/);
     domain='live';paidTimestamp=old;
     await assert.rejects(AdminAssistedOrders.checkExternalOrder(check),/existing payment/);
     paidTimestamp=null;
     assert.equal((await AdminAssistedOrders.checkExternalOrder(check)).totalMinor,product.amountPesewas);
     const input={...check,source:'admin_external',customerPhone:'0201111222',reason:'Synthetic verified external payment',
       externalReceivedMinor:product.amountPesewas,externalReference:'historical-cancelled-fixture'};
     const quotes=await Promise.all([AdminAssistedOrders.quote('assist-admin',input),AdminAssistedOrders.quote('assist-admin',input)]);
     const outcomes=await Promise.allSettled(quotes.map(q=>AdminAssistedOrders.confirm('assist-admin',{quoteId:q.id,requestId:randomUUID(),confirmed:true})));
     const successful=outcomes.filter(r=>r.status==='fulfilled');
     assert.equal(successful.length,1);assert.equal(dispatches,1);
     const authorized=successful[0].value;
     await assert.rejects(AdminAssistedOrders.quote('assist-admin',{...input,externalReference:input.externalReference.toUpperCase()}),
       new RegExp(authorized.order.public_reference));
     assert.equal(authorized.authorization.snapshot.assistanceReference,undefined);
     assert.deepEqual(authorized.authorization.snapshot.reconciledPaymentAttempts?.map(e=>e.orderId).sort(),originals.map(o=>o.id).sort());
     for(const original of originals)assert.equal((await OrdersStore.findOrder(original.id))?.payment_status,'cancelled');
     await db.query(`INSERT INTO mysteryhub_operations.supplier_funding_commitments(order_id,provider,currency,cost_minor,
       offer_ref,reservation_balance_minor,reservation_observed_at,released_at,release_evidence)
       VALUES($1,'success_biz_hub','GHS',390,'fixture-data',10000,now(),now(),'paystack_abandoned')`,[originals[0].id]);
     process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED='true';
     const late=(await OrdersStore.markOrderPaid(originals[0].payment_reference,new Date().toISOString())).order!;
     const held=await SupplierFundingStore.promoteLatePayment(late);
     assert.equal(held.payment_status,'success');assert.equal(held.status,'cancelled');assert.equal(held.manual_review,true);
     assert.match(held.admin_note!,/Late online payment/);
     assert.equal(await OrdersStore.claimOrderForSupplierDispatch(late.id),null);
   }finally{
    AdminAssistedOrders.catalogue=getCatalogue;FulfilmentService.preflightCheck=preflight;
    provider.client.isConfigured=configured;provider.client.isFulfillmentEnabled=enabled;
    FulfilmentService.dispatchClaimedOrder=dispatch;globalThis.fetch=oldFetch;
    delete process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;
    if(key===undefined)delete process.env.PAYSTACK_SECRET_KEY;else process.env.PAYSTACK_SECRET_KEY=key;
   }
  });
  await t.test('the shared guard clears verified historical attempts across networks, sizes and account types without a history-count cap',async()=>{
   const verify=PaystackServerService.verifyTransaction;
   const groups=[
    {network:'telecel' as const,product:'telecel-10gb',recipient:'+233201118880',userId:'assist-customer',count:9},
    {network:'airteltigo' as const,product:'at-6gb',recipient:'+233261118880',userId:null,count:2},
   ];
   try{
    for(const {network,product,recipient,userId,count} of groups){
     const orders:ReturnType<typeof paymentOrder>[]=[],attemptKey=randomUUID();
     for(let i=0;i<count;i++){
      const order=paymentOrder({...(!userId&&i===0?{id:guestCheckoutId(attemptKey)!}:{}),user_id:userId,network,product_id:product,recipient_phone:recipient,
       payment_reference:`MH_PAY_${network.toUpperCase()}_1790000000000_${100000+i}`,
       status:'cancelled',payment_status:'cancelled',created_at:'2026-10-29T10:00:00Z',failure_reason:'customer_closed_checkout'});
      await OrdersStore.createOrder(order);orders.push(order);
     }
     PaystackServerService.verifyTransaction=async reference=>{
      const order=orders.find(o=>o.payment_reference===reference);assert.ok(order);
      return {reference,amountPesewas:order.amount,currency:order.currency,transactionId:1,
       status:'abandoned',isVerified:false,providerDomain:'live',providerPaidAt:null};
     };
     assert.equal((await ensureNoConflictingPayment(product,recipient)).length,count);
     const request=await requestAssistance({productId:product,recipient,reason:'payment_status',requestKey:randomUUID(),
       ...(userId?{orderReference:orders[0].public_reference}:{attemptKey})},userId);
     const linked=await assistanceForOrder(request.reference,product,recipient,userId);
     assert.equal(linked.attemptId,orders[0].id);
     assert.equal((await ensureNoConflictingPayment(product,recipient,undefined,linked.attemptId)).length,count);

     await db.query("UPDATE orders SET payment_status='success',paid_at=now(),manual_review=false WHERE id=$1",[orders[0].id]);
     await assert.rejects(ensureNoConflictingPayment(product,recipient),/existing payment/);
    }
   }finally{PaystackServerService.verifyTransaction=verify;}
  });
  await t.test('simultaneous external authorization blocks a second automatic order on non-MTN',async()=>{
   const recipient='+233261200321',client=await db.connect();
   const external=paymentOrder({network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient,
     payment_provider:'admin_external',payment_status:'recorded',status:'queued'});
   try {
    await client.query('BEGIN');await lockAssistedRecipient(client,'at-1gb',recipient);
    await OrdersStore.createOrder(external,client);
    const automatic=OrdersStore.createOrder(paymentOrder({network:'airteltigo',product_id:'at-1gb',recipient_phone:recipient}));
    const blocked=assert.rejects(automatic,/assisted order for this bundle/);
    await client.query('COMMIT');
    await blocked;
   }finally{client.release();}
  });
 }finally{await db.end();delete process.env.DATABASE_URL;delete process.env.DATABASE_SSL;delete process.env.MYSTERY_TEST_DATABASE_OPT_IN;}
});
