// Explicit opt-in disposable local database only. No external request can leave the fixture.
import assert from 'node:assert/strict';
import {handlePaystackWebhook} from '../../routes/api.js';
import {createHmac,randomUUID} from 'node:crypto';
import {test} from 'node:test';
import {expandSmsEvents} from '../../sms/worker.js';
import {getPool,initDatabase} from '../../db/connection.js';
import {AuthStore} from '../../db/authStore.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {mashupRegistry,type MashupMapping} from '../../data/mashup.js';
import {initializeMashup} from '../../services/mashupCheckout.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {validateOrderPayment} from '../../services/paymentValidation.js';
import {toSafePublicOrder} from '../../types/orders.js';
import {defaultDirectRoutePolicy} from '../../../shared/directRoutePolicy.js';
import {deriveContacts} from '../../services/contactHubPolicy.js';
import {transactionalMessage} from '../../sms/transactional.js';
import {smsEstimate} from '../../../src/utils/manualSms.js';
import {readFileSync} from 'node:fs';

const enabled=process.env.MYSTERY_TEST_DATABASE_OPT_IN==='true'&&
  /^postgres(?:ql)?:\/\/(?:[^@/]*@)?127\.0\.0\.1:\d+\/mashup_test$/.test(process.env.DATABASE_URL||'');
