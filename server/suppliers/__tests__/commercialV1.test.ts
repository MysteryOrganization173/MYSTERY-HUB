import { paymentOrder } from './paymentFixtures.js';
import assert from 'node:assert/strict';
import {test,beforeEach,before,after} from 'node:test';
import {randomUUID,createHmac} from 'node:crypto';
import express from 'express';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {readFileSync} from 'node:fs';
import {CommercialService as C} from '../../services/commercialService.js';
import {FinanceStore,FinanceError} from '../../db/financeStore.js';
import {FinanceService} from '../../services/financeService.js';
import {AuthStore} from '../../db/authStore.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {ReferralStore} from '../../db/referralStore.js';
import {ReferralService} from '../../services/referralService.js';
import {STANDARD_DATA_REFERRAL_POLICY} from '../../config/dataReferralRewardPolicy.js';
import {AdminAuditStore} from '../../db/adminAuditStore.js';
import {PaystackServerService as P} from '../../services/paystackService.js';
import {FulfilmentService as F} from '../../services/fulfilmentService.js';
import {AIRTELTIGO_ISHARE_ADDITIONS,DIRECT_RETAIL_MINOR} from '../../../shared/directPricing.js';
import {DATA_BUNDLES} from '../../../src/data/bundles.js';
import {canonicalGhanaPhone} from '../../utils/phone.js';
import {apiRouter,handlePaystackWebhook} from '../../routes/api.js';
import {adminRouter} from '../../routes/adminApi.js';
import {validateOrderPayment} from '../../services/paymentValidation.js';
import {computeEconomicReward,saveEconomicsPolicy,economicsPolicy} from '../../services/referralEconomics.js';
import {DATA_MARGIN_POLICY} from '../../../shared/dataReferralPolicy.js';
import {toSafePublicOrder} from '../../types/orders.js';
import {COMMERCIAL_SCHEMA} from '../../db/commercialSchema.js';
import {resolveReorder} from '../../services/reorderService.js';

