import { seedHistoricalStoreOrder, storeVerificationMetadata } from './paymentFixtures.js';
import assert from 'node:assert/strict';
import {test,before,after,beforeEach} from 'node:test';
import express from 'express';
import {randomUUID,createHmac} from 'node:crypto';
import type {Server} from 'node:http';
import type {AddressInfo} from 'node:net';
import {apiRouter,handlePaystackWebhook} from '../../routes/api.js';
import {adminRouter} from '../../routes/adminApi.js';
import {WebsiteBusinessService as Business} from '../../services/websiteBusinessService.js';
import {WebsiteStore} from '../../db/websiteStore.js';
import {WebsiteAssetStore} from '../../db/websiteAssetStore.js';
import {WebsiteAnalyticsStore} from '../../db/websiteAnalyticsStore.js';
import {FinanceStore} from '../../db/financeStore.js';
import {FinanceService} from '../../services/financeService.js';
import {AuthStore} from '../../db/authStore.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {ReferralStore} from '../../db/referralStore.js';
import {ReferralService} from '../../services/referralService.js';
import {PaystackServerService} from '../../services/paystackService.js';
import {ServiceControlService} from '../../services/serviceControlService.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {validateOrderPayment} from '../../services/paymentValidation.js';
import {minimumStorePrice,storeReserve,STORE_POLICY_DEFAULTS} from '../../../shared/storeEconomics.js';
import {readFileSync} from 'node:fs';
const originals={fetch:globalThis.fetch,init:PaystackServerService.initializeTransaction,verify:PaystackServerService.verifyTransaction,preflight:FulfilmentService.preflightCheck,rawCatalog:FulfilmentService.getProvider().getRawCatalog,resolve:FulfilmentService.getProvider().resolvePackage};
let server:Server,base:string,site:any,transaction:any,initCount:number,cost:number,providerCallsUnused:boolean;
before(async()=>{assert.equal(process.env.NODE_ENV,'test');assert.equal(process.env.DATABASE_URL,undefined);const app=express();app.use(express.json({verify:(req,_res,body)=>{(req as any).rawBody=body;}}));app.post('/api/webhooks/paystack',handlePaystackWebhook);app.use('/api',apiRouter);app.use('/api/admin',adminRouter);server=await new Promise(r=>{const s=app.listen(0,'127.0.0.1',()=>r(s));});base=`http://127.0.0.1:${(server.address() as AddressInfo).port}`;});
after(async()=>{globalThis.fetch=originals.fetch;PaystackServerService.initializeTransaction=originals.init;PaystackServerService.verifyTransaction=originals.verify;FulfilmentService.preflightCheck=originals.preflight;FulfilmentService.getProvider().resolvePackage=originals.resolve;FulfilmentService.getProvider().getRawCatalog=originals.rawCatalog;await new Promise<void>(r=>server.close(()=>r()));});
beforeEach(async()=>{
  assert.equal(process.env.DATABASE_URL,undefined);FinanceStore._reset();WebsiteStore.clearDevStore();WebsiteAssetStore.clearDevStore();WebsiteAnalyticsStore.clearDevStore();OrdersStore.clearDevStore();AuthStore._clearDevStore();ReferralStore._clearDevStore();process.env.PAYSTACK_SECRET_KEY='sk_test_fixture';cost=200;initCount=0;providerCallsUnused=false;
  for(const role of ['owner','other','admin']){await AuthStore.createUser({id:role,name:role,email:`${role}@fixture.test`,phone:null,passwordHash:'fixture-only',role:role==='admin'?'admin':'customer'});await AuthStore.createSession(role,`${role}-token`);}
  globalThis.fetch=async()=>{throw Error('External network forbidden');};
  FulfilmentService.getProvider().getRawCatalog=async()=>[];
  FulfilmentService.getProvider().resolvePackage=async()=>({resolved:{supplierCostMinor:cost,offerSlug:'fixture',sizeLabel:'1GB',network:'mtn'} as any});
  FulfilmentService.preflightCheck=async()=>({allowed:true,supplierCostMinor:cost});
  PaystackServerService.initializeTransaction=async params=>{transaction=params;initCount++;return {success:!providerCallsUnused,reference:params.reference,accessCode:'fixture-access',authorizationUrl:'https://checkout.paystack.com/fixture'};};
  PaystackServerService.verifyTransaction=async reference=>({isVerified:true,status:'success',reference,amountPesewas:transaction.amountPesewas,currency:'GHS',metadata:transaction.metadata});
  site=(await WebsiteStore.createSite('owner',{template_id:'tmpl-data-reseller',name:'Fixture Store',content:{whatsapp:'0241234567'}})).site;site=await WebsiteStore.publishSite(site.id,'owner');
});
const request=(path:string,method='GET',body?:unknown,token='')=>originals.fetch(base+path,{method,headers:{...(body?{'Content-Type':'application/json'}:{}),...(token?{Authorization:`Bearer ${token}`}:{})},...(body?{body:JSON.stringify(body)}:{})});
const body=()=>({expectedMinor:500,productId:'mtn-1gb',recipientPhone:'0241111111',customerEmail:'receipt@fixture.test',requestId:randomUUID()});
async function configure(){await Business.savePolicy('admin',{confirmed:true,expectedVersion:'unconfigured',enabled:true,reserveBps:300,reserveFixedMinor:10,withdrawalMinimumMinor:500,withdrawalFeeBps:300});await Business.saveWholesale('admin',{confirmed:true,expectedVersion:'empty',productId:'mtn-1gb',wholesaleMinor:300,enabled:true});await Business.savePrices(site.id,'owner',{expectedVersion:'empty',products:[{productId:'mtn-1gb',retailMinor:500,enabled:true}]});}
async function historicalCheckout(siteId:string,details=body()) {
 const order=await seedHistoricalStoreOrder(siteId,{customer_email:details.customerEmail,customer_phone:'+233241111111',recipient_phone:'+233241111111'});
 transaction={amountPesewas:order.amount,metadata:storeVerificationMetadata(order)};
 return {reference:order.payment_reference,orderRef:order.public_reference};
}
async function paid(delivered=false){await configure();const payment=await historicalCheckout(site.id,body());await FulfilmentService.processPaidOrder(payment.reference,new Date().toISOString());const order=(await OrdersStore.findOrder(payment.reference))!;if(delivered)await OrdersStore.updateOrderStatus(order.id,'delivered',undefined,'fixture-supplier');return (await OrdersStore.findOrder(order.id))!;}
test('even a fully configured storefront cannot initialize or replay payment',async()=>{
 await configure();const input=body(),first=await historicalCheckout(site.id,input);
 await FinanceStore.transaction('owner',tx=>tx.create('store_checkout',`store-checkout:${input.requestId}`,500,{siteId:site.id,reference:first.reference,publicRef:first.orderRef,accessCode:'existing-fixture'},'pending'));
 let preflights=0;FulfilmentService.preflightCheck=async()=>{preflights++;return {allowed:true,supplierCostMinor:cost};};
 for (const details of [input,body(),{...body(),serviceType:'data',amount:1}]) {
  await assert.rejects(()=>Business.initialize(site.id,details),/Online payment is currently unavailable/);
  const response=await request(`/api/websites/${site.id}/store-checkout`,'POST',details);assert.equal(response.status,503);assert.equal((await response.json()).code,'PAYMENT_UNAVAILABLE');
 }
 assert.equal(initCount,0);assert.equal(preflights,0);assert.equal(OrdersStore.adminDevOrders().length,1);
 assert.equal((await Business.publicOrder(site.id,first.orderRef)).status,'pending_payment');
 assert.equal((await Business.catalog(site.id)).checkoutAvailable,false);
});
test('approved managed checkout uses a committed order, exact amount and metadata, then delivers and credits once',async t=>{
 await configure();
 t.mock.method(FulfilmentService,'preflightCheck',async()=>({allowed:true,supplierCostMinor:200,supplierOfferRef:'fixture'}));
 process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED='true';
 t.after(()=>{delete process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED;});
 globalThis.fetch=async(url,options)=>{
  assert.equal(url,'https://api.paystack.co/transaction/initialize');
  assert.equal(options?.method,'POST');
  const payload=JSON.parse(String(options?.body));
  const order=(await OrdersStore.findOrder(payload.reference))!;
  transaction={amountPesewas:payload.amount,metadata:payload.metadata};
  assert.equal(payload.email,order.customer_email);
  assert.equal(payload.amount,500);
  assert.equal(payload.currency,'GHS');
  assert.deepEqual(payload.metadata,storeVerificationMetadata(order));
  assert.equal(order.store_context?.ownerId,'owner');
  initCount++;
  return Response.json({status:true,data:{reference:payload.reference,access_code:'fixture-access'}});
 };
 assert.equal((await Business.catalog(site.id)).checkoutAvailable,true);
 const fields=body();
 const checkout=()=>request(`/api/websites/${site.id}/store-checkout`,'POST',fields);
 const results=await Promise.all([checkout(),checkout()]);
 assert.ok(results.every(r=>r.status===200||r.status===409));
 assert.equal(initCount,1);
 assert.equal(OrdersStore.adminDevOrders().length,1);
 const retry=await checkout();
 assert.equal(retry.status,200);
 const {data:started}=await retry.json();
 assert.equal(started.amountPesewas,500);
 assert.equal(started.accessCode,'fixture-access');
 assert.equal(initCount,1);
 const raw=JSON.stringify({event:'charge.success',data:{reference:started.reference,status:'success',amount:500,currency:'GHS',metadata:transaction.metadata}});
 const signature=createHmac('sha512','sk_test_fixture').update(raw).digest('hex');
 const webhook=()=>originals.fetch(base+'/api/webhooks/paystack',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':signature},body:raw});
 await withSupplier({success:true,data:{publicId:'fixture-managed-delivered',status:'completed'}},async calls=>{
  await Promise.all([webhook(),webhook(),request(`/api/payments/verify/${started.reference}`)]);
  assert.equal(calls(),1);
  assert.equal((await Business.publicOrder(site.id,started.orderRef)).status,'delivered');
  const summary=await Business.ownerSummary(site.id,'owner');
  assert.equal(summary.earnings.availableMinor,175);
  assert.equal(summary.ledger.length,1);
 });
 assert.equal((await request(`/api/websites/other-site/store-orders/${started.orderRef}`)).status,404);
 assert.equal((await checkout()).status,409);
});

test('managed approval still refuses client amount, context, unsupported plans, inactive service and insufficient float',async t=>{
 await configure();
 process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED='true';
 t.after(()=>{delete process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED;});
 const preflight=t.mock.method(FulfilmentService,'preflightCheck',async():ReturnType<typeof FulfilmentService.preflightCheck>=>({allowed:true,supplierCostMinor:200,supplierOfferRef:'fixture'}));
 const transport=t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected external submission'));
 const checkout=(input:object,id=site.id)=>request(`/api/websites/${id}/store-checkout`,'POST',input);
 for(const extra of [{store_context:{ownerId:'other'}},{siteId:'other'},{amount:1},{reference:'MH_STORE_forged'},{serviceType:'data'},{recipientPhone:'02401'}]){
  assert.equal((await checkout({...body(),...extra})).status,400);
 }
 assert.equal((await checkout(body(),'other-site')).status,404);
 assert.equal((await checkout({...body(),productId:'airtime-mtn-1'})).status,400);
 assert.equal((await checkout({...body(),expectedMinor:1})).status,409);
 assert.equal((await checkout({...body(),productId:'mtn-2gb'})).status,400);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 const paused=t.mock.method(ServiceControlService,'purchaseBlock',async()=>({state:'paused'} as any));
 assert.equal((await checkout(body())).status,503);
 paused.mock.restore();
 preflight.mock.mockImplementation(async()=>({allowed:false,code:'SUPPLIER_WALLET_LOW' as const}));
 const low=await checkout(body());
 assert.equal(low.status,503);
 assert.equal((await low.json()).code,'SUPPLIER_WALLET_LOW');
 assert.equal(transport.mock.callCount(),0);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 assert.equal((await FinanceStore.read('owner',tx=>tx.operations())).length,0);
});

test('managed Paystack path requires the exact published store and newly committed intent',async t=>{
 await configure();
 process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED='true';
 t.after(()=>{delete process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED;});
 const historical=await seedHistoricalStoreOrder(site.id);
 const transport=t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected external submission'));
 const key=`store-checkout:${randomUUID()}`;
 const send=(ref=historical.payment_reference)=>PaystackServerService.initializeManagedDataStoreTransaction(ref,key);
 assert.equal((await send()).success,false);
 assert.equal(await PaystackServerService.initializeManagedDataStoreTransaction('MH_STORE_forged',key).then(r=>r.success),false);
 const intent={managedPaymentVersion:1,reference:historical.payment_reference,siteId:site.id,orderId:historical.id,productId:historical.product_id,publicRef:historical.public_reference,recipient:historical.recipient_phone,email:historical.customer_email,customerId:historical.user_id};
 await FinanceStore.transaction('owner',tx=>tx.create('store_checkout',key,501,intent,'initializing'));
 assert.equal((await send()).success,false,'wrong persisted intent amount');
 assert.equal((await send(historical.public_reference)).success,false);
 await WebsiteStore.unpublishSite(site.id,'owner');
 assert.equal((await send()).success,false);
 assert.equal(transport.mock.callCount(),0);
});

test('default policy does not invent wholesale or publish unconfigured bundles',async()=>{assert.equal((await Business.catalog(site.id)).products.length,0);});
test('explicit configured reserve required for activation',async()=>{await assert.rejects(()=>Business.savePolicy('admin',{confirmed:true,expectedVersion:'unconfigured',enabled:true,reserveBps:0,reserveFixedMinor:0,withdrawalMinimumMinor:500,withdrawalFeeBps:300}),/reserve/);});
for(const amount of [0,1,199])test(`unsafe wholesale ${amount} rejected`,async()=>{await assert.rejects(()=>Business.saveWholesale('admin',{confirmed:true,expectedVersion:'empty',productId:'mtn-1gb',wholesaleMinor:amount,enabled:true}));});
test('unknown supplier cost still blocks wholesale configuration',async()=>{cost=NaN;await assert.rejects(()=>configure(),/supplier cost/);});
test('minimum floor includes configured reserve with exact minor rounding',()=>{const policy={...STORE_POLICY_DEFAULTS,enabled:true,reserveBps:300,reserveFixedMinor:10};const floor=minimumStorePrice(300,policy);assert.ok(floor-storeReserve(floor,policy)>=300);assert.ok(floor-1-storeReserve(floor-1,policy)<300);});
test('below floor rejected; equal floor and above accepted',async()=>{await configure();const policy=(await Business.adminConfig()).policy,floor=minimumStorePrice(300,policy);let version=(await Business.catalog(site.id,'owner')).version;await assert.rejects(()=>Business.savePrices(site.id,'owner',{expectedVersion:version,products:[{productId:'mtn-1gb',retailMinor:floor-1,enabled:true}]}),/minimum/);for(const price of [floor,floor+100]){const result=await Business.savePrices(site.id,'owner',{expectedVersion:version,products:[{productId:'mtn-1gb',retailMinor:price,enabled:true}]});version=result.version;}});
test('concurrent seller edits reject stale revision',async()=>{await configure();const version=(await Business.catalog(site.id,'owner')).version;const results=await Promise.allSettled([510,520].map(retailMinor=>Business.savePrices(site.id,'owner',{expectedVersion:version,products:[{productId:'mtn-1gb',retailMinor,enabled:true}]})));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);});
test('concurrent admin edits reject stale wholesale revision',async()=>{await configure();const version=(await Business.adminConfig()).products.find(p=>p.id==='mtn-1gb')!.wholesale!.version;const results=await Promise.allSettled([310,320].map(wholesaleMinor=>Business.saveWholesale('admin',{confirmed:true,expectedVersion:version,productId:'mtn-1gb',wholesaleMinor,enabled:true})));assert.equal(results.filter(r=>r.status==='fulfilled').length,1);});
for(const mutation of [{amountPesewas:1},{currency:'USD'},{reference:'forged'},{metadata:{}},{metadata:{purpose:'website_store_order',store_id:'other',order_id:'other',product_id:'mtn-1gb'}}])test(`verified payment mutation rejected ${JSON.stringify(mutation)}`,async()=>{await configure();const result=await historicalCheckout(site.id,body()),order=(await OrdersStore.findOrder(result.reference))!;assert.ok(validateOrderPayment(order,{isVerified:true,status:'success',reference:order.payment_reference,currency:'GHS',amountPesewas:order.amount,metadata:transaction.metadata,...mutation}));});
test('verified payment creates pending, not available earning',async()=>{const order=await paid();const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.pendingMinor,175);assert.equal(summary.earnings.availableMinor,0);assert.equal(summary.orders[0].earningState,'pending');assert.equal(order.status,'queued');assert.equal(summary.ledger.length,0);});
test('definitive delivery releases earning once across duplicate recovery',async()=>{const order=await paid(true);await Promise.all(Array.from({length:8},()=>Business.syncOrder(order)));const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.pendingMinor,0);assert.equal(summary.earnings.availableMinor,175);assert.equal(summary.orders[0].earningState,'available');assert.equal(summary.ledger.length,1);});
test('uncertain supplier remains pending and cannot be withdrawn',async()=>{const order=await paid();await OrdersStore.saveSupplierUncertainSubmission(order.id,'fixture timeout');const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.pendingMinor,175);assert.equal(summary.earnings.availableMinor,0);await assert.rejects(()=>Business.withdraw(site.id,'owner',{confirmed:true,amountMinor:500,phone:'0241111111',network:'mtn',recipientName:'Owner',requestId:randomUUID()}),/Insufficient/);});
test('historical snapshots survive all later pricing changes',async()=>{const order=await paid(true),snapshot=structuredClone(order.store_context);const config=await Business.adminConfig();const {version,...policy}=config.policy;await Business.savePolicy('admin',{...policy,confirmed:true,expectedVersion:version,reserveBps:500});const prices=await Business.catalog(site.id,'owner');await Business.savePrices(site.id,'owner',{expectedVersion:prices.version,products:[{productId:'mtn-1gb',retailMinor:900,enabled:true}]});assert.deepEqual((await OrdersStore.findOrder(order.id))!.store_context,snapshot);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,175);});
test('failed pending sale cancels without spendable credit',async()=>{const order=await paid();await OrdersStore.updateOrderStatus(order.id,'failed','fixture failure');const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.availableMinor,0);assert.equal(summary.earnings.pendingMinor,0);});
test('definitive refund appends reversal preserving original earning',async()=>{const order=await paid(true);await OrdersStore.updateOrderStatus(order.id,'refunded','fixture refund',undefined,undefined,{explicitReversal:true});const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.availableMinor,0);assert.equal(summary.ledger.length,2);assert.equal(summary.earnings.lifetimeMinor,175);});
async function seedStore(amount=2000){await FinanceStore.transaction('owner',async tx=>{const row=await tx.create('store_sale',`store-sale:${randomUUID()}`,amount,{siteId:site.id,availableAt:new Date().toISOString()},'available');await tx.append(row,'store',amount,'Fixture store earning');});}
const withdrawal=(amountMinor=500)=>({confirmed:true,amountMinor,phone:'0241111111',network:'mtn',recipientName:'Fixture Owner',requestId:randomUUID()});
test('withdrawal snapshots independent policy and reserves only Store Earnings',async()=>{await seedStore();const row=await Business.withdraw(site.id,'owner',withdrawal(1000));assert.equal(row.payload.source,'Store Earnings');assert.equal(row.payload.feeMinor,30);assert.equal(row.payload.netMinor,970);assert.equal((row.payload as any).phone,undefined);const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.availableMinor,1000);assert.equal(summary.earnings.reservedMinor,1000);assert.equal((await FinanceService.summary('owner')).earn.reservedMinor,0);assert.equal((await FinanceService.summary('owner')).walletMinor,0);});
test('minimum withdrawal rejected without reservation',async()=>{await seedStore();await assert.rejects(()=>Business.withdraw(site.id,'owner',withdrawal(499)),/Minimum/);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,2000);});
test('concurrent withdrawals cannot overdraw available store earnings',async()=>{await seedStore(1000);const results=await Promise.allSettled([Business.withdraw(site.id,'owner',withdrawal(800)),Business.withdraw(site.id,'owner',withdrawal(800))]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,200);});
test('withdrawal reject releases Store Earnings without referral credit',async()=>{await seedStore();const row=await Business.withdraw(site.id,'owner',withdrawal());await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'pending_review',action:'reject',reason:'Fixture destination mismatch'});assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,2000);assert.equal((await FinanceService.summary('owner')).earn.availableMinor,0);});
test('manual payout transitions, stale actions, and paid replay are protected',async()=>{await seedStore();const row=await Business.withdraw(site.id,'owner',withdrawal());await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'pending_review',action:'approve'});await assert.rejects(()=>FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'pending_review',action:'reject',reason:'stale'}),/state changed/);await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'approved',action:'paid',reference:'fixture-momo'});await assert.rejects(()=>FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'approved',action:'paid',reference:'fixture-momo'}),/state changed/);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.withdrawnMinor,500);});
test('owner self-purchase never creates ordinary referral reward',async()=>{const order=await paid(true);assert.equal(await ReferralService.processOrderReward({...order,user_id:'owner',referrer_user_id:'owner'}),null);assert.equal(ReferralStore.adminDevSnapshot().ledger.length,0);});
test('public catalogue hides disabled bundles and internal economics',async()=>{await configure();const publicCatalog=await Business.catalog(site.id);assert.equal(publicCatalog.products.length,1);const text=JSON.stringify(publicCatalog);for(const value of ['wholesale','supplier','ownerId','reserve','secret'])assert.ok(!text.includes(value));});
for(const area of ['business','bundles'])test(`cross-owner ${area} access denied`,async()=>{const response=await request(`/api/websites/${site.id}/${area}`,'GET',undefined,'other-token');assert.equal(response.status,403);});
for(const route of ['reseller-config','reseller-policy','reseller-wholesale'])test(`Admin ${route} requires admin role`,async()=>{const response=await request(`/api/admin/website-builder/${route}`,route==='reseller-config'?'GET':'PUT',route==='reseller-config'?undefined:{},'owner-token');assert.equal(response.status,403);});
test('draft store and draft analytics remain private',async()=>{await WebsiteStore.unpublishSite(site.id,'owner');assert.equal((await request(`/api/websites/${site.id}/storefront`)).status,404);assert.equal((await request(`/api/websites/${site.id}/public-events`,'POST',{event:'site_view',visitorId:randomUUID(),sessionId:randomUUID()})).status,404);});
test('anonymous repeated views deduplicate; unique visitors are separate',async()=>{const input={event:'site_view',visitorId:randomUUID(),sessionId:randomUUID()};await Promise.all(Array.from({length:12},()=>WebsiteAnalyticsStore.ingestPublic(site.id,input)));await WebsiteAnalyticsStore.ingestPublic(site.id,{...input,sessionId:randomUUID()});const data=await WebsiteAnalyticsStore.ownerAnalytics(site.id,'owner');assert.equal(data.views,2);assert.equal(data.uniqueVisitors,1);assert.equal(data.conversion,null);});
for(const event of ['whatsapp_click','call_click','email_click','primary_cta_click','product_view','checkout_started'])test(`public harmless event ${event} accepted`,async()=>{assert.equal((await request(`/api/websites/${site.id}/public-events`,'POST',{event,visitorId:randomUUID(),sessionId:randomUUID()})).status,200);});
for(const event of ['paid_order','fulfilled_order','store_earning_available','refund'])test(`fabricated financial analytics ${event} rejected`,async()=>{assert.equal((await request(`/api/websites/${site.id}/public-events`,'POST',{event,visitorId:randomUUID(),sessionId:randomUUID()})).status,400);});
test('PII and arbitrary analytics metadata rejected',async()=>{for(const extra of [{email:'private@fixture.test'},{phone:'0241111111'},{url:'https://fixture.test/image'},{metadata:{paid:true}}])assert.equal((await request(`/api/websites/${site.id}/public-events`,'POST',{event:'site_view',visitorId:randomUUID(),sessionId:randomUUID(),...extra})).status,400);});
test('public client cannot mark a sale delivered or alter balances',async()=>{for(const path of ['store-earnings','deliver','adjustment'])assert.equal((await request(`/api/websites/${site.id}/${path}`,'POST',{},'owner-token')).status,404);});
test('frontend shares server-first payment hook and migration confirmation workflow',()=>{const hook=readFileSync('src/hooks/usePaystack.ts','utf8'),preview=readFileSync('src/components/website/TemplatePreviewModal.tsx','utf8'),builder=readFileSync('src/components/website/WebsiteBuilderPage.tsx','utf8');assert.ok(hook.includes('initializeStorePayment'));assert.ok(hook.includes('verifyPaymentOnServer(reference)'));assert.ok(preview.includes('alreadyExists&&site.template_id!==requested'));assert.ok(preview.includes('requestedTemplateId={changeTarget}'));assert.ok(readFileSync('src/components/website/BusinessWorkspacePage.tsx','utf8').includes('<WebsiteBusinessDashboard '));});
test('signed duplicate webhook and callback race create one pending earning',async()=>{await configure();const result=await historicalCheckout(site.id,body());const event={event:'charge.success',data:{reference:result.reference,status:'success',amount:500,currency:'GHS',metadata:transaction.metadata}};const raw=JSON.stringify(event),signature=createHmac('sha512','sk_test_fixture').update(raw).digest('hex');const webhook=()=>originals.fetch(base+'/api/webhooks/paystack',{method:'POST',headers:{'Content-Type':'application/json','x-paystack-signature':signature},body:raw});await Promise.all([webhook(),webhook(),request(`/api/payments/verify/${result.reference}`)]);const rows=await FinanceStore.transaction('owner',tx=>tx.operations());assert.equal(rows.filter(o=>o.kind==='store_sale').length,1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.pendingMinor,175);});
test('unsigned managed store webhook is rejected even during tests',async()=>{await configure();const result=await historicalCheckout(site.id,body());const response=await request('/api/webhooks/paystack','POST',{event:'charge.success',data:{reference:result.reference,status:'success',amount:500,currency:'GHS',metadata:transaction.metadata}});assert.equal(response.status,401);assert.equal((await OrdersStore.findOrder(result.reference))!.payment_status,'pending');});
test('withdrawn earning refund creates reconciliation rather than impossible balance',async()=>{const order=await paid(true);await seedStore(500);const withdrawalRow=await Business.withdraw(site.id,'owner',withdrawal(600));await FinanceService.withdrawalAction('admin',withdrawalRow.id,{confirmed:true,expectedState:'pending_review',action:'approve'});await FinanceService.withdrawalAction('admin',withdrawalRow.id,{confirmed:true,expectedState:'approved',action:'paid',reference:'fixture-momo'});await OrdersStore.updateOrderStatus(order.id,'refunded','fixture refund',undefined,undefined,{explicitReversal:true});const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.availableMinor,75);assert.equal(summary.earnings.reconciliationRequired,true);assert.equal((await FinanceService.summary('owner')).restricted,true);});
test('reserved refund blocks payout; rejection then recovery appends reversal',async()=>{const order=await paid(true);await seedStore(500);const row=await Business.withdraw(site.id,'owner',withdrawal(600));await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'pending_review',action:'approve'});await OrdersStore.updateOrderStatus(order.id,'refunded','fixture refund',undefined,undefined,{explicitReversal:true});await assert.rejects(()=>FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'approved',action:'paid',reference:'fixture-momo'}),/reconciliation/);await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'approved',action:'reject',reason:'Refund must settle'});await Business.syncOrder((await OrdersStore.findOrder(order.id))!);const summary=await Business.ownerSummary(site.id,'owner');assert.equal(summary.earnings.availableMinor,500);assert.equal(summary.ledger.filter(x=>x.description==='Store sale reversal').length,1);});
test('recorded refund blocks payout even before delayed reversal effect',async()=>{const order=await paid(true);await seedStore(500);const row=await Business.withdraw(site.id,'owner',withdrawal(500));await FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'pending_review',action:'approve'});const deferred:Array<()=>Promise<void>>=[];await OrdersStore.updateOrderStatus(order.id,'refunded','fixture refund',undefined,undefined,{explicitReversal:true,afterCommit:deferred});await assert.rejects(()=>FinanceService.withdrawalAction('admin',row.id,{confirmed:true,expectedState:'approved',action:'paid',reference:'fixture-momo'}),/reconciliation/);for(const effect of deferred)await effect();});
test('template migration keeps store ledger and withdrawal access',async()=>{await paid(true);const current=(await WebsiteStore.findSiteById(site.id))!;const changed=await WebsiteStore.changeTemplate(site.id,'owner','tmpl-start-blank',current.updated_at);assert.equal(changed.id,site.id);assert.equal(changed.slug,site.slug);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,175);assert.equal((await Business.catalog(site.id)).products.length,1);await WebsiteStore.publishSite(site.id,'owner',changed.updated_at);assert.equal((await Business.catalog(site.id)).products.length,0);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,175);});
test('cross-owner pricing and withdrawal writes do not mutate balances',async()=>{await configure();const pricing=await request(`/api/websites/${site.id}/bundles`,'PUT',{expectedVersion:'empty',products:[]},'other-token');assert.equal(pricing.status,403);const response=await request(`/api/websites/${site.id}/store-withdrawals`,'POST',withdrawal(),'other-token');assert.equal(response.status,403);});
test('customer tracking omits store economic and supplier details',async()=>{const order=await paid();const response=await (await request(`/api/orders/lookup/${order.public_reference}`)).json();const projection=JSON.stringify(response);for(const secret of ['wholesaleMinor','ownerId','supplier_cost','store_context','reserveMinor'])assert.ok(!projection.includes(secret));});

