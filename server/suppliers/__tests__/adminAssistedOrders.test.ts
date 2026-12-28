import assert from 'node:assert/strict';import {test,before,beforeEach,after} from 'node:test';import {randomUUID} from 'node:crypto';import express from 'express';
import {OrdersStore} from '../../db/ordersStore.js';import {AdminAssistedStore} from '../../db/adminAssistedStore.js';import {AdminAssistedOrders as Service} from '../../services/adminAssistedOrders.js';import {AuthStore} from '../../db/authStore.js';import {AdminAuditStore} from '../../db/adminAuditStore.js';import {FinanceStore} from '../../db/financeStore.js';import {FulfilmentService} from '../../services/fulfilmentService.js';import {adminRouter} from '../../routes/adminApi.js';import {resolveSupplierPackage} from '../../suppliers/successBizHub/catalogResolver.js';import {validateOrderPayment} from '../../services/paymentValidation.js';import {toSafePublicOrder} from '../../types/orders.js';import {financialReport,adminPeriod} from '../../services/adminReporting.js';import {CustomerChampions} from '../../services/customerChampions.js';import {dataOrderPresentation} from '../../../src/utils/dataPurchasePresentation.js';
const provider=FulfilmentService.getProvider(),saved={raw:provider.getRawCatalog,resolve:provider.resolvePackage,available:provider.checkServicesAvailable,preflight:FulfilmentService.preflightCheck,configured:provider.client.isConfigured,enabled:provider.client.isFulfillmentEnabled,create:provider.client.createOrder};let posts=0,cost=390,enabled=true,server:any,base='';
const raw=()=>[{id:'synthetic-at',slug:'synthetic-at',kind:'data',network:'airteltigo',name:'Synthetic Data',enabled:true,packages:[{sizeLabel:'1GB',priceMinor:cost}]}] as any;
before(async()=>{const app=express();app.use(express.json());app.use('/api/admin',adminRouter);server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));base=`http://127.0.0.1:${server.address().port}`;});
beforeEach(async()=>{OrdersStore.clearDevStore();AdminAssistedStore.reset();AdminAuditStore._clearDevStore();AuthStore._clearDevStore();FinanceStore._reset();CustomerChampions.reset();posts=0;cost=390;enabled=true;for(const [id,role] of [['admin','admin'],['buyer','customer']] as const){await AuthStore.createUser({id,name:'Synthetic '+id,email:id+'@example.test',phone:id==='buyer'?'0241111111':null,passwordHash:'synthetic',role});await AuthStore.createSession(id,id+'-token');}provider.getRawCatalog=async()=>raw();provider.resolvePackage=async(n,s)=>resolveSupplierPackage(raw(),n,s);provider.checkServicesAvailable=async()=>({available:true});provider.client.isConfigured=()=>true;provider.client.isFulfillmentEnabled=()=>enabled;FulfilmentService.preflightCheck=async()=>({allowed:true,supplierCostMinor:cost});provider.client.createOrder=async()=>{posts++;const order=OrdersStore.adminDevOrders()[0];assert.equal(order.failure_reason,'supplier_submission_uncertain');assert.equal(order.manual_review,true);return {status:'success',data:{publicId:'synthetic-'+posts,status:'delivered'}} as any;};});
after(async()=>{provider.getRawCatalog=saved.raw;provider.resolvePackage=saved.resolve;provider.checkServicesAvailable=saved.available;provider.client.isConfigured=saved.configured;provider.client.isFulfillmentEnabled=saved.enabled;FulfilmentService.preflightCheck=saved.preflight;provider.client.createOrder=saved.create;await new Promise<void>(r=>server.close(r));});
const input=(extra={})=>({productId:'at-1gb',source:'complimentary',customerName:'Synthetic guest',customerPhone:'0241111111',recipient:'0261111111',reason:'Synthetic Friday customer appreciation evidence',...extra});
const confirm=(id:string)=>({quoteId:id,requestId:randomUUID(),confirmed:true});
test('catalogue and quote use exact live supplier costs and server retail; client prices rejected',async()=>{const products=await Service.catalogue();assert.equal(products.length,1);assert.equal(products[0].supplierCostMinor,390);const q=await Service.quote('admin',input());assert.equal(q.product.retailMinor,499);assert.equal(q.product.offerRef,'synthetic-at');assert.equal(posts,0);for(const extra of [{supplierCostMinor:1},{retailMinor:1},{paymentStatus:'success'},{service:'afa'}])await assert.rejects(()=>Service.quote('admin',input(extra)),/Unexpected/);});
test('complimentary authorization dispatches once with no payment, Wallet, welcome, referral or paid revenue',async()=>{const q=await Service.quote('admin',input({customerId:'buyer'})),body=confirm(q.id);const r=await Service.confirm('admin',body);await Service.confirm('admin',body);assert.equal(posts,1);const o=(await OrdersStore.findOrder(r.order.id))!;assert.equal(o.payment_provider,'complimentary');assert.equal(o.payment_status,'not_required');assert.equal(o.paid_at,null);assert.equal(o.amount,0);assert.equal(o.status,'delivered');assert.equal(o.supplier_cost_minor,390);assert.equal(o.manual_review,false);assert.equal(o.referrer_user_id,undefined);assert.equal(o.commercial_context,undefined);assert.equal((await FinanceStore.adminOperations()).length,0);const report=financialReport([o],adminPeriod({period:'all'}));assert.equal(report.externalReceiptsMinor,0);assert.equal(report.completedSalesMinor,0);assert.equal(report.complimentaryCount,1);assert.equal(report.complimentaryCostMinor,390);assert.equal((await CustomerChampions.ranking({period:'all'})).rows.length,0);const dto=toSafePublicOrder(o);assert.equal(dto.payment_basis,'complimentary');assert.doesNotMatch(JSON.stringify(dto),/Synthetic Friday|externalReference|actorId|quote_id|supplier_cost/);const ui=dataOrderPresentation(dto.status,false,undefined,dto.payment_basis);assert.equal(ui.paymentConfirmed,false);assert.match(ui.next,/No customer payment/);assert.equal(validateOrderPayment(o,{isVerified:true,status:'success',reference:o.payment_reference,amountPesewas:0,currency:'GHS'}),'order_payment_not_provider_verified');});
test('external collected payment is separately attested and cannot become verified Paystack revenue',async()=>{const q=await Service.quote('admin',input({source:'admin_external',externalReference:'SYNTHETIC-CASH-RECEIPT',externalReceivedMinor:499})),r=await Service.confirm('admin',confirm(q.id)),o=(await OrdersStore.findOrder(r.order.id))!;assert.equal(o.amount,499);assert.equal(o.payment_status,'recorded');assert.equal(o.paid_at,null);assert.equal((await Service.inspect(o.id)).authorization.snapshot.externalReference,'SYNTHETIC-CASH-RECEIPT');assert.equal(validateOrderPayment(o,{isVerified:true,status:'success',reference:o.payment_reference,amountPesewas:499,currency:'GHS'}),'order_payment_not_provider_verified');const report=financialReport([o],adminPeriod({period:'all'}));assert.equal(report.externalRecordedMinor,499);assert.equal(report.externalReceiptsMinor,0);assert.equal(report.completedSalesMinor,0);assert.equal((await FinanceStore.adminOperations()).length,0);await assert.rejects(()=>Service.quote('admin',input({source:'admin_external'})),/evidence/);});
test('simultaneous confirmations issue one supplier POST and changed request cannot replay quote',async()=>{const q=await Service.quote('admin',input()),body=confirm(q.id),r=await Promise.all(Array.from({length:8},()=>Service.confirm('admin',body)));assert.equal(posts,1);assert.equal(new Set(r.map(v=>v.order.id)).size,1);await assert.rejects(()=>Service.confirm('admin',confirm(q.id)),/already authorized/);assert.equal((await AdminAuditStore.findRecent()).length,1);});
test('different quotes to the same active/recent recipient cannot double-dispatch',async()=>{const a=await Service.quote('admin',input()),b=await Service.quote('admin',input());const r=await Promise.allSettled([Service.confirm('admin',confirm(a.id)),Service.confirm('admin',confirm(b.id))]);assert.equal(r.filter(v=>v.status==='fulfilled').length,1);assert.equal(posts,1);assert.equal(OrdersStore.adminDevOrders().length,1);});
test('changed supplier cost, disabled dispatch, expiry and wrong actor fail closed',async()=>{const q=await Service.quote('admin',input());cost=400;await assert.rejects(()=>Service.confirm('admin',confirm(q.id)),/terms changed/);cost=390;enabled=false;await assert.rejects(()=>Service.confirm('admin',confirm(q.id)),/disabled/);enabled=true;await assert.rejects(()=>Service.confirm('buyer',confirm(q.id)),/not found/);const stored=AdminAssistedStore.quote;AdminAssistedStore.quote=async()=>({...q,expiresAt:'2000-01-01T00:00:00Z'});try{await assert.rejects(()=>Service.confirm('admin',confirm(q.id)),/expired/);}finally{AdminAssistedStore.quote=stored;}assert.equal(posts,0);});
test('ambiguous acceptance remains durably latched and retries only inspect original order',async()=>{const q=await Service.quote('admin',input()),body=confirm(q.id);provider.client.createOrder=async()=>{posts++;throw Error('Synthetic malformed/connection closed after request');};const r=await Service.confirm('admin',body);assert.equal(r.order.failure_reason,'supplier_submission_uncertain');assert.equal(r.order.manual_review,true);await Service.confirm('admin',body);assert.equal(posts,1);assert.equal(OrdersStore.adminDevOrders().length,1);});
test('supplier publicId survives an ancillary persistence failure and is never reposted',async()=>{const q=await Service.quote('admin',input()),body=confirm(q.id),save=OrdersStore.saveSupplierSubmission;OrdersStore.saveSupplierSubmission=async()=>{throw Error('Injected local save failure');};try{const r=await Service.confirm('admin',body);assert.equal(r.order.supplier_order_id,'synthetic-1');assert.equal(r.order.failure_reason,'supplier_submission_uncertain');await Service.confirm('admin',body);assert.equal(posts,1);}finally{OrdersStore.saveSupplierSubmission=save;}});
test('audit failure rolls back new order and authorization before dispatch',async()=>{const q=await Service.quote('admin',input()),record=AdminAuditStore.record;AdminAuditStore.record=async()=>{throw Error('Injected audit failure');};try{await assert.rejects(()=>Service.confirm('admin',confirm(q.id)),/Injected/);}finally{AdminAuditStore.record=record;}assert.equal(OrdersStore.adminDevOrders().length,0);assert.equal(await AdminAssistedStore.decision({quote:q.id}),undefined);assert.equal(posts,0);});
test('invalid customer account and recipient are rejected without creating orders',async()=>{for(const extra of [{customerId:'admin'},{customerId:'missing'},{recipient:'bad'},{source:'paystack'}])await assert.rejects(()=>Service.quote('admin',input(extra)));assert.equal(posts,0);});
test('supplier offer or cost changing immediately before POST is held without spending',async()=>{for(const changed of ['cost','offer']){const recipient=changed==='cost'?'0267777777':'0268888888',q=await Service.quote('admin',input({recipient}));provider.resolvePackage=async(n,s)=>{const value=resolveSupplierPackage(raw(),n,s);return {...value,resolved:{...value.resolved!,...(changed==='cost'?{supplierCostMinor:999}:{offerSlug:'unexpected-offer'})}};};const r=await Service.confirm('admin',confirm(q.id));assert.equal(r.order.status,'queued');assert.equal(r.order.manual_review,true);assert.equal(r.order.supplier_order_id,null);assert.equal(posts,0);}});
test('malformed supplier identifier remains uncertain and can never become a dispatch replay',async()=>{const q=await Service.quote('admin',input()),body=confirm(q.id);provider.client.createOrder=async()=>{posts++;return {status:'success',data:{publicId:{unexpected:'object'},status:'processing'}} as any;};const r=await Service.confirm('admin',body);assert.equal(r.order.failure_reason,'supplier_submission_uncertain');assert.equal(r.order.supplier_order_id,null);await Service.confirm('admin',body);assert.equal(posts,1);});
for(const token of ['', 'buyer-token'])test('assisted catalogue/quotes/authorization remain admin-only '+token,async()=>{for(const [path,method,body] of [['assisted/catalogue','GET',undefined],['assisted/quotes','POST',input()],['assisted/orders','POST',confirm('unknown')]] as const){const res=await fetch(base+'/api/admin/operations/'+path,{method,headers:{Authorization:'Bearer '+token,'Content-Type':'application/json'},...(body?{body:JSON.stringify(body)}:{})});assert.ok([401,403].includes(res.status));}assert.equal(posts,0);});

