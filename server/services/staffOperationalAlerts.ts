import {telcoghCapacityIncidents,telcoghCapacityStorage} from '../db/telcoghCapacityIncidents.js';
import {supplierFundingEnabled} from '../db/supplierFundingStore.js';
import type {PoolClient} from 'pg';
import {getPool} from '../db/connection.js';
import {FinanceError} from '../db/financeStore.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {hashSessionToken} from '../utils/crypto.js';
import {NOTIFICATIONS as n,notificationTransaction,requireUuid} from './notificationService.js';
import {pushConfiguration} from './notificationSafety.js';
import {assistanceTable} from './checkoutAssistance.js';

export const STAFF_OPERATIONAL_TEMPLATE='staff-operational-v1';
export const ASSISTANCE_STAFF_ALERT_BATCH_SIZE=20;
const assistanceLabel='checkout_assistance';
const assistanceOpen="r.state IN ('new','follow_up') AND r.created_at>now()-interval '7 days'";
const assistanceInstalled=async(c:PoolClient|NonNullable<ReturnType<typeof getPool>>)=>
 (await c.query('SELECT to_regclass($1) IS NOT NULL AS present',[assistanceTable])).rows[0]?.present===true;
const verifiedCollection=`(o.payment_provider IN ('paystack','wallet') AND o.payment_status='success' AND o.paid_at IS NOT NULL)`;
const recordedAssistedCollection=`(o.payment_provider='admin_external' AND o.payment_status='recorded' AND EXISTS (
 SELECT 1 FROM public.admin_assisted_orders a WHERE a.order_id=o.id AND a.source='admin_external'
   AND a.snapshot->>'externalReceivedMinor'=o.amount::text AND nullif(btrim(a.snapshot->>'externalReference'),'') IS NOT NULL
))`;
const reviewAt="CASE WHEN o.commercial_context ? 'paidWaiting' THEN (to_jsonb(o)->>'delayed_review_at')::timestamptz END";
const delayedOverdue=`(o.commercial_context ? 'paidWaiting' AND (${reviewAt})<=now()
 AND o.failure_reason IS DISTINCT FROM 'delayed_operator_delivered')`;
const orderAlertObservedAt=`CASE WHEN (${delayedOverdue}) THEN greatest(o.updated_at,${reviewAt}) ELSE o.updated_at END`;
export const staffOrderNeedsAttention=`(${verifiedCollection} OR ${recordedAssistedCollection})
 AND o.service_type='data' AND o.store_context IS NULL AND o.marketplace_context IS NULL
 AND o.archived_at IS NULL AND (
   o.resolution_json->>'supplierInvestigation'='open' OR (
    coalesce(o.resolution_json->>'stage','')<>'resolved' AND o.status NOT IN ('delivered','refunded') AND (
     o.failure_reason IN ('supplier_funding_unavailable','supplier_submission_uncertain','delayed_waiting_eligibility',
       'delayed_ready_manual','delayed_funding_hold','delayed_review')
     OR ${delayedOverdue}
     OR o.status IN ('failed','refund_pending','cancelled','expired'))))`;
const openIncident=`i.recovered_at IS NULL AND i.blocked_attempts>0 AND i.service='data'
 AND i.stage IN ('services','catalog','wallet') AND i.category NOT IN ('internal_error','application_error')`;
const incidents='mysteryhub_operations.checkout_incidents';
const validBinding=`x.device_id=d.id AND x.user_id=d.user_id AND x.binding_version=d.binding_version
 AND s.user_id=d.user_id AND s.expires_at>now() AND u.role='admin' AND u.status='active' AND NOT coalesce(u.must_change_password,false)`;
export const staffOrderCategory=`CASE WHEN o.failure_reason='supplier_submission_uncertain'
    OR o.resolution_json->>'supplierInvestigation'='open' THEN 'supplier_uncertain'
  WHEN o.status='refund_pending'
    OR (o.payment_provider='paystack' AND o.manual_review AND o.status IN ('cancelled','expired')) THEN 'reconciliation_required'
  WHEN ${delayedOverdue} THEN 'delayed_review_due'
  WHEN o.failure_reason IN ('supplier_funding_unavailable','delayed_funding_hold') THEN 'paid_funding_hold'
  WHEN o.failure_reason='delayed_ready_manual' THEN 'delayed_manual_ready'
  WHEN o.failure_reason='delayed_waiting_eligibility' THEN 'delayed_payment_recorded'
  ELSE 'paid_order_failed' END`;