async function withSupplier(response:any,work:(calls:()=>number)=>Promise<void>) {
  const provider=FulfilmentService.getProvider(),client=provider.client;
  const old={enabled:client.isFulfillmentEnabled,configured:client.isConfigured,post:client.createOrder,get:provider.getOrderStatus,test:FulfilmentService.isTestPaymentEnvironment};
  let count=0;
  client.isFulfillmentEnabled=()=>true;client.isConfigured=()=>true;FulfilmentService.isTestPaymentEnvironment=()=>false;
  client.createOrder=async()=>{count++;const order=OrdersStore.adminDevOrders().find(o=>o.status==='queued');assert.equal(order?.manual_review,true);assert.equal(order?.failure_reason,'supplier_submission_uncertain');if(response instanceof Error)throw response;return response;};
  provider.getOrderStatus=async()=>({success:true,status:'delivered',rawResponse:{status:'completed'}});
  try{await work(()=>count);}finally{client.isFulfillmentEnabled=old.enabled;client.isConfigured=old.configured;client.createOrder=old.post;provider.getOrderStatus=old.get;FulfilmentService.isTestPaymentEnvironment=old.test;}
}
for(const response of [Object.assign(new Error('timeout'),{isTimeout:true}),new Error('HTTP 500'),{success:false},{success:true,data:{}}])test(`ambiguous store POST ${JSON.stringify(response)||'error'} is never retried`,async()=>{
  await withSupplier(response,async calls=>{const order=await paid();assert.equal(order.manual_review,true);assert.equal(order.status,'queued');assert.equal(calls(),1);await FulfilmentService.processPaidOrder(order.payment_reference,new Date().toISOString());await Business.recoverEffects();assert.equal(calls(),1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,0);assert.equal((await Business.publicOrder(site.id,order.public_reference)).manual_review,true);});
});
test('supplier success persists publicId and releases earning after confirmed delivery',async()=>{
  await withSupplier({success:true,data:{publicId:'fixture-public',status:'completed'}},async calls=>{const order=await paid();assert.equal(order.supplier_order_id,'fixture-public');assert.equal(order.status,'delivered');assert.equal(calls(),1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,175);});
});
test('supplier publicId survives local submission write failure and GET recovers without POST',async()=>{
  const old=OrdersStore.saveSupplierSubmission;
  try{OrdersStore.saveSupplierSubmission=async()=>{throw new Error('fixture local state failure');};
    await withSupplier({success:true,data:{publicId:'fixture-recover',status:'processing'}},async calls=>{const order=await paid();assert.equal(order.manual_review,true);assert.equal(order.supplier_order_id,'fixture-recover');const updated=await FulfilmentService.refreshOrderStatusIfDue(order,true);assert.equal(updated.status,'delivered');assert.equal(updated.manual_review,false);assert.equal(calls(),1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,175);});
  }finally{OrdersStore.saveSupplierSubmission=old;}
});
test('definitive supplier failure enters refund handling without an available earning',async()=>{
  await withSupplier({success:true,data:{publicId:'fixture-failed',status:'failed'}},async calls=>{const order=await paid();assert.equal(order.status,'refund_pending');assert.equal(calls(),1);assert.equal((await Business.ownerSummary(site.id,'owner')).earnings.availableMinor,0);});
});
test('store tracking rejects other-store references before provider access',async()=>{
  const order=await paid();assert.equal((await request(`/api/websites/unrelated/store-orders/${order.public_reference}`)).status,404);
  const response=await request(`/api/websites/${site.id}/store-orders/${order.public_reference}`);assert.equal(response.status,200);const text=JSON.stringify(await response.json());for(const secret of ['ownerId','wholesaleMinor','supplier_order_id','customer_email'])assert.ok(!text.includes(secret));
});
test('CTA capture excludes navigation and checkout controls',()=>{const source=readFileSync('src/services/websiteBusinessApi.ts','utf8');assert.ok(source.includes("target.tagName==='A'"));assert.ok(source.includes("return null;"));const storefront=readFileSync('src/components/website/ManagedDataStorefront.tsx','utf8');assert.ok(storefront.includes('/store-orders/${encodeURIComponent(ref)}'));assert.ok(!storefront.includes('lookupOrderOnServer'));});

