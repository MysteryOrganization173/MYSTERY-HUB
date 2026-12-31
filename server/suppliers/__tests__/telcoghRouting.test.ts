import assert from 'node:assert/strict';
import {test} from 'node:test';
import {TelcoghClient,TelcoghError,matchTelcoghProduct,qualifiedTelcoghMappings,telcoghStatus,type TelcoghMapping,type TelcoghReadObservation} from '../telcogh/client.js';
import {defaultDirectRoutePolicy} from '../../../shared/directRoutePolicy.js';
import {rankDirectOffers,type RouteAssessment} from '../directRouteSelection.js';
import {coversMtnRestoration} from '../../services/mtnRestoration.js';
import {SupplierFundingStore} from '../../db/supplierFundingStore.js';
import {routingOrder} from './fixtures/routingOrder.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {saveDirectRoutePolicy,directRoutePolicy} from '../../services/directRoutePolicy.js';
import {recoveryBlock} from '../../services/adminOrderRecovery.js';
import {validateOrderPayment} from '../../services/paymentValidation.js';
import {isSharedMerchantOrder} from '../../services/paymentScope.js';
import {approvedDirectExpansions, buildDirectSupplierCatalog} from '../../data/directSupplierCatalog.js';
import {resolveSupplierPackage} from '../successBizHub/catalogResolver.js';
const product = {productId:17, network:'mtn' as const, size:'1GB', name:'Fixture MTN',validity:'30 days',costMinor:390};
const mapping: TelcoghMapping = {...product,hubProductId:'mtn-1gb',sbhEligibilityOffer:'fixture',auth:'bearer',statusParameter:'order_reference',submissionSelector:'product_id',
  statuses:{processing:['test-progress'],delivered:['test-complete'],failed:['test-failure']}};