export const staffAlertIsCritical="e.label IN ('paid_funding_hold','supplier_uncertain','reconciliation_required','delayed_review_due')";
export const staffPushCutoff=()=>{
 const cutoff=process.env.STAFF_OPERATIONAL_PUSH_START_AT;
 return process.env.STAFF_OPERATIONAL_PUSH_ENABLED==='true'&&cutoff&&
   /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{3})?Z$/.test(cutoff)&&Number.isFinite(Date.parse(cutoff))?cutoff:null;
};
const installed=async(c:PoolClient|NonNullable<ReturnType<typeof getPool>>)=>{
 const result=(await c.query(`SELECT to_regclass('${n}.staff_devices') IS NOT NULL AS present`)).rows[0]?.present;
 return result===true;
};
export async function collectStaffOperationalAlerts(){
 const cutoff=staffPushCutoff();
 if(!cutoff||!getPool())return 0;
 return notificationTransaction(async c=>{
   if(!await installed(c))return 0;
   const telcogh=supplierFundingEnabled()&&await telcoghCapacityStorage(c);
   const capacityEvents=telcogh?`UNION ALL
        SELECT NULL,a.user_id,'telcogh_paused',i.paused_at,'staff-v1:telcogh-pause:'||i.id||':'||a.user_id
        FROM ${telcoghCapacityIncidents} i CROSS JOIN admins a
        WHERE i.recovered_at IS NULL AND i.paused_at>=$1::timestamptz AND i.paused_at>now()-interval '24 hours'
        UNION ALL
        SELECT NULL,a.user_id,'telcogh_recovered',i.recovered_at,'staff-v1:telcogh-recovery:'||i.id||':'||a.user_id
        FROM ${telcoghCapacityIncidents} i CROSS JOIN admins a
        WHERE i.recovered_at>=$1::timestamptz AND i.recovered_at>now()-interval '24 hours'
          AND EXISTS(SELECT 1 FROM ${n}.events e WHERE e.event_key='staff-v1:telcogh-pause:'||i.id||':'||a.user_id)`:'';
   // A read-only observation of durable business state. Concurrent workers never enqueue the same owner/order alert twice.
   const inserted=await c.query(`WITH admins AS (
       SELECT id AS user_id FROM public.users WHERE role='admin' AND status='active'
         AND NOT coalesce(must_change_password,false)
     ), candidates AS (
       SELECT * FROM (
        SELECT o.id AS order_id,a.user_id,${staffOrderCategory} AS label,${orderAlertObservedAt} AS observed_at,
          'staff-v1:order:'||md5(o.id||':'||a.user_id)||':'||(${staffOrderCategory}) AS event_key
        FROM public.orders o CROSS JOIN admins a
        WHERE ${staffOrderNeedsAttention} AND (${orderAlertObservedAt}) >= $1::timestamptz
          AND (${orderAlertObservedAt})>now()-interval '24 hours'
          AND NOT EXISTS (SELECT 1 FROM public.order_test_fixtures f WHERE f.order_id=o.id)
        UNION ALL
        SELECT NULL,a.user_id,CASE WHEN i.category='wallet_low' THEN 'supplier_capacity' ELSE 'supplier_incident' END,i.first_failure_at,
          'staff-v1:incident:'||i.id||':'||a.user_id
        FROM ${incidents} i CROSS JOIN admins a
        WHERE ${openIncident} AND i.first_failure_at>=$1::timestamptz
          AND i.first_failure_at>now()-interval '24 hours'
        UNION ALL
        SELECT NULL,a.user_id,'supplier_recovered',i.recovered_at,'staff-v1:recovery:'||i.id||':'||a.user_id
        FROM ${incidents} i CROSS JOIN admins a
        WHERE i.recovered_at>=$1::timestamptz AND i.recovered_at>now()-interval '24 hours'
          AND EXISTS (SELECT 1 FROM ${n}.events e WHERE e.event_key='staff-v1:incident:'||i.id||':'||a.user_id)
        ${capacityEvents}
       ) observations
       WHERE NOT EXISTS (SELECT 1 FROM ${n}.events e WHERE e.event_key=observations.event_key)
       ORDER BY observed_at,event_key LIMIT 20
     ), new_events AS (
       INSERT INTO ${n}.events(user_id,order_id,event_key,template_id,label,expanded_at)
       SELECT user_id,order_id,event_key,$2,label,now() FROM candidates
       ON CONFLICT(event_key) DO NOTHING RETURNING id,user_id,event_key
     ), delivery_jobs AS (
       INSERT INTO ${n}.deliveries(event_id,device_id,user_id,binding_version)
       SELECT e.id,d.id,d.user_id,d.binding_version FROM new_events e JOIN candidates candidate ON candidate.event_key=e.event_key
       JOIN ${n}.devices d ON d.user_id=e.user_id
       JOIN ${n}.staff_devices x ON x.device_id=d.id JOIN public.sessions s ON s.id=d.session_id
       JOIN public.users u ON u.id=d.user_id JOIN ${n}.settings policy ON policy.id AND NOT policy.paused
       WHERE ${validBinding} AND x.opted_in_at<=candidate.observed_at
       ON CONFLICT(event_id,device_id) DO NOTHING
     ) SELECT count(*)::int AS created FROM new_events`,[cutoff,STAFF_OPERATIONAL_TEMPLATE]);
   return Number(inserted.rows[0]?.created??0);
 });
}