test('durable uncertainty write failure prevents any supplier POST',async()=>{
  const old=OrdersStore.saveSupplierUncertainSubmission;
  try{OrdersStore.saveSupplierUncertainSubmission=async()=>{throw Error('fixture write unavailable');};await withSupplier({success:true,data:{publicId:'never-post'}},async calls=>{await paid();assert.equal(calls(),0);});}finally{OrdersStore.saveSupplierUncertainSubmission=old;}
});
test('reviewed paid store order cannot start a supplier POST',async()=>{
  await configure();const payment=await historicalCheckout(site.id,body());await OrdersStore.markOrderPaid(payment.reference,new Date().toISOString(),'fixture verified');await OrdersStore.updateOrderReview((await OrdersStore.findOrder(payment.reference))!.id,true);await withSupplier({success:true,data:{publicId:'never-post'}},async calls=>{await FulfilmentService.processPaidOrder(payment.reference,new Date().toISOString());assert.equal(calls(),0);});
});
test('checkout checks the displayed total against initialization before opening payment',()=>{const source=readFileSync('src/hooks/usePaystack.ts','utf8');assert.ok(source.indexOf('initRes.amountPesewas!==options.store.expectedMinor')<source.indexOf('popup.resumeTransaction'));assert.ok(readFileSync('src/components/website/editor/WebsiteEditor.tsx','utf8').includes('<WebsiteBundleSetupSheet'));});