const envelope = {status:'success',count:1,data:[{product_id:17,network:'MTN',name:'Fixture MTN',validity:'30 days',price:'3.90',package_size:'1GB'}]};
const read = (body:unknown,status=200) => new TelcoghClient('synthetic',async()=>Response.json(body,{status}));
const fails = (reason:string) => (e:unknown) => e instanceof TelcoghError && e.reason === reason;
test('documented bearer is confined to the supplier GET without redirection; both documented balance envelopes agree',async()=>{
  const calls:string[]=[];
  const client = new TelcoghClient('fixture',async(input,init)=>{
    calls.push(String(input));assert.equal(init?.method,'GET');assert.equal(init?.redirect,'error');
    assert.deepEqual(init?.headers,{Accept:'application/json',Authorization:'Bearer fixture'});return Response.json({status:'success',data:{currency:'GHS',wallet_balance:21.7}});
  });
  assert.deepEqual(await client.balance(),{currency:'GHS',balancePesewas:2170});assert.deepEqual(calls,['https://telcogh.com/api/v1/balance']);
  assert.equal((await read({status:'success',currency:'GHS',balance:0}).balance()).balancePesewas,0);
  for (const body of [{currency:'USD',balance:5},{currency:'GHS',balance:3.901},{currency:'GHS',balance:5,data:{currency:'GHS',wallet_balance:0}}])
    await assert.rejects(read({status:'success',...body}).balance(),fails('unknown_response'));
  assert.deepEqual(qualifiedTelcoghMappings,[]);
});
test('read-only diagnosis separates a successful envelope from a schema mismatch and never prints private fields',async()=>{
 const observations:TelcoghReadObservation[]=[];
 const diagnostic=new TelcoghClient('fixture-key',async(input,init)=>{
   assert.equal(init?.method,'GET');
   assert.equal(String(input),'https://telcogh.com/api/v1/products');
   return Response.json({status:'success',count:2,data:[{
     product_id:18,package_size:'5',network:'Telecel',name:'Fixture Product',validity:'30 days',
     price:'20.00',available:true,private_value:'fixture-private-response',mobile:'0240000000',
   },{
     product_id:19,package_size:'1GB',network:'AirtelTigo',name:'Fixture Unsupported Network',validity:'30 days',price:'4.00',
   }]});
 },'bearer',event=>observations.push(event));
 await assert.rejects(diagnostic.products(),error=>error instanceof TelcoghError&&error.schemaIssue==='catalogue_size_missing_or_invalid');
 assert.deepEqual(observations,[{endpoint:'products',httpStatus:200,mediaType:'json',authorization:'envelope_accepted',
  rootFields:['status','data','count'],envelope:'array',
  dataFields:['product_id','network','package_size','name','validity','price','available'],rowCount:2,
  networkCounts:{mtn:0,telecel:1,airteltigo:1,other:0},availabilitySignals:{enabled:1,disabled:0,omitted:1},
  declaredCount:2}]);
 assert.doesNotMatch(JSON.stringify(observations),/fixture-key|private_value|fixture-private-response|0240000000/);
 const denied=new TelcoghClient('fixture',async()=>new Response('<html>private session details</html>',{status:401,headers:{'Content-Type':'text/html'}}),
   'x-api-key',event=>observations.push(event));
 await assert.rejects(denied.balance(),fails('permission'));
 assert.deepEqual(observations.at(-1),{endpoint:'balance',httpStatus:401,mediaType:'html',authorization:'denied'});
});
test('product identity, family, validity and cost are exact; ambiguous, missing or disabled rows cannot be mapped',async()=>{
  const products = await read(envelope).products();assert.deepEqual(products,[product]);
  assert.deepEqual(matchTelcoghProduct(products,mapping),product);
  for (const change of [{productId:18},{network:'telecel' as const},{name:'Mashup'},{validity:'7 days'},{size:'5GB'}])
    assert.throws(()=>matchTelcoghProduct(products,{...mapping,...change}),fails('unqualified_product'));
  for(const body of [{...envelope,count:2},{...envelope,count:2,data:[...envelope.data,...envelope.data]},
    {...envelope,data:[{...envelope.data[0],price:'-1'}]}])await assert.rejects(read(body).products(),fails('unknown_response'));
  assert.deepEqual(await read({...envelope,data:[{...envelope.data[0],enabled:false}]}).products(),[]);
});
for (const [status,code,result] of [[429,'','rate_limited'],[503,'','unavailable'],[401,'','permission'],
  [402,'LOW_FLOAT_PAUSED','low_float_paused'],[402,'API_KEY_REVOKED_LOW_BALANCE','low_float_paused'],
  [402,'ZERO_BALANCE_ORDER_STRIKE','account_restricted'],[402,'INSUFFICIENT_FUNDS','insufficient_funds']] as const)
  test('safe read failure '+status+' '+code,async()=>await assert.rejects(read({status:'error',code},status).balance(),fails(result)));