/** The committed assistance row is the source of truth. Events and delivery jobs commit together in one statement. */
export async function collectAssistanceStaffAlerts(window:'recent'|'catch-up'='recent'){
 const db=getPool();
 if(!db)return 0;
 const storage=(await db.query(`SELECT to_regclass($1) IS NOT NULL
   AND to_regclass('${n}.staff_devices') IS NOT NULL AS present`,[assistanceTable])).rows[0]?.present;
 if(!storage)return 0;
 const recent="r.created_at>now()-interval '24 hours'";
 const range=window==='recent'?recent:"r.created_at>now()-interval '7 days' AND r.created_at<=now()-interval '24 hours'";
 const cutoff=staffPushCutoff();
 const result=await db.query(`WITH candidates AS (
     SELECT r.created_at,u.id AS user_id,'staff-v1:assistance:'||r.id||':'||u.id AS event_key
     FROM ${assistanceTable} r CROSS JOIN public.users u
     WHERE ${range} AND r.state IN ('new','follow_up')
       AND u.role='admin' AND u.status='active' AND NOT coalesce(u.must_change_password,false)
       AND NOT EXISTS (SELECT 1 FROM ${n}.events e WHERE e.event_key='staff-v1:assistance:'||r.id||':'||u.id)
     ORDER BY r.created_at,r.id,u.id LIMIT ${ASSISTANCE_STAFF_ALERT_BATCH_SIZE}
   ), new_events AS (
     INSERT INTO ${n}.events(user_id,event_key,template_id,label,created_at,expanded_at)
     SELECT user_id,event_key,$2,$3,created_at,now() FROM candidates
     ON CONFLICT(event_key) DO NOTHING RETURNING id,user_id,created_at
   ), delivery_jobs AS (
     INSERT INTO ${n}.deliveries(event_id,device_id,user_id,binding_version)
     SELECT e.id,d.id,d.user_id,d.binding_version FROM new_events e
     JOIN ${n}.devices d ON d.user_id=e.user_id
     JOIN ${n}.staff_devices x ON x.device_id=d.id JOIN public.sessions s ON s.id=d.session_id
     JOIN public.users u ON u.id=d.user_id JOIN ${n}.settings policy ON policy.id AND NOT policy.paused
     WHERE e.created_at>now()-interval '24 hours' AND e.created_at >= $1::timestamptz
       AND x.opted_in_at<=e.created_at AND ${validBinding}
     ON CONFLICT(event_id,device_id) DO NOTHING
   ) SELECT count(*)::int AS created FROM new_events`,[cutoff,STAFF_OPERATIONAL_TEMPLATE,assistanceLabel]);
 return Number(result.rows[0]?.created??0);
}