test('disabled nonzero under-minimum price is rejected without changing any saved row',async()=>{await configure();const catalog=await Business.catalog(site.id,'owner'),floor=catalog.products.find(p=>p.id==='mtn-1gb')!.minimumMinor!;await assert.rejects(()=>Business.savePrices(site.id,'owner',{expectedVersion:catalog.version,products:[{productId:'mtn-1gb',retailMinor:floor-1,enabled:false}]}),/minimum/);assert.equal((await Business.catalog(site.id,'owner')).version,catalog.version);assert.deepEqual((await Business.catalog(site.id,'owner')).products,catalog.products);});


test('public unconfigured catalogue reports empty version without exposing owner configuration',async()=>{
  const response=await request(`/api/websites/${site.id}/storefront`);assert.equal(response.status,200);
  const data=(await response.json()).data;assert.equal(data.version,'empty');assert.deepEqual(data.products,[]);
  const owner=await Business.catalog(site.id,'owner');assert.ok(owner.products.length>0);
  for(const key of ['wholesale','minimumMinor','eligible','policy'])assert.ok(!JSON.stringify(data).includes(key));
});

test('public catalogue retains exact configured network and price while disabled bundles stay hidden',async()=>{
  await configure();const response=await request(`/api/websites/${site.id}/storefront`);assert.equal(response.status,200);
  const data=(await response.json()).data;assert.equal(data.products.length,1);
  assert.equal(data.products[0].network,'mtn');assert.equal(data.products[0].retailMinor,500);
  const current=await Business.catalog(site.id,'owner');await Business.savePrices(site.id,'owner',{expectedVersion:current.version,products:[{productId:'mtn-1gb',retailMinor:500,enabled:false}]});
  assert.deepEqual((await Business.catalog(site.id)).products,[]);
});