test('a fresh read after a low-float pause can establish new funding without changing the credential',async()=>{
  let calls=0;const c=new TelcoghClient('fixture',async()=>++calls===1?Response.json({code:'LOW_FLOAT_PAUSED'},{status:402}):Response.json({status:'success',currency:'GHS',balance:25}));
  await assert.rejects(c.balance(),fails('low_float_paused'));assert.equal((await c.balance()).balancePesewas,2500);
});
test('status and bounded history bind the exact reference, size, recipient and history economics',async()=>{
  const expected={reference:'fixture-order',recipient:'0240000000',network:'mtn' as const,size:'1GB',costMinor:390};
  const data={order_reference:expected.reference,customer_phone:expected.recipient,package_size:'1GB',order_status:'PAID'};
  assert.equal(await read({status:'success',data}).status(expected),'accepted');
  for(const change of [{order_reference:'other'},{package_size:'10GB'},{customer_phone:'0240000001'}])
    await assert.rejects(read({status:'success',data:{...data,...change}}).status(expected),fails('unknown_response'));
  const h={...data,recipient:data.customer_phone,total_amount:'3.90',network:'MTN'};
  assert.equal(await read({status:'success',count:1,data:[h]}).history(expected),'accepted');
  await assert.rejects(read({status:'success',count:1,data:[{...h,total_amount:'4.00'}]}).history(expected),fails('unknown_response'));
  assert.equal(await read({status:'success',count:0,data:[]}).history(expected),'unknown');
  assert.equal(telcoghStatus('DELIVERED'),'unknown');assert.equal(telcoghStatus('PAID',mapping.statuses),'accepted');
  assert.equal(telcoghStatus('test-complete',mapping.statuses),'unknown');
  assert.equal(telcoghStatus('test-complete',mapping.statuses,'2020-01-01T00:00:00Z'),'delivered');
  assert.equal(telcoghStatus('test-failure',mapping.statuses),'failed');
});
test('POST follows the durable latch, preserves reference and never retries a lost response',async(t)=>{
  const old=process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED='true';
  t.after(()=>{if(old===undefined)delete process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;else process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED=old;});
  const oldKey=process.env.PAYSTACK_SECRET_KEY;
  process.env.PAYSTACK_SECRET_KEY='sk_live_fixture';
  t.after(()=>{if(oldKey===undefined)delete process.env.PAYSTACK_SECRET_KEY;else process.env.PAYSTACK_SECRET_KEY=oldKey;});
  const order=routingOrder({network:'mtn',product_id:'mtn-1gb',bundle_size_snapshot:'1GB',supplier_provider:'telcogh',supplier_offer_ref:'17',supplier_cost_minor:390});
  let attempted=false,posts=0,timeout=false;
  t.mock.method(SupplierFundingStore,'beginAttempt',async()=>{if(attempted)return false;attempted=true;return true;});
  const c=new TelcoghClient('fixture',async(input,init)=>{
    assert.ok(attempted);assert.equal(String(input),'https://telcogh.com/api/v1/data');assert.equal(init?.method,'POST');
    assert.deepEqual(JSON.parse(String(init?.body)),{product_id:17,phone:'0271234567'});posts++;
    if(timeout)throw Error('synthetic timeout');return Response.json({status:'success',order_reference:'fixture-reference',recipient:'0271234567',package:'1GB',network:'MTN',amount:3.9,order_status:'PAID'});
  });
  assert.deepEqual(await c.submit(order,[product],mapping),{reference:'fixture-reference',status:'accepted'});
  await assert.rejects(c.submit(order,[product],mapping),fails('uncertain_submission'));assert.equal(posts,1);
  attempted=false;timeout=true;await assert.rejects(c.submit(order,[product],mapping),fails('uncertain_submission'));
  await assert.rejects(c.submit(order,[product],mapping),fails('uncertain_submission'));assert.equal(posts,2);
});
const policy=defaultDirectRoutePolicy();
policy.costs.paystack={bps:195,fixedMinor:0};
const now=123000,input={policy,network:'mtn' as const,productId:'mtn-1gb',recipient:'fixture',paidMinor:549,promoted:false,payment:'paystack' as const,reserveMinor:0,now};
const candidate=(provider:'telcogh'|'success_biz_hub',costMinor:number):RouteAssessment=>({candidate:{
  provider,productId:input.productId,network:'mtn',recipient:input.recipient,offerRef:'offer',packageId:'fixture-id',costMinor,observedAt:now},availableMinor:2000n,referralMinor:0});
