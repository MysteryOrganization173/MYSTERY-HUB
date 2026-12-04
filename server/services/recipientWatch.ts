import {randomUUID} from 'node:crypto';
import {getPool} from '../db/connection.js';
import {FinanceError} from '../db/financeStore.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {getAuthoritativeProduct} from '../data/productCatalog.js';
import {hashSessionToken} from '../utils/crypto.js';
import {canonicalGhanaPhone} from '../utils/phone.js';
import {SuccessBizHubProvider} from '../suppliers/successBizHub/provider.js';
import {resolveSupplierPackage} from '../suppliers/successBizHub/catalogResolver.js';
import {recipientVerification} from '../suppliers/recipientVerification.js';
import {notificationTransaction,NOTIFICATIONS as n} from './notificationService.js';
import {RECIPIENT_READY_TEMPLATE,RECIPIENT_WATCH_CONSENT,type RecipientWatchOutcome} from '../../shared/recipientWatch.js';
import {operatingStatus} from './operatingMode.js';

const jobs='mysteryhub_operations.recipient_check_jobs';
const watches='mysteryhub_operations.recipient_watches';
const health='mysteryhub_operations.recipient_check_health';
const provider=new SuccessBizHubProvider();
export {RECIPIENT_READY_TEMPLATE as WATCH_TEMPLATE};

export function watchFlags(){
 return {
  intake:process.env.RECIPIENT_WATCHLIST_ENABLED==='true',
  checks:process.env.SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED==='true',
  push:process.env.RECIPIENT_READY_PUSH_ENABLED==='true',
 };
}
export async function watchStorageInstalled(){
 const db=getPool();
 return !!(db&&(await db.query(`SELECT to_regclass('${health}') IS NOT NULL AS ready`)).rows[0]?.ready);
}
export async function watchAvailable(){
 const flags=watchFlags();
 return flags.intake&&flags.checks&&await watchStorageInstalled();
}
const visibleState=`CASE WHEN w.state='active' AND w.expires_at<now() THEN 'expired' ELSE w.state END`;
const view=`w.id,j.product_id AS "productId",right(j.recipient,4) AS ending,
 ${visibleState} AS state,w.created_at AS "createdAt",
 w.expires_at AS "expiresAt",w.last_checked_at AS "lastCheckAt",w.last_success_at AS "lastSuccessfulCheckAt",
 CASE WHEN w.state='active' THEN least(j.next_at,w.expires_at) END AS "nextCheckAt",
 w.last_outcome AS outcome,w.attempts,w.notice_status AS "notification",
 CASE WHEN w.notice_status='queued' AND w.state='eligible' THEN
   CASE WHEN EXISTS(SELECT FROM ${n}.events e WHERE e.id=w.notice_id AND e.expanded_at IS NULL) THEN 'queued' ELSE
   (SELECT CASE
    WHEN bool_or(d.state='provider_accepted') THEN 'accepted'
    WHEN bool_or(d.state IN ('queued','retry')) THEN 'queued'
    WHEN count(*)>0 THEN 'failed' ELSE 'suppressed' END
   FROM ${n}.deliveries d WHERE d.event_id=w.notice_id) END
 END AS "pushDelivery"`;