const bulkProposal=(changes:Record<string,unknown>={})=>({productIds:['mtn-1gb','mtn-2gb'],perGbMinor:410,discountFromGb:10,discountBps:0,activation:'preserve',...changes});
const applyBulk=async(proposal=bulkProposal())=>{const preview=await Business.resellerBulkPreview('admin',proposal);return Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal});};
test('bulk preview is read-only and resolves nonlinear per-plan costs',async()=>{cost=400;FulfilmentService.getProvider().resolvePackage=async(_n,size)=>({resolved:{supplierCostMinor:size==='2GB'?850:400} as any});const preview=await Business.resellerBulkPreview('admin',bulkProposal());assert.equal(preview.valid,false);assert.equal(preview.rows[0].platformSpreadMinor,10);assert.equal(preview.rows[1].supplierCostMinor,850);assert.equal(preview.rows[1].proposedMinor,820);assert.equal(await FinanceStore.readConfig('store-wholesale'),undefined);await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal:bulkProposal()}),/validation/);assert.equal(await FinanceStore.readConfig('store-wholesale'),undefined);});
test('bulk preview distinguishes wholesale spread from retail reserve',async()=>{await Business.savePolicy('admin',{confirmed:true,expectedVersion:'unconfigured',enabled:true,reserveBps:200,reserveFixedMinor:0,withdrawalMinimumMinor:500,withdrawalFeeBps:300});cost=400;const preview=await Business.resellerBulkPreview('admin',bulkProposal({productIds:['mtn-1gb'],activation:'enable'}));assert.equal(preview.valid,true);assert.equal(preview.rows[0].minimumWholesaleMinor,400);assert.equal(preview.rows[0].minimumRetailMinor,418);assert.equal(preview.rows[0].reserveAtMinimumMinor,8);assert.equal(preview.rows[0].platformSpreadMinor,10);});
test('bulk discount rounds exact per-plan amounts and preserves status',async()=>{await configure();await applyBulk(bulkProposal({discountFromGb:2,discountBps:500}));const config=await FinanceStore.readConfig('store-wholesale');assert.equal(config['mtn-1gb'].wholesaleMinor,410);assert.equal(config['mtn-1gb'].enabled,true);assert.equal(config['mtn-2gb'].wholesaleMinor,779);assert.equal(config['mtn-2gb'].enabled,false);});
test('bulk stale supplier cost rejects whole update',async()=>{await configure();const proposal=bulkProposal();const preview=await Business.resellerBulkPreview('admin',proposal);const before=await FinanceStore.readConfig('store-wholesale');cost=201;await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal}),/changed/);assert.deepEqual(await FinanceStore.readConfig('store-wholesale'),before);});
test('bulk stale policy and manual revision reject',async()=>{await configure();const proposal=bulkProposal();const preview=await Business.resellerBulkPreview('admin',proposal);await Business.saveWholesale('other-admin',{confirmed:true,productId:'mtn-1gb',expectedVersion:preview.rows[0].previous!.version,wholesaleMinor:350,enabled:true});await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal}),/changed/);const fresh=await Business.resellerBulkPreview('admin',proposal);await FinanceStore.transaction('admin',tx=>tx.saveConfig('store-policy',{...fresh.policy,version:'changed'}));await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:fresh.revision,proposal}),/changed/);});
test('concurrent bulk apply succeeds once and rejects replay',async()=>{await configure();const proposal=bulkProposal();const preview=await Business.resellerBulkPreview('admin',proposal);const input={confirmed:true,revision:preview.revision,proposal};const results=await Promise.allSettled([Business.resellerBulkApply('admin',input),Business.resellerBulkApply('other-admin',input),Business.resellerBulkApply('admin',input)]);assert.equal(results.filter(r=>r.status==='fulfilled').length,1);});
test('bulk disable works with unavailable costs and preserves prices',async()=>{await configure();cost=NaN;await applyBulk(bulkProposal({perGbMinor:null,activation:'disable'}));const config=await FinanceStore.readConfig('store-wholesale');assert.equal(config['mtn-1gb'].enabled,false);assert.equal(config['mtn-1gb'].wholesaleMinor,300);assert.equal(config['mtn-2gb'],undefined);});
test('bulk enable blocks unknown cost and missing wholesale',async()=>{await configure();const proposal=bulkProposal({perGbMinor:null,activation:'enable'});assert.equal((await Business.resellerBulkPreview('admin',proposal)).valid,false);cost=NaN;assert.equal((await Business.resellerBulkPreview('admin',bulkProposal({productIds:['mtn-1gb'],perGbMinor:null,activation:'enable'}))).valid,false);});
test('bulk network activation preserves other networks and seller prices',async()=>{await configure();const sellerBefore=await FinanceStore.readConfig(`store:${site.id}`);await applyBulk(bulkProposal({activation:'enable'}));const config=await FinanceStore.readConfig('store-wholesale');assert.equal(config['mtn-2gb'].enabled,true);assert.equal(config['telecel-10gb'],undefined);assert.deepEqual(await FinanceStore.readConfig(`store:${site.id}`),sellerBefore);});
test('bulk changes never rewrite historical paid order economics',async()=>{const order=await paid(true);const snapshot=structuredClone(order.store_context);await applyBulk();assert.deepEqual((await OrdersStore.findOrder(order.id))!.store_context,snapshot);});
for(const changes of [{productIds:[]},{productIds:['mtn-1gb','mtn-1gb']},{productIds:['unknown']},{productIds:['mtn-1gb',null]},{productIds:['mtn-1gb','telecel-10gb']},{perGbMinor:0},{perGbMinor:410.5},{perGbMinor:100000001},{discountBps:5001},{discountBps:'100'},{discountFromGb:0},{activation:'yes'},{supplierCostMinor:1}])test(`bulk rejects malformed proposal ${JSON.stringify(changes)}`,async()=>{await assert.rejects(()=>Business.resellerBulkPreview('admin',bulkProposal(changes)));});
test('bulk confirmation, actor and preview are mandatory',async()=>{const proposal=bulkProposal(),preview=await Business.resellerBulkPreview('admin',proposal);for(const input of [{revision:preview.revision,proposal},{confirmed:true,revision:'fabricated',proposal},{confirmed:true,revision:preview.revision,proposal:{...proposal,perGbMinor:500}}])await assert.rejects(()=>Business.resellerBulkApply('admin',input));await assert.rejects(()=>Business.resellerBulkApply('other-admin',{confirmed:true,revision:preview.revision,proposal}),/changed/);});
for(const action of ['preview','apply'])for(const token of ['','owner-token'])test(`bulk ${action} rejects non-admin ${token||'anonymous'}`,async()=>{const response=await request(`/api/admin/website-builder/reseller-wholesale/${action}`,'POST',bulkProposal(),token);assert.equal(response.status,token?403:401);});

