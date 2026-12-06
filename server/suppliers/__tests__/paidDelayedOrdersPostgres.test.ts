import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import express from 'express';
import pg from 'pg';
import {getPool,initDatabase} from '../../db/connection.js';
import {AuthStore} from '../../db/authStore.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {SupplierFundingStore} from '../../db/supplierFundingStore.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {ServiceControlService} from '../../services/serviceControlService.js';
import {PaystackServerService} from '../../services/paystackService.js';
import {assertSafeTestDatabase} from '../../utils/environment.js';
import {adminPaidDelayedOrdersRouter,paidDelayedOrdersRouter} from '../../routes/paidDelayedOrdersApi.js';
import {enforceOperatingMode} from '../../middleware/operatingMode.js';
import {processPaidDelayedOrders} from '../../services/paidDelayedOrders.js';
import {TelcoghClient,telcoghCompletedStatuses} from '../telcogh/client.js';
import {PAID_WAITING_POLICY} from '../../../shared/paidDelayedOrders.js';
import {routingOrder} from './fixtures/routingOrder.js';
import {toSafePublicOrder} from '../../types/orders.js';
import {recordTelcoghCapacity} from '../../db/telcoghCapacityIncidents.js';
import {collectStaffOperationalAlerts,staffOperationalRead} from '../../services/staffOperationalAlerts.js';