test('external qualification is read-only and rejects wrong receipt amounts and reused references',async()=>{
 const external={source:'admin_external',externalReference:'synthetic-receipt-373',externalReceivedMinor:499};
 const verified=await Service.checkExternalOrder({productId:'at-1gb',recipient:'0261111111'});
 assert.equal(verified.product.retailMinor,499);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 await assert.rejects(Service.quote('admin',input({...external,externalReceivedMinor:498})),/amount received/);
 const quote=await Service.quote('admin',input(external));
 const reuse=input({...external,externalReference:'SYNTHETIC-RECEIPT-373',recipient:'0262222222'});
 const replay=await Service.quote('admin',reuse);
 const authorized=await Service.confirm('admin',confirm(quote.id));
 await assert.rejects(Service.quote('admin',reuse),new RegExp(authorized.order.public_reference));
 await assert.rejects(Service.confirm('admin',confirm(replay.id)),/already authorized/);
 assert.equal(posts,1);
});

test('authorized collection instructions are private, current and retain distinct payee and recipient',async()=>{
 const settings={phone:'020 111 2222',accountName:'Synthetic Collection',revision:'initial'};
 await assert.rejects(Service.saveCollection('admin',settings),/authorized/);
 const saved=await Service.saveCollection('admin',{...settings,authorized:true});
 await assert.rejects(Service.saveCollection('admin',{...settings,authorized:true}),/changed/);
 assert.deepEqual(await Service.collectionStatus(),{configured:true,revision:saved.revision});
 const checked=await Service.checkExternalOrder({productId:'at-1gb',recipient:'+233261111111',customerId:'buyer'});
 assert.equal(checked.totalMinor,399);
 assert.match(checked.paymentInstructions!,/Recipient: 0261111111\nAmount: GH₵3.99/);
 assert.match(checked.paymentInstructions!,/Number: 0201112222\nAccount Name: Synthetic Collection/);
 assert.match(checked.paymentInstructions!,/Never share your Mobile Money PIN or OTP/);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 assert.equal((await FinanceStore.adminOperations()).length,0);
 assert.deepEqual(JSON.parse((await AdminAuditStore.findRecent())[0].metadata_safe_json!),{revision:saved.revision});
 const res=await fetch(base+'/api/admin/operations/assisted/collection',{headers:{Authorization:'Bearer buyer-token'}});
 assert.equal(res.status,403);
});