test('bulk reads one fresh catalog snapshot and never substitutes cached costs on failure',async()=>{let reads=0;FulfilmentService.getProvider().getRawCatalog=async fresh=>{assert.equal(fresh,true);reads++;return [];};await Business.resellerBulkPreview('admin',bulkProposal());assert.equal(reads,1);FulfilmentService.getProvider().getRawCatalog=async()=>{throw Error('Supplier offline');};const preview=await Business.resellerBulkPreview('admin',bulkProposal());assert.equal(preview.valid,false);assert.ok(preview.rows.every(r=>r.supplierCostMinor===null));});
test('bulk uses real resolver with one nonlinear supplier catalog snapshot',async()=>{FulfilmentService.getProvider().resolvePackage=originals.resolve;FulfilmentService.getProvider().getRawCatalog=async()=>[{slug:'mtn-fixture',kind:'data',network:'mtn',name:'MTN',packages:[{sizeLabel:'1GB',priceMinor:400},{sizeLabel:'2GB',priceMinor:850}]} as any];const preview=await Business.resellerBulkPreview('admin',bulkProposal());assert.equal(preview.rows[0].supplierCostMinor,400);assert.equal(preview.rows[1].supplierCostMinor,850);assert.equal(preview.valid,false);});
test('all-network disable retains every configured price and can run without supplier access',async()=>{await configure();const ids=(await Business.adminConfig()).products.map(p=>p.id);FulfilmentService.getProvider().getRawCatalog=async()=>{throw Error('Supplier offline');};await applyBulk(bulkProposal({productIds:ids,perGbMinor:null,activation:'disable'}));const config=await FinanceStore.readConfig('store-wholesale');assert.equal(Object.keys(config).length,1);assert.equal(config['mtn-1gb'].enabled,false);assert.equal(config['mtn-1gb'].wholesaleMinor,300);});
test('bulk enable requires existing processing policy and does not activate it implicitly',async()=>{const preview=await Business.resellerBulkPreview('admin',bulkProposal({activation:'enable'}));assert.equal(preview.valid,false);assert.equal(await FinanceStore.readConfig('store-policy'),undefined);});

