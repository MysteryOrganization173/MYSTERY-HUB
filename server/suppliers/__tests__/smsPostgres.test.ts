import express from 'express';
import {smsPublicRouter,smsAdminRouter} from '../../sms/routes.js';
import assert from 'node:assert/strict';import {test,mock} from 'node:test';import {readFileSync} from 'node:fs';import {randomUUID,createHmac} from 'node:crypto';import pg from 'pg';
import {getPool,initDatabase} from '../../db/connection.js';import {assertSafeTestDatabase} from '../../utils/environment.js';import {AuthStore} from '../../db/authStore.js';import {OrdersStore} from '../../db/ordersStore.js';
import {AdminAuditStore} from '../../db/adminAuditStore.js';
import {collectStaffOperationalAlerts} from '../../services/staffOperationalAlerts.js';
import {collectStaffSmsEscalations,setStaffSmsConsent,staffSmsReadiness} from '../../sms/staffEscalation.js';
import {SmsService,applyReport} from '../../sms/service.js';import {smsInstalled,smsTransaction} from '../../sms/store.js';import {smsTick,claimSms,expandSmsEvents,startSmsWorker,persistSmsOutcome,reconcileSms} from '../../sms/worker.js';import {ArkeselClient,arkeselConfig,canonicalCallback,signingFingerprint} from '../../sms/arkesel.js';import {resolveAudience,digest,suppressed,suppressedNumbers} from '../../sms/policy.js';
import {contactUser,contactOrder} from './fixtures/contactHub.js';
const url=process.env.MYSTERY_SMS_POSTGRES_URL;
test('native SMS storage, approvals, event capture, crash boundaries and financial isolation',{skip:!url},async t=>{
 assert.equal(process.env.DATABASE_URL,undefined);assertSafeTestDatabase({NODE_ENV:'test',DATABASE_URL:url,MYSTERY_TEST_DATABASE_OPT_IN:'true'});
 const observer=new pg.Pool({connectionString:url,ssl:false}),saved={...process.env};let apiCalls=0;
 const api={balance:async()=>({smsCredits:10000,mainBalance:'GHS 0.00',observedAt:new Date().toISOString()}),send:async(_body:string,phones:string[])=>{apiCalls++;return phones.map(phone=>({phone,id:randomUUID(),state:'accepted'}));},reports:async()=>[]} as any;
 try{assert.equal((await observer.query("SELECT to_regclass('public.users') AS t")).rows[0].t,null);Object.assign(process.env,{DATABASE_URL:url,DATABASE_SSL:'false',NODE_ENV:'test',MYSTERY_TEST_DATABASE_OPT_IN:'true'});await initDatabase();const db=getPool()!;
  const admin='sms-admin',buyer='sms-buyer';for(const u of [contactUser(admin,{role:'admin'}),contactUser(buyer,{phone:'0591234567'})])await AuthStore.createUser({id:u.id,name:u.name,email:u.email,phone:u.phone,passwordHash:'synthetic',role:u.role,status:u.status});await AuthStore.createSession(admin,'sms-fixture-session');
  await t.test('missing migration and absent credentials remain dormant, no network or startup requirement',async()=>{assert.equal(await smsInstalled(),false);const r=await SmsService.readiness();assert.equal(r.installed,false);assert.equal(r.sendReady,false);assert.equal((await smsTick(api) as any).disabled,true);startSmsWorker()();assert.equal(apiCalls,0);await assert.rejects(()=>SmsService.preview(admin,{}),/migration/);});
  const sql=readFileSync(new URL('../../db/smsCommunicationsV1.sql',import.meta.url),'utf8');await db.query(sql);await db.query(sql);
  await t.test('manual schema reruns preserve default gates, RLS and no-client privileges',async()=>{const ready=await SmsService.readiness();assert.equal(ready.installed,true);assert.equal(ready.paused,true);assert.equal(ready.autoEnabled,false);const rows=(await db.query("SELECT relrowsecurity FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='mysteryhub_sms' AND relkind='r'")).rows;assert.ok(rows.length>=10&&rows.every(r=>r.relrowsecurity));const c=await observer.connect();try{await c.query('BEGIN');await c.query('SET LOCAL ROLE anon');await assert.rejects(()=>c.query('SELECT * FROM mysteryhub_sms.messages'),/permission denied/);}finally{await c.query('ROLLBACK');c.release();}});
  const now=new Date().toISOString();const order=contactOrder(buyer,0,{created_at:now,updated_at:now,paid_at:now,delivered_at:now});await OrdersStore.createOrder(order);
  const previewInput={filters:{source:'registered'},purpose:'operational',templateId:'support',templateVersion:1,body:'Mystery Hub support: see https://mysterybundlehub.com/help for current contacts.'};
  await t.test('review binds actor, message, full audience and opt-outs; disabled send can save only a prepared draft',async()=>{const p=await SmsService.preview(admin,previewInput);assert.equal(p.unique,1);assert.equal(p.credits,null);await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:randomUUID(),confirmed:true,queue:true}),/disabled/);const id=randomUUID(),r=await SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:id,confirmed:true,queue:false});assert.equal(r.state,'draft');assert.equal((await SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:id,confirmed:true,queue:false})).id,r.id);assert.equal(apiCalls,0);});
  await t.test('new marketing grants are SMS-only, purpose-specific and never inferred from Web Push',async()=>{const p=await SmsService.preview(admin,{...previewInput,purpose:'marketing',templateId:'return'});assert.equal(p.unique,0);await SmsService.preferences(buyer,{marketing:true,transactional:true,confirmed:true});assert.equal((await SmsService.preview(admin,{...previewInput,purpose:'marketing',templateId:'return'})).unique,1);await SmsService.preferences(buyer,{marketing:false,transactional:true,confirmed:true});assert.equal((await SmsService.preview(admin,{...previewInput,purpose:'marketing',templateId:'return'})).unique,0);});
  await t.test('batched audience permission reads match individual rules without per-contact SQL',async()=>{
   const c=await db.connect();await c.query('BEGIN');
   try{
    await c.query("INSERT INTO waitlist(id,service_key,service_title,channel,contact,contact_normalized,user_id,status) VALUES($1,'sms_fixture','Fixture','sms','0201234567','+233201234567',$2,'unsubscribed')",[randomUUID(),admin]);
    await c.query('INSERT INTO mysteryhub_notifications.preferences(user_id,transactional,marketing) VALUES($1,false,false) ON CONFLICT(user_id) DO UPDATE SET transactional=false',[buyer]);
    for(const [user,purpose,granted] of [[admin,'transactional',true],[admin,'marketing',true],[buyer,'marketing',false],[admin,'marketing',true]])await c.query("INSERT INTO mysteryhub_sms.consents(user_id,phone,purpose,granted,source) VALUES($1,'+233501234567',$2,$3,'account_sms_settings')",[user,purpose,granted]);
    const targets=[{phone:'+233591234567',userId:buyer},{phone:'+233241234567',userId:admin},{phone:'+233501234567',userId:null}];
    for(const purpose of ['operational','marketing'] as const){let reads=0;const counted={query:(...args:any[])=>{reads++;return (c.query as any).apply(c,args);}} as any;const blocked=await suppressedNumbers(counted,[...targets,...Array.from({length:500},(_,i)=>({phone:'+23355'+String(i).padStart(7,'0')}))],purpose);assert.equal(reads,4);for(const r of targets)assert.equal(blocked.has(r.phone),await suppressed(c,r.phone,r.userId,purpose));assert.equal(blocked.has(targets[0].phone),purpose==='marketing');assert.equal(blocked.has(targets[1].phone),true);assert.equal(blocked.has(targets[2].phone),purpose==='marketing');}
    await c.query('UPDATE orders SET recipient_phone=$1 WHERE id=$2',['0591234567',order.id]);
    await c.query("INSERT INTO mysteryhub_sms.consents(user_id,phone,purpose,granted,source) VALUES($1,'+233591234567','marketing',true,'account_sms_settings')",[buyer]);
    await c.query('UPDATE mysteryhub_notifications.preferences SET transactional=true WHERE user_id=$1',[buyer]);
    for(const source of ['registered','recipient','all'])assert.equal((await resolveAudience(c,{...previewInput,filters:{source},purpose:'marketing',templateId:'return'})).recipients.length,1,'Control grant must be eligible before the legacy opt-out');
    await c.query("INSERT INTO waitlist(id,service_key,service_title,channel,contact,contact_normalized,user_id,status) VALUES($1,'sms_fixture_buyer','Fixture','sms','0201234567','+233201234567',$2,'unsubscribed')",[randomUUID(),buyer]);
    for(const source of ['registered','recipient','all']){const audience=await resolveAudience(c,{...previewInput,filters:{source},purpose:'marketing',templateId:'return'});assert.equal(audience.recipients.length,0,'User-ID-only opt-out is inherited by '+source+' despite later marketing grant');}
   }finally{await c.query('ROLLBACK');c.release();}
  });
  Object.assign(process.env,{ARKESEL_API_KEY:'synthetic-fixture-key',ARKESEL_SENDER_ID:'MYSTERY HUB',ARKESEL_SMS_ENABLED:'true',ARKESEL_SANDBOX_MODE:'true',ARKESEL_TEST_ONLY:'false',ARKESEL_WORKER_ENABLED:'true',ARKESEL_AUTO_SMS_ENABLED:'true',ARKESEL_WEBHOOK_SECRET:'synthetic-webhook-fixture'});
  await db.query('UPDATE mysteryhub_sms.settings SET balance=$1,last_balance_at=now() WHERE id=true',[JSON.stringify({smsCredits:10000,mainBalance:'GHS 0.00',_configFingerprint:signingFingerprint()})]);
  let readiness=await SmsService.readiness();await SmsService.settings(admin,{paused:false,autoEnabled:false,recipientUpdates:false,autoTypes:['order_processing','order_delivered','delivery_attention'],expectedRevision:readiness.settingsRevision,confirmed:true});
  const queue=async(body='Reviewed operational fixture',purpose='operational')=>{const p=await SmsService.preview(admin,{...previewInput,body,purpose});const r=await SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:randomUUID(),confirmed:true,queue:true});return (await db.query('SELECT * FROM mysteryhub_sms.messages WHERE campaign_id=$1',[r.id])).rows[0];};
  await t.test('Main Balance cannot fund a campaign and stale SMS credits cannot authorize it',async()=>{
   const current=(await db.query('SELECT balance FROM mysteryhub_sms.settings WHERE id')).rows[0].balance;
   try{
    await db.query('UPDATE mysteryhub_sms.settings SET balance=$1,last_balance_at=now() WHERE id',[JSON.stringify({...current,smsCredits:10,mainBalance:'GHS 9999.00'})]);
    await assert.rejects(()=>queue('Reserve is protected'),/Insufficient Arkesel credits/);
    await db.query("UPDATE mysteryhub_sms.settings SET balance=$1,last_balance_at=now()-interval '10 minutes' WHERE id",[JSON.stringify(current)]);
    await assert.rejects(()=>queue('Balance is stale'),/Check current Arkesel credits/);
    assert.equal(await claimSms(10000),null);
   }finally{await db.query('UPDATE mysteryhub_sms.settings SET balance=$1,last_balance_at=now() WHERE id',[JSON.stringify(current)]);}
  });
  await t.test('a prepared draft needs no send confirmation and creates no deliveries',async()=>{
   const p=await SmsService.preview(admin,{...previewInput,body:'Prepared only'});
   const request={previewId:p.id,requestId:randomUUID(),confirmed:false};
   assert.equal(new Date(p.expiresAt).valueOf(),(await db.query('SELECT expires_at FROM mysteryhub_sms.previews WHERE id=$1',[p.id])).rows[0].expires_at.valueOf());
   await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{...request,queue:true}),/confirmation/);
   const draft=await SmsService.campaign(admin,'sms-fixture-session',{...request,queue:false});
   assert.equal(draft.state,'draft');
   assert.deepEqual((await db.query('SELECT state, network_started_at FROM mysteryhub_sms.messages WHERE campaign_id=$1',[draft.id])).rows,[{state:'draft',network_started_at:null}]);
   assert.equal(await claimSms(10000),null,'draft recipients are ineligible for delivery');
   await db.query("DELETE FROM mysteryhub_sms.messages WHERE campaign_id=$1 AND state='draft'",[draft.id]);
   await db.query('DELETE FROM mysteryhub_sms.campaigns WHERE id=$1',[draft.id]);
  });
  await t.test('idle SMS skips claims and repeated credit calls, then sends new work on the next tick',async()=>{
   let credits=0;
   const idle={...api,balance:async()=>{credits++;return api.balance();}};
   const before=(await db.query('SELECT count(*)::int n FROM mysteryhub_sms.attempts')).rows[0].n;
   assert.deepEqual(await smsTick(idle),{idle:true});
   assert.deepEqual(await smsTick(idle),{idle:true});
   assert.equal(credits,0);
   assert.equal((await db.query('SELECT count(*)::int n FROM mysteryhub_sms.attempts')).rows[0].n,before);
   await db.query("UPDATE mysteryhub_sms.settings SET last_balance_at=now()-interval '2 minutes' WHERE id");
   assert.deepEqual(await smsTick(idle),{idle:true});
   assert.equal(credits,1);
   const m=await queue('New work after idle');
   const savedCap=process.env.ARKESEL_AUTO_DAILY_CREDITS;
   process.env.ARKESEL_AUTO_DAILY_CREDITS='0';
   const status=await SmsService.readiness();
   assert.equal(status.automaticActivationReady,false);
   assert.equal(status.sendReady,true);
   await assert.rejects(()=>SmsService.settings(admin,{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:status.autoTypes,expectedRevision:status.settingsRevision,confirmed:true}),/daily SMS limits/);
   assert.equal(await claimSms(10),null,'retains the shared low-credit reserve');
   let sends=0;
   await smsTick({...idle,send:async(_text:string,phones:string[])=>{
    sends++;
    return phones.map(phone=>({phone,id:randomUUID(),state:'accepted'}));
   }});
   if(savedCap===undefined)delete process.env.ARKESEL_AUTO_DAILY_CREDITS;
   else process.env.ARKESEL_AUTO_DAILY_CREDITS=savedCap;
   assert.equal(credits,2);
   assert.equal(sends,1);
   assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'accepted');
   await db.query('DELETE FROM mysteryhub_sms.attempts WHERE message_id=$1',[m.id]);
   await db.query('DELETE FROM mysteryhub_sms.messages WHERE id=$1',[m.id]);
   await db.query('DELETE FROM mysteryhub_sms.campaigns WHERE id=$1',[m.campaign_id]);
  });
  await t.test('live verification is bound to both key and secret; configuration changes block settings, queue and claim',async()=>{
   const previous={...process.env};let queued:string|undefined;
   try{
    Object.assign(process.env,{ARKESEL_SANDBOX_MODE:'false',ARKESEL_SENDER_APPROVED:'true',ARKESEL_LIVE_APPROVED:'true'});
    const settings=()=>SmsService.settings(admin,{paused:false,autoEnabled:false,recipientUpdates:false,autoTypes:['order_processing','order_delivered','delivery_attention'],expectedRevision:0,confirmed:true});
    await assert.rejects(settings,/signing secret/);
    await db.query('UPDATE mysteryhub_sms.settings SET signing_fingerprint=$1,signing_verified_at=now() WHERE id=true',[signingFingerprint()]);
    assert.equal((await SmsService.readiness()).providerSigningVerified,true);
    queued=(await queue('Synthetic live approval gate fixture')).id;
    process.env.ARKESEL_API_KEY='changed-synthetic-fixture-key';
    assert.equal((await SmsService.readiness()).providerSigningVerified,false);assert.equal((await SmsService.readiness()).sendReady,false);
    await assert.rejects(settings,/signing secret/);await assert.rejects(()=>queue('Changed key must block a new live intent'),/signing verification/);assert.equal(await claimSms(10000),null);
    process.env.ARKESEL_API_KEY=previous.ARKESEL_API_KEY;process.env.ARKESEL_WEBHOOK_SECRET='changed-synthetic-signing-secret';
    assert.equal((await SmsService.readiness()).providerSigningVerified,false);assert.equal(await claimSms(10000),null);assert.equal(apiCalls,0);
   }finally{if(queued)await db.query("UPDATE mysteryhub_sms.messages SET state='cancelled' WHERE id=$1",[queued]);await db.query('UPDATE mysteryhub_sms.settings SET signing_fingerprint=NULL,signing_verified_at=NULL WHERE id=true');for(const k of Object.keys(process.env))if(!(k in previous))delete process.env[k];Object.assign(process.env,previous);}
  });
  await t.test('parallel workers claim only once; persisted marker precedes injected provider request',async()=>{const m=await queue();const checking={...api,send:async(body:string,phones:string[])=>{const stored=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0];assert.equal(stored.state,'submission_started');assert.ok(stored.network_started_at);assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.attempts WHERE message_id=$1',[m.id])).rows[0].n,1);return api.send(body,phones);}};await Promise.all([smsTick(checking),smsTick(checking)]);assert.equal(apiCalls,1);assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'accepted');});
  await t.test('timeout or process crash after submission start stays uncertain across restart and never retries',async()=>{const m=await queue('A second reviewed fixture');let calls=0;await smsTick({...api,send:async()=>{calls++;throw Error('Synthetic reset after possible acceptance');}});await smsTick(api);assert.equal(calls,1);assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'uncertain');const crash=await queue('Crash boundary fixture');const claimed=await claimSms(10000);assert.equal(claimed.id,crash.id);await db.query("UPDATE mysteryhub_sms.messages SET lease_until=now()-interval '1 second' WHERE id=$1",[crash.id]);await claimSms(10000);assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[crash.id])).rows[0].state,'uncertain');assert.equal(apiCalls,1);});
  await t.test('revoked session, changed consent and cancellation stop queued messages before any POST',async()=>{const m=await queue('Session boundary fixture');await AuthStore.revokeSession('sms-fixture-session');await smsTick(api);assert.equal(apiCalls,1);assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'cancelled');await AuthStore.createSession(admin,'sms-fixture-session');const p=await SmsService.preview(admin,previewInput);await SmsService.preferences(buyer,{marketing:false,transactional:false,confirmed:true});await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:randomUUID(),confirmed:true,queue:true}),/changed|eligible/);await SmsService.preferences(buyer,{marketing:false,transactional:true,confirmed:true});});
  await t.test('provider reports are deduplicated, reject mismatched recipient and cannot regress delivered',async()=>{const m=(await db.query("SELECT * FROM mysteryhub_sms.messages WHERE state='accepted' LIMIT 1")).rows[0];const ts=Math.floor(Date.now()/1000);await smsTransaction(c=>applyReport(c,m.provider_id,'DELIVERED',ts,{webhookId:randomUUID(),digest:'report-fixture-1',phone:m.recipient,segments:1}));assert.equal((await smsTransaction(c=>applyReport(c,m.provider_id,'DELIVERED',ts,{webhookId:randomUUID(),digest:'report-fixture-1'}))).duplicate,true);await smsTransaction(c=>applyReport(c,m.provider_id,'QUEUED',ts+1,{digest:'report-fixture-2'}));assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'delivered');await assert.rejects(()=>smsTransaction(c=>applyReport(c,m.provider_id,'DELIVERED',ts,{digest:'bad-recipient',phone:'+233241234567'})),/identity/);});
  await t.test('locked transactional templates and factual order states cannot be overwritten',async()=>{await assert.rejects(()=>SmsService.templates(admin,{id:'payment_confirmed',title:'unsafe',body:'An invented delivery',purpose:'operational',enabled:true,expectedVersion:1}),/locked/);await assert.rejects(()=>smsTransaction(c=>resolveAudience(c,{purpose:'transactional',templateId:'order_processing',templateVersion:1,orderId:order.id})),/acceptance/);const delivery=await smsTransaction(c=>resolveAudience(c,{purpose:'transactional',templateId:'order_delivered',templateVersion:1,orderId:order.id}));assert.equal(delivery.recipients[0].phone,'+233591234567');assert.ok(delivery.body.includes(order.bundle_size_snapshot));assert.ok(!delivery.body.includes('recorded fulfillment evidence'));});
  await t.test('cutoff excludes historical orders; repeated new verified events produce one intent per purpose',async()=>{readiness=await SmsService.readiness();await SmsService.settings(admin,{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:['order_processing','order_delivered','delivery_attention'],expectedRevision:readiness.settingsRevision,confirmed:true});const count=(await db.query("SELECT count(*)::int AS n FROM mysteryhub_sms.messages WHERE origin='automatic'")).rows[0].n;await expandSmsEvents();assert.equal((await db.query("SELECT count(*)::int AS n FROM mysteryhub_sms.messages WHERE origin='automatic'")).rows[0].n,count);const at=new Date().toISOString(),fresh=contactOrder(buyer,0,{created_at:at,updated_at:at,paid_at:at,delivered_at:at});await OrdersStore.createOrder(fresh);await Promise.all([expandSmsEvents(),expandSmsEvents()]);const rows=(await db.query("SELECT * FROM mysteryhub_sms.messages WHERE order_id=$1 AND origin='automatic'",[fresh.id])).rows;assert.equal(rows.length,1);assert.equal(rows[0].context.templateId,'order_delivered');assert.equal(new Set(rows.map(r=>r.event_key)).size,1);});
  await t.test('reseller orders are excluded and guest recipients receive neutral order status',async()=>{const at=new Date().toISOString(),store=contactOrder(buyer,0,{created_at:at,updated_at:at,paid_at:at,delivered_at:at,store_context:{channel:'website_store',ownerId:'seller',siteId:'site'} as any});await OrdersStore.createOrder(store);await expandSmsEvents();assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.messages WHERE order_id=$1',[store.id])).rows[0].n,0);const guest=contactOrder(null,0,{created_at:at,updated_at:at,paid_at:at,delivered_at:at,recipient_phone:'0241234567'});await OrdersStore.createOrder(guest);await expandSmsEvents();const guestMessages=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE order_id=$1',[guest.id])).rows;assert.equal(guestMessages.length,1);assert.equal(guestMessages[0].recipient,'+233241234567');assert.match(guestMessages[0].body,/^A /);});
  await t.test('fresh reactivation cutoff does not backfill orders or queued auto messages from a paused interval',async()=>{
   let r=await SmsService.readiness();await SmsService.settings(admin,{paused:true,autoEnabled:false,recipientUpdates:false,autoTypes:r.autoTypes,expectedRevision:r.settingsRevision,confirmed:true});
   const at=new Date().toISOString(),old=contactOrder(buyer,0,{created_at:at,updated_at:at,paid_at:at,delivered_at:at});await OrdersStore.createOrder(old);await db.query("UPDATE mysteryhub_sms.settings SET cutoff=now()-interval '1 day'");r=await SmsService.readiness();
   await SmsService.settings(admin,{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:r.autoTypes,expectedRevision:r.settingsRevision,confirmed:true});await expandSmsEvents();assert.equal((await db.query("SELECT count(*)::int AS n FROM mysteryhub_sms.messages WHERE order_id=$1 AND origin='automatic'",[old.id])).rows[0].n,0);
  });
  await t.test('invalid/future order evidence and pending payment cannot create truthful transaction copy',async()=>{
   for(const extra of [{status:'pending_payment',payment_status:'pending',paid_at:null,delivered_at:null},{delivered_at:'2099-01-01T00:00:00Z'}]){const o=contactOrder(buyer,0,extra as any);await OrdersStore.createOrder(o);await assert.rejects(()=>smsTransaction(c=>resolveAudience(c,{purpose:'transactional',templateId:'order_delivered',templateVersion:1,orderId:o.id})),/evidence/);}
  });
  await t.test('an acknowledged-lost storage commit plus delivery callback cannot be demoted by fallback',async()=>{
   await db.query("UPDATE mysteryhub_sms.messages SET state='cancelled' WHERE state='queued'");const m=await queue('Commit boundary fixture'),claimed=await claimSms(10000),provider=randomUUID();assert.equal(claimed.id,m.id);
   const commitLost=async(fn:any)=>{await smsTransaction(fn);await smsTransaction(c=>applyReport(c,provider,'DELIVERED',Math.floor(Date.now()/1000),{digest:'commit-delivery-fixture'}));throw Error('Synthetic COMMIT acknowledgement lost');};
   await persistSmsOutcome(claimed,'accepted',provider,null,commitLost,db);assert.equal((await db.query('SELECT state FROM mysteryhub_sms.messages WHERE id=$1',[m.id])).rows[0].state,'delivered');
  });
  await t.test('midnight unresolved credit reservations remain global across concurrent claims',async()=>{
   await db.query("UPDATE mysteryhub_sms.messages SET state='cancelled' WHERE state='queued'");await db.query('UPDATE mysteryhub_sms.messages SET network_started_at=NULL');const old=await queue('Pending cost boundary');await db.query("UPDATE mysteryhub_sms.messages SET state='uncertain',estimated_segments=20,network_started_at=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'-interval '1 second' WHERE id=$1",[old.id]);
   await queue('Reserved claim one');await queue('Reserved claim two');assert.equal(await claimSms(30),null);const results=await Promise.all([claimSms(31),claimSms(31)]);assert.equal(results.filter(Boolean).length,1);
  });
  await t.test('guest capture failure cannot roll back an order and is repairable from current truth',async()=>{
   await db.query('ALTER TABLE mysteryhub_sms.guest_events ADD CONSTRAINT synthetic_capture_failure CHECK(false) NOT VALID');const at=new Date().toISOString(),guest=contactOrder(null,0,{created_at:at,updated_at:at,paid_at:at,delivered_at:at});await OrdersStore.createOrder(guest);assert.ok(await OrdersStore.findOrder(guest.id));assert.ok((await SmsService.readiness()).captureErrorAt);await db.query('ALTER TABLE mysteryhub_sms.guest_events DROP CONSTRAINT synthetic_capture_failure');await expandSmsEvents();assert.ok((await db.query('SELECT id FROM mysteryhub_sms.guest_events WHERE order_id=$1',[guest.id])).rowCount);
  });
  await t.test('review expiry/audit failure/retention and minimal message context fail safely',async()=>{
   const p=await SmsService.preview(admin,previewInput);await db.query("UPDATE mysteryhub_sms.previews SET expires_at=now()-interval '1 second' WHERE id=$1",[p.id]);await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:randomUUID(),confirmed:true,queue:true}),/expired/);
   const fresh=await SmsService.preview(admin,previewInput),before=(await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.campaigns')).rows[0].n;const audit=mock.method(AdminAuditStore,'record',async()=>{throw Error('Synthetic audit storage failure');});try{await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{previewId:fresh.id,requestId:randomUUID(),confirmed:true,queue:false}),/audit storage/);}finally{audit.mock.restore();}assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.campaigns')).rows[0].n,before);
   const messages=(await db.query('SELECT id,context FROM mysteryhub_sms.messages')).rows;assert.ok(messages.every(m=>!m.context.input&&!m.context.numbers));const stale=messages[0];await db.query("UPDATE mysteryhub_sms.messages SET created_at=now()-interval '181 days' WHERE id=$1",[stale.id]);await SmsService.prune(admin);const redacted=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE id=$1',[stale.id])).rows[0];assert.equal(redacted.body,'');assert.equal(redacted.recipient,'REDACTED');assert.equal(redacted.user_id,null);assert.equal(redacted.redacted,true);
  });
  await t.test('real HTTP callback signing, replay identity, recipient matching and stale/unknown status handling',async()=>{
   const provider=randomUUID();await db.query("INSERT INTO mysteryhub_sms.messages(event_key,purpose,origin,recipient,body,sender,sandbox,state,provider_id,estimated_segments) VALUES($1,'operational','manual','+233591234567','Signed callback fixture','MYSTERY HUB',true,'accepted',$2,1)",[randomUUID(),provider]);
   const app=express();app.use('/sms',smsPublicRouter);const server=app.listen(0,'127.0.0.1');await new Promise<void>(r=>server.once('listening',r));const base='http://127.0.0.1:'+(server.address() as any).port+'/sms/arkesel/callback';
   const call=async(query:Record<string,string>,ts=Math.floor(Date.now()/1000),webhookId=randomUUID())=>{const signature=createHmac('sha256',process.env.ARKESEL_WEBHOOK_SECRET!).update(String(ts)+'.'+canonicalCallback(query)).digest('hex');return fetch(base+'?'+new URLSearchParams(query),{headers:{'X-Arkesel-Webhook-Timestamp':String(ts),'X-Arkesel-Webhook-Signature':'v1='+signature,'X-Arkesel-Webhook-Id':webhookId}});};
   try{const ts=Math.floor(Date.now()/1000);
    assert.equal((await call({sms_id:provider,status:'SUBMITTED'},ts-2)).status,200);
    assert.equal((await call({sms_id:provider,status:'FUTURE_UNDOCUMENTED'},ts)).status,200);
    let m=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE provider_id=$1',[provider])).rows[0];
    assert.equal(m.state,'accepted');assert.equal(m.provider_status,'SUBMITTED');assert.equal(m.error_code,'UNKNOWN_PROVIDER_STATUS');
    assert.equal((await call({sms_id:provider,status:'QUEUED'},ts-3)).status,200);
    assert.equal((await db.query('SELECT provider_status FROM mysteryhub_sms.messages WHERE provider_id=$1',[provider])).rows[0].provider_status,'SUBMITTED');
    const q={sms_id:provider,status:'DELIVERED'};assert.equal((await call(q,ts)).status,200);assert.equal((await (await call(q,ts)).json()).duplicate,true);assert.equal((await call(q,ts-301)).status,401);assert.equal((await call({...q,recipient:'0241234567'},ts)).status,409);m=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE provider_id=$1',[provider])).rows[0];assert.equal(m.state,'delivered');
    assert.equal((await call({sms_id:provider,status:'FUTURE_UNDOCUMENTED'},ts+1)).status,200);
    m=(await db.query('SELECT * FROM mysteryhub_sms.messages WHERE provider_id=$1',[provider])).rows[0];
    assert.equal(m.state,'delivered');assert.equal(m.provider_status,'DELIVERED');assert.equal(m.error_code,'UNKNOWN_PROVIDER_STATUS');assert.equal(Number(m.last_observed),ts);
   }finally{await new Promise<void>(r=>server.close(()=>r()));}
  });
  await t.test('a malformed recipient cannot change its message or block other valid batch reports',async()=>{
   const invalid=randomUUID(),valid=randomUUID();
   for(const provider of [invalid,valid])await db.query(
    "INSERT INTO mysteryhub_sms.messages(event_key,purpose,origin,recipient,body,sender,sandbox,state,provider_id,estimated_segments,updated_at) VALUES($1,'operational','manual','+233591234567','Report fixture','MYSTERY HUB',true,'accepted',$2,1,now()-interval '1 day')",
    [randomUUID(),provider]);
   const api=new ArkeselClient(arkeselConfig,async()=>Response.json({status:'success',data:{
    [invalid]:{recipient:'not a phone',status:'DELIVERED'},[valid]:{recipient:'233591234567',status:'DELIVERED'},
   }}));
   await reconcileSms(api);
   const states=(await db.query('SELECT provider_id,state FROM mysteryhub_sms.messages WHERE provider_id=ANY($1::text[])',[[invalid,valid]])).rows;
   assert.equal(states.find(row=>row.provider_id===invalid)?.state,'accepted');
   assert.equal(states.find(row=>row.provider_id===valid)?.state,'delivered');
  });
  await t.test('template versions, stale edits and purpose mismatches require another review',async()=>{
   const id='custom-'+randomUUID();await SmsService.templates(admin,{id,title:'Reusable fixture',body:'A safe generic service update.',purpose:'operational',enabled:true});const p=await SmsService.preview(admin,{...previewInput,templateId:id,templateVersion:1});await SmsService.templates(admin,{id,title:'Reusable fixture',body:'A revised generic service update.',purpose:'operational',enabled:true,expectedVersion:1});await assert.rejects(()=>SmsService.campaign(admin,'sms-fixture-session',{previewId:p.id,requestId:randomUUID(),confirmed:true,queue:false}),/Template changed/);await assert.rejects(()=>SmsService.templates(admin,{id,title:'Stale',body:'Stale generic copy.',purpose:'operational',enabled:true,expectedVersion:1}),/changed/);assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.template_versions WHERE template_id=$1',[id])).rows[0].n,2);
  });
  await t.test('server-disabled interval records an inactive policy and prevents provider checks while paused',async()=>{
   process.env.ARKESEL_SMS_ENABLED='false';const stop=startSmsWorker();stop();for(let i=0;i<20;i++){if((await SmsService.readiness()).paused)break;await new Promise(r=>setTimeout(r,10));}assert.equal((await SmsService.readiness()).paused,true);assert.equal((await SmsService.readiness()).autoEnabled,false);process.env.ARKESEL_SMS_ENABLED='true';let reads=0;const result=await smsTick({...api,balance:async()=>{reads++;return api.balance();}});assert.equal(result.paused,true);assert.equal(reads,0);
  });
  await t.test('manual pause rollback artifact preserves history and existing order access',async()=>{const before=(await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.messages')).rows[0].n;await db.query(readFileSync(new URL('../../db/smsCommunicationsV1.pause.sql',import.meta.url),'utf8'));assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_sms.messages')).rows[0].n,before);assert.ok(await OrdersStore.findOrder(order.id));assert.equal((await SmsService.readiness()).paused,true);});
  await t.test('staff SMS uses explicit masked consent, critical acknowledgement timeout, budget and the shared protected outbox',async()=>{
   assert.equal((await staffSmsReadiness(admin)).configured,false);
   for(const file of ['staffOperationalAlertsV1.sql','staffOperationalSmsV1.sql','staffOperationalSmsV1.sql'])
    await db.query(readFileSync(new URL('../../db/'+file,import.meta.url),'utf8'));
   const earlier=new Date(Date.now()-2*60*60_000).toISOString();
   Object.assign(process.env,{STAFF_OPERATIONAL_PUSH_ENABLED:'true',STAFF_OPERATIONAL_PUSH_START_AT:earlier,
    STAFF_OPERATIONAL_SMS_ENABLED:'true',STAFF_OPERATIONAL_SMS_ADMIN_ID:admin,STAFF_OPERATIONAL_SMS_RECIPIENT:'0245556666',
    STAFF_OPERATIONAL_SMS_ACK_MINUTES:'10',STAFF_OPERATIONAL_SMS_DAILY_SEGMENTS:'1',
    ARKESEL_SMS_ENABLED:'true',ARKESEL_SANDBOX_MODE:'true',ARKESEL_TEST_ONLY:'false',ARKESEL_WORKER_ENABLED:'true'});
   await db.query('UPDATE mysteryhub_notifications.settings SET paused=false WHERE id');
   await db.query('UPDATE mysteryhub_sms.settings SET paused=false,auto_enabled=false WHERE id');
   assert.equal(await collectStaffSmsEscalations(),0);
   await assert.rejects(()=>setStaffSmsConsent(admin,'wrong-session',true,true),/Admin session/);
   await assert.rejects(()=>setStaffSmsConsent(admin,'sms-fixture-session',true,false),/Confirm/);
   await setStaffSmsConsent(admin,'sms-fixture-session',true,true);
   await db.query('UPDATE mysteryhub_notifications.staff_sms_consents SET recorded_at=$1 WHERE user_id=$2',[earlier,admin]);
   const readiness=await staffSmsReadiness(admin);assert.equal(readiness.ready,true);
   assert.equal(readiness.mask,'•••• 6666');assert.doesNotMatch(JSON.stringify(readiness),/0245556666|233245556666/);
   assert.equal((await staffSmsReadiness(buyer)).configured,false);
   const paid=contactOrder(buyer,0,{status:'queued',payment_status:'success',failure_reason:'supplier_funding_unavailable',
    paid_at:earlier,submitted_at:null,delivered_at:null});await OrdersStore.createOrder({...paid,updated_at:new Date().toISOString()});
   const add=async(label:string,interval:string)=>{const id=randomUUID();
    await db.query(`INSERT INTO mysteryhub_notifications.events(id,user_id,order_id,event_key,template_id,label,expanded_at,created_at)
      VALUES($1,$2,$3,$4,'staff-operational-v1',$5,now(),now()-$6::interval)`,[id,admin,paid.id,'fixture-'+id,label,interval]);return id;};
   await add('paid_order_failed','45 minutes');await add('supplier_uncertain','1 minute');
   assert.equal(await collectStaffSmsEscalations(),0);
   assert.ok(await collectStaffOperationalAlerts()>0);
   const staff=(await db.query("SELECT id FROM mysteryhub_notifications.events WHERE order_id=$1 AND label='paid_funding_hold'",[paid.id])).rows[0];
   assert.equal((await db.query('SELECT count(*)::int AS n FROM mysteryhub_notifications.deliveries WHERE event_id=$1',[staff.id])).rows[0].n,0);
   await db.query("UPDATE mysteryhub_notifications.events SET created_at=now()-interval '30 minutes' WHERE id=$1",[staff.id]);
   const critical=staff.id;
   await db.query('UPDATE mysteryhub_notifications.settings SET paused=true WHERE id');
   assert.equal(await collectStaffSmsEscalations(),0);
   await db.query('UPDATE mysteryhub_notifications.settings SET paused=false WHERE id');
   assert.equal((await Promise.all([collectStaffSmsEscalations(),collectStaffSmsEscalations()])).reduce((a,b)=>a+b,0),1);
   await add('supplier_uncertain','25 minutes');
   assert.equal(await collectStaffSmsEscalations(),0);
   const message=(await db.query("SELECT * FROM mysteryhub_sms.messages WHERE event_key=$1",['staff-alert:'+critical])).rows[0];
   assert.equal(message.origin,'staff');assert.equal(message.order_id,null);assert.equal(message.estimated_segments,1);
   let sent=0;
   // Move the synthetic staff message before other queued test fixtures and send exclusively through a mock.
   await db.query("UPDATE mysteryhub_sms.messages SET created_at=now()-interval '1 hour' WHERE id=$1",[message.id]);
   const fixtureApi={...api,send:async(body:string,recipients:string[])=>{
    sent++;assert.doesNotMatch(body,/\d|MH-/);assert.deepEqual(recipients,['+233245556666']);
    return [{phone:recipients[0],id:randomUUID(),state:'accepted'}];
   }};
   assert.equal((await smsTick({...fixtureApi,balance:async()=>({smsCredits:0,mainBalance:'GHS 0.00',observedAt:new Date().toISOString()})})).idle,true);
   assert.equal(sent,0);
   await smsTick(fixtureApi);assert.equal(sent,1);
   assert.equal((await db.query("SELECT state FROM mysteryhub_sms.messages WHERE id=$1",[message.id])).rows[0].state,'accepted');
   const app=express();app.use(express.json());app.use('/sms-admin',smsAdminRouter);
   const http=app.listen(0,'127.0.0.1');await new Promise<void>(resolve=>http.once('listening',resolve));
   try{
    const base=`http://127.0.0.1:${(http.address() as any).port}/sms-admin`,headers={Authorization:'Bearer sms-fixture-session','Content-Type':'application/json'};
    const byId=await fetch(base+'/messages/'+message.id,{headers});assert.equal(byId.status,404);
    const history=await fetch(base+'/history',{method:'POST',headers,body:JSON.stringify({origin:'staff'})});
    assert.equal(history.status,200);assert.deepEqual((await history.json()).rows,[]);
   }finally{http.closeAllConnections();await new Promise<void>(resolve=>http.close(()=>resolve()));}
   await db.query('UPDATE mysteryhub_notifications.events SET opened_at=now() WHERE id=$1',[critical]);
   assert.equal(await collectStaffSmsEscalations(),0);
   await setStaffSmsConsent(admin,'sms-fixture-session',false,true);
   assert.equal((await staffSmsReadiness(admin)).enrolled,false);
   assert.equal(await collectStaffSmsEscalations(),0);
  });
  const money=(await db.query('SELECT (SELECT count(*)::int FROM finance_ledger) AS ledger,(SELECT count(*)::int FROM order_resolution_events) AS resolutions')).rows[0];assert.equal(money.ledger,0);assert.equal(money.resolutions,0);
 }finally{mock.restoreAll();await getPool()?.end();await observer.end();for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});