test('isolated PostgreSQL | member, guest, funding, payment replay, uncertainty, tracking, SMS and contacts',{skip:!enabled},async t=>{
  const db=getPool()!;
  t.after(async()=>{await db.end();});
  assert.equal((await db.query("SELECT to_regclass('public.orders') AS t")).rows[0].t,null);
  await initDatabase();
  for(const file of ['smsCommunicationsV1.sql','smsPermissionsV2.sql'])
    await db.query(readFileSync(new URL('../../db/'+file,import.meta.url),'utf8'));
  Object.assign(process.env,{ARKESEL_API_KEY:'synthetic-only',ARKESEL_SENDER_ID:'MYSTERY HUB',
    ARKESEL_SMS_ENABLED:'true',ARKESEL_AUTO_SMS_ENABLED:'true',ARKESEL_WORKER_ENABLED:'true',
    ARKESEL_SANDBOX_MODE:'true',ARKESEL_TEST_ONLY:'false'});
  await db.query("UPDATE mysteryhub_sms.settings SET paused=false,auto_enabled=true,auto_types=ARRAY['order_delivered'],recipient_updates=false,cutoff=clock_timestamp()-interval '1 second'");
  const testId=randomUUID();
  const m:MashupMapping={id:'mashup-01',apiId:90876,network:'MOCK',name:'Fixture calls',size:'512MB',
    minutes:198,mb:512,sms:45,validity:null,auth:'bearer',statusParameter:'order_reference',
    evidence:'isolated',eligibility:'confirmed-mtn',statuses:{processing:['pending'],delivered:['completed'],failed:['failed']}};
  t.mock.method(mashupRegistry,'approved',()=>[m]);
  let attempts=0,initializations=0,balance='100.00',status='pending',uncertain=false;
  const reply=(data:unknown)=>Response.json({status:'success',data});
  t.mock.method(globalThis,'fetch',async(url:string,init:RequestInit)=>{
    const body=init.body?JSON.parse(String(init.body)):null;
    if(url==='https://api.paystack.co/transaction/initialize'){
      initializations++;assert.equal(body.amount,1499);assert.equal(body.metadata.product_id,m.id);
      return Response.json({status:true,data:{access_code:'isolated',authorization_url:'https://fixture.invalid/',reference:body.reference}});
    }
    assert.ok(url.startsWith('https://telcogh.com/api/v1/'));
    if(url.endsWith('/balance'))return reply({wallet_balance:balance,currency:'GHS'});
    if(url.endsWith('/products'))return Response.json({status:'success',count:1,data:[
      {product_id:m.apiId,network:m.network,package_size:m.size,name:m.name,validity:'',price:'12.00'}]});
    if(url.endsWith('/data')){
      attempts++;assert.deepEqual(body,{product_id:m.apiId,phone:uncertain?'0240000002':'0240000001',quantity:1});
      if(uncertain)throw Error('no receipt');
      return Response.json({status:'success',network:m.network,package:m.size,amount:'12.00',
        order_reference:testId,recipient:body.phone,order_status:'PAID'});
    }
    if(url.endsWith('/status?order_reference='+testId))return reply({order_reference:testId,package_name:m.name,
      package_size:m.size,customer_phone:'0240000001',order_status:status,created_at:new Date().toISOString(),completed_at:new Date().toISOString()});
    throw Error('Unexpected transport');
  });
  Object.assign(process.env,{MASHUP_RELEASE:'public',MASHUP_PURCHASES:'true',MASHUP_TELCOGH_DISPATCH:'true',
    PAYSTACK_NEW_CHECKOUT_ENABLED:'true',PAYSTACK_SECRET_KEY:'sk_live_'+'fixture',TELCOGH_API_KEY:'fixture',
    SUPPLIER_FUNDING_ADMISSION_ENABLED:'true'});
  await db.query(readFileSync('server/db/supplierFundingV1.sql','utf8'));
  await db.query("INSERT INTO mysteryhub_operations.supplier_funding_wallets(provider,currency,reserve_minor,opening_exposure_minor,qualification_reference) VALUES('telcogh','GHS',0,0,'fixture') ON CONFLICT DO NOTHING");
  const policy=defaultDirectRoutePolicy();policy.costs.paystack={bps:195,fixedMinor:0};
  const config=(key:string,value:unknown)=>db.query('INSERT INTO finance_config(id,value) VALUES($1,$2) ON CONFLICT(id) DO UPDATE SET value=excluded.value',[key,JSON.stringify(value)]);
  await config('direct-supplier-routing-v1',policy);
  await config('direct-pricing',{reserveConfigured:true,reserveBps:195,reserveFixedMinor:0});
  const buyer=await AuthStore.createUser({id:testId,role:'customer',passwordHash:'fixture',name:'Fixture',email:testId+'@example.test',phone:null});
  const make=(recipientPhone:string)=>({productId:m.id,network:'mtn',serviceType:'data',recipientPhone,
    mashupConfirmed:true,mashupTotalMinor:1499,amount:14.99,customerEmail:'guest@example.test',supplierFundingRequestId:randomUUID()});
  const start=async(body:any,user?:any)=>{
    let data:any;
    const res:any={json:(v:unknown)=>{data=v;},status:()=>res};
    await initializeMashup({body,user} as any,res);return data;
  };
  const guest=make('0240000001');
  await assert.rejects(start({...guest,amount:1}));
  await assert.rejects(start({...guest,mashupTotalMinor:999}));
  assert.ok((await start({...guest,mashupConfirmed:false})).error);
  await config('service-controls',{version:'1',controls:[{scope:'mashup:mtn',state:'suspended'}]});
  await assert.rejects(start(guest));
  await config('service-controls',{version:'2',controls:[{scope:'data:mtn',state:'suspended'}]});
  assert.ok((await start({...guest,recipientPhone:'111'})).error);
  balance='1.00';await assert.rejects(start(guest));balance='100.00';
  const a=await start(guest);assert.equal(a.amountPesewas,1499);
  await assert.rejects(start(guest));assert.equal(initializations,1);
  const o=(await OrdersStore.findOrder(a.reference))!;
  assert.equal(o.recipient_phone,'+233240000001');assert.equal(o.user_id,null);
  assert.equal(o.commercial_context?.mashup?.apiId,m.apiId);
  assert.equal(o.commercial_context?.contributionMinor,269);
  const verified={reference:a.reference,currency:'GHS',amountPesewas:1499,isVerified:true,status:'success' as const,
    metadata:{service_type:'data',product_id:m.id,public_reference:o.public_reference}};
  assert.equal(validateOrderPayment(o,verified),null);
  for(const overrides of [{status:'failed'},{amountPesewas:1},{currency:'USD'},{metadata:{}},{reference:'bad'},{isTestMode:true}])
    assert.ok(validateOrderPayment(o,{...verified,...overrides} as any));
  const pay=(ref:string)=>FulfilmentService.processPaidOrder(ref,new Date().toISOString());
  const webhook=async(valid=true,amount=1499)=>{
    const body={event:'charge.success',data:{...verified,amount,paid_at:new Date().toISOString(),domain:'live'}};
    const sig=createHmac('sha512',process.env.PAYSTACK_SECRET_KEY!).update(JSON.stringify(body)).digest('hex');
    let code=0;
    const res:any={status:(v:number)=>{code=v;return res;},json:()=>{}};
    await handlePaystackWebhook({body,headers:{'x-paystack-signature':valid?sig:'0'.repeat(128)}} as any,res);
    return code;
  };
  assert.equal(await webhook(false),401);
  await webhook(true,1);
  assert.equal(attempts,0);
  assert.equal((await OrdersStore.findOrder(a.reference))!.status,'pending_payment');
  assert.deepEqual(await Promise.all([webhook(),webhook()]),[200,200]);
  await pay(a.reference);
  assert.equal(attempts,1);
  const submitted=(await OrdersStore.findOrder(a.orderRef))!;
  assert.equal(submitted.status,'submitted');
  assert.equal((await FulfilmentService.refreshOrderStatusIfDue(submitted,true)).status,'processing');
  await config('service-controls',{version:'3',controls:[{scope:'mashup:mtn',state:'suspended'}]});
  status='unknown';
  assert.equal((await FulfilmentService.refreshOrderStatusIfDue(submitted,true)).status,'processing');
  status='completed';
  const delivered=await FulfilmentService.refreshOrderStatusIfDue(submitted,true);
  assert.equal(delivered.status,'delivered');
  const view=toSafePublicOrder(delivered);
  assert.match(view.product_name_snapshot,/MTN Mashup · 198 mins · 512 MB · 45 SMS/);
  assert.doesNotMatch(JSON.stringify(view),/telcogh|costMinor|apiId|portalId/i);
  const sms=await transactionalMessage({query:async()=>({rows:[]})} as any,delivered,'order_delivered',true);
  assert.match(sms,/198 mins, 512MB, 45 SMS/);assert.equal(smsEstimate(sms).segments,1);
  await Promise.all([expandSmsEvents(),expandSmsEvents()]);
  await expandSmsEvents();
  const messages=await db.query('SELECT body,recipient FROM mysteryhub_sms.messages WHERE order_id=$1',[o.id]);
  assert.equal(messages.rowCount,1);
  assert.equal(messages.rows[0].recipient,o.recipient_phone);
  assert.match(messages.rows[0].body,/MTN Mashup.*198 mins, 512MB, 45 SMS/);
  await config('service-controls',{version:'4',controls:[]});
  const member=make('+233240000002');
  const b=await start(member,buyer);assert.equal(b.amountPesewas,1499);
  const memberOrder=(await OrdersStore.findOrder(b.orderRef))!;
  assert.equal(memberOrder.user_id,buyer.id);
  uncertain=true;await pay(b.reference);await pay(b.reference);
  assert.equal(attempts,2);
  const held=(await OrdersStore.findOrder(b.reference))!;
  assert.equal(held.payment_status,'success');assert.equal(held.manual_review,true);
  assert.equal(held.failure_reason,'supplier_submission_uncertain');
  const rows=deriveContacts([buyer],[delivered,{...delivered,id:'other',recipient_phone:'0240000001',
    product_id:'mtn-1gb',bundle_size_snapshot:'1GB',commercial_context:null,user_id:buyer.id}],[],new Date());
  assert.equal(rows.filter(x=>x.source==='recipient').length,1);
  assert.equal(rows.find(x=>x.source==='recipient')?.purchases,2);
  assert.equal(rows.find(x=>x.source==='registered')?.purchases,1);
  assert.equal(rows.find(x=>x.source==='guest')?.purchases,1);
  assert.equal(rows.find(x=>x.source==='payer'),undefined);
});