export async function listRecipientWatches(owner:string,offset=0){
 if(!await watchStorageInstalled())return [];
 return (await getPool()!.query(`SELECT ${view} FROM ${watches} w JOIN ${jobs} j ON j.id=w.check_id
   WHERE w.owner_id=$1 ORDER BY w.created_at DESC,w.id DESC LIMIT 25 OFFSET $2`,[owner,offset])).rows;
}
export async function listRecipientWatchesAdmin(state:string,offset=0){
 if(!await watchStorageInstalled())return {installed:false,watches:[],counts:[],worker:null};
 const db=getPool()!;
 const [records,counts,worker]=await Promise.all([
  db.query(`SELECT ${view},w.consent_version AS "consentVersion" FROM ${watches} w JOIN ${jobs} j ON j.id=w.check_id
   WHERE ($1='all' OR (${visibleState})=$1) ORDER BY w.created_at DESC,w.id DESC LIMIT 25 OFFSET $2`,[state,offset]),
  db.query(`SELECT (${visibleState}) AS state,count(*)::int AS count FROM ${watches} w GROUP BY 1`),
  db.query(`SELECT last_completed_at,last_success_at FROM ${health} WHERE id`),
 ]);
 return {installed:true,watches:records.rows,counts:counts.rows,worker:worker.rows[0],policy:watchFlags()};
}
export async function enrollRecipientWatch(owner:string,token:string,input:{productId?:unknown;recipient?:unknown;consentVersion?:unknown}){
 if(!await watchAvailable())throw new FinanceError('Free eligibility monitoring is unavailable right now.',503);
 const product=typeof input.productId==='string'&&getAuthoritativeProduct(input.productId);
 const recipient=typeof input.recipient==='string'&&input.recipient.length<=24&&canonicalGhanaPhone(input.recipient);
 if(!product||!product.isActive||!recipient||input.consentVersion!==RECIPIENT_WATCH_CONSENT)
  throw new FinanceError('Choose a data bundle and a valid Ghana number, then confirm monitoring.');
 return notificationTransaction(async c=>{
  await c.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['recipient-watch:'+owner]);
  const account=await c.query(`SELECT 1 FROM public.users u JOIN public.sessions s ON s.user_id=u.id
    WHERE u.id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND u.role='customer'
      AND u.status='active' AND NOT coalesce(u.must_change_password,false) FOR SHARE OF u,s`,[owner,hashSessionToken(token)]);
  if(!account.rowCount)throw new FinanceError('A signed-in customer account is required.',403);
  const current=(await c.query(`SELECT w.id,w.state,w.expires_at FROM ${watches} w JOIN ${jobs} j ON j.id=w.check_id
    WHERE w.owner_id=$1 AND j.product_id=$2 AND j.recipient=$3 AND w.state='active' AND w.expires_at>=now()`,
    [owner,product.id,recipient])).rows[0];
  if(current)return current;
  const limits=(await c.query(`SELECT count(*) FILTER(WHERE state='active' AND expires_at>=now())::int AS active,
   count(*) FILTER(WHERE created_at>=now()-interval '24 hours')::int AS recent FROM ${watches} WHERE owner_id=$1`,[owner])).rows[0];
  if(limits.active>=3||limits.recent>=6)throw new FinanceError('You have reached the monitoring limit. Review your existing monitors.',429);
  await c.query(`INSERT INTO ${jobs}(product_id,recipient) VALUES($1,$2) ON CONFLICT(product_id,recipient) DO NOTHING`,[product.id,recipient]);
  const job=(await c.query(`SELECT id,lease_until FROM ${jobs} WHERE product_id=$1 AND recipient=$2 FOR UPDATE`,[product.id,recipient])).rows[0];
  if(job.lease_until&&new Date(job.lease_until).getTime()>Date.now())throw new FinanceError('A check is in progress. Try again in a moment.',409);
  await c.query(`UPDATE ${watches} SET state='expired',ended_at=now() WHERE check_id=$1 AND state='active' AND expires_at<now()`,[job.id]);
  const active=(await c.query(`SELECT count(*)::int AS count FROM ${watches} WHERE check_id=$1 AND state='active'`,[job.id])).rows[0].count;
  if(active>=100)throw new FinanceError('Monitoring is temporarily full for this bundle.',429);
  if(!active){
   await c.query(`UPDATE ${jobs} SET attempts=0,next_at=now(),lease_until=NULL,lease_id=NULL,last_outcome=NULL,
      last_checked_at=NULL,last_success_at=NULL WHERE id=$1`,[job.id]);
  }
  return (await c.query(`INSERT INTO ${watches}(owner_id,check_id,consent_version) VALUES($1,$2,'eligibility-v1')
    RETURNING id,state,expires_at`,[owner,job.id])).rows[0];
 });
}
export async function cancelRecipientWatch(actor:string,token:string,id:string,admin=false){
 if(!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)||!await watchStorageInstalled())throw new FinanceError('Monitoring entry not found.',404);
 return notificationTransaction(async c=>{
  const session=await c.query(`SELECT 1 FROM public.users u JOIN public.sessions s ON s.user_id=u.id
    WHERE u.id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND u.role=$3
      AND u.status='active' AND NOT coalesce(u.must_change_password,false) FOR SHARE OF u,s`,
    [actor,hashSessionToken(token),admin?'admin':'customer']);
  if(!session.rowCount)throw new FinanceError('Sign in again to manage monitoring.',403);
  const found=await c.query(`UPDATE ${watches} SET state='cancelled',ended_at=now()
    WHERE id=$1 AND ($2 OR owner_id=$3) AND state IN ('active','eligible') RETURNING id`,[id,admin,actor]);
  if(!found.rowCount)throw new FinanceError('Active monitoring entry not found.',404);
  if(admin)await AdminAuditStore.record({adminUserId:actor,action:'recipient_watch_cancelled',entityType:'recipient_watch',entityId:id},c);
  return {success:true};
 });
}