test('registered external receipt consumes one existing Welcome entitlement; replay cannot create another charge',async()=>{
 const external={source:'admin_external',externalReference:'welcome-external-receipt',externalReceivedMinor:399,customerId:'buyer'};
 const discounted=await Service.quote('admin',input(external));
 const other=await Service.quote('admin',input({...external,externalReference:'welcome-second-receipt',recipient:'0261115555'}));
 assert.equal(discounted.discountMinor,100);
 const confirmation=confirm(discounted.id);
 const first=await Service.confirm('admin',confirmation);
 assert.equal((await Service.confirm('admin',confirmation)).order.id,first.order.id);
 assert.equal(first.order.amount_ghc,3.99);
 assert.equal(first.order.commercial_pricing?.discountMinor,100);
 assert.equal(first.order.payment_status,'recorded');
 assert.equal(first.order.paid_at,null);
 await assert.rejects(Service.confirm('admin',confirm(other.id)),/Welcome eligibility/);
 assert.equal(posts,1);
 const ops=await FinanceStore.adminOperations();
 assert.deepEqual(ops.map(({kind,state,amount_minor})=>({kind,state,amount_minor})),[{kind:'welcome',state:'redeemed',amount_minor:100}]);
});

test('a failed assisted authorization leaves the checked Welcome Offer available',async()=>{
 const external={source:'admin_external',externalReference:'welcome-rollback',externalReceivedMinor:399,customerId:'buyer'};
 const quote=await Service.quote('admin',input(external));
 const audit=AdminAuditStore.record;
 AdminAuditStore.record=async()=>{throw Error('Test rollback');};
 try{await assert.rejects(Service.confirm('admin',confirm(quote.id)),/Test rollback/);}
 finally{AdminAuditStore.record=audit;}
 assert.equal((await FinanceStore.adminOperations()).length,0);
 assert.equal(OrdersStore.adminDevOrders().length,0);
 assert.equal((await Service.checkExternalOrder({productId:'at-1gb',recipient:'0261111111',customerId:'buyer'})).totalMinor,399);
});