export async function maySendStaffOperationalAlert(job:{device_id:string;user_id:string;binding_version:number;event_id:string}, alert:{order_id:string|null;created_at:Date;event_key:string;label:string}){
 const cutoff=staffPushCutoff(),db=getPool();
 if(!cutoff||!db||alert.created_at.getTime()<Date.parse(cutoff)||!await installed(db))return false;
   const telcogh=alert.label==='telcogh_paused'||alert.label==='telcogh_recovered';
   const capacity=telcogh&&await telcoghCapacityStorage(db)?`OR EXISTS (
     SELECT 1 FROM ${telcoghCapacityIncidents} i WHERE i.id::text=split_part($6,':',3)
      AND CASE WHEN $5='telcogh_recovered' THEN i.recovered_at IS NOT NULL ELSE i.recovered_at IS NULL END)`:'';
   const assistance=alert.label===assistanceLabel&&await assistanceInstalled(db)?`OR EXISTS (
     SELECT 1 FROM ${assistanceTable} r WHERE r.id=split_part($6,':',3)::uuid AND ${assistanceOpen}
   )`:'';
   return !!(await db.query(`SELECT 1 FROM ${n}.staff_devices x JOIN ${n}.devices d ON d.id=x.device_id
     JOIN public.sessions s ON s.id=d.session_id JOIN public.users u ON u.id=d.user_id
     JOIN ${n}.settings settings ON settings.id AND NOT settings.paused
     JOIN ${n}.events e ON e.id=$7 AND e.user_id=d.user_id
     WHERE d.id=$1 AND d.user_id=$2 AND d.binding_version=$3 AND ${validBinding}
       AND x.opted_in_at<=e.created_at
       AND ($5='test' OR EXISTS (SELECT 1 FROM public.orders o WHERE o.id=$4 AND ${staffOrderNeedsAttention} AND (${staffOrderCategory})=$5)
         OR ($5 IN ('supplier_incident','supplier_capacity','supplier_recovered') AND EXISTS (
          SELECT 1 FROM ${incidents} i WHERE i.id::text=split_part($6,':',3)
           AND CASE WHEN $5='supplier_recovered' THEN i.recovered_at IS NOT NULL ELSE (${openIncident}) END
         )) ${capacity} ${assistance})`,
     [job.device_id,job.user_id,job.binding_version,alert.order_id,alert.label,alert.event_key,job.event_id])).rowCount;
}

async function assistanceJoin(db:NonNullable<ReturnType<typeof getPool>>) {
 const present=await assistanceInstalled(db);
 return {
  join:present?`LEFT JOIN ${assistanceTable} r ON r.id=
    CASE WHEN e.label='${assistanceLabel}' THEN split_part(e.event_key,':',3)::uuid END`:'',
  reference:present?'r.reference':'NULL::text',
  open:present?`OR (r.id IS NOT NULL AND ${assistanceOpen})`:'',
  resolved:present?`WHEN e.label='${assistanceLabel}' THEN NOT coalesce(${assistanceOpen},false)`:
    `WHEN e.label='${assistanceLabel}' THEN true`,
 };
}

async function capacityJoin(db:NonNullable<ReturnType<typeof getPool>>) {
 const present=supplierFundingEnabled()&&await telcoghCapacityStorage(db);
 return {
  join:present?`LEFT JOIN ${telcoghCapacityIncidents} tc ON e.label='telcogh_paused' AND tc.id::text=split_part(e.event_key,':',3)`:'',
  open:present?"OR (tc.id IS NOT NULL AND tc.recovered_at IS NULL) OR e.label='telcogh_recovered'":'',
  resolved:present?"WHEN e.label='telcogh_paused' THEN tc.recovered_at IS NOT NULL":'',
 };
}
type AlertJoins = [Awaited<ReturnType<typeof capacityJoin>>,Awaited<ReturnType<typeof assistanceJoin>>];
const alertJoins=(db:NonNullable<ReturnType<typeof getPool>>):Promise<AlertJoins>=>
 Promise.all([capacityJoin(db),assistanceJoin(db)]);

async function unreadCount(db:NonNullable<ReturnType<typeof getPool>>,actor:string,[capacity,assistance]:AlertJoins) {
 const result=await db.query(`SELECT count(*)::int AS n FROM ${n}.events e LEFT JOIN public.orders o ON o.id=e.order_id
    LEFT JOIN ${incidents} i ON e.label IN ('supplier_incident','supplier_capacity') AND i.id::text=split_part(e.event_key,':',3)
    ${capacity.join} ${assistance.join}
    WHERE e.user_id=$1 AND e.template_id=$2 AND e.opened_at IS NULL
     AND (((${staffOrderNeedsAttention}) AND e.label=(${staffOrderCategory})) OR (i.id IS NOT NULL AND ${openIncident}) OR e.label='supplier_recovered'
       ${capacity.open} ${assistance.open})`,[actor,STAFF_OPERATIONAL_TEMPLATE]);
 return Number(result.rows[0]?.n??0);
}

