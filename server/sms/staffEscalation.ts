import {createHmac} from 'node:crypto';
import type {PoolClient} from 'pg';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {getPool} from '../db/connection.js';
import {FinanceError} from '../db/financeStore.js';
import {NOTIFICATIONS as n} from '../services/notificationService.js';
import {staffAlertIsCritical,staffPushCutoff,staffOrderCategory,staffOrderNeedsAttention} from '../services/staffOperationalAlerts.js';
import {hashSessionToken} from '../utils/crypto.js';
import {canonicalGhanaPhone} from '../utils/phone.js';
import {arkeselConfig,senderBlocked,signingFingerprint} from './arkesel.js';
import {suppressed} from './policy.js';
import {smsInstalled,smsTransaction} from './store.js';

type Client = PoolClient | NonNullable<ReturnType<typeof getPool>>;
const table = `${n}.staff_sms_consents`;
const staffBody = 'Mystery Hub Admin: A critical operational alert needs attention. Sign in to review it.';

function policy(){
 const actor=process.env.STAFF_OPERATIONAL_SMS_ADMIN_ID;
 const recipient=canonicalGhanaPhone(process.env.STAFF_OPERATIONAL_SMS_RECIPIENT??'');
 const sms=arkeselConfig();
 const delay=Number(process.env.STAFF_OPERATIONAL_SMS_ACK_MINUTES??30);
 const limit=Number(process.env.STAFF_OPERATIONAL_SMS_DAILY_SEGMENTS??2);
 if(!actor||!/^[A-Za-z0-9_.-]{1,64}$/.test(actor)||!recipient||!sms.secret
   ||!Number.isInteger(delay)||delay<10||delay>240||!Number.isInteger(limit)||limit<1||limit>5)return null;
 const fingerprint=createHmac('sha256',sms.secret).update('staff-operational-sms:'+actor+':'+recipient).digest('hex');
 return {actor,recipient,fingerprint,delay,limit,enabled:process.env.STAFF_OPERATIONAL_SMS_ENABLED==='true',sms};
}
async function storage(c:Client){
 return (await c.query(`SELECT to_regclass('${table}') IS NOT NULL AS ready`)).rows[0]?.ready===true;
}
async function providerReady(c:Client,p:NonNullable<ReturnType<typeof policy>>){
 const {sms}=p;
 if(!p.enabled||!sms.sendAllowed||!sms.worker||!staffPushCutoff()||
  sms.testOnly&&!sms.testNumbers.includes(p.recipient))return false;
 const row=(await c.query(`SELECT s.paused,s.signing_fingerprint,s.balance,s.last_balance_at,
    (SELECT NOT paused FROM ${n}.settings WHERE id) AS push_unpaused
    FROM mysteryhub_sms.settings s WHERE s.id`)).rows[0];
 return row?.paused===false&&row.push_unpaused===true&&!senderBlocked(row.balance?._providerSender,sms)
  &&(sms.sandbox||row.signing_fingerprint===signingFingerprint(sms));
}
async function consent(c:Client,p:NonNullable<ReturnType<typeof policy>>){
 return !!(await c.query(`SELECT 1 FROM ${table} g JOIN public.users u ON u.id=g.user_id
   WHERE g.user_id=$1 AND g.recipient_fingerprint=$2 AND g.granted AND u.role='admin'
    AND u.status='active' AND NOT coalesce(u.must_change_password,false)`,[p.actor,p.fingerprint])).rowCount;
}

export async function staffSmsReadiness(actor:string){
 const db=getPool(),p=policy();
 if(!db||!p||p.actor!==actor)return {configured:false,installed:false,enrolled:false,ready:false};
 const installed=await storage(db)&&await smsInstalled();
 const enrolled=installed&&await consent(db,p);
 const ready=enrolled&&await providerReady(db,p);
 const history=installed?(await db.query(`SELECT id,state,provider_status,created_at
   FROM mysteryhub_sms.messages WHERE origin='staff' AND user_id=$1 ORDER BY created_at DESC,id DESC LIMIT 10`,[actor])).rows:[];
 return {configured:true,installed,enrolled,ready,history,enabled:p.enabled,mask:'•••• '+p.recipient.slice(-4),
  sandbox:p.sms.sandbox,dailySegments:p.limit,acknowledgementMinutes:p.delay};
}