type CheckOutcome=RecipientWatchOutcome;
export async function watchEligibility(job:{product_id:string;recipient:string}):Promise<CheckOutcome>{
 const product=getAuthoritativeProduct(job.product_id);
 if(!product||!product.isActive)return 'unsupported';
 if(!(await provider.checkServicesAvailable(true)).available)return 'supplier_unavailable';
 const {resolved}=resolveSupplierPackage(await provider.getRawCatalog(),product.network,product.dataAmount);
 if(!resolved||!resolved.offerId&&!resolved.offerSlug)return 'unsupported';
 const result=await provider.checkBeneficiaryEligibility(job.recipient,{offerId:resolved.offerId,offerSlug:resolved.offerSlug});
 const evidence=recipientVerification({recipient:job.recipient,network:product.network,offer:resolved.offerSlug||resolved.offerId||'',provider:'success_biz_hub'},result);
 return evidence.operationalOutcome;
}
export const watchPushAllowed=(status:{mode:string})=>watchFlags().push&&status.mode==='FULL_PLATFORM';

export async function processRecipientWatches(check=watchEligibility){
 if(!watchFlags().checks||!await watchStorageInstalled())return 0;
 const job=await notificationTransaction(async c=>{
  const policy=(await c.query(`SELECT next_provider_at<=now() AS ready FROM ${health} WHERE id FOR UPDATE`)).rows[0];
  if(!policy?.ready)return null;
  await c.query(`DELETE FROM ${watches} WHERE id IN (
    SELECT id FROM ${watches} WHERE state<>'active' AND ended_at<now()-interval '30 days'
    ORDER BY ended_at,id LIMIT 20 FOR UPDATE SKIP LOCKED)`);
  await c.query(`DELETE FROM ${jobs} WHERE id IN (SELECT j.id FROM ${jobs} j
    WHERE NOT EXISTS(SELECT FROM ${watches} w WHERE w.check_id=j.id)
    AND j.next_at<now()-interval '1 day' ORDER BY j.next_at,j.id LIMIT 20 FOR UPDATE OF j SKIP LOCKED)`);
  await c.query(`UPDATE ${watches} SET state='expired',ended_at=now() WHERE id IN (
    SELECT w.id FROM ${watches} w JOIN ${jobs} j ON j.id=w.check_id
    WHERE w.state='active' AND (w.expires_at<now() OR j.attempts>=10 AND j.lease_until<now())
    ORDER BY w.expires_at,w.id LIMIT 50 FOR UPDATE OF w SKIP LOCKED)`);
  const job=(await c.query(`SELECT j.* FROM ${jobs} j
    WHERE j.next_at<=now() AND j.attempts<10 AND (j.lease_until IS NULL OR j.lease_until<now())
    AND EXISTS(SELECT FROM ${watches} w JOIN public.users u ON u.id=w.owner_id
      WHERE w.check_id=j.id AND w.state='active' AND w.expires_at>=now() AND u.status='active' AND u.role='customer' AND NOT coalesce(u.must_change_password,false))
    ORDER BY j.next_at,j.id LIMIT 1 FOR UPDATE OF j SKIP LOCKED`)).rows[0];
  if(!job)return null;
  const lease=randomUUID();
  await c.query(`UPDATE ${health} SET next_provider_at=now()+interval '1 minute' WHERE id`);
  await c.query(`UPDATE ${jobs} SET attempts=attempts+1,lease_id=$2,lease_until=now()+interval '2 minutes' WHERE id=$1`,[job.id,lease]);
  return {...job,lease};
 });
 if(!job)return 0;
 let outcome:CheckOutcome;
 try { outcome=await check(job); } catch { outcome='technical_failure'; }
 const shouldQueue=watchPushAllowed(await operatingStatus());
 await notificationTransaction(async c=>{
  const transient=outcome==='technical_failure'||outcome==='supplier_unavailable'||outcome==='unknown';
  const delay=transient?Math.min(480,30*2**Math.min(4,job.attempts)):480;
  const complete=await c.query(`UPDATE ${jobs} SET last_outcome=$3,last_checked_at=now(),
   last_success_at=CASE WHEN $4 THEN now() ELSE last_success_at END,
   next_at=now()+$5::int*interval '1 minute',lease_id=NULL,lease_until=NULL
   WHERE id=$1 AND lease_id=$2 AND lease_until>now() RETURNING id`,
   [job.id,job.lease,outcome,outcome==='eligible'||outcome==='ineligible',delay]);
  if(!complete.rowCount)return;
  await c.query(`UPDATE ${health} SET last_completed_at=now(),
    last_success_at=CASE WHEN $1 THEN now() ELSE last_success_at END WHERE id`,[!transient]);
  await c.query(`UPDATE ${watches} w SET attempts=w.attempts+1,last_outcome=$2,last_checked_at=now(),
    last_success_at=CASE WHEN $2 IN ('eligible','ineligible') THEN now() ELSE last_success_at END
    FROM public.users u WHERE w.check_id=$1 AND w.state='active' AND w.expires_at>=now()
      AND u.id=w.owner_id AND u.role='customer' AND u.status='active' AND NOT coalesce(u.must_change_password,false)`,[job.id,outcome]);
  if(outcome==='eligible'){
   const result=await c.query(`UPDATE ${watches} w SET state='eligible',ended_at=now(),notice_status='suppressed'
    FROM public.users u WHERE w.check_id=$1 AND w.state='active' AND w.expires_at>=now()
    AND u.id=w.owner_id AND u.role='customer' AND u.status='active' AND NOT coalesce(u.must_change_password,false) RETURNING w.id,w.owner_id`,[job.id]);
   for(const watch of result.rows){
    await c.query('SAVEPOINT watch_notice');
    try {
     const notice=(await c.query(`INSERT INTO ${n}.events(user_id,event_key,template_id,label,expanded_at,template_snapshot,destination)
       SELECT $1,'recipient-ready:'||$2,$3::varchar,'Eligibility update',CASE WHEN $4 THEN NULL ELSE now() END,to_jsonb(t),'/data'
       FROM ${n}.templates t LEFT JOIN ${n}.preferences p ON p.user_id=$1
       WHERE t.id=$3::varchar AND t.enabled AND coalesce(p.transactional,true)
       ON CONFLICT(event_key) DO NOTHING RETURNING id`,[watch.owner_id,watch.id,RECIPIENT_READY_TEMPLATE,shouldQueue])).rows[0];
     if(notice)await c.query(`UPDATE ${watches} SET notice_id=$2,notice_status=$3 WHERE id=$1`,[watch.id,notice.id,shouldQueue?'queued':'in_app']);
    } catch {
     await c.query('ROLLBACK TO SAVEPOINT watch_notice');
     await c.query(`UPDATE ${watches} SET notice_status='failed' WHERE id=$1`,[watch.id]);
    }
    await c.query('RELEASE SAVEPOINT watch_notice');
   }
  }
  if(outcome==='unsupported'||job.attempts+1>=10)
   await c.query(`UPDATE ${watches} SET state='expired',ended_at=now() WHERE check_id=$1 AND state='active'`,[job.id]);
 });
 return 1;
}

export async function recipientPushStillAllowed(eventId:string){
 if(!watchPushAllowed(await operatingStatus())||!await watchStorageInstalled())return false;
 return Boolean((await getPool()!.query(`SELECT 1 FROM ${watches} WHERE notice_id=$1 AND state='eligible'`,[eventId])).rowCount);
}
