import {observeSmsSender} from '../../sms/providerDiagnostics.js';
import {ArkeselClient,arkeselConfig,senderFingerprint,signingFingerprint} from '../../sms/arkesel.js';
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {randomUUID} from 'node:crypto';
import {getPool,initDatabase} from '../../db/connection.js';
import {assertSafeTestDatabase} from '../../utils/environment.js';
import {AuthStore} from '../../db/authStore.js';
import {FinanceStore} from '../../db/financeStore.js';
import {FinanceService} from '../../services/financeService.js';
import {PaystackServerService} from '../../services/paystackService.js';
import {loginAccount} from '../../services/accountSecurity.js';
import {hashPassword} from '../../utils/crypto.js';
import {AdminAssistedStore} from '../../db/adminAssistedStore.js';
import {orderSmsVisibility} from '../../sms/orderVisibility.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {contactOrder} from './fixtures/contactHub.js';
import {expandSmsEvents,smsTick,claimSms} from '../../sms/worker.js';
import {orderRecipients} from '../../sms/policy.js';
import {applyReport,SmsService} from '../../sms/service.js';
import {publishAutomaticTemplate} from '../../sms/templatePublishing.js';
import {transactionalMessage} from '../../sms/transactional.js';
import {withSmsRuntime} from '../../sms/runtime.js';
import {SMS_DEFAULT_AUTO_EVENTS} from '../../../shared/smsTransactional.js';
import {smsEstimate} from '../../../src/utils/manualSms.js';
const url=process.env.MYSTERY_SMS_EXPERIENCE_POSTGRES_URL;
test('SMS experience V2 native lifecycle, recipients and release policy',{skip:!url},async t=>{
  assert.equal(process.env.DATABASE_URL,undefined);assertSafeTestDatabase({NODE_ENV:'test',DATABASE_URL:url,MYSTERY_TEST_DATABASE_OPT_IN:'true'});
  const saved={...process.env};Object.assign(process.env,{DATABASE_URL:url,DATABASE_SSL:'false',NODE_ENV:'test',MYSTERY_TEST_DATABASE_OPT_IN:'true'});
  const db=getPool()!;let sends=0;const submitted:any[]=[];
  const api={balance:async()=>({smsCredits:10000,mainBalance:'GHS 0',observedAt:new Date().toISOString()}),send:async(body:string,phones:string[])=>{sends++;submitted.push({body,phones});return phones.map(phone=>({phone,id:randomUUID(),state:'accepted'}));}} as any;
  try{
    assert.equal((await db.query("SELECT to_regclass('public.users') AS t")).rows[0].t,null);await initDatabase();
    for(const file of ['smsCommunicationsV1.sql','smsPermissionsV2.sql'])await db.query(readFileSync(new URL('../../db/'+file,import.meta.url),'utf8'));
    for(const [id,role,phone] of [['v2-admin','admin',null],['v2-buyer','customer','0591234567']] as const)await AuthStore.createUser({id,name:id,email:null,phone,passwordHash:'synthetic',role:role as any});
    Object.assign(process.env,{ARKESEL_API_KEY:'synthetic-only',ARKESEL_SENDER_ID:'MYSTERY HUB',ARKESEL_SMS_ENABLED:'true',ARKESEL_AUTO_SMS_ENABLED:'true',ARKESEL_WORKER_ENABLED:'true',ARKESEL_SANDBOX_MODE:'true',ARKESEL_TEST_ONLY:'false'});
    const configure=async(types=[...SMS_DEFAULT_AUTO_EVENTS])=>db.query("UPDATE mysteryhub_sms.settings SET paused=false,auto_enabled=true,auto_types=$1,recipient_updates=false,cutoff=clock_timestamp()-interval '1 second'",[types]);
    await configure();
    const fresh=async(extra:any={})=>{const at=new Date().toISOString(),o=contactOrder('v2-buyer',0,{network:'telecel',created_at:at,updated_at:at,paid_at:at,submitted_at:at,delivered_at:null,status:'processing',recipient_phone:'0241234567',...extra});await OrdersStore.createOrder(o);if(extra.resolution_json)await db.query('UPDATE orders SET resolution_json=$1 WHERE id=$2',[extra.resolution_json,o.id]);return o;};
    const count=async(id:string,stage?:string)=>(await db.query("SELECT * FROM mysteryhub_sms.messages WHERE order_id=$1 AND ($2::text IS NULL OR context->>'templateId'=$2)",[id,stage||null])).rows;
    const clear=()=>db.query("UPDATE mysteryhub_sms.messages SET state='cancelled' WHERE state='queued'");
    await t.test('account buyer gets one processing message without SMS grant, push permission or recipient SMS',async()=>{
      await db.query("INSERT INTO mysteryhub_notifications.preferences(user_id,transactional,marketing) VALUES('v2-buyer',false,false)");
      const o=await fresh();await Promise.all([expandSmsEvents(),expandSmsEvents()]);const rows=await count(o.id);
      assert.equal(rows.length,1);assert.equal(rows[0].recipient,'+233591234567');assert.equal(rows[0].context.templateId,'order_processing');assert.match(rows[0].body,/Your 1GB Telecel.*processing/);assert.equal(smsEstimate(rows[0].body).segments,1);
      await smsTick(api);assert.equal(sends,1);assert.deepEqual(submitted[0].phones,['+233591234567']);
      await db.query("UPDATE orders SET status='delivered',delivered_at=now() WHERE id=$1",[o.id]);await expandSmsEvents();await smsTick(api);await expandSmsEvents();assert.equal((await count(o.id)).length,2);assert.match(submitted[1].body,/delivered successfully/);assert.equal(sends,2);
    });
    await t.test('automatic SMS matches the v2 send contract with the configured sender, and stores the accepted ID', async()=>{
      await clear();
      const o=await fresh();
      const id=randomUUID();
      let posts=0;
      const gateway=new ArkeselClient(arkeselConfig,async(url,request)=>{
        assert.equal(url,'https://sms.arkesel.com/api/v2/sms/send');
        assert.equal(request?.method,'POST');
        assert.equal(new Headers(request?.headers).get('api-key'),'synthetic-only');
        const body=JSON.parse(String(request?.body));
        const [intent]=await count(o.id);
        assert.equal(intent.state,'submission_started');
        assert.deepEqual(body,{sender:'MYSTERY HUB',message:intent.body,recipients:['233591234567'],sandbox:true,callback_url:'https://mysteryhub-api.onrender.com/api/sms/arkesel/callback'});
        assert.equal(smsEstimate(body.message).encoding,'GSM-7');
        posts++;
        return Response.json({status:'success',data:[{recipient:'233591234567',id}]});
      });
      const mocked={balance:api.balance,send:gateway.send.bind(gateway)} as ArkeselClient;
      await smsTick(mocked);
      await smsTick(mocked);
      assert.equal(posts,1);
      const [sent]=await count(o.id);
      assert.equal(sent.state,'accepted');
      assert.equal(sent.provider_id,id);
      const health = (await SmsService.readiness()).deliveryHealth!;
      assert.equal(health.sandbox, true);
      const row = health.events.find(x => x.event === 'order_processing');
      assert.ok(row.accepted >= 1);
      assert.ok(row.oldest_unconfirmed);
      assert.ok(!JSON.stringify(health).includes(id));
      assert.ok(!JSON.stringify(health).includes('233591234567'));
      assert.ok(!JSON.stringify(health).includes(sent.body));
      const {automaticDeliveryHealth} = await import('../../sms/deliveryHealth.js');
      assert.ok((await automaticDeliveryHealth(false))!.events.every(x => x.total === 0));
      await db.query("UPDATE mysteryhub_sms.messages SET state='delivered' WHERE id=$1",[sent.id]);
      const next = (await automaticDeliveryHealth(true))!.events.find(x => x.event === 'order_processing');
      assert.equal(next.accepted, row.accepted - 1);
      assert.equal(next.delivered, row.delivered + 1);
      await db.query("UPDATE mysteryhub_sms.messages SET state='not_delivered',created_at=now()-interval '25 hours',updated_at=now() WHERE id=$1",[sent.id]);
      const late = (await automaticDeliveryHealth(true))!;
      assert.equal(late.events.find(x => x.event === 'order_processing').total, row.total-1);
      assert.equal(late.week.undelivered, health.week.undelivered+1);
      assert.equal(late.week.failed, health.week.failed);
      assert.equal(late.week.total, health.week.total);
      assert.equal(late.week.accepted, health.week.accepted-1);
      assert.equal((await automaticDeliveryHealth(false))!.week.total,0);
      await db.query("UPDATE mysteryhub_sms.messages SET created_at=now()-interval '169 hours' WHERE id=$1",[sent.id]);
      const aged = (await automaticDeliveryHealth(true))!;
      assert.equal(aged.week.undelivered, health.week.undelivered);
      assert.equal(aged.week.total, health.week.total-1);
      await db.query("UPDATE mysteryhub_sms.messages SET state='delivered',created_at=$2 WHERE id=$1",[sent.id,sent.created_at]);
      assert.equal(posts,1);
    });
    await t.test('422 details are stored without provider prose or retries',async()=>{
      await clear();
      const o=await fresh();
      let posts=0;
      const gateway=new ArkeselClient(arkeselConfig,async()=>{
        posts++;
        return Response.json({status:'error',errors:{message:['PRIVATE MESSAGE']}},{status:422});
      });
      const mocked={balance:api.balance,send:gateway.send.bind(gateway)} as ArkeselClient;
      await smsTick(mocked);
      await smsTick(mocked);
      assert.equal(posts,1);
      const [failed]=await count(o.id);
      assert.equal(failed.state,'failed');assert.equal(failed.provider_id,null);
      assert.equal(failed.error_code,'VALIDATION_FIELD:message');
      const [attempt]=(await db.query('SELECT error_code FROM mysteryhub_sms.attempts WHERE message_id=$1',[failed.id])).rows;
      assert.equal(attempt.error_code,'VALIDATION_FIELD:message');
    });
    await t.test('guest uses existing recipient only with neutral one-segment wording and no payer evidence',async()=>{
      await clear();const o=await fresh({user_id:null});await expandSmsEvents();const rows=await count(o.id);assert.equal(rows.length,1);assert.equal(rows[0].recipient,'+233241234567');assert.match(rows[0].body,/^A /);assert.match(rows[0].body,/notify this number/);assert.equal(smsEstimate(rows[0].body).segments,1);const c=await db.connect();try{assert.equal((await orderRecipients(c,o.id,'payment_confirmed',false,false)).recipients.length,0);}finally{c.release();}
    });
    await t.test('absent or invalid account phone never falls back to the purchased-for number',async()=>{
      const c=await db.connect();try{for(const phone of [null]){await db.query('UPDATE users SET phone=$1 WHERE id=$2',[phone,'v2-buyer']);const o=await fresh();assert.equal((await orderRecipients(c,o.id,'order_processing',true,true)).recipients.length,0);}}finally{c.release();await assert.rejects(()=>db.query("UPDATE users SET phone='invalid' WHERE id='v2-buyer'"),/Invalid account phone/);await db.query("UPDATE users SET phone='0591234567' WHERE id='v2-buyer'");}
    });
    await t.test('delivery before dispatch cancels stale processing before a provider submission marker',async()=>{
      await clear();const o=await fresh();await expandSmsEvents();await db.query("UPDATE orders SET status='delivered',delivered_at=now() WHERE id=$1",[o.id]);await expandSmsEvents();const rows=await count(o.id);const processing=rows.find(r=>r.context.templateId==='order_processing');assert.equal(processing.state,'cancelled');assert.equal(processing.network_started_at,null);assert.equal(rows.find(r=>r.context.templateId==='order_delivered').state,'queued');await clear();
    });
    await t.test('queued opt-out wins at dispatch and account-level withdrawal survives changed phone',async()=>{
      await clear();const o=await fresh();await expandSmsEvents();await db.query("INSERT INTO mysteryhub_sms.consents(user_id,phone,purpose,granted,source) VALUES('v2-buyer','+233591234567','transactional',false,'account_sms_settings')");
      const version=(await SmsService.readiness()).templates.find(t=>t.id==='order_processing')!.version;
      const preview=await SmsService.preview('v2-admin',{orderId:' '+o.id+' ',purpose:'transactional',templateId:'order_processing',templateVersion:version});
      assert.equal(preview.matched,1);assert.equal(preview.excluded,1);assert.deepEqual(preview.recipients,[]);
      const before=sends;await smsTick(api);assert.equal(sends,before);assert.equal((await count(o.id))[0].state,'cancelled');
      await db.query("UPDATE users SET phone='0551234567' WHERE id='v2-buyer'");const c=await db.connect();try{assert.equal((await orderRecipients(c,o.id,'order_processing',false,true)).recipients.length,0);}finally{c.release();}
      await db.query("UPDATE users SET phone='0591234567' WHERE id='v2-buyer'");await db.query("INSERT INTO mysteryhub_sms.consents(user_id,phone,purpose,granted,source) VALUES('v2-buyer','+233591234567','transactional',true,'account_sms_settings')");
    });
    await t.test('supplier uncertainty produces no processing; actionable review gets one attention then recovered delivery',async()=>{
      await clear();const o=await fresh({status:'paid',supplier_order_id:null,submitted_at:null});await expandSmsEvents();assert.equal((await count(o.id)).length,0);
      await db.query("UPDATE orders SET manual_review=false,status='refund_pending' WHERE id=$1",[o.id]);await expandSmsEvents();await expandSmsEvents();assert.equal((await count(o.id,'delivery_attention')).length,1);
      await db.query("UPDATE orders SET manual_review=false,status='delivered',supplier_order_id='synthetic-accepted',delivered_at=now() WHERE id=$1",[o.id]);await expandSmsEvents();assert.equal((await count(o.id,'order_delivered')).length,1);
      await clear();
    });
    await t.test('resolved attention and contradictory refund delivery cannot produce misleading copy',async()=>{
      const o=await fresh({status:'failed',manual_review:true,resolution_json:{stage:'resolved',outcome:'external_compensation'}});await expandSmsEvents();assert.equal((await count(o.id)).length,0);
      const c=await db.connect();try{await assert.rejects(()=>orderRecipients(c,o.id,'delivery_attention',false,true),/evidence/);await db.query("UPDATE orders SET status='delivered',manual_review=false,delivered_at=now() WHERE id=$1",[o.id]);await assert.rejects(()=>orderRecipients(c,o.id,'order_delivered',false,true),/evidence/);}finally{c.release();}
    });
    await t.test('store context, store reference and finance-only reseller orders stay outside discovery',async()=>{
      for(const extra of [{store_context:{channel:'website_store'}},{payment_reference:'MH_STORE_'+randomUUID()}]){const o=await fresh(extra);await expandSmsEvents();assert.equal((await count(o.id)).length,0);}
      const o=await fresh();await db.query("INSERT INTO finance_operations(id,user_id,kind,idempotency_key,state,amount_minor,payload) VALUES($1,'v2-buyer','store_checkout',$1,'pending',1000,$2)",[randomUUID(),JSON.stringify({orderId:o.id})]);await expandSmsEvents();assert.equal((await count(o.id)).length,0);
    });
    await t.test('new cutoff excludes historical orders and exact policy selection is enforced',async()=>{
      await clear();const o=await fresh({created_at:'2020-01-01T00:00:00Z'});await expandSmsEvents();assert.equal((await count(o.id)).length,0);
      const r=await SmsService.readiness();await SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:['order_delivered'],expectedRevision:r.settingsRevision,confirmed:true});assert.deepEqual((await SmsService.readiness()).autoTypes,['order_delivered']);
      for(const extra of [{autoTypes:['payment_confirmed']},{recipientUpdates:true},{autoTypes:['marketing']}])await assert.rejects(()=>SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:['order_delivered'],expectedRevision:r.settingsRevision+1,confirmed:true,...extra}));
      await configure();
    });
    await t.test('expanding an active policy cannot backfill previously delivered orders',async()=>{
      await clear();let r=await SmsService.readiness();await SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:['order_processing'],expectedRevision:r.settingsRevision,confirmed:true});
      const old=await fresh();await db.query("UPDATE orders SET status='delivered',delivered_at=clock_timestamp() WHERE id=$1",[old.id]);await expandSmsEvents();assert.equal((await count(old.id)).length,0);
      r=await SmsService.readiness();await SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:['order_processing','order_delivered'],expectedRevision:r.settingsRevision,confirmed:true});
      await expandSmsEvents();assert.equal((await count(old.id)).length,0);
      await new Promise(resolve=>setTimeout(resolve,3));const next=await fresh();await db.query("UPDATE orders SET status='delivered',delivered_at=clock_timestamp() WHERE id=$1",[next.id]);await expandSmsEvents();assert.equal((await count(next.id,'order_delivered')).length,1);await clear();
    });
    await t.test('approved wording publishing versions copy; arbitrary factual edits are rejected',async()=>{
      const old=(await db.query("SELECT version FROM mysteryhub_sms.templates WHERE id='order_processing'")).rows[0].version;
      await assert.rejects(()=>publishAutomaticTemplate('v2-admin',{id:'order_processing',wordingId:'invented',expectedVersion:old,confirmed:true}));
      await publishAutomaticTemplate('v2-admin',{id:'order_processing',wordingId:'concise',expectedVersion:old,confirmed:true});
      assert.equal((await db.query("SELECT count(*)::int n FROM mysteryhub_sms.template_versions WHERE template_id='order_processing'")).rows[0].n,2);
      const c=await db.connect();try{for(const network of ['mtn','telecel','airteltigo'])for(const bundle of ['1GB','3GB','10GB','99999.99GB'])for(const guest of [false,true]){const o={...contactOrder(null,0),network,bundle_size_snapshot:bundle,recipient_phone:'0551111116'};const body=await transactionalMessage(c,o,'order_delivered',guest);assert.equal(smsEstimate(body).segments,1);assert.equal(smsEstimate(body).encoding,'GSM-7');assert.ok(!body.includes('{{'));}}finally{c.release();}
    });
    await t.test('runtime observation contains only safe actual gates, no key, secret or test contacts',()=>{
      const value=JSON.stringify(withSmsRuntime());assert.ok(!value.includes('synthetic-only'));assert.ok(!value.includes('testNumbers'));assert.equal(withSmsRuntime().auto,true);
    });
    await t.test('discounted assisted order sends only after opt-in and cutoff, with separate masked acceptance and delivery evidence',async()=>{
      await clear();
      await configure();
      await db.query('UPDATE mysteryhub_sms.settings SET cutoff=clock_timestamp()');
      await new Promise(resolve=>setTimeout(resolve,5));
      const activeStart=new Date().toISOString();
      Object.assign(process.env,{ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED:'true',ARKESEL_ASSISTED_TRANSACTIONAL_START_AT:activeStart});
      const order=await fresh({payment_provider:'admin_external',payment_status:'recorded',paid_at:null,
        amount:389,customer_phone:'+233591234567',recipient_phone:'+233241234567',product_id:'at-1gb',
        network:'airteltigo',supplier_order_id:'fixture-accepted'});
      const started=order.submitted_at!;
      const snapshot={id:'aq_'+randomUUID(),actorId:'v2-admin',source:'admin_external' as const,customerId:order.user_id??null,
        product:{id:'at-1gb',name:'AirtelTigo 1GB',network:'airteltigo' as const,size:'1GB',retailMinor:489,supplierCostMinor:390,offerRef:'fixture',pricingRevision:'fixture'},
        customerName:'Synthetic',customerPhone:order.customer_phone,customerEmail:'',recipient:order.recipient_phone,
        reason:'Synthetic native authorization',externalReference:'synthetic-sms-receipt',externalReceivedMinor:389,discountMinor:100,
        createdAt:started,expiresAt:new Date(Date.now()+30_000).toISOString(),transactionalSms:true as const};
      try{
        await expandSmsEvents();
        assert.equal((await count(order.id)).length,0);
        assert.match((await orderSmsVisibility(order.id)).reason!,/permission or rollout evidence/);
        await AdminAssistedStore.addQuote(snapshot);
        await AdminAssistedStore.transaction(client=>AdminAssistedStore.append({order_id:order.id,quote_id:snapshot.id,actor_id:'v2-admin',
          source:snapshot.source,request_id:randomUUID(),input_hash:'synthetic',snapshot,created_at:started},client));
        const before=sends;
        await expandSmsEvents();await smsTick(api);await smsTick(api);
        assert.equal(sends,before+1);
        const [processing]=await count(order.id,'order_processing');
        assert.equal(processing.state,'accepted');
        assert.equal(processing.recipient,order.customer_phone);
        assert.equal(processing.context.templateId,'order_processing');
        const visible=await orderSmsVisibility(order.id);
        assert.equal(visible.messages[0].destination,'•••567');
        assert.equal(visible.messages[0].providerIdRecorded,true);
        assert.equal(visible.messages[0].state,'accepted');
        assert.equal('body' in visible.messages[0],false);
        assert.equal('provider_id' in visible.messages[0],false);
        const c=await db.connect();try{
          await applyReport(c,processing.provider_id,'DELIVERED',Math.floor(Date.now()/1000),{digest:randomUUID(),phone:processing.recipient,segments:1});
        }finally{c.release();}
        assert.equal((await orderSmsVisibility(order.id)).messages[0].state,'delivered');
        await db.query("UPDATE orders SET status='delivered',delivered_at=now() WHERE id=$1",[order.id]);
        await expandSmsEvents();await smsTick(api);
        assert.equal((await count(order.id,'order_delivered'))[0].state,'accepted');
        assert.equal(sends,before+2);
      }finally{
        delete process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED;
        delete process.env.ARKESEL_ASSISTED_TRANSACTIONAL_START_AT;
        await clear();
      }
    });
    await t.test('confirmed sender rejection blocks before claim markers and cannot be bypassed by resume',async()=>{
      await clear();const o=await fresh();await expandSmsEvents();const before=(await db.query('SELECT count(*)::int n FROM mysteryhub_sms.attempts')).rows[0].n;
      const config=arkeselConfig();await db.query("UPDATE mysteryhub_sms.settings SET balance=COALESCE(balance,'{}'::jsonb)||jsonb_build_object('_providerSender',$1::jsonb)",[JSON.stringify({sender:config.sender,sourceFingerprint:senderFingerprint(config),status:'pending',documentsRequired:false})]);
      assert.equal(await claimSms(10000),null);let reads=0;assert.equal((await smsTick({...api,balance:async()=>{reads++;return api.balance();}})).providerBlocked,true);assert.equal(reads,0);
      assert.equal((await db.query('SELECT count(*)::int n FROM mysteryhub_sms.attempts')).rows[0].n,before);assert.equal((await count(o.id))[0].network_started_at,null);
      const r=await SmsService.readiness();assert.equal(r.sendReady,false);await assert.rejects(()=>SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,autoTypes:r.autoTypes,expectedRevision:r.settingsRevision,confirmed:true}),/sender approval/);
      const status={sender:config.sender,sourceFingerprint:senderFingerprint(config),status:'pending',documentsRequired:false,checkedAt:new Date().toISOString()};
      await observeSmsSender({senderStatus:async()=>status} as any);let settings=(await db.query('SELECT * FROM mysteryhub_sms.settings')).rows[0];assert.equal(settings.paused,true);assert.equal(settings.auto_enabled,false);assert.equal(settings.balance._providerIncidentAudit[0].databaseActor,'app_owner');assert.equal((await count(o.id))[0].state,'cancelled');
      await observeSmsSender({senderStatus:async()=>({...status,status:'unverified',reason:'PROVIDER'})} as any);settings=(await db.query('SELECT * FROM mysteryhub_sms.settings')).rows[0];assert.equal(settings.balance._providerSender.status,'pending');assert.equal(settings.paused,true);
      await observeSmsSender({senderStatus:async()=>({...status,status:'approved'})} as any);settings=(await db.query('SELECT * FROM mysteryhub_sms.settings')).rows[0];assert.equal(settings.balance._providerSender.status,'approved');assert.equal(settings.auto_enabled,false);assert.equal(settings.paused,true);

    });
    await t.test('one-step live activation uses the verified automatic sender despite a manual sender restriction',async()=>{
      Object.assign(process.env,{ARKESEL_AUTO_SENDER_ID:'MYSTERYHUB',ARKESEL_SANDBOX_MODE:'false',ARKESEL_LIVE_APPROVED:'true',
        ARKESEL_SENDER_APPROVED:'true',ARKESEL_WEBHOOK_SECRET:'synthetic-verified-signing-key'});
      await db.query('UPDATE mysteryhub_sms.settings SET signing_fingerprint=$1 WHERE id',[signingFingerprint()]);
      const before=await SmsService.readiness();
      const activate=()=>SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,
        autoTypes:before.autoTypes,expectedRevision:before.settingsRevision,confirmed:true});
      assert.equal(before.paused,true);
      assert.equal(before.automaticActivationReady,false);
      await assert.rejects(activate,/sender approval/);
      await observeSmsSender({senderStatus:async(config=arkeselConfig())=>({
        sender:config.sender,sourceFingerprint:senderFingerprint(config),checkedAt:new Date().toISOString(),
        status:'approved',documentsRequired:config.sender==='MYSTERY HUB',
      })} as ArkeselClient);
      assert.equal((await SmsService.readiness()).automaticActivationReady,true);
      await activate();
      assert.equal((await SmsService.readiness()).sendReady,false);
      await db.query('SELECT pg_sleep(0.01)');
      const order=await fresh();
      assert.equal((await orderSmsVisibility(order.id)).reason,null);
      const providerId=randomUUID();
      let posts=0;
      await smsTick({...api,send:async(_body:string,phones:string[],_personalized:unknown,route:ReturnType<typeof arkeselConfig>)=>{
        const [intent]=await count(order.id);
        assert.equal(intent.sender,'MYSTERYHUB');
        assert.equal(route.sender,intent.sender);
        posts++;
        return [{phone:phones[0],id:providerId,state:'accepted'}];
      }});
      assert.equal(posts,1);
      assert.equal((await count(order.id))[0].provider_id,providerId);
      const after=await SmsService.readiness();
      await SmsService.settings('v2-admin',{paused:false,autoEnabled:false,recipientUpdates:false,
        autoTypes:after.autoTypes,expectedRevision:after.settingsRevision,confirmed:true});
      assert.equal((await SmsService.readiness()).autoEnabled,false);
    });
    assert.equal((await db.query('SELECT count(*)::int AS n FROM finance_ledger')).rows[0].n,0);
    await t.test('verified wallet credits and new browser logins each produce one eligible account SMS',async test=>{
      const save=async(types:string[])=>{
        const r=await SmsService.readiness();
        await SmsService.settings('v2-admin',{paused:false,autoEnabled:true,recipientUpdates:false,
          autoTypes:types,expectedRevision:r.settingsRevision,confirmed:true});
      };
      await save([...SMS_DEFAULT_AUTO_EVENTS]);
      const previousCutoff=(await SmsService.readiness()).cutoff;
      await save([...SMS_DEFAULT_AUTO_EVENTS,'wallet_topup_credited','new_browser_login']);
      assert.deepEqual((await SmsService.readiness()).cutoff,previousCutoff);

      const userId='account-sms-buyer',email='account-sms@fixture.test',password='SyntheticFixturePass123';
      await AuthStore.createUser({id:userId,name:'Fixture buyer',email,phone:'0551234567',passwordHash:await hashPassword(password),role:'customer'});
      const browserId=randomUUID();
      const messages=async()=>(await db.query(`SELECT state,body,estimated_segments,context,recipient FROM mysteryhub_sms.messages
        WHERE user_id=$1 ORDER BY created_at,id`,[userId])).rows;
      await assert.rejects(loginAccount(email,'IncorrectFixturePassword',false,browserId),/Invalid credentials/);
      assert.equal((await messages()).length,0);
      const logins=await Promise.all([loginAccount(email,password,false,browserId),loginAccount(email,password,false,browserId)]);
      assert.ok(logins.every(login=>login.success));
      await loginAccount(email,password,false,randomUUID());
      assert.equal((await messages()).length,1);
      assert.equal((await messages())[0].context.eventType,'new_browser_login');

      const reference='MH-WALLET-'+randomUUID();
      const operation=await FinanceStore.transaction(userId,tx=>tx.create('topup','topup:'+randomUUID(),500,
        {reference,purpose:'wallet_topup',currency:'GHS'},'pending'));
      const result={isVerified:true,status:'success',reference,amountPesewas:500,currency:'GHS',
        metadata:{purpose:'wallet_topup',topup_id:operation.id,user_id:userId}};
      const verification=test.mock.method(PaystackServerService,'verifyTransaction',async()=>({...result,amountPesewas:1}));
      await assert.rejects(FinanceService.verifyTopup(reference,userId),/did not match/);
      assert.equal((await messages()).length,1);
      verification.mock.mockImplementation(async()=>result);
      await Promise.all([FinanceService.verifyTopup(reference,userId),FinanceService.verifyTopup(reference,userId)]);
      assert.equal((await FinanceService.summary(userId)).walletMinor,500);
      const queued=await messages();
      assert.equal(queued.length,2);
      assert.equal(queued[1].context.eventType,'wallet_topup_credited');
      assert.ok(queued.every(msg=>msg.estimated_segments===1&&msg.recipient==='+233551234567'));
      assert.ok(queued.every(msg=>!msg.body.includes(reference)&&!msg.body.includes(email)&&!JSON.stringify(msg.context).includes(browserId)));
      await smsTick(api);
      await smsTick(api);
      assert.ok((await messages()).every(msg=>msg.state==='accepted'));
    });
  }finally{await db.end();for(const k of Object.keys(process.env))if(!(k in saved))delete process.env[k];Object.assign(process.env,saved);}
});