test('unconfigured disable is a no-op and cannot create repeatable audit-only applies',async()=>{
  const proposal=bulkProposal({perGbMinor:null,activation:'disable'}),preview=await Business.resellerBulkPreview('admin',proposal);
  assert.equal(preview.changeCount,0);assert.equal(preview.valid,false);
  for(let i=0;i<2;i++)await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal}),/No prices or activation states would change/);
  assert.equal(await FinanceStore.readConfig('store-wholesale'),undefined);
});
test('unchanged configured rows retain versions and only actual changes count',async()=>{
  await configure();const previous=await FinanceStore.readConfig('store-wholesale');
  const proposal=bulkProposal({perGbMinor:300}),preview=await Business.resellerBulkPreview('admin',proposal);
  assert.equal(preview.changeCount,1);assert.equal((await Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal})).applied,1);
  const next=await FinanceStore.readConfig('store-wholesale');assert.deepEqual(next['mtn-1gb'],previous['mtn-1gb']);assert.equal(next['mtn-2gb'].wholesaleMinor,600);
  const unchanged=bulkProposal({productIds:['mtn-1gb'],perGbMinor:null}),noop=await Business.resellerBulkPreview('admin',unchanged);
  assert.equal(noop.valid,false);await assert.rejects(()=>Business.resellerBulkApply('admin',{confirmed:true,revision:noop.revision,proposal:unchanged}),/No prices/);
});
test('activation-only apply preserves two-percent policy and every price',async()=>{
  await configure();await FinanceStore.transaction('admin',tx=>tx.saveConfig('store-policy',{...STORE_POLICY_DEFAULTS,enabled:true,reserveBps:200,reserveFixedMinor:7,version:'two-percent'}));
  const policy=await FinanceStore.readConfig('store-policy'),previous=await FinanceStore.readConfig('store-wholesale');
  const result=await applyBulk(bulkProposal({perGbMinor:null,activation:'disable'}));assert.equal(result.applied,1);
  assert.deepEqual(await FinanceStore.readConfig('store-policy'),policy);assert.equal((await FinanceStore.readConfig('store-wholesale'))['mtn-1gb'].wholesaleMinor,previous['mtn-1gb'].wholesaleMinor);
});
test('bulk discount uses half-up pesewa rounding at the threshold',async()=>{
  await configure();const preview=await Business.resellerBulkPreview('admin',bulkProposal({productIds:['mtn-3gb'],perGbMinor:415,discountFromGb:3,discountBps:5000}));
  assert.equal(preview.rows[0].proposedMinor,623);
});