const originalFetch=globalThis.fetch,init=P.initializeTransaction,verify=P.verifyTransaction,dispatch=F.processPaidOrder,preflight=F.preflightCheck,provider=F.getProvider(),resolve=provider.resolvePackage;
let server:Server,base:string,parameters:any;
before(async()=>{const app=express();app.use(express.json());app.post('/api/webhooks/paystack',handlePaystackWebhook);app.use('/api',apiRouter);app.use('/api/admin',adminRouter);server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;});
after(async()=>{await new Promise<void>(r=>server.close(()=>r()));globalThis.fetch=originalFetch;P.initializeTransaction=init;P.verifyTransaction=verify;F.processPaidOrder=dispatch;F.preflightCheck=preflight;provider.resolvePackage=resolve;});
beforeEach(async()=>{process.env.NODE_ENV='test';delete process.env.DATABASE_URL;FinanceStore._reset();OrdersStore.clearDevStore();AuthStore._clearDevStore();ReferralStore._clearDevStore();AdminAuditStore._clearDevStore();
 for(const [id,phone] of [['buyer','+233241234567'],['other','+233271234567'],['admin',null]] as const){await AuthStore.createUser({id,name:id,email:id+'@fixture.test',phone,passwordHash:'fixture',role:id==='admin'?'admin':'customer'});await AuthStore.createSession(id,id+'-token');}
 globalThis.fetch=async()=>{throw Error('External network prohibited');};
 P.initializeTransaction=async p=>{parameters=p;return {success:true,reference:p.reference,accessCode:'fixture',authorizationUrl:'https://checkout.paystack.com/fixture'};};P.verifyTransaction=async()=>({isVerified:false,status:'unknown',amountPesewas:0,currency:'GHS'});
 F.processPaidOrder=async ref=>({order:(await OrdersStore.findOrder(ref))!,alreadyHandled:false});F.preflightCheck=async()=>({allowed:true,supplierCostMinor:400});provider.resolvePackage=async()=>({resolved:{supplierCostMinor:400}} as any);
});
const input=(extra:any={})=>({requestId:randomUUID(),customerEmail:'buyer@fixture.test',...extra});
const order=(extra:any={}):any=>{const id=randomUUID();return {id,user_id:'buyer',public_reference:id,customer_name:'Buyer',customer_email:'buyer@fixture.test',customer_phone:'+233271234567',recipient_phone:'+233271234567',network:'mtn',service_type:'data',product_id:'mtn-1gb',product_name_snapshot:'MTN 1GB',bundle_size_snapshot:'1GB',amount:549,currency:'GHS',status:'pending_payment',payment_provider:'paystack',payment_reference:'MH_'+id,payment_status:'pending',supplier_provider:'success_biz_hub',supplier_order_id:null,supplier_response:null,supplier_cost_minor:400,supplier_offer_ref:null,supplier_last_checked_at:null,failure_reason:null,created_at:new Date().toISOString(),updated_at:new Date().toISOString(),paid_at:null,submitted_at:null,delivered_at:null,...extra};};
const request=(path:string,body?:any,token='buyer-token')=>originalFetch(base+'/api/'+path,{method:body===undefined?'GET':'POST',headers:{'Content-Type':'application/json',...(token?{Authorization:'Bearer '+token}:{})},...(body===undefined?{}:{body:JSON.stringify(body)})});
const initialize=()=>C.initialize(order(),input());
for(const token of ['','buyer-token'])test(`active MTN rejection is pre-init and protects ${token?'owned':'guest'} tracking references`,async()=>{
 await OrdersStore.createOrder(order({user_id:'buyer',public_reference:'MH-owned-active',recipient_phone:'+233241234567',status:'processing',payment_status:'success',paid_at:new Date().toISOString()}));
 const response=await request('payments/initialize',{...input(),productId:'mtn-1gb',recipientPhone:'0241234567'},token),data=await response.json();assert.equal(response.status,409);assert.equal(data.code,'ACTIVE_MTN_ORDER');assert.equal(data.checkout.paymentState,'not_started');assert.equal(data.existingOrderReference,token?'MH-owned-active':undefined);assert.equal(OrdersStore.adminDevOrders().length,1);
 const corrected=await request('payments/initialize',{...input(),productId:'mtn-1gb',recipientPhone:'0242222222'},token);assert.equal(corrected.status,200);
});
for (const service of ['airtime','instant_bundle'] as const) {
 for (const phase of ['preflight','order insert'] as const) {
  test(`${service} MTN ${phase} conflict only shows tracking details to the order owner`,async t=>{
   t.mock.method(F,'preflightCheckAirtime',async()=>({allowed:true}));
   t.mock.method(provider.client,'isFulfillmentEnabled',()=>false);
   t.mock.method(provider.client,'checkInstantBundlesService',async()=>({permitted:true,available:true}));
   t.mock.method(provider.client,'getInstantBundles',async()=>({
    data:[{id:'privacy-fixture',name:'Fixture',network:'mtn',isFlexi:true,mode:'flexi',minAmountMajor:2,maxAmountMajor:100,payableRatio:0.95}],
   }));
   const payment=t.mock.method(P,'initializeTransaction',async()=>assert.fail('Conflict must precede payment'));
   const existing=paymentOrder({user_id:'buyer',status:'processing',payment_status:'success',recipient_phone:'+233240000001'});
   if(phase==='preflight') await OrdersStore.createOrder(existing);
   else {
    // The preliminary lookup saw no row. Supply the later transaction result
    // without interleaving real payment or supplier operations.
    t.mock.method(OrdersStore,'createOrderWithMtnDuplicateCheck',async()=>({success:false as const,existingOrder:existing}));
   }
   const fields=input({productId:service==='airtime'?'airtime-mtn-5':'instant-privacy-fixture',
    serviceType:service,network:'mtn',recipientPhone:'0240000001',amount:5});
   for (const token of ['', 'other-token', 'buyer-token']) {
    const response=await request('payments/initialize',fields,token);
    assert.equal(response.status,409);
    const result=await response.json();
    const owned=token==='buyer-token';
    assert.equal(result.code,'ACTIVE_MTN_ORDER_EXISTS');
    assert.deepEqual(Object.keys(result).sort(),owned?['code','existingOrderReference','existingOrderStatus','message']:['code','message']);
    assert.equal(result.existingOrderReference,owned?existing.public_reference:undefined);
    assert.equal(result.existingOrderStatus,owned?'processing':undefined);
   }
   assert.equal(payment.mock.callCount(),0);
   assert.equal(OrdersStore.adminDevOrders().length,phase==='preflight'?1:0);
  });
 }
}
test('guest pricing rejection cannot label a concurrently initialized request as not started',async()=>{
 const original=C.prepare,requestId=randomUUID();let release!:()=>void,entered!:()=>void,calls=0;const started=new Promise<void>(r=>entered=r);
 C.prepare=(async(...args:Parameters<typeof C.prepare>)=>{if(++calls===1){entered();await new Promise<void>(r=>release=r);throw new FinanceError('Quote changed');}return original.apply(C,args);}) as typeof C.prepare;
 try{const details=input({requestId}),first=C.initialize(order({user_id:null,public_reference:'MH-concurrent-first'}),details);const rejection=assert.rejects(()=>first,(e:any)=>e.checkout?.paymentState==='unconfirmed'&&e.existingOrderReference==='MH-concurrent-created');await started;
 await C.initialize(order({user_id:null,public_reference:'MH-concurrent-created'}),details);release();await rejection;assert.equal(OrdersStore.adminDevOrders().length,1);
 }finally{C.prepare=original;}
});
for(const token of ['','buyer-token'])for(const code of ['BENEFICIARY_NOT_ELIGIBLE','BENEFICIARY_CHECK_UNAVAILABLE','SERVICE_TEMPORARILY_UNAVAILABLE','SUPPLIER_WALLET_LOW','PACKAGE_UNAVAILABLE'] as const)test(`direct ${token?'authenticated':'guest'} ${code} remains pre-payment and recoverable`,async()=>{
 let count=0;P.initializeTransaction=async p=>{count++;return {success:true,reference:p.reference,accessCode:'fixture',authorizationUrl:'https://checkout.invalid/fixture'};};
 const body={...input(),productId:'mtn-1gb',recipientPhone:'0241234567'};
 F.preflightCheck=async()=>({allowed:false,code,customerMessage:'PRIVATE',internalReason:'PRIVATE'});
 const denied=await request('payments/initialize',body,token),data=await denied.json();assert.equal(data.code,code);assert.equal(data.checkout.paymentState,'not_started');assert.equal(data.checkout.retryAllowed,true);assert.equal(data.checkout.verificationSubmitted,false);assert.equal(JSON.stringify(data).includes('PRIVATE'),false);assert.equal(count,0);assert.equal(OrdersStore.adminDevOrders().length,0);
 F.preflightCheck=async()=>({allowed:true,supplierCostMinor:400});assert.equal((await request('payments/initialize',body,token)).status,200);assert.equal(count,1);
});
for(const token of ['','buyer-token'])test(`direct ${token?'authenticated':'guest'} same-key simultaneous requests initialize only once`,async()=>{
 let count=0;P.initializeTransaction=async p=>{count++;await new Promise(r=>setTimeout(r,15));return {success:true,reference:p.reference,accessCode:'fixture',authorizationUrl:'https://checkout.invalid/fixture'};};
 const body={...input(),productId:'mtn-1gb',recipientPhone:'0241234567'};
 const responses=await Promise.all([request('payments/initialize',body,token),request('payments/initialize',body,token)]);assert.equal(count,1);assert.equal(OrdersStore.adminDevOrders().length,1);
 const data=await Promise.all(responses.map(r=>r.json()));assert.ok(data.some(r=>r.success));assert.ok(data.every(r=>r.success||r.checkout?.paymentState==='unconfirmed'));
 F.preflightCheck=async()=>({allowed:false,code:'BENEFICIARY_CHECK_UNAVAILABLE'});const again=await request('payments/initialize',body,token);const recovered=await again.json();assert.equal(recovered.checkout?.paymentState,'unconfirmed');assert.equal(recovered.accessCode,undefined);assert.equal(count,1);
 F.preflightCheck=async()=>({allowed:true,supplierCostMinor:400});if(token){const resumed=await (await request('payments/initialize',body,token)).json();assert.equal(resumed.accessCode,'fixture');assert.equal(count,1);}
 const mismatch=await request('payments/initialize',{...body,recipientPhone:'0242222222'},token),hidden=await mismatch.json();assert.equal(hidden.checkout.paymentState,'unconfirmed');assert.equal(hidden.existingOrderReference,undefined);assert.equal(hidden.accessCode,undefined);
});
test('direct gateway timeout retains the created reference and blocks another initialization',async()=>{
 let count=0;P.initializeTransaction=async()=>{count++;throw new TypeError('PRIVATE gateway failure');};const body={...input(),productId:'mtn-1gb',recipientPhone:'0241234567'};
 for(let i=0;i<2;i++){const response=await request('payments/initialize',body,''),data=await response.json();assert.equal(data.checkout.paymentState,'unconfirmed');assert.match(data.existingOrderReference,/^MH-/);assert.equal(JSON.stringify(data).includes('PRIVATE'),false);}
 assert.equal(count,1);assert.equal(OrdersStore.adminDevOrders().length,1);
});
for(const [id,price] of Object.entries(DIRECT_RETAIL_MINOR))test('approved launch catalog and frontend seed '+id,async()=>{assert.equal((await C.catalog()).products.find(p=>p.id===id)?.amountPesewas,price);assert.equal(DATA_BUNDLES.find(p=>p.id===id)?.priceGhc,AIRTELTIGO_ISHARE_ADDITIONS.some(p=>p.id===id)?undefined:price/100);});
for(const phone of ['0241234567','233241234567','+233241234567','(024) 123-4567'])test('canonical identity '+phone,()=>assert.equal(canonicalGhanaPhone(phone),'+233241234567'));
test('older unused buyer gets exact 100 discount and 449 total independent of recipient',async()=>{const q=await C.quote('mtn-1gb','buyer');assert.equal(q.discountMinor,100);assert.equal(q.totalMinor,449);const result=await initialize();assert.equal(result.amount,449);assert.equal(parameters.amountPesewas,449);assert.notEqual(result.recipient_phone,result.commercial_context!.buyerPhone);assert.equal((await C.quote('mtn-1gb','other')).discountMinor,100);});
test('guest receives regular retail and no buyer identity',async()=>{const q=await C.quote('mtn-1gb');assert.equal(q.discountMinor,0);assert.equal(q.totalMinor,549);const result=await C.initialize(order({user_id:null}),input());assert.equal(result.amount,549);assert.equal(result.commercial_context!.promotionId,null);});
test('missing phone preserves account but requires identity for offer',async()=>{const user=(await AuthStore.findUserById('buyer'))!;await AuthStore.saveAccount({...user,phone:null});assert.ok(await AuthStore.findSessionByToken('buyer-token'));assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'phone_required');});
test('historical delivered direct buyer ineligible',async()=>{await OrdersStore.createOrder(order({status:'delivered',payment_status:'success'}));assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,0);});
test('reseller history does not consume direct eligibility',async()=>{await OrdersStore.createOrder(order({status:'delivered',payment_status:'success',store_context:{siteId:'fixture'}}));assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);});
test('concurrent tabs reserve one promotion',async()=>{const results=await Promise.all([initialize(),initialize()]);assert.equal(results.filter(r=>r.commercial_context!.discountMinor===100).length,1);assert.equal(results.filter(r=>r.amount===549).length,1);});
test('same request does not initialize Paystack twice',async()=>{let calls=0;P.initializeTransaction=async p=>{calls++;return {success:true,reference:p.reference,accessCode:'fixture'};};const draft=order(),body=input();const [a,b]=await Promise.all([C.initialize(draft,body),C.initialize(draft,body)]);assert.equal(a.id,b.id);assert.equal(calls,1);});
test('stale discounted quote cannot silently become regular checkout',async()=>{const q=await C.quote('mtn-1gb','buyer');await initialize();await assert.rejects(()=>C.initialize(order(),input({expectedTotalMinor:q.totalMinor})),(e:any)=>e.checkout?.code==='CHECKOUT_REVIEW_REQUIRED');});
test('price and discount tampering cannot select server total',async()=>{const result=await C.initialize(order(),input({discountMinor:500,amount:1,regularMinor:1,user_id:'other'}));assert.equal(result.amount,449);assert.equal(parameters.amountPesewas,449);});
test('wrong amount/currency/reference cannot verify discounted payment',async()=>{const o=await initialize();for(const extra of [{amountPesewas:549},{currency:'USD'},{reference:'other'}])assert.ok(validateOrderPayment(o,{isVerified:true,status:'success',amountPesewas:449,currency:'GHS',reference:o.payment_reference,...extra}));assert.equal(validateOrderPayment(o,{isVerified:true,status:'success',amountPesewas:449,currency:'GHS',reference:o.payment_reference}),null);});
test('Wallet exact debit and insufficient debit rollback reservation',async()=>{await assert.rejects(()=>C.initialize(order(),input({paymentMethod:'wallet'})),/Insufficient/);assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);await FinanceService.adjustment('admin','buyer',{confirmed:true,direction:'credit',amountMinor:1000,requestId:randomUUID(),reason:'Fixture'});const result=await C.initialize(order(),input({paymentMethod:'wallet'}));assert.equal(result.amount,449);assert.equal((await FinanceService.summary('buyer')).walletMinor,551);});
test('Paystack and Wallet concurrency can use welcome once',async()=>{await FinanceService.adjustment('admin','buyer',{confirmed:true,direction:'credit',amountMinor:1000,requestId:randomUUID(),reason:'Fixture'});const results=await Promise.allSettled([initialize(),C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499}),input({paymentMethod:'wallet'}))]);assert.equal(results.filter((r:any)=>r.status==='fulfilled'&&r.value.commercial_context.discountMinor===100).length,1);});
test('definitive initialization rejection releases; ambiguous result does not',async()=>{P.initializeTransaction=async p=>({success:false,reference:p.reference,definitiveFailure:true});await assert.rejects(initialize);assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);P.initializeTransaction=async p=>({success:false,reference:p.reference});await assert.rejects(initialize);assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');});
test('browser cancellation does not release while acceptance uncertain',async()=>{const o=await initialize();await OrdersStore.cancelOrder(o.id,'customer_closed_checkout');assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');});
for(const status of ['failed','abandoned'] as const)test('verified '+status+' releases once',async()=>{const o=await initialize();await C.paymentFailed(o,{isVerified:false,status,amountPesewas:449,currency:'GHS',reference:o.payment_reference});await C.paymentFailed(o,{isVerified:false,status,amountPesewas:449,currency:'GHS',reference:o.payment_reference});assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);assert.equal(await C.allowPaid(o),false);});
test('forged terminal result cannot release reservation',async()=>{const o=await initialize();await C.paymentFailed(o,{isVerified:false,status:'failed',amountPesewas:1,currency:'USD',reference:o.payment_reference});assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');});
test('delivered redemption, duplicate effects, full refund and review protection',async()=>{const o=await initialize();const delivered={...o,status:'delivered',payment_status:'success'} as any;await OrdersStore.createOrder(delivered);await Promise.all([C.sync(delivered),C.sync(delivered)]);assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'redeemed');await C.sync({...delivered,status:'refunded',manual_review:true});assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'redeemed');await OrdersStore.createOrder({...delivered,status:'refunded'});await Promise.all([C.sync({...delivered,status:'refunded'}),C.sync({...delivered,status:'refunded'})]);assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);});
test('supplier ambiguity keeps reservation',async()=>{const o=await initialize();await C.sync({...o,status:'queued',manual_review:true,payment_status:'success'});assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');});
test('referrals use discounted revenue, not regular price',async()=>{const o=await initialize();const reward=computeEconomicReward(o,null,100,{service:'data',enabled:true,version:'fixture',reserveMinor:0,reserveBps:0,supplierCostMinor:null,mode:'fixed',marginBps:0});assert.equal(reward.amount,49);});
test('Admin future price persists and leaves historical order/economics unchanged',async()=>{const o=await initialize();const before=JSON.stringify(o.commercial_context);await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',configureReserve:true,reserveBps:200,reserveFixedMinor:10,products:[{productId:'mtn-1gb',retailMinor:599,recommendedMinor:649,enabled:true}]});assert.equal((await C.catalog()).products.find(p=>p.id==='mtn-1gb')?.amountPesewas,599);assert.equal((await OrdersStore.findOrder(o.id))?.amount,449);assert.equal(JSON.stringify((await OrdersStore.findOrder(o.id))?.commercial_context),before);assert.equal(await FinanceStore.readConfig('store-wholesale'),undefined);});
test('Admin stale revision and unsafe regular retail rejected',async()=>{const body={kind:'pricing',confirmed:true,expectedVersion:'wrong',reserveBps:0,reserveFixedMinor:0,products:[]};await assert.rejects(()=>C.save('admin',body),/changed/);await assert.rejects(()=>C.save('admin',{...body,expectedVersion:'direct-launch-v1',products:[{productId:'mtn-1gb',retailMinor:399,recommendedMinor:null,enabled:true}]}),/cost/);});
test('offer enabled/scope/amount editable; invalid total rejected',async()=>{let r=await C.save('admin',{kind:'offer',confirmed:true,expectedVersion:'welcome-launch-v1',enabled:false,discountMinor:100,services:['data'],requirement:'unique_phone'});assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,0);r=await C.save('admin',{kind:'offer',confirmed:true,expectedVersion:r.version,enabled:true,discountMinor:150,services:['data'],requirement:'unique_phone'});assert.equal((await C.quote('mtn-1gb','buyer')).totalMinor,399);await assert.rejects(()=>C.save('admin',{kind:'offer',confirmed:true,expectedVersion:r.version,enabled:true,discountMinor:999,services:['data'],requirement:'unique_phone'}),/positive/);});
test('Admin contribution uses actual cost and configured reserve; subsidy warning input remains allowed',async()=>{await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',configureReserve:true,reserveBps:300,reserveFixedMinor:10,products:[]});const row=(await C.admin()).products.find(p=>p.id==='mtn-1gb')!;assert.equal(row.supplierCostMinor,400);assert.equal(row.reserveMinor,26);assert.equal(row.contributionMinor,123);assert.equal(row.promoContributionMinor,26);});
test('public quote no phone/cost/owner leak; authenticated identity is authoritative',async()=>{const response=await request('commercial/quote/mtn-1gb?user_id=other');assert.equal(response.status,200);const json=await response.json();assert.equal(json.totalMinor,449);assert.ok(!JSON.stringify(json).includes('241234567'));assert.ok(!('supplierCostMinor' in json));});
test('Admin pricing RBAC and explicit confirmation enforced',async()=>{assert.equal((await request('admin/commercial')).status,403);assert.equal((await request('admin/commercial',{},'admin-token')).status,400);});
test('signup phone required; optional email and phone/email login preserved',async()=>{const pwd='Fixture-password-26';let r=await request('auth/register',{name:'Fixture',identifier:'new@fixture.test',password:pwd},'');assert.equal(r.status,400);r=await request('auth/register',{name:'Fixture',phone:'0249998888',identifier:'0249998888',password:pwd},'');assert.equal(r.status,201);assert.equal((await r.json()).user.email,null);r=await request('auth/login',{identifier:'233249998888',password:pwd},'');assert.equal(r.status,200);r=await request('auth/register',{name:'Fixture2',phone:'+233249998888',email:'different@fixture.test',password:pwd},'');assert.equal(r.status,409);});
test('equivalent-phone duplicate creation denied independently of frontend',async()=>{for(const phone of ['0241234567','233241234567'])await assert.rejects(()=>AuthStore.createUser({id:randomUUID(),name:'Fixture',phone,email:randomUUID()+'@fixture.test',passwordHash:'fixture'}));});
test('schema mirrors initializer, immutable snapshots and phone uniqueness',()=>{assert.ok(readFileSync('server/db/schema.sql','utf8').replace(/\r\n/g,'\n').includes(COMMERCIAL_SCHEMA.trim()));assert.ok(COMMERCIAL_SCHEMA.includes('users_phone_identity_unique'));assert.ok(COMMERCIAL_SCHEMA.includes('NOT EXISTS'));assert.ok(COMMERCIAL_SCHEMA.includes('IS DISTINCT FROM'));assert.ok(!COMMERCIAL_SCHEMA.includes('DELETE FROM users'));});
test('checkout contract and discovery are server-derived; no raw-config Admin workflow',()=>{const checkout=readFileSync('src/components/checkout/CheckoutModal.tsx','utf8');assert.ok(checkout.includes('expectedTotalMinor:commercial.totalMinor'));assert.ok(checkout.includes('directQuoteView(commercial)'));assert.match(readFileSync('src/utils/directQuotePresentation.ts','utf8'),/quote\.regularMinor - quote\.discountMinor !== quote\.totalMinor/);assert.ok(readFileSync('src/components/admin/sections/AdminCommercialSection.tsx','utf8').includes('negative expected contribution'));});

test('stale verified failure cannot release an already-paid order',async()=>{
 const stale=await initialize();await OrdersStore.markOrderPaid(stale.payment_reference,new Date().toISOString());
 await C.paymentFailed(stale,{isVerified:false,status:'failed',reference:stale.payment_reference,amountPesewas:449,currency:'GHS'});
 assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');
});
test('historical refund with supplier ambiguity does not requalify',async()=>{
 await OrdersStore.createOrder(order({payment_status:'success',status:'refunded',manual_review:true}));
 assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,0);
});
test('existing enabled Data reserve reused and frozen for referral margin',async()=>{
 await FinanceStore.transaction('admin',tx=>tx.saveConfig('economics:data',{enabled:true,reserveMinor:10,reserveBps:200}));
 const o=await initialize();assert.equal(o.commercial_context!.reserveMinor,19);
 const result=computeEconomicReward(o,null,100,{service:'data',enabled:true,version:'later',reserveMinor:0,reserveBps:0,supplierCostMinor:null,mode:'fixed',marginBps:0});
 assert.equal(result.snapshot.operations_reserve_minor,19);assert.equal(result.amount,30);
});
test('safe order pricing shows saving without leaking buyer identity or supplier economics',async()=>{
 const o=await initialize(),safe=toSafePublicOrder({...o,manual_review:true});
 assert.deepEqual(safe.commercial_pricing,{regularMinor:549,discountMinor:100,paidMinor:449});assert.equal(safe.manual_review,true);
 assert.ok(!JSON.stringify(safe).includes('241234567'));assert.ok(!('commercial_context' in safe));
});
test('durable recovery redeems after delayed terminal financial effect',async()=>{
 const o=await initialize();await OrdersStore.createOrder({...o,status:'delivered',payment_status:'success'});
 await C.recover();await C.recover();assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'redeemed');
});
test('durable recovery releases abandoned verified payment',async()=>{
 const o=await initialize();P.verifyTransaction=async()=>({isVerified:false,status:'abandoned',reference:o.payment_reference,amountPesewas:449,currency:'GHS'});
 await C.recover();assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,100);
});
test('real fulfilment guard holds a released late payment for review without dispatch',async()=>{
 const o=await initialize();await C.paymentFailed(o,{isVerified:false,status:'failed',reference:o.payment_reference,amountPesewas:449,currency:'GHS'});
 await dispatch.call(F,o.payment_reference,new Date().toISOString(),'Fixture late payment');
 const current=(await OrdersStore.findOrder(o.id))!;assert.equal(current.manual_review,true);assert.equal(current.supplier_order_id,null);
 assert.equal(current.status,'paid');assert.equal((await C.quote('mtn-1gb','buyer')).discountMinor,0);
});
test('authenticated direct API Paystack contract uses discounted amount and actual receipt email',async()=>{
 const r=await request('payments/initialize',{productId:'mtn-1gb',recipientPhone:'0271234567',customerEmail:'receipt@fixture.test',requestId:randomUUID(),expectedTotalMinor:449,expectedRegularMinor:549});
 assert.equal(r.status,200);const body=await r.json();assert.equal(body.amountPesewas,449);assert.equal(parameters.email,'receipt@fixture.test');
 const o=(await OrdersStore.findOrder(body.orderRef))!;assert.equal(o.customer_email,'receipt@fixture.test');assert.equal(o.user_id,'buyer');assert.equal(o.commercial_context!.discountMinor,100);
});
test('guest direct API pays full price; malformed receipt cannot initialize payment',async()=>{
 let calls=0;P.initializeTransaction=async p=>{calls++;return {success:true,reference:p.reference,accessCode:'fixture'};};
 const body={productId:'mtn-1gb',recipientPhone:'0271234567',customerEmail:'guest@fixture.test',expectedTotalMinor:549};
 const r=await request('payments/initialize',body,'');assert.equal(r.status,200);assert.equal((await r.json()).amountPesewas,549);
 assert.equal((await request('payments/initialize',{...body,customerEmail:'bad'},'')).status,400);assert.equal(calls,1);
});
test('direct API Wallet retry returns same discounted purchase and debits once',async()=>{
 await FinanceService.adjustment('admin','buyer',{confirmed:true,direction:'credit',amountMinor:1000,requestId:randomUUID(),reason:'Fixture'});
 const body={productId:'mtn-1gb',recipientPhone:'0271234567',customerEmail:'receipt@fixture.test',requestId:randomUUID(),paymentMethod:'wallet',expectedTotalMinor:449};
 const a=await (await request('payments/initialize',body)).json(),b=await (await request('payments/initialize',body)).json();
 assert.equal(a.amountPesewas,449);assert.equal(a.orderRef,b.orderRef);assert.equal((await FinanceService.summary('buyer')).walletMinor,551);
});
test('invalid phone/signup and non-owner identity cannot select another welcome offer',async()=>{
 assert.equal((await request('auth/register',{name:'Fixture',phone:'123',password:'Fixture-password-26'},'')).status,400);
 const r=await request('commercial/quote/mtn-1gb?user_id=buyer',undefined,'other-token');assert.equal((await r.json()).totalMinor,449);
 await initialize();assert.equal((await (await request('commercial/quote/mtn-1gb?user_id=buyer',undefined,'other-token')).json()).offer.state,'eligible');
});
test('phone-only account can add real checkout email without fabricating profile email',async()=>{
 const user=(await AuthStore.findUserById('buyer'))!;await AuthStore.saveAccount({...user,email:null});
 const body={productId:'mtn-1gb',recipientPhone:'0271234567',requestId:randomUUID(),expectedTotalMinor:449};
 assert.equal((await request('payments/initialize',body)).status,400);
 const r=await request('payments/initialize',{...body,customerEmail:'phone-owner@fixture.test'});assert.equal(r.status,200);assert.equal(parameters.email,'phone-owner@fixture.test');assert.equal((await AuthStore.findUserById('buyer'))!.email,null);
});
test('Admin audit records previous/new prices, no account PII',async()=>{
 await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',reserveBps:0,reserveFixedMinor:0,products:[{productId:'mtn-1gb',retailMinor:599,recommendedMinor:699,enabled:true}]});
 const audit=(await AdminAuditStore.findRecent(10))[0];assert.equal(audit.action,'commercial_pricing_changed');const metadata=JSON.parse(audit.metadata_safe_json!);assert.ok(metadata.previous);assert.ok(metadata.next);assert.ok(!JSON.stringify(metadata).includes('241234567'));
});

test('discounted payment callback and signed webhook races do not duplicate reservation/redemption',async()=>{
 process.env.PAYSTACK_SECRET_KEY='sk_test_commercial_fixture';process.env.SUCCESS_BIZ_HUB_FULFILLMENT_ENABLED='false';F.processPaidOrder=dispatch;
 for(const rule of STANDARD_DATA_REFERRAL_POLICY)await ReferralStore.createOrUpdateRule(rule);
 await dynamicPolicy();
 const o=await C.initialize(order({referrer_user_id:'other'}),input());P.verifyTransaction=async()=>({isVerified:true,status:'success',reference:o.payment_reference,amountPesewas:449,currency:'GHS'});
 const body={event:'charge.success',data:{reference:o.payment_reference,amount:449,currency:'GHS',status:'success'}};
 const hook=()=>originalFetch(base+'/api/webhooks/paystack',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':createHmac('sha512',process.env.PAYSTACK_SECRET_KEY!).update(JSON.stringify(body)).digest('hex')},body:JSON.stringify(body)});
 const responses=await Promise.all([request('payments/verify/'+o.payment_reference),hook(),hook()]);assert.ok(responses.every(r=>r.status===200));
 let current=(await OrdersStore.findOrder(o.id))!;assert.equal(current.payment_status,'success');assert.equal(current.amount,449);
 await OrdersStore.updateOrderStatus(o.id,'delivered');await request('payments/verify/'+o.payment_reference);await hook();current=(await OrdersStore.findOrder(o.id))!;
 assert.equal(current.status,'delivered');const ops=await FinanceStore.transaction('buyer',tx=>tx.operations());assert.equal(ops.filter(x=>x.kind==='welcome').length,1);assert.equal(ops.find(x=>x.kind==='welcome')?.state,'redeemed');
 await request('payments/verify/'+o.payment_reference);await hook();
 const rewards=await ReferralStore.findLedgerByOrderId(o.id);assert.equal(rewards.length,1);assert.equal(rewards[0].amount_minor,65);assert.equal(rewards[0].metadata_json?.acquisition_subsidy,true);
});

test('paid welcome order recovers dispatch after a process interruption',async()=>{
 process.env.PAYSTACK_SECRET_KEY='sk_test_commercial_fixture';process.env.SUCCESS_BIZ_HUB_FULFILLMENT_ENABLED='false';
 const o=await initialize();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());F.processPaidOrder=dispatch;
 await C.recover();assert.equal((await OrdersStore.findOrder(o.id))!.status,'queued');assert.equal((await C.quote('mtn-1gb','buyer')).offer.state,'reserved');
});
test('Paystack rejection classification preserves conflict/timeout ambiguity',async()=>{
 process.env.PAYSTACK_SECRET_KEY='sk_test_fixture';
 const order=paymentOrder({customer_email:'fixture@fixture.test',amount:449});await OrdersStore.createOrder(order);
 for(const status of [400,408,409,429,500]){
  globalThis.fetch=async()=>new Response(JSON.stringify({status:false,message:'Fixture rejection'}),{status});
  const result=await init.call(P,{email:'fixture@fixture.test',amountPesewas:449,reference:order.payment_reference});assert.equal(result.definitiveFailure,status===400);
 }
});
test('checkout final total and reopened quote cannot reuse stale welcome display',()=>{
 const source=readFileSync('src/components/checkout/CheckoutModal.tsx','utf8');assert.ok(!source.includes('checkoutBundle.priceGhc.toFixed(2)'));assert.ok(source.includes('[isCheckoutOpen,checkoutBundle?.id'));assert.ok(source.includes('if (isCheckoutOpen && checkoutBundle)'));
});

test('already-paid callback recovers late released reference into manual review',async()=>{
 const o=await initialize();await C.paymentFailed(o,{isVerified:false,status:'failed',reference:o.payment_reference,amountPesewas:449,currency:'GHS'});
 await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());F.processPaidOrder=dispatch;
 const response=await request('payments/verify/'+o.payment_reference);assert.equal(response.status,200);assert.equal((await response.json()).order.manual_review,true);
 const current=(await OrdersStore.findOrder(o.id))!;assert.equal(current.status,'paid');assert.equal(current.supplier_order_id,null);
});

test('price-only Admin save cannot silently configure zero processing costs',async()=>{
 await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',reserveBps:0,reserveFixedMinor:0,products:[{productId:'mtn-1gb',retailMinor:599,recommendedMinor:null,enabled:true}]});
 assert.equal((await C.admin()).prices.reserveConfigured,false);const o=await initialize();assert.equal(o.commercial_context!.reserveMinor,null);
 await FinanceStore.transaction('admin',tx=>tx.saveConfig('economics:data',{enabled:true,reserveMinor:10,reserveBps:200}));assert.equal((await C.admin()).prices.reserveConfigured,true);assert.equal((await C.admin()).prices.reserveFixedMinor,10);
});

async function acquisitionFixture(referrer:string|null='other') {
 for(const rule of STANDARD_DATA_REFERRAL_POLICY)await ReferralStore.createOrUpdateRule(rule);
 await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',configureReserve:true,reserveBps:0,reserveFixedMinor:20,products:[]});
 return C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:390,referrer_user_id:referrer}),input());
}
test('welcome without a referrer remains available despite negative contribution',async()=>{
 const o=await acquisitionFixture(null);assert.equal(o.amount,399);assert.equal(o.commercial_context!.contributionMinor,-11);
 await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(o.id)).length,0);assert.equal((await C.quote('at-1gb','buyer')).discountMinor,0);
});
test('valid welcome acquisition pays full first reward and snapshots the loss',async()=>{
 const o=await acquisitionFixture();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 const [reward]=await ReferralStore.findLedgerByOrderId(o.id);assert.equal(reward.amount_minor,50);assert.equal(reward.reward_stage,'acquisition');
 assert.equal(reward.metadata_json?.contribution_after_reward_minor,-61);assert.equal(reward.metadata_json?.calculation_mode,'welcome_acquisition_subsidy');
 const current=(await OrdersStore.findOrder(o.id))!;const repeat=await ReferralService.processOrderReward(current);assert.equal(repeat!.id,reward.id);
 assert.equal((await C.quote('at-1gb','buyer')).totalMinor,499);
 const second=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:390,referrer_user_id:'other'}),input());
 assert.equal(second.amount,499);assert.equal(second.commercial_context!.discountMinor,0);
 await OrdersStore.markOrderPaid(second.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(second.id,'delivered');
 const [recurring]=await ReferralStore.findLedgerByOrderId(second.id);assert.equal(recurring.amount_minor,10);assert.equal(recurring.reward_stage,'recurring');assert.equal(recurring.metadata_json?.acquisition_subsidy,false);
});
test('self-referral cannot receive the acquisition subsidy',async()=>{
 const o=await acquisitionFixture('buyer');await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(o.id)).length,0);
});
test('recurring reward still caps to ordinary margin after a subsidized first order',async()=>{
 const first=await acquisitionFixture();await OrdersStore.markOrderPaid(first.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(first.id,'delivered');
 for(const [cost,expected] of [[477,2],[490,0]]) {
  const next=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:cost,referrer_user_id:'other'}),input());
  await OrdersStore.markOrderPaid(next.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(next.id,'delivered');
  assert.equal((await ReferralStore.findLedgerByOrderId(next.id))[0]?.amount_minor??0,expected);
 }
});
test('acquisition refund reverses reward once and restores welcome without another first reward',async()=>{
 const o=await acquisitionFixture();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 await OrdersStore.updateOrderStatus(o.id,'refunded',undefined,undefined,undefined,{explicitReversal:true});await OrdersStore.updateOrderStatus(o.id,'refunded');
 const [reward]=await ReferralStore.findLedgerByOrderId(o.id);assert.equal(reward.status,'reversed');assert.equal(reward.amount_minor,50);
 assert.equal((await C.quote('at-1gb','buyer')).discountMinor,100);
 const next=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:390,referrer_user_id:'other'}),input());
 await OrdersStore.markOrderPaid(next.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(next.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(next.id)).length,0);
});
test('failed payment releases welcome but never awards first referral',async()=>{
 const o=await acquisitionFixture();await C.paymentFailed(o,{isVerified:false,status:'failed',reference:o.payment_reference,amountPesewas:399,currency:'GHS'});
 assert.equal((await ReferralStore.findLedgerByOrderId(o.id)).length,0);assert.equal((await C.quote('at-1gb','buyer')).discountMinor,100);
});
test('reseller orders and non-acquisition stages cannot use welcome subsidy',async()=>{
 const o=await acquisitionFixture();const delivered={...o,status:'delivered',payment_status:'success'} as any;
 assert.equal(computeEconomicReward(delivered,null,50,undefined,'recurring').amount,0);
 assert.equal(computeEconomicReward({...delivered,commercial_context:null},null,50,undefined,'acquisition').amount,9);
 assert.equal(computeEconomicReward({...delivered,supplier_cost_minor:null},null,50,undefined,'acquisition').amount,0);
 await OrdersStore.createOrder({...delivered,store_context:{siteId:'fixture'}});assert.equal(await ReferralService.processOrderReward({...delivered,store_context:{siteId:'fixture'}}),null);
});
test('Admin estimates first referral subsidy from active rules without blocking checkout',async()=>{
 await acquisitionFixture();const p=(await C.admin()).products.find(p=>p.id==='at-1gb')!;
 assert.equal(p.firstReferralRewardMinor,50);assert.equal(p.acquisitionContributionMinor,p.promoContributionMinor!-50);assert.ok(p.acquisitionContributionMinor!<0);
 const source=readFileSync('src/components/admin/sections/AdminCommercialSection.tsx','utf8');assert.ok(source.includes('Promotion plus first referral has negative contribution'));
});
test('welcome acquisition honors configured percentage rule without inventing a margin percentage',async()=>{
 await ReferralStore.createOrUpdateRule({id:'percentage',service_type:'data',purchase_stage:'acquisition',reward_type:'percent_bps',reward_minor:null,reward_percent_bps:1000,enabled:true});
 const o=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:390,referrer_user_id:'other'}),input());
 await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(o.id))[0].amount_minor,40); // 10% of actual 399, half up.
});
test('margin-percentage policy remains ordinary while welcome acquisition uses its selected rule',async()=>{
 const o=await acquisitionFixture();const policy={service:'data',enabled:true,version:'fixture',reserveMinor:20,reserveBps:0,supplierCostMinor:null,mode:'margin_percent' as const,marginBps:2000};
 assert.equal(computeEconomicReward(o,null,50,policy,'acquisition').amount,50);
 assert.equal(computeEconomicReward({...o,amount:499,commercial_context:null},null,10,policy,'recurring').amount,18); // 20% of 89, half up: existing upward scaling.
});

