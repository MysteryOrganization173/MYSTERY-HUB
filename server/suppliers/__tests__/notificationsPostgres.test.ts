import {recipientWatchRouter,adminRecipientWatchRouter} from '../../routes/recipientWatchApi.js';
import {processRecipientWatches} from '../../services/recipientWatch.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,createECDH} from 'node:crypto';
import fs from 'node:fs';
import pg from 'pg';
import express from 'express';
import webPush from 'web-push';
import {NOTIFICATION_SCHEMA} from '../../db/notificationSchema.js';
import {getPool,initDatabase} from '../../db/connection.js';
import {NotificationService as service,NOTIFICATIONS as n} from '../../services/notificationService.js';
import {processNotificationBatch,startNotificationWorker,notificationWorkerHealth} from '../../services/notificationWorker.js';
import {acknowledgeStaffOperationalAlert,collectAssistanceStaffAlerts,collectStaffOperationalAlerts,setStaffOperationalDevice,staffOperationalRead,testStaffOperationalAlert} from '../../services/staffOperationalAlerts.js';
import {apiRouter} from '../../routes/api.js';
import {adminRouter} from '../../routes/adminApi.js';
import {hashSessionToken} from '../../utils/crypto.js';
import {enforceOperatingMode} from '../../middleware/operatingMode.js';
import {notificationRouter,adminNotificationRouter} from '../../routes/notificationApi.js';
import {httpAdminNotificationsClient as adminHttp} from '../../../src/services/adminNotifications.js';
import {httpCustomerNotificationsClient as customerHttp,readNotificationInbox} from '../../../src/services/customerNotifications.js';
import {httpAiDraftingClient} from '../../../src/services/adminAiDrafting.js';
import {OrderManagement} from '../../services/orderManagement.js';