export async function setStaffSmsConsent(actor:string,token:string,enabled:unknown,confirmed:unknown){
 const p=policy();
 if(!p||p.actor!==actor)throw new FinanceError('No staff SMS number is configured for this account.',409);
 if(typeof enabled!=='boolean'||confirmed!==true)throw new FinanceError('Confirm your staff SMS choice.');
 return smsTransaction(async c=>{
  if(!await storage(c))throw new FinanceError('Staff SMS storage is unavailable.',503);
  const active=await c.query(`SELECT 1 FROM public.users u JOIN public.sessions s ON s.user_id=u.id
    WHERE u.id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND u.role='admin'
      AND u.status='active' AND NOT coalesce(u.must_change_password,false) FOR SHARE OF u,s`,[actor,hashSessionToken(token)]);
  if(!active.rowCount)throw new FinanceError('An active Admin session is required.',403);
  await c.query(`INSERT INTO ${table}(user_id,recipient_fingerprint,granted) VALUES($1,$2,$3)
   ON CONFLICT(user_id) DO UPDATE SET recipient_fingerprint=excluded.recipient_fingerprint,granted=excluded.granted,recorded_at=now()`,
   [actor,p.fingerprint,enabled]);
  await AdminAuditStore.record({adminUserId:actor,action:'staff_sms_consent_changed',entityType:'notification',entityId:actor,metadata:{granted:enabled}},c);
  return {success:true};
 });
}

export async function collectStaffSmsEscalations(){
 const p=policy(),cutoff=staffPushCutoff(),db=getPool();
 if(!p?.enabled||!cutoff||!db||!await storage(db)||!await smsInstalled())return 0;
 return smsTransaction(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended('sms:staff-escalation',0))");
  if(!await providerReady(c,p)||!await consent(c,p)||await suppressed(c,p.recipient,p.actor,'operational'))return 0;
  const result=await c.query(`WITH alert AS (
    SELECT e.id FROM ${n}.events e JOIN public.orders o ON o.id=e.order_id JOIN ${table} g ON g.user_id=e.user_id
    WHERE e.user_id=$1 AND e.template_id='staff-operational-v1' AND e.opened_at IS NULL
      AND ${staffAlertIsCritical} AND ${staffOrderNeedsAttention} AND e.label=(${staffOrderCategory})
      AND e.created_at>=greatest($2::timestamptz,g.recorded_at)
      AND e.created_at BETWEEN now()-interval '6 hours' AND now()-($3::int*interval '1 minute')
      AND NOT EXISTS (SELECT 1 FROM mysteryhub_sms.messages m WHERE m.event_key='staff-alert:'||e.id)
    ORDER BY e.created_at,e.id LIMIT 1
   )
   INSERT INTO mysteryhub_sms.messages(event_key,user_id,purpose,origin,recipient,body,sender,sandbox,estimated_segments,context)
   SELECT 'staff-alert:'||alert.id,$1,'operational','staff',$5,$6,$7,$8,1,jsonb_build_object('staffAlertId',alert.id)
   FROM alert
   WHERE (SELECT count(*) FROM mysteryhub_sms.messages WHERE origin='staff' AND sandbox=$8
     AND (created_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'
       OR network_started_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC'))<$4
     AND NOT EXISTS (SELECT 1 FROM mysteryhub_sms.messages WHERE origin='staff' AND sandbox=$8 AND created_at>=now()-interval '30 minutes')
   ON CONFLICT(event_key) DO NOTHING`,[p.actor,cutoff,p.delay,p.limit,p.recipient,staffBody,p.sms.sender,p.sms.sandbox]);
  return result.rowCount??0;
 });
}

export async function maySendStaffSms(c:PoolClient,message:{event_key:string;user_id:string;recipient:string;body:string}){
 const p=policy(),cutoff=staffPushCutoff();
 if(!p?.enabled||!cutoff||message.user_id!==p.actor||message.recipient!==p.recipient||message.body!==staffBody
  ||!await storage(c)||!await providerReady(c,p)||!await consent(c,p)||await suppressed(c,p.recipient,p.actor,'operational'))return false;
 return !!(await c.query(`SELECT 1 FROM ${n}.events e JOIN public.orders o ON o.id=e.order_id
   JOIN ${table} g ON g.user_id=e.user_id
   WHERE 'staff-alert:'||e.id=$1 AND e.user_id=$2 AND e.template_id='staff-operational-v1' AND e.opened_at IS NULL
    AND e.created_at>=greatest($3::timestamptz,g.recorded_at) AND e.created_at>=now()-interval '6 hours'
    AND ${staffAlertIsCritical} AND ${staffOrderNeedsAttention} AND e.label=(${staffOrderCategory})
    AND (SELECT count(*) FROM mysteryhub_sms.messages m WHERE m.origin='staff' AND m.sandbox=$4
      AND m.network_started_at>=date_trunc('day',now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC')<=$5`,[message.event_key,p.actor,cutoff,p.sms.sandbox,p.limit])).rowCount;
}
