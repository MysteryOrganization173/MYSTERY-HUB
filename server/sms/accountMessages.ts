import type {PoolClient} from 'pg';
import {SMS_ACCOUNT_COPY} from '../../shared/smsTransactional.js';
import {arkeselConfig,signingFingerprint,sendingRoutes,type ArkeselConfig} from './arkesel.js';
import {canonicalGhanaPhone} from '../utils/phone.js';
import {digest,suppressed} from './policy.js';
import {smsEstimate} from '../../src/utils/manualSms.js';

type AccountEvent=keyof typeof SMS_ACCOUNT_COPY;
const isAccountEvent=(value:unknown):value is AccountEvent=>typeof value==='string'&&Object.hasOwn(SMS_ACCOUNT_COPY,value);
const browserIdPattern=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i;

async function accountPhone(client:PoolClient,userId:string) {
  const {rows:[user]}=await client.query(`SELECT phone FROM users
    WHERE id=$1 AND role='customer' AND status='active' AND NOT must_change_password`,[userId]);
  return canonicalGhanaPhone(user?.phone);
}

async function withAccountSms(client:PoolClient|undefined,event:AccountEvent,userId:string,
  prepare:(client:PoolClient)=>Promise<{key:string;operationId?:string}|null>,browserMarker?:string) {
  const config=arkeselConfig();
  if(!client||!config.auto||!config.worker||!config.sendAllowed)return;
  await client.query('SAVEPOINT account_sms');
  try{
    const {rows:[timeouts]}=await client.query(`SELECT current_setting('lock_timeout') AS lock,
      current_setting('statement_timeout') AS statement`);
    await client.query("SET LOCAL lock_timeout='250ms'; SET LOCAL statement_timeout='500ms'");
    const {rows:[settings]}=await client.query(`SELECT balance,signing_fingerprint FROM mysteryhub_sms.settings
      WHERE id AND NOT paused AND auto_enabled AND $1=ANY(auto_types)
        AND ($2::text IS NULL OR NOT EXISTS(SELECT 1 FROM mysteryhub_sms.consumed_events WHERE event_key=$2))
      FOR SHARE`,[event,browserMarker??null]);
    if(settings&&(config.sandbox||settings.signing_fingerprint===signingFingerprint(config))){
      const routes=sendingRoutes(config,settings.balance);
      if(routes.automaticReady){
        const phone=await accountPhone(client,userId);
        if(phone&&(!config.testOnly||config.testNumbers.includes(phone))&&!await suppressed(client,phone,userId,'transactional')){
          const evidence=await prepare(client);
          if(evidence){
            const body=SMS_ACCOUNT_COPY[event];
            await client.query(`INSERT INTO mysteryhub_sms.messages
              (event_key,user_id,purpose,origin,recipient,body,sender,sandbox,estimated_segments,context)
              VALUES($1,$2,'transactional','automatic',$3,$4,$5,$6,$7,$8) ON CONFLICT(event_key) DO NOTHING`,
              [evidence.key,userId,phone,body,routes.automatic.sender,config.sandbox,smsEstimate(body).segments,
                JSON.stringify({experienceVersion:'account-v1',eventType:event,operationId:evidence.operationId})]);
          }
        }
      }
    }
    await client.query("SELECT set_config('lock_timeout',$1,true),set_config('statement_timeout',$2,true)",[timeouts.lock,timeouts.statement]);
  }catch{
    await client.query('ROLLBACK TO SAVEPOINT account_sms');
    console.warn('[SMS] Account update could not be queued.');
  }finally{
    await client.query('RELEASE SAVEPOINT account_sms');
  }
}

export async function queueTopupSms(client:PoolClient|undefined,userId:string,operationId:string) {
  return withAccountSms(client,'wallet_topup_credited',userId,async()=>({
    key:digest(['wallet_topup_credited',operationId]),operationId,
  }));
}

export async function queueNewBrowserSms(client:PoolClient|undefined,userId:string,browserId:unknown) {
  if(typeof browserId!=='string'||!browserIdPattern.test(browserId))return;
  const key='login-sms:browser:'+digest([userId,browserId.toLowerCase()]);
  return withAccountSms(client,'new_browser_login',userId,async c=>{
    const newBrowser=await c.query(`INSERT INTO mysteryhub_sms.consumed_events(event_key) VALUES($1)
      ON CONFLICT DO NOTHING RETURNING event_key`,[key]);
    if(!newBrowser.rowCount)return null;
    const cooldown=await c.query(`INSERT INTO mysteryhub_sms.consumed_events(event_key) VALUES($1)
      ON CONFLICT(event_key) DO UPDATE SET created_at=now()
      WHERE mysteryhub_sms.consumed_events.created_at<=now()-interval '24 hours' RETURNING event_key`,
      ['login-sms:cooldown:'+digest(userId)]);
    return cooldown.rowCount?{key:digest([key,new Date().toISOString()])}:null;
  },key);
}

export async function maySendAccountSms(client:PoolClient,message:{
  user_id:string|null; order_id:string|null; recipient:string; body:string; context:{eventType:unknown;operationId?:unknown};
},config:ArkeselConfig) {
  const {eventType,operationId}=message.context;
  if(!message.user_id||message.order_id||!isAccountEvent(eventType)||message.body!==SMS_ACCOUNT_COPY[eventType])return false;
  const phone=await accountPhone(client,message.user_id);
  if(!phone||phone!==message.recipient||config.testOnly&&!config.testNumbers.includes(phone)||
    await suppressed(client,phone,message.user_id,'transactional'))return false;
  if(eventType==='new_browser_login')return true;
  if(typeof operationId!=='string')return false;
  const evidence=await client.query(`SELECT 1 FROM finance_operations f JOIN finance_ledger l
    ON l.operation_id=f.id AND l.user_id=f.user_id AND l.bucket='wallet' AND l.delta_minor=f.amount_minor
    WHERE f.id=$1 AND f.user_id=$2 AND f.kind='topup' AND f.state='credited'
      AND f.amount_minor>0 AND f.payload->>'verifiedAt' IS NOT NULL`,[operationId,message.user_id]);
  return Boolean(evidence.rowCount);
}