test('a different active bundle on the same network blocks payment instructions and assisted authorization',async()=>{
 const other=await Service.quote('admin',input());
 provider.client.createOrder=async()=>{posts++;return {status:'success',data:{publicId:'active-fixture',status:'processing'}} as any;};
 const r=await Service.confirm('admin',confirm(other.id));
 assert.equal(r.order.status,'processing');
 const existing=(await OrdersStore.findOrder(r.order.id))!;
 OrdersStore.clearDevStore();
 await OrdersStore.createOrder({...existing,product_id:'at-2gb'});
 await assert.rejects(Service.checkExternalOrder({productId:'at-1gb',recipient:'0261111111'}),/matches this recipient/);
 await assert.rejects(Service.quote('admin',input({source:'admin_external',externalReference:'another-receipt',externalReceivedMinor:499})),/matches this recipient/);
 assert.equal(posts,1);
});

test('minimal guest order derives a reason, defaults contact to recipient and never invents a payment',async()=>{
 const q=await Service.quote('admin',{productId:'at-1gb',recipient:'026 111 1111',source:'complimentary'});
 assert.equal(q.customerPhone,q.recipient);
 assert.match(q.reason,/complimentary/i);
 const {order}=await Service.confirm('admin',confirm(q.id));
 assert.equal(order.payment_status,'not_required');
 assert.equal(order.amount,0);
 assert.equal(posts,1);
});