test('PostgreSQL transactional notification lifecycle and operational security',{skip:process.env.MYSTERY_NOTIFICATION_PG_TEST!=='true'},async t=>{
 assert.equal(process.env.DATABASE_URL,undefined);assert.equal(process.env.NODE_ENV,'test');
 const original={...process.env};const keys=webPush.generateVAPIDKeys();Object.assign(process.env,{WEB_PUSH_ENABLED:'true',WEB_PUSH_VAPID_PUBLIC_KEY:keys.publicKey,WEB_PUSH_VAPID_PRIVATE_KEY:keys.privateKey,WEB_PUSH_VAPID_SUBJECT:'mailto:synthetic@example.test',WEB_PUSH_STORAGE_KEY:randomBytes(32).toString('base64')});
 const controlUrl=new URL(process.env.MYSTERY_NOTIFICATION_PG_TEST_URL??'postgresql://backend_gate@127.0.0.1:55491/postgres');
 assert.equal(controlUrl.protocol,'postgresql:');assert.equal(controlUrl.hostname,'127.0.0.1');
 assert.equal(controlUrl.pathname,'/postgres');assert.equal(controlUrl.search,'');
 const control=new pg.Client({connectionString:controlUrl.toString(),ssl:false});await control.connect();const name='notifications_'+randomUUID().replaceAll('-','')+'_test';let pool:pg.Pool|null=null;
 const tokens={buyer1:'synthetic-session-one',buyer2:'synthetic-session-two',admin:'synthetic-admin-session'};
 const ec=createECDH('prime256v1');const subscription={endpoint:'https://fcm.googleapis.com/fcm/send/SYNTHETIC-ONE',keys:{p256dh:ec.generateKeys().toString('base64url'),auth:randomBytes(16).toString('base64url')}};
 const sender=async(_s:any,_p:string)=>{};
 try{await control.query(`CREATE DATABASE ${name}`);const fixtureUrl=new URL(controlUrl);fixtureUrl.pathname='/'+name;process.env.DATABASE_URL=fixtureUrl.toString();process.env.DATABASE_SSL='false';process.env.MYSTERY_TEST_DATABASE_OPT_IN='true';pool=getPool()!;
 const schema=fs.readFileSync('server/db/schema.sql','utf8');assert.ok(schema.replace(/\r\n/g,'\n').includes(NOTIFICATION_SCHEMA.trim().replace(/\r\n/g,'\n')));await pool.query(schema.slice(0,schema.indexOf('CREATE SCHEMA IF NOT EXISTS mysteryhub_notifications;')));
 for(const id of ['buyer1','buyer2','admin']){await pool.query('INSERT INTO users(id,name,password_hash,role) VALUES($1,$2,\'fixture\',$3)',[id,'Synthetic '+id,id==='admin'?'admin':'customer']);await pool.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES($1,$2,$3,NOW()+interval '1 day')",['session-'+id,id,hashSessionToken(tokens[id as keyof typeof tokens])]);}
 const make=async(id:string,status='pending_payment',paid=false,user='buyer1',client:pg.Pool|pg.PoolClient=pool!)=>{await client.query("INSERT INTO orders(id,user_id,public_reference,customer_email,customer_phone,recipient_phone,network,product_id,product_name_snapshot,bundle_size_snapshot,amount,currency,status,payment_reference,payment_status,paid_at) VALUES($1,$2,$1,'fixture@example.test','0241111111','0241111111','telecel','fixture','Synthetic bundle','1GB',500,'GHS',$3,$4,$5,$6)",[id,user,status,'pay-'+id,paid?'success':'pending',paid?new Date().toISOString():null]);};
 await make('historical','paid',true);await pool.query(NOTIFICATION_SCHEMA);await pool.query(NOTIFICATION_SCHEMA);
 await t.test('fresh/repeated startup preserves historical orders and generates no backfill',async()=>{await initDatabase();await initDatabase();assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events`)).rows[0].count,'0');assert.equal((await pool!.query("SELECT status FROM orders WHERE id='historical'")).rows[0].status,'paid');});
 let deviceId='';
 assert.equal((await service.settings()).paused,true);
 await t.test('paused worker health observes actual ticks without expanding events or attempting delivery',async()=>{
  const before=(await pool!.query(`SELECT (SELECT COUNT(*) FROM ${n}.events) AS events,(SELECT COUNT(*) FROM ${n}.attempts) AS attempts`)).rows[0];
  const stop=startNotificationWorker();try{for(let i=0;i<100&&!notificationWorkerHealth().lastCompletedAt;i++)await new Promise(r=>setTimeout(r,5));
   assert.equal(notificationWorkerHealth().running,true);assert.equal(notificationWorkerHealth().lastResult,'paused_or_disabled');assert.ok(notificationWorkerHealth().lastCompletedAt);
   const health=await service.health();assert.equal(health.paused,true);assert.equal(health.deliveryAttempts,0);assert.equal(health.providerAccepted,0);assert.equal(health.savedEvents,Number(before.events));
   assert.deepEqual((await pool!.query(`SELECT (SELECT COUNT(*) FROM ${n}.events) AS events,(SELECT COUNT(*) FROM ${n}.attempts) AS attempts`)).rows[0],before);
  }finally{stop();}assert.equal(notificationWorkerHealth().running,false);
 });
 // 3.4-D: resuming needs a phone that opened an operator test; refused before, allowed after (synthetic fixture).
 await assert.rejects(()=>service.setSettings('admin',{paused:false,confirmed:true,reason:'Resume before any phone was verified'}),/verify a phone/);assert.equal((await service.settings()).paused,true);
 await pool.query(`INSERT INTO ${n}.events(user_id,event_key,template_id,label,operator_test,expanded_at,opened_at) VALUES('admin','fixture-verified-test','operator_test','Test notification',TRUE,NOW(),NOW())`);
 await service.setSettings('admin',{paused:false,confirmed:true,reason:'Resume isolated synthetic delivery tests'});
 await t.test('encrypted multi-device subscriptions bind to actual active sessions and reject endpoint spoofing',async()=>{
  deviceId=(await service.subscribe('buyer1',tokens.buyer1,{subscription})).deviceId;const row=(await pool!.query(`SELECT * FROM ${n}.devices WHERE id=$1`,[deviceId])).rows[0];assert.equal(row.session_id,'session-buyer1');assert.doesNotMatch(row.encrypted_subscription,/SYNTHETIC|fcm|synthetic-session/);
  await assert.rejects(()=>service.subscribe('buyer2',tokens.buyer1,{subscription}),/Sign in again/);await assert.rejects(()=>service.subscribe('buyer2',tokens.buyer2,{subscription:{...subscription,keys:{...subscription.keys,auth:randomBytes(16).toString('base64url')}}}),/ownership/);
  const second=await service.subscribe('buyer1',tokens.buyer1,{subscription:{...subscription,endpoint:'https://fcm.googleapis.com/fcm/send/SYNTHETIC-TWO'}});assert.notEqual(second.deviceId,deviceId);
 });
 await t.test('payment cannot imply delivery, duplicate updates deduplicate, supplier state is required',async()=>{
  await make('paid-order','paid',true);await pool!.query("UPDATE orders SET payment_status='success' WHERE id='paid-order'");let events=(await pool!.query(`SELECT template_id FROM ${n}.events WHERE order_id='paid-order'`)).rows;assert.deepEqual(events.map(r=>r.template_id),['payment_confirmed']);
  await pool!.query("UPDATE orders SET status='processing' WHERE id='paid-order'");assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events WHERE template_id='order_processing'`)).rows[0].count,'0');
  await pool!.query("UPDATE orders SET supplier_order_id='synthetic-supplier',submitted_at=NOW(),status='submitted' WHERE id='paid-order'");await pool!.query("UPDATE orders SET status='processing' WHERE id='paid-order'");
  await pool!.query("UPDATE orders SET status='delivered',delivered_at=NOW() WHERE id='paid-order'");await pool!.query("UPDATE orders SET status='delivered' WHERE id='paid-order'");events=(await pool!.query(`SELECT template_id FROM ${n}.events WHERE order_id='paid-order' ORDER BY template_id`)).rows;
  assert.deepEqual(events.map(r=>r.template_id),['order_delivered','order_processing','payment_confirmed']);
 });
 await t.test('supplier uncertainty is only a neutral attention event, unpaid failure has no transactional push',async()=>{
  await make('uncertain','queued',true);await pool!.query("UPDATE orders SET manual_review=TRUE,failure_reason='supplier_submission_uncertain' WHERE id='uncertain'");await make('unpaid-failure','failed');
  const events=(await pool!.query(`SELECT template_id,template_snapshot FROM ${n}.events WHERE order_id='uncertain' ORDER BY template_id`)).rows;assert.deepEqual(events.map(r=>r.template_id),['delivery_attention','payment_confirmed']);assert.match(events[0].template_snapshot.body,/does not mean delivery has failed/);assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events WHERE order_id='unpaid-failure'`)).rows[0].count,'0');
 });
 await t.test('order transaction rollback removes its event; separate connections see committed events only',async()=>{
  const c=await pool!.connect(),other=await pool!.connect();try{assert.notEqual((await c.query('SELECT pg_backend_pid() AS pid')).rows[0].pid,(await other.query('SELECT pg_backend_pid() AS pid')).rows[0].pid);await c.query('BEGIN');await make('rollback','paid',true,'buyer1',c);assert.equal((await other.query(`SELECT COUNT(*) FROM ${n}.events WHERE order_id='rollback'`)).rows[0].count,'0');await c.query('ROLLBACK');assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events WHERE order_id='rollback'`)).rows[0].count,'0');}finally{c.release();other.release();}
 });
 await t.test('concurrent workers send each committed device event once and never change orders/ledger',async()=>{
  const before=(await pool!.query('SELECT id,status,payment_status FROM orders ORDER BY id')).rows;const sends:string[]=[];
  await Promise.all([processNotificationBatch(async(_s,payload)=>{sends.push(JSON.parse(payload).notificationId);await new Promise(r=>setTimeout(r,4));},25),processNotificationBatch(async(_s,payload)=>{sends.push(JSON.parse(payload).notificationId);},25)]);
  const accepted=Number((await pool!.query(`SELECT COUNT(*) FROM ${n}.deliveries WHERE state='provider_accepted'`)).rows[0].count);assert.equal(sends.length,accepted);assert.ok(accepted>0);assert.deepEqual((await pool!.query('SELECT id,status,payment_status FROM orders ORDER BY id')).rows,before);assert.equal((await pool!.query('SELECT COUNT(*) FROM finance_ledger')).rows[0].count,'0');
 });
 await t.test('retry is durable, provider acceptance differs from display and expired leases recover',async()=>{
  await make('retry-order','paid',true);await processNotificationBatch(async()=>{throw {statusCode:503};},1);let job=(await pool!.query(`SELECT * FROM ${n}.deliveries WHERE state='retry' LIMIT 1`)).rows[0];assert.ok(job);assert.equal(job.attempts,1);
  await pool!.query(`UPDATE ${n}.deliveries SET next_at=NOW(),lease=$2,lease_until=NOW()-interval '1 minute' WHERE id=$1`,[job.id,randomUUID()]);await processNotificationBatch(sender,25);job=(await pool!.query(`SELECT * FROM ${n}.deliveries WHERE id=$1`,[job.id])).rows[0];assert.equal(job.state,'provider_accepted');assert.equal(job.attempts,2);assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.attempts WHERE delivery_id=$1`,[job.id])).rows[0].count,'2');assert.match((await service.health()).deliverySemantics,/display\/viewing unconfirmed/);
 });
 await t.test('operational pause and transactional opt-out prevent queued network sends',async()=>{
  await make('paused-order','paid',true);let sent=0;
  await service.setSettings('admin',{paused:true,confirmed:true,reason:'Synthetic maintenance pause'});
  assert.deepEqual(await processNotificationBatch(async()=>{sent++;},25),{processed:0,disabled:true});
  await service.setPreferences('buyer1',{transactional:false,marketing:false});
  await service.setSettings('admin',{paused:false,confirmed:true,reason:'Synthetic maintenance resume'});
  await processNotificationBatch(async()=>{sent++;},25);assert.equal(sent,0);
  await service.setPreferences('buyer1',{transactional:true,marketing:false});
 });
 await t.test('expired sessions prevent delivery before the provider is contacted',async()=>{
  await make('expired-session-order','paid',true);await pool!.query("UPDATE sessions SET expires_at=NOW()-interval '1 minute' WHERE user_id='buyer1'");let sent=0;
  try{await processNotificationBatch(async()=>{sent++;},25);assert.equal(sent,0);}finally{await pool!.query("UPDATE sessions SET expires_at=NOW()+interval '1 day' WHERE user_id='buyer1'");}
 });
 await t.test('marketing opt-in, preview counts, immutable snapshots and idempotent confirmed sends',async()=>{
  assert.deepEqual(await service.preferences('buyer1'),{transactional:true,marketing:false,marketingOptedOut:false}); // 3.4: changing only order updates (recorded in the consent ledger) never counts as declining offers
  assert.equal((await service.previewAudience('admin',{templateId:'special_offer'})).eligibleDevices,0);
  await service.setPreferences('buyer1',{transactional:true,marketing:true});const preview=await service.previewAudience('admin',{templateId:'special_offer',userId:'buyer1'});assert.equal(preview.eligibleCustomers,1);assert.equal(preview.eligibleDevices,2);
  await assert.rejects(()=>service.campaign('admin',{previewId:preview.previewId,requestId:randomUUID(),confirmed:false}));const input={previewId:preview.previewId,requestId:randomUUID(),confirmed:true};const first=await service.campaign('admin',input);assert.equal((await service.campaign('admin',input)).campaignId,first.campaignId);
  await assert.rejects(()=>service.campaign('admin',{...input,requestId:randomUUID()}),/already sent/);
  const e=(await pool!.query(`SELECT * FROM ${n}.events WHERE event_key LIKE $1`,['campaign:'+first.campaignId+':%'])).rows[0];const old=e.template_snapshot.body;
  await service.saveTemplate('admin','special_offer',{title:'Current offers',body:'Explore the current offers in {{appName}}.',category:'marketing',enabled:true,expectedVersion:1});assert.equal((await pool!.query(`SELECT template_snapshot FROM ${n}.events WHERE id=$1`,[e.id])).rows[0].template_snapshot.body,old);
  await service.setPreferences('buyer1',{transactional:true,marketing:false});let sent=0;await processNotificationBatch(async()=>{sent++;},25);assert.equal(sent,0);assert.equal((await service.templateHistory('special_offer')).length,1);
 });
 await t.test('stale template or changed audience and duplicate preview cannot create another campaign',async()=>{
  await service.setPreferences('buyer1',{transactional:true,marketing:true});const preview=await service.previewAudience('admin',{templateId:'special_offer'});await service.saveTemplate('admin','special_offer',{title:'View current offers',body:'Open {{appName}} to explore current offers.',category:'marketing',enabled:true,expectedVersion:2});await assert.rejects(()=>service.campaign('admin',{previewId:preview.previewId,requestId:randomUUID(),confirmed:true}),/Template changed/);
  const changed=await service.previewAudience('admin',{templateId:'special_offer'});await service.setPreferences('buyer1',{transactional:true,marketing:false});await assert.rejects(()=>service.campaign('admin',{previewId:changed.previewId,requestId:randomUUID(),confirmed:true}),/Audience changed/);
 });
 await t.test('rebound device cannot deliver an old account event; logout cascades device revocation',async()=>{
  await make('account-switch','paid',true);await service.subscribe('buyer2',tokens.buyer2,{subscription});let sends=0;await processNotificationBatch(async()=>{sends++;},25);assert.equal(sends,1); // Only buyer1's other device remains eligible.
  await pool!.query("DELETE FROM sessions WHERE id='session-buyer2'");assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.devices WHERE id=$1`,[deviceId])).rows[0].count,'0');
 });
 await t.test('invalid provider endpoints revoke only the matching device and history remains',async()=>{
  await make('invalid-device','paid',true);await processNotificationBatch(async()=>{throw {statusCode:410};},25);assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.devices WHERE user_id='buyer1'`)).rows[0].count,'0');assert.ok((await service.deliveries()).some(r=>r.state==='invalid'));assert.ok((await service.deliveries()).some(r=>r.history.length>0));
 });
 await t.test('refund completion requires verified resolution; no status-only completion claim',async()=>{
  await make('refund-order','refunded',true);assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events WHERE order_id='refund-order' AND template_id='refund_update'`)).rows[0].count,'0');
  await pool!.query("UPDATE orders SET resolution_json=$1 WHERE id='refund-order'",[JSON.stringify({stage:'resolved',outcome:'paystack_refund',verifiedAt:new Date().toISOString()})]);assert.equal((await pool!.query(`SELECT COUNT(*) FROM ${n}.events WHERE order_id='refund-order' AND template_id='refund_update'`)).rows[0].count,'1');
 });
 await t.test('3.4.1 inbox: each row says what kind of message it is and names only the account\'s own order',async()=>{
  await make('inbox-own-341','paid',true);
  const mine=(await service.inbox('buyer1')).filter((i:any)=>i.destination==='/orders');
  assert.ok(mine.length>0);
  for(const item of mine as any[]){assert.equal(item.category,'orders');assert.ok(typeof item.orderReference==='string');}
  assert.ok((mine as any[]).some(i=>i.orderReference==='inbox-own-341'),'the new order update names its public reference');
  // An event whose order belongs to someone else (never expected) names no reference: the join is limited to the account.
  await make('inbox-other-341','paid',true,'buyer2');
  await pool!.query(`UPDATE ${n}.events SET user_id='buyer1' WHERE order_id='inbox-other-341'`);
  const crossed=(await service.inbox('buyer1')).find((i:any)=>i.orderReference==='inbox-other-341');
  assert.equal(crossed,undefined);
  await pool!.query(`DELETE FROM ${n}.deliveries WHERE event_id IN (SELECT id FROM ${n}.events WHERE order_id='inbox-other-341')`);
  await pool!.query(`DELETE FROM ${n}.events WHERE order_id='inbox-other-341'`);
  for(const item of await service.inbox('buyer1') as any[])assert.ok(['orders','announcements','account'].includes(item.category));
 });
 await t.test('private table access and account inbox isolation hold through actual HTTP',async()=>{
  await control.query("DO $$ BEGIN IF NOT EXISTS(SELECT FROM pg_roles WHERE rolname='anon') THEN CREATE ROLE anon; END IF; END $$;");await pool!.query(NOTIFICATION_SCHEMA);const c=await pool!.connect();try{await c.query('SET ROLE anon');await assert.rejects(()=>c.query(`SELECT * FROM ${n}.devices`),/permission denied/);}finally{await c.query('RESET ROLE');c.release();}
  const app=express();app.use(express.json());app.use('/notifications',notificationRouter);app.use('/admin',adminNotificationRouter);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));
  try{const base=`http://127.0.0.1:${(server.address() as any).port}`;const notification=(await service.inbox('buyer1'))[0];assert.ok(notification);
   assert.equal((await fetch(base+'/admin/health')).status,401);
   assert.equal((await fetch(base+'/admin/health',{headers:{authorization:'Bearer '+tokens.buyer1}})).status,403);
   const health=await(await fetch(base+'/admin/health',{headers:{authorization:'Bearer '+tokens.admin}})).json();
   assert.equal(health.worker.scope,'process_since_start');assert.equal(typeof health.savedEvents,'number');assert.equal(typeof health.deliveryAttempts,'number');assert.equal(typeof health.providerAccepted,'number');
   assert.equal((await fetch(base+'/notifications/inbox/'+notification.id)).status,401);assert.equal((await fetch(base+'/notifications/inbox/'+notification.id,{headers:{authorization:'Bearer '+tokens.admin}})).status,404);assert.equal((await fetch(base+'/notifications/inbox/'+notification.id,{headers:{authorization:'Bearer '+tokens.buyer1}})).status,200);assert.equal((await fetch(base+'/admin/templates',{headers:{authorization:'Bearer '+tokens.buyer1}})).status,403);
  }finally{server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
 });
 await t.test('real frontend adapters use protected HTTP contracts, prepared audiences and private inbox ownership',async()=>{
  const app=express();app.use(express.json());app.use('/api/notifications',notificationRouter);app.use('/api/admin/notifications',adminNotificationRouter);
  const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base=`http://127.0.0.1:${(server.address() as any).port}`,oldFetch=globalThis.fetch;
  const requests:Array<{path:string;body:any}>=[];globalThis.fetch=(url,init)=>{requests.push({path:String(url),body:init?.body?JSON.parse(String(init.body)):null});return oldFetch(base+String(url),init);};
  try{
   const templates=await adminHttp.templates(tokens.admin);assert.equal(templates.length,8);assert.equal(templates.filter(t=>t.locked).length,5);assert.equal(templates.filter(t=>!t.locked&&t.category==='marketing').length,3);
   assert.equal((await adminHttp.saveTemplate(tokens.admin,{id:'payment_confirmed',expectedVersion:'1',category:'transactional',name:'No override',title:'Payment confirmed',body:'Fake payment confirmation',destination:'/orders'})).ok,false);
   assert.equal((await customerHttp.savePreferences(tokens.buyer1,{transactional:true,promotional:true,expectedVersion:''})).ok,true);assert.equal((await customerHttp.preferences(tokens.buyer1)).promotional,true);
   assert.deepEqual(Object.keys(requests.find(r=>r.path.endsWith('/preferences')&&r.body)!.body).sort(),['marketing','transactional']);
   const sub={...subscription,expirationTime:null,endpoint:'https://fcm.googleapis.com/fcm/send/SYNTHETIC-HTTP'};assert.equal((await customerHttp.register(tokens.buyer1,sub)).ok,true);assert.equal((await customerHttp.deviceStatus(tokens.buyer1,sub.endpoint)).subscribed,true);assert.equal((await customerHttp.deviceStatus(tokens.buyer1,sub.endpoint+'OTHER')).subscribed,false);
   const saved=await adminHttp.saveTemplate(tokens.admin,{id:null,expectedVersion:null,name:'Service notice',title:'Service notice',body:'Explore available services in {{appName}}.',category:'marketing',destination:'/app',enabled:true});assert.ok(saved.ok);if(!saved.ok)throw Error('Template save failed');
   const preview=await adminHttp.prepareAudience!(tokens.admin,{templateId:saved.template.id,userId:'buyer1'});assert.equal(preview.eligibleDevices,1);
   const input={previewId:preview.previewId,idempotencyKey:randomUUID(),templateId:saved.template.id,category:'marketing' as const,title:saved.template.title,body:saved.template.body,destination:'/app',audienceId:'customer',confirmedRecipients:1};
   const sent=await adminHttp.createSend(tokens.admin,input);assert.ok(sent.ok);const duplicate=await adminHttp.createSend(tokens.admin,input);assert.ok(duplicate.ok&&duplicate.duplicate);
   assert.equal((await adminHttp.createSend(tokens.admin,{...input,body:'Unreviewed changed body'})).ok,false);
   assert.equal((await adminHttp.createSend(tokens.admin,{...input,idempotencyKey:randomUUID()})).ok,false);
   await processNotificationBatch(sender,25);const page=await adminHttp.sends(tokens.admin,{page:1,limit:20});assert.ok(page.items.length>0);const detail=await adminHttp.send(tokens.admin,page.items[0].id);assert.equal(detail.recipients,1);assert.equal(Object.values(detail.counts).reduce((a,b)=>a+b,0),1);
   const notification=(await service.inbox('buyer1'))[0];assert.ok(['/app','/orders'].includes((await readNotificationInbox(tokens.buyer1,notification.id)).destination));await assert.rejects(()=>readNotificationInbox(tokens.admin,notification.id));
   await assert.rejects(()=>adminHttp.templates(tokens.buyer1));
   const beforeKey=process.env.GEMINI_API_KEY;delete process.env.GEMINI_API_KEY;try{await httpAiDraftingClient.propose(tokens.admin,{templateId:'new_service',action:'friendly',title:'PRIVATE_CUSTOMER_MUST_NOT_LEAVE',body:'PRIVATE_CUSTOMER_MUST_NOT_LEAVE',placeholders:[]});}finally{if(beforeKey!==undefined)process.env.GEMINI_API_KEY=beforeKey;}
   assert.deepEqual(requests.find(r=>r.path.endsWith('/draft'))!.body,{templateId:'new_service',mode:'friendly'});assert.doesNotMatch(JSON.stringify(requests.filter(r=>r.path.endsWith('/draft'))),/PRIVATE_CUSTOMER/);
   process.env.WEB_PUSH_ENABLED='false';assert.equal((await customerHttp.configuration!()).enabled,false);await assert.rejects(()=>customerHttp.publicKey(tokens.buyer1));await assert.rejects(()=>adminHttp.prepareAudience!(tokens.admin,{templateId:saved.template.id}));process.env.WEB_PUSH_ENABLED='true';
   await pool!.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('buyer2-http','buyer2',$1,NOW()+interval '1 day')",[hashSessionToken(tokens.buyer2)]);
   assert.equal((await customerHttp.register(tokens.buyer2,sub)).ok,true);assert.equal((await customerHttp.deviceStatus(tokens.buyer1,sub.endpoint)).subscribed,false);assert.equal((await customerHttp.deviceStatus(tokens.buyer2,sub.endpoint)).subscribed,true);await assert.rejects(()=>readNotificationInbox(tokens.buyer2,notification.id));
   assert.equal((await customerHttp.unregister(tokens.buyer2,sub.endpoint)).ok,true);assert.equal((await customerHttp.deviceStatus(tokens.buyer2,sub.endpoint)).subscribed,false);
  }finally{globalThis.fetch=oldFetch;process.env.WEB_PUSH_ENABLED='true';server.closeAllConnections();await new Promise<void>(r=>server.close(()=>r()));}
 });
 await t.test('notification foreign-key evidence prevents B1 fixture deletion in the combined schema',async()=>{
  await make('notification-linked','failed',false);await pool!.query("UPDATE orders SET user_id=NULL,payment_status='failed' WHERE id='notification-linked'");await pool!.query("INSERT INTO order_test_fixtures(order_id,provenance) VALUES('notification-linked','synthetic_no_gateway')");
  await pool!.query(`INSERT INTO ${n}.events(user_id,order_id,event_key,template_id,label) VALUES('buyer1','notification-linked','synthetic-evidence','delivery_attention','Synthetic evidence')`);
  const details=await OrderManagement.details('notification-linked');assert.equal(details.eligibility.deleteTest,false);assert.ok(details.eligibility.denials.includes('CONNECTED_EVIDENCE'));
 });
 await t.test('staff alert opt-in and durable delivery keep the order and staff audience private',async()=>{
  assert.equal((await staffOperationalRead('admin',tokens.admin)).installed,false);
  assert.equal(await collectStaffOperationalAlerts(),0);
  await pool!.query(fs.readFileSync('server/db/staffOperationalAlertsV1.sql','utf8'));
  await pool!.query(fs.readFileSync('server/db/staffOperationalAlertsV1.sql','utf8'));
  const originalCutoff=process.env.STAFF_OPERATIONAL_PUSH_START_AT,originalFlag=process.env.STAFF_OPERATIONAL_PUSH_ENABLED;
  process.env.STAFF_OPERATIONAL_PUSH_ENABLED='true';
  process.env.STAFF_OPERATIONAL_PUSH_START_AT=new Date(Date.now()-5000).toISOString();
  const originalMode=process.env.PLATFORM_OPERATING_MODE;
  process.env.PLATFORM_OPERATING_MODE='DATA_ONLY';
  const app=express();
  app.use(enforceOperatingMode,express.json());
  app.use('/api/notifications',notificationRouter);
  app.use('/api/admin/notifications',adminNotificationRouter);
  const http=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>http.once('listening',resolve));
  const base=`http://127.0.0.1:${(http.address() as any).port}`;
  const request=(path:string,token?:string,method='GET',body?:object)=>fetch(base+path,{
   method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
   body:body?JSON.stringify(body):undefined,
  });
  const staffPath='/api/admin/notifications/staff';
  try{
   assert.ok(!(await service.templates()).some(t=>t.id==='staff-operational-v1'));
   const config=await request('/api/notifications/config');
   assert.equal(config.status,200);
   assert.equal((await config.json()).enabled,true);
   const device={subscription:{...subscription,endpoint:'https://fcm.googleapis.com/fcm/send/STAFF-FIXTURE'}};
   const legacy=await request('/api/notifications/subscriptions',tokens.admin,'PUT',device);
   assert.equal(legacy.status,503);assert.equal((await legacy.json()).code,'SERVICE_SUSPENDED');
   assert.equal((await request('/api/notifications/subscriptions',tokens.buyer1,'PUT',device)).status,503);
   assert.equal((await request('/api/notifications/guest',undefined,'PUT',device)).status,503);
   assert.equal((await request('/api/marketplace/products')).status,503);
   assert.equal((await request(staffPath,undefined)).status,401);
   assert.equal((await request(staffPath,tokens.buyer1)).status,403);
   assert.equal((await request(staffPath+'/subscriptions',undefined,'PUT',device)).status,401);
   assert.equal((await request(staffPath+'/subscriptions',tokens.buyer1,'PUT',device)).status,403);
   assert.equal((await request(staffPath+'/subscriptions',tokens.admin,'PUT',{...device,consent:{purposes:['marketing']}})).status,400);
   const preferencesBefore=await service.preferences('admin');
   const registration=await request(staffPath+'/subscriptions',tokens.admin,'PUT',device);
   assert.equal(registration.status,200);
   const {deviceId:staff}=await registration.json();
   assert.equal(typeof staff,'string');
   const reused=await request(staffPath+'/subscriptions',tokens.admin,'PUT',device);
   assert.equal(reused.status,200);assert.equal((await reused.json()).deviceId,staff);
   const devices=await request('/api/notifications/subscriptions',tokens.admin);
   assert.equal(devices.status,200);
   assert.equal((await devices.json()).devices.find((entry:any)=>entry.id===staff).current_session,true);
   assert.deepEqual(await service.preferences('admin'),preferencesBefore);
   await assert.rejects(()=>setStaffOperationalDevice('admin',tokens.buyer1,staff,true),/Register this device/);
   const staffDevicePath=staffPath+'/devices/'+staff;
   assert.equal((await request(staffDevicePath,tokens.buyer1,'PUT',{enabled:true})).status,403);
   assert.equal((await request(staffDevicePath,tokens.admin,'PUT',{enabled:true})).status,200);
   await service.setPreferences('admin',{transactional:false,marketing:false});
   await service.setSettings('admin',{paused:false,confirmed:true,reason:'Resume synthetic staff fixture'});
   const response=await request(staffPath,tokens.admin);
   assert.equal(response.headers.get('cache-control'),'no-store');
   assert.equal((await response.json()).devices.find((entry:any)=>entry.id===staff).enrolled,true);

   process.env.STAFF_OPERATIONAL_PUSH_START_AT=new Date().toISOString();
   await make('staff-historical','failed',true);
   await pool!.query("UPDATE orders SET updated_at=now()-interval '1 day' WHERE id='staff-historical'");
   await make('staff-funding','queued',true);
   await pool!.query("UPDATE orders SET failure_reason='supplier_funding_unavailable' WHERE id='staff-funding'");
   await make('staff-unpaid','failed',false);
   await make('staff-synthetic','failed',true);
   await pool!.query("INSERT INTO order_test_fixtures(order_id,provenance) VALUES('staff-synthetic','synthetic_no_gateway')");
   const before=(await pool!.query("SELECT id,status,paid_at,payment_status FROM orders WHERE id LIKE 'staff-%' ORDER BY id")).rows;
   assert.equal((await Promise.all([collectStaffOperationalAlerts(),collectStaffOperationalAlerts()])).reduce((a,b)=>a+b,0),1);
   const queued=await staffOperationalRead('admin',tokens.admin);
   assert.equal(queued.unacknowledged,1);
   assert.deepEqual(queued.alerts.map(a=>a.label),['paid_funding_hold']);
   assert.equal(queued.alerts[0].reference,'staff-funding');
   assert.ok(!(await service.inbox('admin')).some(i=>i.id===queued.alerts[0].id));
   await assert.rejects(()=>service.inbox('admin',0,queued.alerts[0].id),/not found/);
   await assert.rejects(()=>acknowledgeStaffOperationalAlert('buyer1',queued.alerts[0].id),/unavailable/);
   assert.equal((await request(staffPath+'/test',tokens.buyer1,'POST',{deviceId:staff})).status,403);
   assert.equal((await request(staffPath+'/test',tokens.admin,'POST',{deviceId:staff})).status,200);
   await assert.rejects(()=>testStaffOperationalAlert('admin',tokens.admin,staff),/already queued/);
   const staffSends:unknown[]=[];
   const capture=async(_subscription:unknown,payload:string)=>{
    const msg=JSON.parse(payload);if(msg.kind==='staff')staffSends.push(msg);
   };
   await service.setSettings('admin',{paused:true,confirmed:true,reason:'Pause synthetic staff fixture'});
   assert.equal((await request(staffPath+'/test',tokens.admin,'POST',{deviceId:staff})).status,409);
   await processNotificationBatch(capture,25);assert.equal(staffSends.length,0);
   await service.setSettings('admin',{paused:false,confirmed:true,reason:'Resume synthetic staff fixture'});
   await Promise.all([processNotificationBatch(capture,25),processNotificationBatch(capture,25)]);
   assert.equal(staffSends.length,2);
   for(const msg of staffSends)assert.deepEqual(Object.keys(msg as object).sort(),['kind','notificationId','version']);
   const ack=staffPath+'/alerts/'+queued.alerts[0].id+'/ack';
   assert.equal((await request(ack,tokens.buyer1,'PUT',{})).status,403);
   assert.equal((await request(ack,tokens.admin,'PUT',{})).status,200);
   assert.equal((await staffOperationalRead('admin',tokens.admin)).unacknowledged,0);
   await make('staff-assisted','failed',false);
   await make('staff-unverified-assisted','failed',false);
   await pool!.query("UPDATE orders SET payment_status='recorded',payment_provider='admin_external' WHERE id IN ('staff-assisted','staff-unverified-assisted')");
   await pool!.query("INSERT INTO admin_assisted_quotes(id,actor_id,snapshot,expires_at) VALUES('staff-quote','admin','{}',now())");
   await pool!.query(`INSERT INTO admin_assisted_orders(order_id,quote_id,actor_id,source,request_id,input_hash,snapshot)
    VALUES('staff-assisted','staff-quote','admin','admin_external','staff-auth','fixture','{"externalReceivedMinor":500,"externalReference":"fixture"}')`);
   assert.equal(await collectStaffOperationalAlerts(),1);
   const assisted=(await staffOperationalRead('admin',tokens.admin)).alerts.find(a=>a.reference==='staff-assisted');
   assert.equal(assisted?.payment_basis,'operator_recorded');
   assert.equal((await staffOperationalRead('admin',tokens.admin)).alerts.some(a=>a.reference==='staff-unverified-assisted'),false);
   await acknowledgeStaffOperationalAlert('admin',assisted!.id);
   const incident=randomUUID();
   await pool!.query(`INSERT INTO mysteryhub_operations.checkout_incidents
    (id,service,stage,category,first_failure_at,last_failure_at,affected_attempts,blocked_attempts)
    VALUES($1,'data','wallet','wallet_low',now(),now(),3,3)`,[incident]);
   assert.equal(await collectStaffOperationalAlerts(),1);
   assert.equal(await collectStaffOperationalAlerts(),0);
   await pool!.query('UPDATE mysteryhub_operations.checkout_incidents SET recovered_at=now() WHERE id=$1',[incident]);
   assert.equal(await collectStaffOperationalAlerts(),1);
   assert.equal(await collectStaffOperationalAlerts(),0);
   const overview=await staffOperationalRead('admin',tokens.admin);
   assert.equal(overview.alerts.find(alert=>alert.label==='supplier_capacity')?.resolved,true);
   assert.ok(overview.alerts.some(alert=>alert.label==='supplier_recovered'));
   await processNotificationBatch(capture,25);
   assert.equal(staffSends.length,4);
   assert.deepEqual((await pool!.query("SELECT id,status,paid_at,payment_status FROM orders WHERE id LIKE 'staff-%' AND id NOT IN ('staff-assisted','staff-unverified-assisted') ORDER BY id")).rows,before);
   await make('staff-revoked','failed',true);
   assert.equal(await collectStaffOperationalAlerts(),1);
   await pool!.query("UPDATE users SET role='customer' WHERE id='admin'");
   try{await processNotificationBatch(capture,25);assert.equal(staffSends.length,4);}
   finally{await pool!.query("UPDATE users SET role='admin' WHERE id='admin'");}
   assert.equal((await request(staffDevicePath,tokens.admin,'PUT',{enabled:false})).status,200);
   assert.equal((await request(staffPath+'/test',tokens.admin,'POST',{deviceId:staff})).status,409);
   const disabled=(await (await request(staffPath,tokens.admin)).json()).devices.find((entry:any)=>entry.id===staff);
   assert.equal(disabled.enrolled,false);
  }finally{
   http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));
   if(originalMode===undefined)delete process.env.PLATFORM_OPERATING_MODE;else process.env.PLATFORM_OPERATING_MODE=originalMode;
   if(originalCutoff===undefined)delete process.env.STAFF_OPERATIONAL_PUSH_START_AT;else process.env.STAFF_OPERATIONAL_PUSH_START_AT=originalCutoff;
   if(originalFlag===undefined)delete process.env.STAFF_OPERATIONAL_PUSH_ENABLED;else process.env.STAFF_OPERATIONAL_PUSH_ENABLED=originalFlag;
  }
 });
 await t.test('assistance intake, private Admin queue and staff push recover independently in DATA_ONLY',async()=>{
  const prior={...process.env};
  const db=pool!;
  const assistance='mysteryhub_operations.checkout_assistance';
  const otherToken='fixture-other-admin-session';
  Object.assign(process.env,{PLATFORM_OPERATING_MODE:'DATA_ONLY',STAFF_OPERATIONAL_PUSH_ENABLED:'false'});
  await db.query(fs.readFileSync('server/db/checkoutAssistance.sql','utf8'));
  await db.query("INSERT INTO users(id,name,password_hash,role) VALUES('other-admin','Other Admin','fixture','admin')");
  await db.query("INSERT INTO sessions(id,user_id,token_hash,expires_at) VALUES('other-admin-session','other-admin',$1,now()+interval '1 day')",[hashSessionToken(otherToken)]);
  const app=express();
  app.use(express.json(),enforceOperatingMode);
  app.use('/api/admin/notifications',adminNotificationRouter);
  app.use('/api/admin',adminRouter);
  app.use('/api',apiRouter);
  const http=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>http.once('listening',resolve));
  const base=`http://127.0.0.1:${(http.address() as {port:number}).port}/api`;
  const staff='/admin/notifications/staff';
  const request=(path:string,token?:string,method='GET',body?:object)=>fetch(base+path,{
   method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
   body:body?JSON.stringify(body):undefined,
  });
  const input={productId:'at-1gb',recipient:'0261234567',reason:'requested',requestKey:randomUUID()};
  const submit=(changes:object={},token?:string)=>request('/checkout-assistance',token,'POST',{...input,...changes});
  const save=async(changes:object={},token?:string)=>{
   const response=await submit(changes,token);assert.equal(response.status,201);
   return (await response.json()).reference as string;
  };
  const ownAlerts=async()=>(await (await request(staff,tokens.admin)).json()).alerts;
  const jobs=async(id:string)=>(await db.query(`SELECT id,state,attempts,last_code FROM ${n}.deliveries WHERE event_id=$1`,[id])).rows;
  const counts=async()=>(await db.query(`SELECT (SELECT count(*) FROM orders) AS orders,
    (SELECT count(*) FROM finance_operations) AS finance,(SELECT count(*) FROM finance_ledger) AS ledger`)).rows[0];
  try {
   const initial=await counts();
   assert.equal((await submit({recipient:'invalid'})).status,400);
   assert.equal((await submit({},'expired-or-invalid')).status,401);
   await db.query(`ALTER TABLE ${assistance} ADD CONSTRAINT fixture_request_write_failure CHECK (false)`);
   try{assert.equal((await submit()).status,503);}
   finally{await db.query(`ALTER TABLE ${assistance} DROP CONSTRAINT fixture_request_write_failure`);}
   assert.equal(await collectAssistanceStaffAlerts(),0);
   const recovered=await Promise.all(Array.from({length:4},()=>save()));
   const guest=recovered[0];
   assert.equal(new Set(recovered).size,1);
   const registered=await save({requestKey:randomUUID()},tokens.buyer1);
   assert.notEqual(registered,guest);
   assert.deepEqual(await counts(),initial);
   const attention=await request('/admin/alerts/paid-orders',tokens.admin);
   assert.equal(attention.status,200);
   assert.deepEqual(new Set((await attention.json()).data.assistance.requests.map((row:any)=>row.reference)),new Set([guest,registered]));
   const created=await Promise.all([collectAssistanceStaffAlerts(),collectAssistanceStaffAlerts()]);
   assert.equal(created[0]+created[1],4);
   assert.equal(await collectAssistanceStaffAlerts(),0);
   const legacy=(await ownAlerts()).find((alert:any)=>alert.assistance_reference===guest);
   assert.equal(legacy.label,'checkout_assistance');
   assert.deepEqual(await jobs(legacy.id),[]);
   const route=staff+'/alerts/'+legacy.id;
   assert.equal((await request(route)).status,401);
   assert.equal((await request(route,tokens.buyer1)).status,403);
   assert.equal((await request(route,otherToken)).status,404);
   assert.equal((await request(route+'/ack',otherToken,'PUT',{})).status,404);
   const opened=await request(route,tokens.admin);
   assert.equal(opened.headers.get('cache-control'),'no-store');
   assert.equal((await opened.json()).alert.assistance_reference,guest);
   assert.equal((await request(route+'/ack',tokens.admin,'PUT',{})).status,200);
   const rowUrl='/admin/operations/assistance?q='+guest;
   assert.equal((await (await request(rowUrl,tokens.admin)).json()).requests[0].state,'new');
   await request('/admin/operations/assistance/'+guest,tokens.admin,'POST',{state:'closed'});
   assert.equal((await (await request(route,tokens.admin)).json()).alert.resolved,true);
   assert.equal((await (await request(rowUrl,tokens.admin)).json()).requests[0].state,'closed');

   const staffSubscription={...subscription,endpoint:'https://fcm.googleapis.com/fcm/send/ASSISTANCE-FIXTURE'};
   const device=(await service.subscribe('admin',tokens.admin,{subscription:staffSubscription})).deviceId;
   await setStaffOperationalDevice('admin',tokens.admin,device,true);
   const missed=await save({requestKey:randomUUID()});
   const expired=await save({requestKey:randomUUID()});
   const closedBeforeCatchUp=await save({requestKey:randomUUID()});
   assert.equal((await request('/admin/operations/assistance/'+closedBeforeCatchUp,tokens.admin,'POST',{state:'closed'})).status,200);
   await db.query(`UPDATE ${assistance} SET created_at=now()-CASE WHEN reference=$1 THEN interval '8 days' ELSE interval '2 days' END
     WHERE reference=ANY($2::text[])`,[expired,[missed,expired,closedBeforeCatchUp]]);
   // A device already opted in and a valid cutoff alone must never create a stale lock-screen push.
   await db.query(`UPDATE ${n}.staff_devices SET opted_in_at=now()-interval '3 days' WHERE device_id=$1`,[device]);
   Object.assign(process.env,{STAFF_OPERATIONAL_PUSH_ENABLED:'true',STAFF_OPERATIONAL_PUSH_START_AT:new Date(Date.now()-3*86400000).toISOString()});
   assert.equal(await collectAssistanceStaffAlerts(),0);
   const catchUp=await Promise.all([collectAssistanceStaffAlerts('catch-up'),collectAssistanceStaffAlerts('catch-up')]);
   assert.equal(catchUp[0]+catchUp[1],2);
   const caughtUp=await ownAlerts();
   const missedAlert=caughtUp.find((row:any)=>row.assistance_reference===missed);
   assert.ok(missedAlert);
   assert.equal(missedAlert.acknowledged_at,null);
   assert.equal(missedAlert.resolved,false);
   assert.deepEqual(await jobs(missedAlert.id),[]);
   assert.ok(!caughtUp.some((row:any)=>[expired,closedBeforeCatchUp].includes(row.assistance_reference)));
   assert.equal(await collectAssistanceStaffAlerts('catch-up'),0);
   await db.query(`UPDATE ${n}.staff_devices SET opted_in_at=now() WHERE device_id=$1`,[device]);
   assert.deepEqual(await counts(),initial);

   Object.assign(process.env,{STAFF_OPERATIONAL_PUSH_ENABLED:'true',STAFF_OPERATIONAL_PUSH_START_AT:new Date(Date.now()-60_000).toISOString()});
   const older=await save({requestKey:randomUUID()});
   await db.query(`UPDATE ${assistance} SET created_at=now()-interval '2 hours' WHERE reference=$1`,[older]);
   const active=await save({requestKey:randomUUID()});
   assert.equal(await collectAssistanceStaffAlerts(),4);
   const alert=(await ownAlerts()).find((row:any)=>row.assistance_reference===active);
   const olderAlert=(await ownAlerts()).find((row:any)=>row.assistance_reference===older);
   assert.deepEqual(await jobs(olderAlert.id),[]);
   assert.equal((await jobs(alert.id)).length,1);
   assert.deepEqual(await service.deliveries(0,(await jobs(alert.id))[0].id),[]);
   assert.equal((await service.historyDetail('order',alert.id)).total,0);
   assert.ok(!(await service.inbox('admin')).some(row=>row.id===alert.id));
   await service.subscribe('admin',tokens.admin,{subscription:staffSubscription});
   await setStaffOperationalDevice('admin',tokens.admin,device,true);
   await processNotificationBatch(async(_subscription,payload)=>{
    if(JSON.parse(payload).notificationId===alert.id)throw Object.assign(new Error('fixture'),{statusCode:503});
   },25);
   assert.equal((await jobs(alert.id))[0].last_code,'provider_unavailable');
   await db.query(`UPDATE ${n}.deliveries SET next_at=now(),lease_until=now()-interval '1 second' WHERE event_id=$1`,[alert.id]);
   const sent:unknown[]=[];
   const capture=async(_subscription:unknown,payload:string)=>{if(JSON.parse(payload).notificationId===alert.id)sent.push(JSON.parse(payload));};
   await Promise.all([processNotificationBatch(capture,25),processNotificationBatch(capture,25)]);
   assert.deepEqual(sent,[{version:1,notificationId:alert.id,kind:'staff'}]);
   assert.equal((await jobs(alert.id))[0].state,'provider_accepted');
   assert.equal((await jobs(alert.id))[0].attempts,2);
   const closed=await save({requestKey:randomUUID()});
   const invalid=await save({requestKey:randomUUID()});
   await collectAssistanceStaffAlerts();
   const rows=await ownAlerts();
   const closedAlert=rows.find((row:any)=>row.assistance_reference===closed);
   const invalidAlert=rows.find((row:any)=>row.assistance_reference===invalid);
   await request('/admin/operations/assistance/'+closed,tokens.admin,'POST',{state:'closed'});
   await processNotificationBatch(async(_subscription,payload)=>{
    const id=JSON.parse(payload).notificationId;
    assert.notEqual(id,closedAlert.id);
    if(id===invalidAlert.id)throw Object.assign(new Error('fixture'),{statusCode:410});
   },25);
   assert.equal((await jobs(closedAlert.id))[0].state,'skipped');
   assert.equal((await jobs(invalidAlert.id))[0].last_code,'endpoint_expired');
   assert.ok(!(await staffOperationalRead('admin',tokens.admin)).devices.some(row=>row.id===device));

   const reenrolled=(await service.subscribe('admin',tokens.admin,{subscription:staffSubscription})).deviceId;
   await setStaffOperationalDevice('admin',tokens.admin,reenrolled,true);
   const withdrawn=await save({requestKey:randomUUID()});
   await collectAssistanceStaffAlerts();
   const withdrawnAlert=(await ownAlerts()).find((row:any)=>row.assistance_reference===withdrawn);
   assert.equal((await jobs(withdrawnAlert.id))[0].state,'queued');
   await setStaffOperationalDevice('admin',tokens.admin,reenrolled,false);
   await setStaffOperationalDevice('admin',tokens.admin,reenrolled,true);
   await processNotificationBatch(sender,25);
   assert.equal((await jobs(withdrawnAlert.id))[0].state,'skipped');

   process.env.STAFF_OPERATIONAL_PUSH_ENABLED='false';
   await db.query(`INSERT INTO ${assistance} (id,reference,request_key,product_id,network,bundle,recipient,minor,revision,reason)
     SELECT gen_random_uuid(),'MH-HELP-'||upper(lpad(to_hex(i),16,'0')),gen_random_uuid(),
     'at-1gb','airteltigo','1 GB','+233261234567',499,'fixture','requested' FROM generate_series(1,11) i`);
   assert.equal(await collectAssistanceStaffAlerts(),20);
   assert.equal(await collectAssistanceStaffAlerts(),2);
   assert.equal(await collectAssistanceStaffAlerts(),0);
   const crowded=(await (await request('/admin/alerts/paid-orders',tokens.admin)).json()).data.assistance;
   assert.equal(crowded.requests.length,5);
   assert.equal(crowded.hasMore,true);
   assert.deepEqual(await counts(),initial);
  } finally {
   http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));
   for(const key of Object.keys(process.env))if(!(key in prior))delete process.env[key];
   Object.assign(process.env,prior);
  }
 });
 await t.test('recipient monitoring is private, deduplicated and non-financial under DATA_ONLY',async()=>{
  const prior={...process.env};
  Object.assign(process.env,{PLATFORM_OPERATING_MODE:'DATA_ONLY',RECIPIENT_WATCHLIST_ENABLED:'true',SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED:'true',RECIPIENT_READY_PUSH_ENABLED:'true'});
  const db=pool!,ops='mysteryhub_operations';
  const app=express();
  app.use(enforceOperatingMode,express.json());
  app.use('/api/recipient-watches',recipientWatchRouter);
  app.use('/api/admin/recipient-watches',adminRecipientWatchRouter);
  const http=app.listen(0,'127.0.0.1');
  await new Promise<void>(resolve=>http.once('listening',resolve));
  const base=`http://127.0.0.1:${(http.address() as any).port}/api/`;
  const req=(path:string,token?:string,method='GET',body?:unknown)=>fetch(base+path,{
   method,headers:{...(token?{Authorization:'Bearer '+token}:{}),...(body?{'Content-Type':'application/json'}:{})},
   body:body?JSON.stringify(body):undefined,
  });
  const selection={productId:'mtn-1gb',recipient:'0245551111',consentVersion:'eligibility-v1'};
  const counts=async()=>(await db.query('SELECT (SELECT count(*) FROM orders) AS orders,(SELECT count(*) FROM finance_ledger) AS ledger')).rows[0];
  try{
   const before=await counts();
   assert.equal((await req('recipient-watches',tokens.buyer1,'POST',selection)).status,503);
   const sql=fs.readFileSync('server/db/recipientWatchV1.sql','utf8');
   await db.query(sql);await db.query(sql);
   const security=await db.query(`SELECT relrowsecurity,
     has_table_privilege('anon',oid,'SELECT') AS anon_read
     FROM pg_class WHERE oid IN ('${ops}.recipient_watches'::regclass,'${ops}.recipient_check_jobs'::regclass)`);
   assert.ok(security.rows.every(row=>row.relrowsecurity&&!row.anon_read));
   assert.equal((await req('recipient-watches',undefined,'POST',selection)).status,401);
   assert.equal((await req('admin/recipient-watches',tokens.buyer1)).status,403);
   assert.equal((await req('recipient-watches',tokens.buyer1,'POST',{...selection,consentVersion:'bogus'})).status,400);
   assert.equal((await req('recipient-watches',tokens.buyer1,'POST',{...selection,recipient:'foreign'})).status,400);
   const start=async(token:string,choice:unknown=selection)=>{
    const result=await req('recipient-watches',token,'POST',choice);
    const body=await result.json();
    assert.equal(result.status,200,JSON.stringify(body));return body;
   };
   const [first,duplicate,second]=await Promise.all([start(tokens.buyer1),start(tokens.buyer1),start(tokens.buyer2)]);
   assert.equal(first.id,duplicate.id);assert.notEqual(first.id,second.id);
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${ops}.recipient_check_jobs`)).rows[0].n,1);
   assert.equal((await req('recipient-watches/'+first.id,tokens.buyer2,'DELETE')).status,404);
   const view=await (await req('recipient-watches',tokens.buyer1)).json();
   assert.deepEqual(view.watches.map((entry:any)=>entry.id),[first.id]);assert.equal(view.watches[0].ending,'1111');
   assert.doesNotMatch(JSON.stringify(view),/0245551111|233245551111/);
   let calls=0;
   const outage=async()=>{calls++;await new Promise(r=>setTimeout(r,25));return 'supplier_unavailable' as const;};
   assert.equal((await Promise.all([processRecipientWatches(outage),processRecipientWatches(outage)])).reduce<number>((a,b)=>a+b,0),1);
   assert.equal(calls,1);assert.equal(await processRecipientWatches(outage),0);
   const waiting=(await (await req('recipient-watches',tokens.buyer1)).json()).watches[0];
   assert.equal(waiting.outcome,'supplier_unavailable');assert.equal(waiting.state,'active');assert.equal(waiting.attempts,1);
   const due=async()=>{
    await db.query(`UPDATE ${ops}.recipient_check_health SET next_provider_at=now() WHERE id`);
    await db.query(`UPDATE ${ops}.recipient_check_jobs SET next_at=now()`);
   };
   await due();
   await service.setPreferences('buyer2',{transactional:false,marketing:false});
   assert.equal(await processRecipientWatches(async()=> 'eligible'),1);
   const body=await (await req('recipient-watches',tokens.buyer1)).json();
   assert.equal(body.watches[0].state,'eligible');assert.equal(body.watches[0].notification,'in_app');
   const other=await (await req('recipient-watches',tokens.buyer2)).json();
   assert.equal(other.watches[0].notification,'suppressed');
   assert.equal(await processRecipientWatches(async()=>{throw Error('should not retry a completed scope');}),0);
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${n}.events WHERE template_id='recipient-ready-v1'`)).rows[0].n,1);
   assert.equal((await service.inbox('buyer1')).find(x=>x.title==='Recipient eligibility confirmed')?.opens,'/data');
   const later=await start(tokens.buyer1,{...selection,recipient:'0245552222'});
   await due();
   assert.equal(await processRecipientWatches(async()=>{
    assert.equal((await req('recipient-watches/'+later.id,tokens.buyer1,'DELETE')).status,200);
    return 'eligible';
   }),1);
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${n}.events WHERE template_id='recipient-ready-v1'`)).rows[0].n,1);
   const expiring=await start(tokens.buyer1,{...selection,recipient:'0245553333'});
   await db.query(`UPDATE ${ops}.recipient_watches SET expires_at=now()-interval '1 second' WHERE id=$1`,[expiring.id]);
   await due();
   assert.equal(await processRecipientWatches(async()=>{throw Error('should not call for expired watches');}),0);
   assert.equal((await db.query(`SELECT state FROM ${ops}.recipient_watches WHERE id=$1`,[expiring.id])).rows[0].state,'expired');
   const interrupted=await start(tokens.buyer1,{...selection,recipient:'0245554444'});
   await db.query(`UPDATE ${ops}.recipient_check_jobs SET attempts=1,lease_id=gen_random_uuid(),lease_until=now()-interval '1 second'
    WHERE id=(SELECT check_id FROM ${ops}.recipient_watches WHERE id=$1)`,[interrupted.id]);
   await due();
   assert.equal(await processRecipientWatches(async()=> 'ineligible'),1);
   const adminView=await (await req('admin/recipient-watches?state=active',tokens.admin)).json();
   assert.deepEqual(adminView.watches.map((watch:any)=>watch.id),[interrupted.id]);
   assert.equal((await req('admin/recipient-watches/'+interrupted.id,tokens.admin,'DELETE')).status,200);
   assert.equal(await processRecipientWatches(async()=>{throw Error('should not check a cancelled watch');}),0);
   const exhausted=await start(tokens.buyer1,{...selection,recipient:'0245555555'});
   await db.query(`UPDATE ${ops}.recipient_check_jobs SET attempts=10,lease_id=gen_random_uuid(),lease_until=now()-interval '1 second'
    WHERE id=(SELECT check_id FROM ${ops}.recipient_watches WHERE id=$1)`,[exhausted.id]);
   await due();
   assert.equal(await processRecipientWatches(async()=>{throw Error('final lease exhausted');}),0);
   assert.equal((await db.query(`SELECT state FROM ${ops}.recipient_watches WHERE id=$1`,[exhausted.id])).rows[0].state,'expired');
   const unavailableNotice=await start(tokens.buyer1,{...selection,recipient:'0245556666'});
   await db.query(`CREATE FUNCTION ${n}.fixture_fail_ready_notice() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN IF NEW.template_id='recipient-ready-v1' THEN RAISE EXCEPTION 'Synthetic outbox failure'; END IF; RETURN NEW; END $$;
    CREATE TRIGGER fixture_fail_ready_notice BEFORE INSERT ON ${n}.events FOR EACH ROW EXECUTE FUNCTION ${n}.fixture_fail_ready_notice();`);
   try{
    await due();assert.equal(await processRecipientWatches(async()=> 'eligible'),1);
    const stored=(await db.query(`SELECT state,notice_status FROM ${ops}.recipient_watches WHERE id=$1`,[unavailableNotice.id])).rows[0];
    assert.deepEqual(stored,{state:'eligible',notice_status:'failed'});
    assert.equal(await processRecipientWatches(async()=>{throw Error('confirmed eligibility must not repeat');}),0);
   }finally{await db.query(`DROP TRIGGER fixture_fail_ready_notice ON ${n}.events; DROP FUNCTION ${n}.fixture_fail_ready_notice()`);}
   assert.deepEqual(await counts(),before);
  }finally{
   http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));
   for(const key of ['PLATFORM_OPERATING_MODE','RECIPIENT_WATCHLIST_ENABLED','SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED','RECIPIENT_READY_PUSH_ENABLED']){
    if(prior[key]===undefined)delete process.env[key];else process.env[key]=prior[key];
   }
  }
 });
 }finally{await pool?.end();await control.query(`DROP DATABASE ${name} WITH (FORCE)`);await control.end();for(const key of ['DATABASE_URL','DATABASE_SSL','MYSTERY_TEST_DATABASE_OPT_IN','WEB_PUSH_ENABLED','WEB_PUSH_VAPID_PUBLIC_KEY','WEB_PUSH_VAPID_PRIVATE_KEY','WEB_PUSH_VAPID_SUBJECT','WEB_PUSH_STORAGE_KEY']){if(original[key]===undefined)delete process.env[key];else process.env[key]=original[key];}}
});