export async function staffOperationalUnread(actor:string):Promise<number|null|undefined>{
 const db=getPool();
 if(!db)return undefined;
 try{
  if(!await installed(db))return undefined;
  if(staffPushCutoff())return await unreadCount(db,actor,await alertJoins(db));
  if(!await assistanceInstalled(db))return undefined;
  const {rows}=await db.query(`SELECT count(*)::int AS n FROM ${n}.events e
    JOIN ${assistanceTable} r ON r.id=CASE WHEN e.label=$3 THEN split_part(e.event_key,':',3)::uuid END
    WHERE e.user_id=$1 AND e.template_id=$2 AND e.label=$3 AND e.opened_at IS NULL
      AND e.created_at>now()-interval '7 days' AND ${assistanceOpen}`,[actor,STAFF_OPERATIONAL_TEMPLATE,assistanceLabel]);
  return Number(rows[0]?.n??0);
 }
 catch{return null;}
}

async function staffAlertRows(db:NonNullable<ReturnType<typeof getPool>>,actor:string,[capacity,assistance]:AlertJoins,offset:number,id?:string) {
 return db.query(`SELECT e.id,e.label,e.created_at,e.opened_at AS acknowledged_at,
    CASE WHEN o.id IS NOT NULL AND ${staffOrderNeedsAttention} AND e.label=(${staffOrderCategory}) THEN o.public_reference END AS reference,
    ${assistance.reference} AS assistance_reference,
    CASE WHEN o.payment_provider='admin_external' THEN 'operator_recorded' WHEN o.id IS NOT NULL THEN 'verified' END AS payment_basis,
    CASE WHEN e.order_id IS NOT NULL THEN NOT coalesce((${staffOrderNeedsAttention}) AND e.label=(${staffOrderCategory}),false)
      WHEN e.label IN ('supplier_incident','supplier_capacity') THEN i.recovered_at IS NOT NULL
      ${capacity.resolved} ${assistance.resolved} ELSE false END AS resolved,
    (SELECT array_agg(DISTINCT q.state) FROM ${n}.deliveries q WHERE q.event_id=e.id) AS delivery,
    (SELECT array_agg(DISTINCT q.last_code) FROM ${n}.deliveries q
      WHERE q.event_id=e.id AND q.state IN ('invalid','failed','retry','skipped') AND q.last_code IS NOT NULL) AS delivery_codes
    FROM ${n}.events e LEFT JOIN public.orders o ON o.id=e.order_id
    LEFT JOIN ${incidents} i ON e.label IN ('supplier_incident','supplier_capacity') AND i.id::text=split_part(e.event_key,':',3)
    ${capacity.join} ${assistance.join}
    WHERE e.user_id=$1 AND e.template_id=$2
    ${id?'AND e.id=$3':`ORDER BY resolved,(e.opened_at IS NOT NULL),(${staffAlertIsCritical}) DESC,e.created_at DESC,e.id DESC LIMIT 26 OFFSET $3`}`,
    [actor,STAFF_OPERATIONAL_TEMPLATE,id??offset]);
}

export async function staffOperationalAlert(actor:string,id:string) {
 requireUuid(id);
 const db=getPool();
 const alert=db&&await installed(db)?(await staffAlertRows(db,actor,await alertJoins(db),0,id)).rows[0]:null;
 if(!alert)throw new FinanceError('This alert is unavailable.',404);
 return {alert};
}

export async function staffOperationalRead(actor:string,token:string,offset=0){
 const db=getPool();
 if(!db||!await installed(db))return {installed:false,enabled:false,paused:true,devices:[],alerts:[],unacknowledged:0,hasMore:false};
 const joins=await alertJoins(db);
 const [devices,alerts,count,policy]=await Promise.all([
  db.query(`SELECT d.id,(x.binding_version=d.binding_version AND x.user_id=d.user_id) IS TRUE AS enrolled,d.updated_at
    FROM ${n}.devices d JOIN sessions s ON s.id=d.session_id AND s.user_id=d.user_id
    LEFT JOIN ${n}.staff_devices x ON x.device_id=d.id
    WHERE d.user_id=$1 AND s.token_hash=$2 AND s.expires_at>now() ORDER BY d.updated_at DESC LIMIT 10`,[actor,hashSessionToken(token)]),
  staffAlertRows(db,actor,joins,offset),
  unreadCount(db,actor,joins),
  db.query(`SELECT paused FROM ${n}.settings WHERE id`),
 ]);
 return {installed:true,enabled:Boolean(staffPushCutoff())&&pushConfiguration().enabled,paused:policy.rows[0]?.paused!==false,devices:devices.rows,alerts:alerts.rows.slice(0,25),hasMore:alerts.rows.length>25,unacknowledged:count};
}