const url=process.env.MYSTERY_PAID_DELAYED_POSTGRES_URL;
test('funded paid delayed lifecycle, Admin claims and DATA_ONLY through native PostgreSQL', {skip:!url}, async t=>{
 assert.equal(process.env.DATABASE_URL,undefined);
 assertSafeTestDatabase({NODE_ENV:'test',DATABASE_URL:url,MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 const db=new pg.Pool({connectionString:url,ssl:false});
 t.after(async()=>{await getPool()?.end();await db.end();});
 assert.equal((await db.query("SELECT to_regclass('public.orders') AS value")).rows[0].value,null);
 Object.assign(process.env,{DATABASE_URL:url,DATABASE_SSL:'false',NODE_ENV:'test',MYSTERY_TEST_DATABASE_OPT_IN:'true',
  PAID_DELAYED_ORDER_INTAKE_ENABLED:'true',PAID_DELAYED_MANUAL_ENABLED:'true',TELCOGH_API_KEY:'synthetic-fixture',
  PLATFORM_OPERATING_MODE:'DATA_ONLY',STAFF_OPERATIONAL_PUSH_ENABLED:'true',
  STAFF_OPERATIONAL_PUSH_START_AT:new Date(Date.now()-60_000).toISOString()});
 await initDatabase();
 for(const file of ['supplierFundingV1','staffOperationalAlertsV1','recipientWatchV1','paidDelayedOrdersV1']){
  await db.query(await readFile(new URL('../../db/'+file+'.sql',import.meta.url),'utf8'));
 }
 await db.query(await readFile(new URL('../../db/paidDelayedOrdersV1.sql',import.meta.url),'utf8'));
 process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED='true';
 for(const [id,role,phone] of [['buyer','customer','0240000001'],['other','customer','0240000002'],['operator','admin','0240000003'],['second','admin','0240000004']] as const){
  await AuthStore.createUser({id,name:id,email:null,phone,passwordHash:'fixture',role});
  await AuthStore.createSession(id,id+'-token');
 }
 await db.query(`INSERT INTO finance_config(id,value) VALUES
 ('assisted-momo-collection','{"revision":"fixture","phone":"+233240000000","accountName":"Synthetic account","authorizedAt":"2026-12-04T00:00:00Z"}'),
 ('direct-pricing','{"reserveConfigured":true,"reserveBps":100,"reserveFixedMinor":20,"version":"price-fixture"}')
 ON CONFLICT(id) DO UPDATE SET value=excluded.value`);
 await db.query(`INSERT INTO mysteryhub_operations.delayed_routes(product_id,provider,mode,offer_ref,supplier_name,supplier_size,eligibility_offer,policy_version,qualification_reference,enabled)
 VALUES ('telecel-10gb','telcogh','manual','9','10GB','10GB','telecel_expiry',$1,'synthetic-contract',true)`,[PAID_WAITING_POLICY]);
 const app=express();
 app.use(express.json(),enforceOperatingMode);
 app.use('/api/paid-delayed-orders',paidDelayedOrdersRouter);
 app.use('/api/admin/paid-delayed-orders',adminPaidDelayedOrdersRouter);
 const server=app.listen(0,'127.0.0.1');
 t.after(()=>{server.closeAllConnections();server.close();});
 await new Promise<void>(resolve=>server.once('listening',resolve));
 const address=server.address() as {port:number};
 const loopback=globalThis.fetch;
 const sbh=FulfilmentService.getProvider();
 let eligible=false,available=true,bankBalance=4300,completion='PAID',posts=0;
 let lostSubmission=false,historyRows:object[]=[],completedAt=new Date().toISOString();
 t.mock.method(ServiceControlService,'purchaseBlock',async()=>null);
 t.mock.method(ServiceControlService,'blockedNetworks',async()=>new Set());
 t.mock.method(sbh,'getRawCatalog',async()=>[{id:'telecel_expiry',slug:'telecel_expiry',kind:'data',network:'telecel',packages:[{id:'fixture-10',sizeLabel:'10GB',priceMinor:'3900'}]}]);
 t.mock.method(sbh,'checkBeneficiaryEligibility',async()=>({eligible,outcome:eligible?'eligible':'ineligible'}));
 t.mock.method(globalThis,'fetch',async(input:string,init?:RequestInit)=>{
  const target=new URL(input);
  assert.equal(target.hostname,'telcogh.com','No external application I/O');
  if(init?.method==='POST'){
   assert.ok(lostSubmission,'Unexpected provider purchase');
   posts++;
   assert.equal(target.pathname,'/api/v1/data');
   assert.deepEqual(JSON.parse(String(init.body)),{network:'TELECEL',recipient:'0240000012',package_size:'10GB'});
   throw new Error('Synthetic connection lost after submission');
  }
  if(target.pathname.endsWith('/balance'))return Response.json({status:'success',currency:'GHS',balance:bankBalance/100});
  if(target.pathname.endsWith('/products'))return Response.json({status:'success',count:1,data:[
    {product_id:9,network:'Telecel',name:'10GB',package_size:'10GB',price:'39.00',validity:'',available}]});
  if(target.pathname.endsWith('/status')){
   const reference=target.searchParams.get('order_reference');
   return Response.json({status:'success',data:{order_reference:reference,
    customer_phone:reference==='portal-order-9'?'0240000011':'0240000012',network:'Telecel',package_size:'10GB',order_status:completion,completed_at:completedAt}});
  }
  return Response.json({status:'success',count:historyRows.length,data:historyRows});
 });
 await SupplierFundingStore.observe('telcogh',async()=>({currency:'GHS',balancePesewas:bankBalance}));
 await db.query("UPDATE mysteryhub_operations.supplier_funding_wallets SET opening_exposure_minor=0,qualification_reference='synthetic' WHERE provider='telcogh'");
 async function call(path:string,actor?:string,body?:object){
  const response=await loopback('http://127.0.0.1:'+address.port+'/api/'+path,{method:body?'POST':'GET',
    headers:{...(actor?{Authorization:'Bearer '+actor+'-token'}:{}),...(body?{'Content-Type':'application/json'}:{})},
    ...(body?{body:JSON.stringify(body)}:{})});
  return {status:response.status,json:await response.json()};
 }
 const route='paid-delayed-orders';
 const admin='admin/'+route;
 const number='0240000011';
 const seed={productId:'telecel-10gb',recipient:number};
 const make=async(recipient:number|string=number,owner='buyer')=>{
  const result=await call(route+'/quote',owner,{...seed,recipient});
  assert.equal(result.status,200,JSON.stringify(result.json));
  return {...seed,recipient,requestId:randomUUID(),consent:true,policy:result.json.policy,reviewHours:result.json.reviewHours,amountMinor:result.json.amountMinor,
    revision:result.json.revision,promotionRevision:result.json.promotionRevision};
 };
 assert.equal((await call(admin,'buyer')).status,403);
 assert.equal((await call(route+'/quote',undefined,seed)).status,401);
 assert.equal((await call('unrelated-suspended-action','buyer',{})).status,503);

 const payload=await make();
 assert.equal((await call(route,'buyer',{...payload,consent:false})).status,400);
 available=false;
 assert.equal((await call(route,'buyer',payload)).status,503);
 available=true;
 const replies=await Promise.all([call(route,'buyer',payload),call(route,'buyer',{...payload,requestId:randomUUID()})]);
 const issued=replies.find(result=>result.status===200);
 assert.ok(issued,JSON.stringify(replies));
 const {reference,amountMinor}=issued.json;
 assert.equal(issued.json.status,'awaiting_collection');
 assert.equal(issued.json.collection.accountName,'Synthetic account');
 assert.equal((await call(route+'/'+reference,'other')).status,404);
 assert.equal((await call(route,'buyer',payload)).status,replies[0].status===200?200:409);
 const saved=(await OrdersStore.findOrder(reference))!;
 assert.equal(saved.commercial_context?.discountMinor,100);
 assert.equal(saved.payment_status,'pending');
 assert.equal(toSafePublicOrder(saved).payment_basis,undefined);
 assert.equal((await SupplierFundingStore.snapshot()).wallets.find(w=>w.provider==='telcogh')?.availableMinor,'400');

 assert.equal((await call(admin+'/'+reference,'operator',{action:'record_collection',confirmed:true,receipt:'fixture-receipt',amountMinor:amountMinor-1})).status,409);
 assert.equal((await call(admin+'/'+reference,'operator',{action:'record_collection',confirmed:true,receipt:'fixture-receipt',amountMinor})).status,200);
 let current=(await OrdersStore.findOrder(reference))!;
 assert.equal(current.payment_status,'recorded');assert.equal(current.paid_at,null);assert.equal(current.amount,amountMinor);
 assert.equal(await collectStaffOperationalAlerts(),2);
 assert.equal(await collectStaffOperationalAlerts(),0);
 assert.equal(toSafePublicOrder(current).delayed_status?.status,'waiting_eligibility');

 eligible=true;
 const check=await call(admin+'/'+reference,'operator',{action:'recheck'});
 assert.equal(check.status,200,JSON.stringify(check.json));assert.equal(check.json.status,'ready_manual');
 const claims=await Promise.all(['operator','second'].map(actor=>call(admin+'/'+reference,actor,{action:'claim'})));
 assert.deepEqual(claims.map(r=>r.status).sort(),[200,409]);
 const winner=claims[0].status===200?'operator':'second';
 const different=winner==='operator'?'second':'operator';
 assert.equal((await call(admin+'/'+reference,different,{action:'start',confirmed:true})).status,409);
 await db.query("UPDATE mysteryhub_operations.delayed_orders SET claim_until=now()-interval '1 second',eligibility_at=now()-interval '5 hours' WHERE order_id=$1",[current.id]);
 assert.equal((await call(admin+'/'+reference,different,{action:'claim'})).status,409);
 assert.equal((await call(admin+'/'+reference,different,{action:'recheck'})).status,200);
 assert.equal((await call(admin+'/'+reference,different,{action:'claim'})).status,200);
 const older=routingOrder({network:'telecel',product_id:seed.productId,bundle_size_snapshot:'10GB',recipient_phone:current.recipient_phone,
  status:'cancelled',payment_status:'cancelled',paid_at:null,supplier_provider:'success_biz_hub',supplier_cost_minor:3900,
  supplier_offer_ref:'telecel_expiry',failure_reason:'customer_closed_checkout',
  payment_reference:'MH_PAY_TELECEL_10001_100000',created_at:new Date(Date.now()-86400_000).toISOString()});
 await db.query(`INSERT INTO orders(id,service_type,public_reference,customer_email,customer_phone,recipient_phone,network,product_id,product_name_snapshot,bundle_size_snapshot,
  amount,currency,status,payment_provider,payment_reference,payment_status,supplier_provider,failure_reason,created_at,updated_at)
  VALUES($1,'data',$2,'',$3,$3,'telecel',$4,'fixture','10GB',4900,'GHS','cancelled','paystack',$5,'cancelled','success_biz_hub','customer_closed_checkout',$6,$6)`,
  [older.id,older.public_reference,older.recipient_phone,older.product_id,older.payment_reference,older.created_at]);
 let late=true;
 t.mock.method(PaystackServerService,'verifyTransaction',async(reference:string)=>({reference,status:late?'success':'abandoned',isVerified:late,
  amountPesewas:4900,currency:'GHS',transactionId:9,providerDomain:'live',providerPaidAt:null}));
 assert.equal((await call(admin+'/'+reference,different,{action:'start',confirmed:true})).status,409);
 late=false;
 const start=await call(admin+'/'+reference,different,{action:'start',confirmed:true});
 assert.equal(start.status,200,JSON.stringify(start.json));
 assert.equal(start.json.status,'supplier_uncertain');assert.ok(start.json.funding.attempted_at);
 assert.equal((await call(admin+'/'+reference,winner,{action:'claim'})).status,409);
 assert.equal((await call(admin+'/'+reference,different,{action:'release'})).status,409);
 assert.equal((await call(admin+'/'+reference,different,{action:'start',confirmed:true})).status,409);
 assert.equal((await call(admin+'/'+reference,different,{action:'record',confirmed:true,supplierReference:'portal-order-9',actualCostMinor:3901,outcome:'accepted'})).json.status,'supplier_uncertain');
 assert.equal((await call(admin+'/'+reference,different,{action:'record',confirmed:true,supplierReference:'portal-order-9',actualCostMinor:3900,outcome:'accepted'})).json.status,'operator_recorded_submission');
 const manualHistory=(created_at:string)=>[{order_reference:'portal-order-9',network:'Telecel',package_size:'10GB',
  recipient:'0240000011',total_amount:'39.00',order_status:completion,created_at,completed_at:completedAt}];
 historyRows=manualHistory(new Date().toISOString());
 assert.equal((await call(admin+'/'+reference,different,{action:'reconcile'})).json.status,'supplier_processing');
 assert.equal((await call(admin+'/'+reference,different,{action:'attest_delivery',confirmed:true,evidence:'fixture-dlv-9'})).json.status,'operator_attested_delivery');
 const attested=(await OrdersStore.findOrder(reference))!;
 assert.equal(attested.delivered_at,null);
 await assert.rejects(FulfilmentService.refreshOrderStatusIfDue(attested,true),/paid delayed orders queue/);
 completion=' Completed ';completedAt=new Date().toISOString();
 historyRows=manualHistory(new Date(Date.now()-86400000).toISOString());
 assert.equal((await call(admin+'/'+reference,different,{action:'reconcile'})).json.status,'operator_attested_delivery','An old purchase with a new completion cannot deliver the new order');
 completedAt=new Date(Date.now()-86400000).toISOString();
 historyRows=manualHistory(new Date().toISOString());
 assert.equal((await call(admin+'/'+reference,different,{action:'reconcile'})).json.status,'operator_attested_delivery');
 completedAt=new Date().toISOString();
 historyRows=manualHistory(new Date().toISOString());
 assert.equal((await call(admin+'/'+reference,different,{action:'reconcile'})).json.status,'delivered');
 current=(await OrdersStore.findOrder(reference))!;
 assert.equal(current.payment_status,'recorded');assert.equal(current.supplier_provider,'telcogh');
 assert.equal((await SupplierFundingStore.snapshot()).wallets.find(w=>w.provider==='telcogh')?.availableMinor,'400');
 assert.equal(posts,0);

 // Synthetic release-reviewed mapping exercises the actual automatic TELCOGH code without enabling a live mapping.
 process.env.PAID_DELAYED_AUTO_ENABLED='true';
 await db.query("UPDATE mysteryhub_operations.delayed_routes SET mode='automatic' WHERE product_id=$1",[seed.productId]);
 t.mock.method(TelcoghClient,'qualifications',()=>[{productId:9,network:'telecel',size:'10GB',name:'10GB',validity:null,
  supplierStatedValidityDays:90,hubProductId:seed.productId,sbhEligibilityOffer:'telecel_expiry',auth:'bearer',
  statusParameter:'order_reference',submissionSelector:'network_size',statuses:telcoghCompletedStatuses}]);
 bankBalance=15000;eligible=false;
 const automatic=await make('0240000012','other');
 const next=await call(route,'other',automatic);
 assert.equal(next.status,200,JSON.stringify(next.json));
 const autoPath=admin+'/'+next.json.reference;
 assert.equal((await call(autoPath,'operator',{action:'record_collection',confirmed:true,receipt:'fixture-receipt',amountMinor:next.json.amountMinor})).status,409);
 assert.equal((await call(autoPath,'operator',{action:'record_collection',confirmed:true,receipt:'fixture-receipt-automatic',amountMinor:next.json.amountMinor})).status,200);
 const autoOrder=(await OrdersStore.findOrder(next.json.reference))!;
 await db.query("UPDATE mysteryhub_operations.delayed_orders SET review_at=now()-interval '1 second' WHERE order_id=$1",[autoOrder.id]);
 eligible=true;lostSubmission=true;
 assert.equal((await call(autoPath,'operator',{action:'recheck'})).status,409);
 assert.equal(posts,0);
 const automaticStart=await call(autoPath,'operator',{action:'recheck',confirmed:true});
 assert.equal(automaticStart.status,200,JSON.stringify(automaticStart.json));
 assert.equal(automaticStart.json.status,'supplier_uncertain');
 assert.equal(posts,1);
 assert.equal((await call(autoPath,'second',{action:'recheck',confirmed:true})).status,409);
 assert.equal((await call(autoPath,'second',{action:'refund_review',confirmed:true,evidence:'fixture-refund-check'})).status,409);
 assert.equal((await call(autoPath,'second',{action:'recover_reference',confirmed:true,supplierReference:'original-verified-order'})).status,409);
 assert.equal(posts,1);
 historyRows=[{order_reference:'original-verified-order',network:'Telecel',package_size:'10GB',recipient:'0240000012',
  total_amount:'39.00',order_status:'PAID',created_at:new Date().toISOString()}];
 assert.equal((await call(autoPath,'second',{action:'recover_reference',confirmed:true,supplierReference:'original-verified-order'})).json.status,'supplier_processing');
 assert.equal(posts,1);
 process.env.PAID_DELAYED_CHECKS_ENABLED='true';
 process.env.SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED='true';
 completion='Completed';completedAt=new Date().toISOString();
 historyRows=historyRows.map(entry=>({...entry,order_status:completion,completed_at:completedAt}));
 await db.query("UPDATE mysteryhub_operations.delayed_orders SET next_check_at=now() WHERE order_id=$1",[autoOrder.id]);
 await processPaidDelayedOrders();
 assert.equal((await OrdersStore.findOrder(autoOrder.id))?.status,'delivered');
 assert.equal(posts,1);
 const paused=new Date(Date.now()-500);
 await recordTelcoghCapacity(true,paused);
 await recordTelcoghCapacity(true,paused);
 await collectStaffOperationalAlerts();
 let alerts=(await staffOperationalRead('operator','operator-token')).alerts;
 assert.equal(alerts.filter(event=>event.label==='telcogh_paused').length,1);
 await recordTelcoghCapacity(false,new Date());
 await collectStaffOperationalAlerts();
 alerts=(await staffOperationalRead('operator','operator-token')).alerts;
 assert.equal(alerts.find(event=>event.label==='telcogh_paused')?.resolved,true);
 assert.equal(alerts.filter(event=>event.label==='telcogh_recovered').length,1);
 assert.equal((await db.query("SELECT count(*)::int AS total FROM finance_ledger")).rows[0].total,0);
});