test('a disabled published owner cannot initiate a managed payment even with enabled seller prices',async t=>{
 process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED='true';
 t.after(()=>{delete process.env.MANAGED_DATA_STOREFRONT_CHECKOUT_ENABLED;});
 await AuthStore.updateUserStatus('owner','disabled');
 assert.equal((await Business.catalog(site.id)).checkoutAvailable,false);
 await assert.rejects(Business.initialize(site.id,{productId:'mtn-1gb',recipientPhone:'0241111122',
   customerEmail:'receipt@fixture.test',requestId:randomUUID(),expectedMinor:500}));
 assert.equal(initCount,0);assert.equal(OrdersStore.adminDevOrders().length,0);
});

test('paused networks disappear from stores, remain editable and resume at the saved price',async t=>{
  await configure();
  t.mock.method(Business,'checkoutEnabled',()=>true);
  const blocked=new Set<string>();
  t.mock.method(ServiceControlService,'blockedNetworks',async()=>blocked);
  const before=await Business.catalog(site.id);
  assert.equal(before.checkoutAvailable,true);
  blocked.add('mtn');
  const hidden=await Business.catalog(site.id);
  assert.deepEqual(hidden.products,[]);
  assert.equal(hidden.checkoutAvailable,false);
  const owner=await Business.catalog(site.id,'owner');
  const row=owner.products.find(p=>p.id==='mtn-1gb')!;
  assert.equal(row.enabled,true);
  assert.equal(row.eligible,false);
  assert.equal(row.estimatedMinor,null);
  assert.equal(owner.checkoutAvailable,false);
  blocked.clear();
  assert.deepEqual(await Business.catalog(site.id),before);
});

test('exact prices require each selected plan once and reject mixed pricing methods',async()=>{
  await configure();
  const costs=await FinanceStore.readConfig('store-wholesale');
  const exact={'mtn-1gb':409,'mtn-2gb':839};
  for(const pricesMinor of [null,[],{}, {'mtn-2gb':839},{...exact,extra:500},{...exact,'mtn-2gb':839.9},{...exact,'mtn-1gb':'409'}]){
    await assert.rejects(Business.resellerBulkPreview('admin',bulkProposal({perGbMinor:null,pricesMinor})));
  }
  await assert.rejects(Business.resellerBulkPreview('admin',bulkProposal({pricesMinor:exact})));
  await assert.rejects(Business.resellerBulkPreview('admin',bulkProposal({perGbMinor:null,pricesMinor:exact,discountBps:1})));
  assert.deepEqual(await FinanceStore.readConfig('store-wholesale'),costs);
});

test('admin refresh resolves the entire catalogue once and allows pausing during outages',async()=>{
  await configure();
  const provider=FulfilmentService.getProvider();
  let reads=0;
  provider.getRawCatalog=async fresh=>{assert.equal(fresh,true);reads++;throw Error('offline');};
  const cfg=await Business.adminConfig();
  assert.equal(reads,1);
  assert.ok(cfg.products.every(p=>p.supplierCostMinor===null));
  const old=cfg.products.find(p=>p.id==='mtn-1gb')!.wholesale!;
  const proposal={confirmed:true,productId:'mtn-1gb',expectedVersion:old.version,wholesaleMinor:old.wholesaleMinor};
  await assert.rejects(Business.saveWholesale('admin',{...proposal,enabled:true}),/supplier cost/);
  const next=await Business.saveWholesale('admin',{...proposal,enabled:false});
  assert.equal(next.enabled,false);
  assert.equal(next.supplierCostMinor,old.supplierCostMinor);
  assert.equal(reads,2);
});

test('developer targets protect the whole exact batch, never overwrite developer prices or lower cost floors',async()=>{
  await configure();
  const pricesMinor={'mtn-1gb':410,'mtn-2gb':830};
  const developerTargetsMinor={'mtn-1gb':415,'mtn-2gb':830};
  const plan=bulkProposal({perGbMinor:null,pricesMinor,developerTargetsMinor});
  const before=await FinanceStore.readConfig('store-wholesale');
  const blocked=await Business.resellerBulkPreview('admin',plan);
  assert.equal(blocked.valid,false);
  assert.equal(blocked.rows[0].minimumWholesaleMinor,415);
  assert.match(blocked.rows[0].errors.join(' '),/developer/);
  await assert.rejects(applyBulk(plan),/validation/);
  assert.deepEqual(await FinanceStore.readConfig('store-wholesale'),before);
  await assert.rejects(Business.resellerBulkPreview('admin',{...plan,developerTargetsMinor:{'mtn-1gb':410}}));
  const good={...plan,developerTargetsMinor:{...developerTargetsMinor,'mtn-1gb':410}};
  const preview=await Business.resellerBulkPreview('admin',good);
  assert.equal(preview.valid,true);
  await assert.rejects(Business.resellerBulkApply('admin',{confirmed:true,revision:preview.revision,proposal:plan}),/changed/);
  cost=425;
  const moved=await Business.resellerBulkPreview('admin',good);
  assert.equal(moved.rows[0].minimumWholesaleMinor,425);
  assert.equal(moved.valid,false);
});

test('channel margins are admin-only, read-only and cannot be applied as a wholesale change', async () => {
  const path = '/api/admin/website-builder/reseller-wholesale/margins';
  const costs = {otherCostMinor:0,targetMinor:1,processorBps:195,processorFixedMinor:0};
  const model = {
    productId:'mtn-1gb',
    developer:{...costs,supplierMinor:390,priceMinor:399,depositMinor:10000,method:'mobile_money',passMomoFee:false},
    store:{...costs,supplierMinor:395,wholesaleMinor:409,subAgentCostMinor:429,retailMinor:550,
      reserveBps:200,reserveFixedMinor:0,sellerTargetMinor:1},
  };
  await configure();
  const before = await Business.adminConfig();
  for(const token of ['', 'owner-token']) {
    assert.equal((await request(path,'POST',model,token)).status,token ? 403 : 401);
  }
  const adminPost = (input:unknown) => request(path,'POST',input,'admin-token');
  assert.equal((await adminPost({...model,confirmed:true})).status,400);
  const response = await adminPost(model);
  assert.equal(response.status,200);
  assert.equal(response.headers.get('cache-control'),'no-store');
  const result = (await response.json()).data;
  assert.equal(result.simulationOnly,true);
  assert.equal(result.store.parentSpreadMinor,20);
  assert.equal(result.revision,undefined);
  assert.equal(result.valid,undefined);
  await assert.rejects(() => Business.resellerBulkApply('admin',{confirmed:true,proposal:result}),/Preview and confirm/);
  assert.deepEqual(await Business.adminConfig(),before);
  assert.equal(initCount,0);
});