export async function setStaffOperationalDevice(actor:string,token:string,id:string,enabled:unknown){
 requireUuid(id);
 if(typeof enabled!=='boolean')throw new FinanceError('Choose whether to use staff alerts on this device.');
 return notificationTransaction(async c=>{
   if(!await installed(c))throw new FinanceError('Staff alert storage is unavailable.',503);
   const device=(await c.query(`SELECT d.binding_version FROM ${n}.devices d JOIN sessions s ON s.id=d.session_id AND s.user_id=d.user_id
     JOIN users u ON u.id=d.user_id WHERE d.id=$1 AND d.user_id=$2 AND s.token_hash=$3 AND s.expires_at>now()
     AND u.role='admin' AND u.status='active' AND NOT coalesce(u.must_change_password,false) FOR SHARE OF d,s,u`,
     [id,actor,hashSessionToken(token)])).rows[0];
   if(!device)throw new FinanceError('Register this device using the current Admin session first.',409);
   if(enabled)await c.query(`INSERT INTO ${n}.staff_devices AS existing(device_id,user_id,binding_version) VALUES($1,$2,$3)
     ON CONFLICT(device_id) DO UPDATE SET user_id=EXCLUDED.user_id,binding_version=EXCLUDED.binding_version,opted_in_at=now()
     WHERE (existing.user_id,existing.binding_version) IS DISTINCT FROM (EXCLUDED.user_id,EXCLUDED.binding_version)`,[id,actor,device.binding_version]);
   else await c.query(`DELETE FROM ${n}.staff_devices WHERE device_id=$1 AND user_id=$2`,[id,actor]);
   await AdminAuditStore.record({adminUserId:actor,action:'staff_operational_device_changed',entityType:'notification_device',entityId:id,metadata:{enabled}},c);
   return {success:true};
 });
}

export async function acknowledgeStaffOperationalAlert(actor:string,id:string){
 requireUuid(id);
 const found=(await getPool()?.query(`UPDATE ${n}.events SET opened_at=coalesce(opened_at,now())
    WHERE id=$1 AND user_id=$2 AND template_id=$3 RETURNING id`,[id,actor,STAFF_OPERATIONAL_TEMPLATE]))?.rowCount;
 if(!found)throw new FinanceError('This alert is unavailable.',404);
 return {success:true};
}

export async function testStaffOperationalAlert(actor:string,token:string,id:string){
 requireUuid(id);
 if(!staffPushCutoff()||!pushConfiguration().enabled)throw new FinanceError('Staff push is disabled.',503);
 return notificationTransaction(async c=>{
   if(!await installed(c))throw new FinanceError('Staff alert storage is unavailable.',503);
   const event=(await c.query(`WITH device AS (
     SELECT d.id,d.binding_version FROM ${n}.staff_devices x JOIN ${n}.devices d ON d.id=x.device_id
     JOIN sessions s ON s.id=d.session_id JOIN users u ON u.id=d.user_id
     JOIN ${n}.settings policy ON policy.id AND NOT policy.paused
     WHERE d.id=$1 AND d.user_id=$2 AND s.token_hash=$3 AND ${validBinding}
   ), inserted AS (
     INSERT INTO ${n}.events(user_id,event_key,template_id,label,expanded_at)
       SELECT $2,$4,$5,'test',now() FROM device ON CONFLICT(event_key) DO NOTHING RETURNING id
   )
   INSERT INTO ${n}.deliveries(event_id,device_id,user_id,binding_version)
   SELECT inserted.id,device.id,$2,device.binding_version FROM inserted CROSS JOIN device RETURNING event_id`,
   [id,actor,hashSessionToken(token),`staff-test:${id}:${Math.floor(Date.now()/600000)}`,STAFF_OPERATIONAL_TEMPLATE])).rows[0];
   if(!event)throw new FinanceError('Staff push is paused, this device is not enrolled, or a test was already queued in this 10-minute window.',409);
   await AdminAuditStore.record({adminUserId:actor,action:'staff_operational_test_queued',entityType:'notification',entityId:event.event_id},c);
   return {success:true};
 });
}