async function dynamicPolicy(extra:any={}) {
 return saveEconomicsPolicy('admin',{service:'data',enabled:true,...DATA_MARGIN_POLICY,marginBps:0,reserveMinor:20,reserveBps:0,reserveConfigured:true,supplierCostMinor:null,confirmed:true,...extra});
}
test('dynamic first uses normal economics; recurring scales actual margin beyond old fixed reward',async()=>{
 const o=await acquisitionFixture();await dynamicPolicy();
 await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 const [first]=await ReferralStore.findLedgerByOrderId(o.id);assert.equal(first.amount_minor,45);assert.equal(first.metadata_json?.reward_basis_minor,499);assert.equal(first.metadata_json?.contribution_after_reward_minor,-56);
 const next=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',amount:499,supplier_cost_minor:390,referrer_user_id:'other'}),input());
 assert.equal(next.amount,499);await OrdersStore.markOrderPaid(next.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(next.id,'delivered');
 const [second]=await ReferralStore.findLedgerByOrderId(next.id);assert.equal(second.amount_minor,18);assert.equal(second.metadata_json?.reward_percent_bps,2000);assert.equal(second.metadata_json?.contribution_after_reward_minor,71);
});
for(const [product,retail,cost,first,recurring] of [['mtn-1gb',549,400,65,26],['at-1gb',499,390,45,18],['mtn-10gb',4499,4000,240,96],['mtn-40gb',17699,16000,840,336]] as const)test('dynamic normal/actual example '+product,async()=>{
 const policy=await dynamicPolicy();
 const promo={...order({product_id:product,amount:retail-100,supplier_cost_minor:cost}),commercial_context:{regularMinor:retail,paidMinor:retail-100,discountMinor:100,reserveMinor:20,normalReserveMinor:20}} as any;
 assert.equal(computeEconomicReward(promo,null,50,policy,'acquisition').amount,first);
 assert.equal(computeEconomicReward({...promo,amount:retail,commercial_context:null},null,10,policy,'recurring').amount,recurring);
});
test('dynamic zero/negative normal economics and unknown inputs fail closed',async()=>{
 const policy=await dynamicPolicy();
 for(const cost of [479,490,null])assert.equal(computeEconomicReward(order({amount:499,supplier_cost_minor:cost}),null,50,policy,'acquisition').amount,0);
 const unknown=await dynamicPolicy({reserveConfigured:false});assert.equal(computeEconomicReward(order(),null,50,unknown,'acquisition').amount,0);
 const o=await initialize();assert.equal(o.amount,449);assert.equal(o.commercial_context!.reserveMinor,null);assert.equal(o.commercial_context!.normalReserveMinor,null);
 const admin=await C.admin();assert.equal(admin.prices.reserveConfigured,false);
});
test('percentage reserve uses normal revenue for first and actual revenue for acquisition loss',async()=>{
 const policy=await dynamicPolicy({reserveMinor:10,reserveBps:1000});const o=await initialize();
 assert.equal(o.commercial_context!.normalReserveMinor,65);assert.equal(o.commercial_context!.reserveMinor,55);
 const reward=computeEconomicReward(o,null,50,policy,'acquisition');assert.equal(reward.amount,42);assert.equal(reward.snapshot.contribution_after_reward_minor,-48);
});
test('direct reserve precedes Data fallback; saved percentages and old policies stay authoritative',async()=>{
 await C.save('admin',{kind:'pricing',confirmed:true,expectedVersion:'direct-launch-v1',configureReserve:true,reserveBps:0,reserveFixedMinor:30,products:[]});
 await dynamicPolicy({acquisitionBps:4000,recurringBps:1000});const policy=await economicsPolicy('data');
 assert.equal(policy!.directReserve!.fixed,30);assert.equal(computeEconomicReward(order({amount:549}),null,50,policy,'acquisition').amount,48);
 const stored=await FinanceStore.readConfig('economics:data');await C.catalog();await C.admin();assert.deepEqual(await FinanceStore.readConfig('economics:data'),stored);
 await saveEconomicsPolicy('admin',{service:'data',enabled:true,mode:'fixed',marginBps:0,reserveMinor:0,reserveBps:0,supplierCostMinor:null,confirmed:true});
 assert.equal((await economicsPolicy('data'))!.mode,'fixed');
});
test('dynamic activation cannot rewrite historical ledger or affect other services/stores',async()=>{
 const o=await acquisitionFixture();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 const before=JSON.stringify(await ReferralStore.findLedgerByOrderId(o.id));await dynamicPolicy();await ReferralService.processOrderReward((await OrdersStore.findOrder(o.id))!);
 assert.equal(JSON.stringify(await ReferralStore.findLedgerByOrderId(o.id)),before);
 await assert.rejects(()=>dynamicPolicy({service:'airtime'}));await assert.rejects(()=>dynamicPolicy({acquisitionBps:10001}));
 const next={...order({status:'delivered',payment_status:'success',referrer_user_id:'other'}),store_context:{siteId:'fixture'}} as any;
 assert.equal(await ReferralService.processOrderReward(next),null);
});
test('dynamic self-referral and refund preserve qualification and reversal safety',async()=>{
 const o=await acquisitionFixture('buyer');await dynamicPolicy();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(o.id)).length,0);
});
test('dynamic refund reverses original percentage reward without revaluation or another acquisition',async()=>{
 const o=await acquisitionFixture();await dynamicPolicy();await OrdersStore.markOrderPaid(o.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(o.id,'delivered');
 await OrdersStore.updateOrderStatus(o.id,'refunded',undefined,undefined,undefined,{explicitReversal:true});
 const [reward]=await ReferralStore.findLedgerByOrderId(o.id);assert.equal(reward.status,'reversed');assert.equal(reward.amount_minor,45);
 assert.equal((await C.quote('at-1gb','buyer')).discountMinor,100);
 const next=await C.initialize(order({network:'airteltigo',product_id:'at-1gb',supplier_cost_minor:390,referrer_user_id:'other'}),input());await OrdersStore.markOrderPaid(next.payment_reference,new Date().toISOString());await OrdersStore.updateOrderStatus(next.id,'delivered');
 assert.equal((await ReferralStore.findLedgerByOrderId(next.id)).length,0); // Actual recurring margin is negative, despite restored welcome.
});
test('dynamic absent configuration never seeds policy and Admin fields describe percentages',async()=>{
 await C.catalog();await C.admin();assert.equal(await FinanceStore.readConfig('economics:data'),undefined);
 const initialization=readFileSync('server/db/connection.ts','utf8');assert.ok(!initialization.includes('DATA_MARGIN_POLICY'));
 const ui=readFileSync('src/components/admin/sections/AdminFinanceSection.tsx','utf8');assert.ok(ui.includes('First qualifying reward (%)'));assert.ok(ui.includes('Recurring reward (%)'));assert.ok(ui.includes('reserveConfigured'));
});

test('all approved iShare products use authoritative prices in Admin and direct quotes',async ()=>{
 const catalogue=await C.catalog();
 assert.equal(catalogue.products.filter(p=>p.network==='airteltigo').length,18);
 const admin=await (await request('admin/commercial',undefined,'admin-token')).json();
 for(const p of AIRTELTIGO_ISHARE_ADDITIONS){
  assert.equal(admin.products.find((row:{id:string})=>row.id===p.id)?.retailMinor,p.retailMinor);
  const quote=await C.quote(p.id);
  assert.equal(quote.totalMinor,p.retailMinor);
  assert.equal(quote.product.validity,undefined);
  assert.equal((await C.quote(p.id,'buyer')).totalMinor,p.retailMinor-100);
 }
 assert.equal((await request('commercial/quote/at-11gb')).status,404);
 const denied=await request('payments/initialize',input({productId:'at-11gb',recipientPhone:'0271234567'}),'');
 assert.equal((await denied.json()).code,'PACKAGE_UNAVAILABLE');
 assert.equal(OrdersStore.adminDevOrders().length,0);
});

test('approved 6GB follows current Paystack, campaign, supplier and historical order paths',async t=>{
 const oldNow=C.now;
 C.now=()=>new Date('2026-12-20T12:00:00Z');
 t.after(()=>{C.now=oldNow;});
 await FinanceStore.transaction('admin',tx=>tx.saveConfig('direct-campaign',{enabled:true}));
 assert.equal((await C.catalog()).products.find(p=>p.id==='at-6gb')?.campaign,undefined);
 const quote=await C.quote('at-6gb');
 assert.equal(quote.totalMinor,2749);
 const fields=input({productId:'at-6gb',recipientPhone:'0271234567',expectedTotalMinor:quote.totalMinor,pricingRevision:quote.pricingRevision});
 for (const code of ['SERVICE_TEMPORARILY_UNAVAILABLE','SUPPLIER_WALLET_LOW'] as const) {
  F.preflightCheck=async()=>({allowed:false,code});
  const denied=await request('payments/initialize',fields,'');
  assert.equal((await denied.json()).code,code);
 }
 F.preflightCheck=async(network,size)=>{assert.equal(network,'airteltigo');assert.equal(size,'6GB');return {allowed:true,supplierCostMinor:2340,supplierOfferRef:'ishare_data_bundle'};};
 const stale=await request('payments/initialize',{...fields,expectedTotalMinor:2748},'');
 assert.equal(stale.status,409);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 const response=await request('payments/initialize',fields,'');
 assert.equal(response.status,200);
 const started=await response.json(),stored=(await OrdersStore.findOrder(started.orderRef))!;
 assert.equal(started.amountPesewas,2749);
 assert.match(started.reference,/^MH_PAY_AIRTELTIGO_/);
 assert.equal(stored.bundle_size_snapshot,'6GB');
 assert.equal(stored.supplier_provider,'success_biz_hub');
 assert.equal(stored.supplier_offer_ref,'ishare_data_bundle');
 const paid={isVerified:true,status:'success' as const,reference:stored.payment_reference,amountPesewas:2749,currency:'GHS'};
 assert.equal(validateOrderPayment(stored,paid),null);
 assert.equal(validateOrderPayment(stored,{...paid,amountPesewas:2748}),'payment_amount_mismatch');
 const historic={...stored,status:'delivered' as const,payment_status:'success' as const,delivered_at:new Date().toISOString()};
 assert.equal((await resolveReorder(historic)).available,true);
 assert.equal(toSafePublicOrder(historic).bundle_size_snapshot,'6GB');
});

test('100GB Wallet checkout preserves funding, price drift and debit guards',async ()=>{
 await FinanceService.adjustment('admin','buyer',{confirmed:true,direction:'credit',amountMinor:50000,requestId:randomUUID(),reason:'Fixture'});
 P.initializeTransaction=async()=>assert.fail('Wallet checkout cannot initialize Paystack');
 const fields=input({productId:'at-100gb',recipientPhone:'0271234567',expectedTotalMinor:44949,paymentMethod:'wallet'});
 F.preflightCheck=async()=>({allowed:false,code:'SUPPLIER_WALLET_LOW'});
 assert.equal((await (await request('payments/initialize',fields)).json()).code,'SUPPLIER_WALLET_LOW');
 F.preflightCheck=async()=>({allowed:true,supplierCostMinor:45050,supplierOfferRef:'ishare_data_bundle'});
 assert.equal((await request('payments/initialize',fields)).status,409);
 assert.equal((await FinanceService.summary('buyer')).walletMinor,50000);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 F.preflightCheck=async()=>({allowed:true,supplierCostMinor:39000,supplierOfferRef:'ishare_data_bundle'});
 const response=await request('payments/initialize',fields);
 assert.equal(response.status,200);
 const result=await response.json();
 assert.equal(result.amountPesewas,44949);
 assert.equal((await FinanceService.summary('buyer')).walletMinor,5051);
 const stored=await OrdersStore.findOrder(result.orderRef);
 assert.equal(stored?.bundle_size_snapshot,'100GB');
 assert.equal(stored?.supplier_cost_minor,39000);
});

test('commercial refresh shares one fresh supplier catalogue and one rules snapshot',async t=>{
 const snapshot:any[]=[];
 const read=t.mock.method(provider,'getRawCatalog',async (fresh?:boolean)=>{assert.equal(fresh,true);return snapshot;});
 const rules=t.mock.method(ReferralStore,'getAllRules');
 const lookup=t.mock.method(ReferralStore,'findMatchingRule');
 const resolve=t.mock.method(provider,'resolvePackage',async(_n:string,_s:string,catalogue?:unknown)=>{
   assert.equal(catalogue,snapshot);
   return {resolved:{supplierCostMinor:417}} as any;
 });
 const data=await C.admin();
 assert.ok(data.products.length>20);
 assert.equal(read.mock.callCount(),1);
 assert.equal(rules.mock.callCount(),1);
 assert.equal(lookup.mock.callCount(),0);
 assert.ok(resolve.mock.callCount()>20);
 assert.equal(data.products.find(p=>p.id==='mtn-1gb')?.supplierCostMinor,417);
});
test('an alternate quote cannot certify a campaign or reseller margin on SBH',async t=>{
 t.mock.method(F,'observeDataCosts',async()=>[{provider:'telcogh',costMinor:301}]);
 await FinanceStore.transaction('admin',tx=>tx.saveConfig('store-wholesale',{'mtn-1gb':{wholesaleMinor:420,enabled:true}}));
 const row=(await C.admin()).products.find(p=>p.id==='mtn-1gb')!;
 assert.equal(row.campaignCostMinor,null);
 assert.equal(row.wholesaleSpreadMinor,null);
});
test('admin can see a reseller shortfall without publishing changed prices',async t=>{
 t.mock.method(F,'observeDataCosts',async()=>[{provider:'success_biz_hub',costMinor:423}]);
 const config={'mtn-1gb':{wholesaleMinor:420,enabled:true}};
 await FinanceStore.transaction('admin',tx=>tx.saveConfig('store-wholesale',config));
 const row=(await C.admin()).products.find(p=>p.id==='mtn-1gb')!;
 assert.equal(row.wholesaleSpreadMinor,-3);
 assert.deepEqual(await FinanceStore.readConfig('store-wholesale'),config);
});

test('delivery report is admin-only and unavailable history is never treated as zero orders',async()=>{
 const url='admin/commercial/delivery-report';
 assert.ok([401,403].includes((await request(url,undefined,'')).status));
 assert.equal((await request(url,undefined,'buyer-token')).status,403);
 const reply=await request(url,undefined,'admin-token');
 assert.equal(reply.status,503);
 assert.equal(reply.headers.get('cache-control'),'no-store');
});