test('one real reference and matching amount suffice for an external order, notes can be short',async()=>{
 const external={source:'admin_external',externalReceivedMinor:499,externalReference:' X '};
 const q=await Service.quote('admin',input({...external,reason:undefined}));
 assert.match(q.reason,/external/i);
 assert.equal(q.externalReference,'X');
 assert.equal((await Service.quote('admin',input({...external,reason:'Y'}))).reason.includes('Y'),true);
 await assert.rejects(Service.quote('admin',input({...external,externalReference:'   '})),/evidence/);
 await assert.rejects(Service.quote('admin',input({...external,externalReceivedMinor:498})),/4.98.*4.99/);
 assert.equal((await Service.confirm('admin',confirm(q.id))).order.payment_status,'recorded');
 assert.equal(posts,1);
});

test('automatic renewal still pins costs and order identity across retries',async()=>{
 const q=await Service.quote('admin',input());
 const stored=AdminAssistedStore.quote;
 AdminAssistedStore.quote=async()=>({...q,expiresAt:'2000-01-01T00:00:00Z'});
 const body={...confirm(q.id),refreshIfUnchanged:true};
 try{
   cost=410;
   await assert.rejects(Service.confirm('admin',body),/3.90.*4.10/);
   assert.equal(posts,0);
   cost=390;
   const order=(await Service.confirm('admin',body)).order;
   assert.equal((await Service.confirm('admin',body)).order.id,order.id);
   assert.equal(posts,1);
 }finally{AdminAssistedStore.quote=stored;}
});

test('disabled SMS does not block HTTP review and idempotent authorization of a guest receipt',async()=>{
 const original=process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED;
 process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED='false';
 const post=async(path:string,body:unknown)=>{
   const response=await fetch(base+'/api/admin/operations/assisted/'+path,{
     method:'POST',headers:{Authorization:'Bearer admin-token','Content-Type':'application/json'},body:JSON.stringify(body),
   });
   assert.equal(response.status,200);
   return response.json();
 };
 try{
   const {quote}=await post('quotes',{productId:'at-1gb',recipient:'233261111111',source:'admin_external',
     externalReference:'ABC/42-9',externalReceivedMinor:499,transactionalSms:true});
   assert.equal(quote.customerPhone,quote.recipient);
   assert.equal(quote.transactionalSms,undefined);
   const body={...confirm(quote.id),refreshIfUnchanged:true};
   const first=await post('orders',body),second=await post('orders',body);
   assert.equal(first.order.id,second.order.id);
   assert.equal(first.order.payment_status,'recorded');
   assert.equal(posts,1);
 }finally{
   if(original===undefined)delete process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED;
   else process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED=original;
 }
});

test('supplier outage, eligibility failure and offer mismatch are actionable without leaking provider errors',async()=>{
 const preflight=FulfilmentService.preflightCheck;
 try{
   FulfilmentService.preflightCheck=async()=>{throw Error('private supplier diagnostic');};
   await assert.rejects(Service.quote('admin',input()),/supplier is unavailable/);
   FulfilmentService.preflightCheck=async()=>({allowed:false,code:'BENEFICIARY_NOT_ELIGIBLE'});
   await assert.rejects(Service.quote('admin',input()),/ineligible/);
   FulfilmentService.preflightCheck=async()=>({allowed:true,supplierCostMinor:390,supplierOfferRef:'revised'});
   await assert.rejects(Service.quote('admin',input()),/offer or cost changed/);
   assert.equal(posts,0);
 }finally{FulfilmentService.preflightCheck=preflight;}
});