test('pre-commit ranking uses verified costs, confirmed payment-method ceiling, reward exposure, permission and independent funding',()=>{
  const sbh=candidate('success_biz_hub',405), tel=candidate('telcogh',390);
  const pick=(offers:RouteAssessment[],i=input)=>rankDirectOffers(i,offers)[0]?.supplier;
  assert.equal(pick([tel,sbh]),'success_biz_hub');assert.equal(pick([tel,sbh],{...input,promoted:true,paidMinor:399}),'telcogh');
  assert.equal(rankDirectOffers({...input,promoted:true,paidMinor:399},[tel])[0].contributionMinor,1);
  assert.equal(pick([sbh,{...tel,referralMinor:49}],{...input,promoted:true,paidMinor:399}),undefined);
  assert.equal(pick([{...sbh,availableMinor:0n},tel]),'telcogh');assert.equal(pick([sbh]),'success_biz_hub');
  assert.equal(pick([tel]),'telcogh');assert.equal(pick([]),undefined);assert.equal(pick([sbh,sbh]),undefined);
  const p=structuredClone(policy);p.networks.mtn.paused=['telcogh'];assert.equal(pick([tel,sbh],{...input,policy:p,promoted:true}),'success_biz_hub');
  p.costs.paystack=null;assert.equal(pick([tel,sbh],{...input,policy:p}),undefined);
  for (const change of [{observedAt:now-30000},{observedAt:now+1},{productId:'mtn-5gb'},{recipient:'other'},{network:'telecel' as const},{packageId:''}])
    assert.equal(pick([{...tel,candidate:{...tel.candidate,...change}}]),undefined);
});
test('new policy never selects a product or supplier for historical orders; saved preferences require confirmation and version',async()=>{
  const base=await directRoutePolicy();await assert.rejects(saveDirectRoutePolicy('fixture',{policy:base}));
  const next=await saveDirectRoutePolicy('fixture',{policy:base,confirmed:true});assert.notEqual(next.revision,base.revision);
  await assert.rejects(saveDirectRoutePolicy('fixture',{policy:base,confirmed:true}),/changed/);
  for(const network of ['mtn','telecel','airteltigo'])assert.equal(FulfilmentService.resolveRoute({service:'data',network}).providerId,'success_biz_hub');
});
test('restoration checks every enabled product, freshness, ordering, financial recovery, delivery and verification evidence',()=>{
  const evidence={provider:'success_biz_hub' as const,observedAt:now,orderAdmissionConfirmed:true,deliveryResumptionConfirmed:true,
    verificationAvailable:true,financialRecoveryQualified:true,products:[{id:'mtn-1gb',costMinor:390,commerciallySupported:true}],policyRevision:'revision',commercialRevision:'revision'};
  const ok=(e=evidence,ids=['mtn-1gb'],funds=390n)=>coversMtnRestoration(e,ids,funds,now);
  assert.ok(ok());assert.ok(!ok(evidence,['mtn-1gb','mtn-2gb']));assert.ok(!ok(evidence,[],1000n));assert.ok(!ok(evidence,['mtn-1gb'],389n));
  for(const change of [{observedAt:now-30000},{orderAdmissionConfirmed:false},{deliveryResumptionConfirmed:false},{verificationAvailable:false},{financialRecoveryQualified:false}])assert.ok(!ok({...evidence,...change}));
});
test('MTN explicitly disabled and ambiguous catalogue rows cannot qualify a route',()=>{
  const offer={kind:'data',network:'mtn',name:'MTN',slug:'fixture',packages:[{id:'p',sizeLabel:'1GB',priceMinor:390}]};
  for(const o of [{...offer,available:false},{...offer,packages:[{...offer.packages[0],enabled:false}]},{...offer,packages:[...offer.packages,...offer.packages]}])
    assert.equal(resolveSupplierPackage([o],'mtn','1GB').resolved,null);
});

test('supplier catalogue is a union: preserve SBH-only Telecel 100 GB, require exact qualification and approved retail for additions',()=>{
  const extra = ['mtn-7gb','mtn-9gb','mtn-12gb','mtn-50gb','mtn-100gb','telecel-5gb'];
  const approvals = extra.map(id=>({id,approvedRetailMinor:999}));
  const proposals:TelcoghMapping[] = extra.map((id,index)=>({...mapping,hubProductId:id,productId:index+1,
    network:id.startsWith('mtn')?'mtn':'telecel',size:id.split('-')[1].toUpperCase()}));
  const baseline = buildDirectSupplierCatalog(approvedDirectExpansions,proposals);
  assert.ok(extra.every(id=>!baseline.some(entry=>entry.product.id===id)));
  const union = buildDirectSupplierCatalog(approvals,proposals);
  assert.ok(extra.every(id=>union.some(entry=>entry.product.id===id && entry.requiresFunding && entry.telcogh && !entry.sbh)));
  const retained=union.find(entry=>entry.product.id==='telecel-100gb');
  assert.ok(retained?.sbh && !retained.telcogh && !retained.requiresFunding);
  assert.ok(union.filter(entry=>entry.product.network==='airteltigo').every(entry=>entry.sbh && !entry.telcogh));
  assert.ok(!buildDirectSupplierCatalog(approvals,[...proposals,proposals[0]]).some(entry=>entry.product.id===extra[0]));
});

test('withdrawn product rejects new payment initialization and preserves verification of an exact paid attempt',()=>{
  const order=routingOrder({product_id:'telecel-5gb',network:'telecel',bundle_size_snapshot:'5GB',payment_reference:'MH_PAY_TELECEL_1000_100000',
    supplier_provider:'telcogh',supplier_offer_ref:'17',supplier_cost_minor:390});
  assert.equal(isSharedMerchantOrder(order),false);
  order.commercial_context={regularMinor:499,discountMinor:0,paidMinor:499,pricingRevision:'fixture',promotionId:null,promotionRevision:null,
    buyerPhone:null,supplierCostMinor:390,reserveMinor:0,contributionMinor:109,
    routeDecision:{revision:'confirmed',supplier:'telcogh',offer:'17',packageId:'17',costMinor:390,variableMinor:0,referralMinor:0,contributionMinor:109,observedAt:now}};
  assert.equal(isSharedMerchantOrder(order),false);
  const payment={isVerified:true,status:'success' as const,amountPesewas:order.amount,currency:'GHS',reference:order.payment_reference};
  assert.equal(validateOrderPayment(order,payment),null);
  assert.equal(validateOrderPayment(order,{...payment,amountPesewas:order.amount+1}),'payment_amount_mismatch');
  assert.match(recoveryBlock({...order,status:'paid'}) || '', /original TELCOGH route/);
  assert.equal(isSharedMerchantOrder({...order,supplier_provider:'success_biz_hub'}),false);
  assert.equal(isSharedMerchantOrder({...order,bundle_size_snapshot:'50GB'}),false);
});

test('expansion requires a known term and Buy Again honours the currently published list',async t=>{
  const {directCatalogue}=await import('../../data/directSupplierCatalog.js');
  const {resolveReorder}=await import('../../services/reorderService.js');
  const id='telecel-5gb';
  const approvals=[{id,approvedRetailMinor:2299}];
  const offer={...mapping,network:'telecel' as const,hubProductId:id,size:'5GB',validity:null};
  assert.ok(!buildDirectSupplierCatalog(approvals,[offer]).some(e=>e.product.id===id));
  const entry=buildDirectSupplierCatalog(approvals,[{...offer,supplierStatedValidityDays:90}]).find(e=>e.product.id===id)!;
  assert.equal(entry.product.validity,'90 Days');
  directCatalogue.push(entry);
  t.after(()=>{directCatalogue.splice(directCatalogue.indexOf(entry),1);});
  const order=routingOrder({network:'telecel',bundle_size_snapshot:'5GB',product_id:id,status:'delivered'});
  const deps={dataCatalogue:async()=>({products:[entry.product]}),instantCatalogue:async()=>{throw Error();}};
  assert.equal((await resolveReorder(order,deps)).available,true);
  assert.equal((await resolveReorder(order,{...deps,dataCatalogue:async()=>({products:[]})})).available,false);
});
