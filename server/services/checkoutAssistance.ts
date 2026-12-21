import { PaystackServerService } from './paystackService.js';
import type { ReconciledAssistedPayment } from '../../shared/adminAssistedOrders.js';
import { randomBytes,randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '../db/connection.js';
import { FinanceError,FinanceStore,FinanceTx } from '../db/financeStore.js';
import { OrdersStore } from '../db/ordersStore.js';
import { AdminAssistedStore } from '../db/adminAssistedStore.js';
import { CommercialService } from './commercialService.js';
import { guestCheckoutId } from './directCheckoutRecovery.js';
import { isDirectDataCheckout } from './paymentScope.js';
import { canonicalGhanaPhone,getGhanaPhoneLookupVariants } from '../utils/phone.js';
import { assistanceReasons,assistanceReferencePattern as refPattern,type AssistanceRequest,type AssistanceReason,type AssistanceSaved } from '../../shared/checkoutAssistance.js';
import type { AssistanceAttention } from '../../shared/adminAlerts.js';
import type { OrderRecord } from '../types/orders.js';

export const assistanceTable='mysteryhub_operations.checkout_assistance';
const table=assistanceTable;
const setting='checkout-assistance';
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const projection=`reference,product_id AS "productId",network,bundle,recipient,customer_id AS "customerId",minor,revision,promotion,reason,
  CASE WHEN state IN ('new','follow_up') AND created_at<=now()-interval '7 days' THEN 'expired' ELSE state END AS state,
  attempt_id AS "attemptId",order_id AS "orderId",created_at AS "createdAt"`;
async function database() {
  const pool=getPool();
  if(!pool || !(await pool.query('SELECT to_regclass($1) AS relation',[table])).rows[0]?.relation)
    throw new FinanceError('Assistance record storage is unavailable. You can still use WhatsApp.',503);
  return pool;
}

export async function assistanceStatus() {
  const saved=await FinanceStore.readConfig(setting);
  return {available:saved?.enabled!==false,revision:saved?.revision??'initial'};
}
export async function saveAssistanceStatus(actor:string,input:Record<string,unknown>) {
  if(typeof input?.enabled!=='boolean'||typeof input.revision!=='string'||Object.keys(input).some(k=>!['enabled','revision'].includes(k)))
    throw new FinanceError('Choose an assistance setting and review its current revision.');
  return FinanceStore.transaction(actor,async tx=>{
    if(tx.client)await tx.client.query("SELECT pg_advisory_xact_lock(hashtext('checkout-assistance-settings'))");
    const old=await tx.config(setting);
    if((old?.revision??'initial')!==input.revision)throw new FinanceError('Settings changed. Refresh before saving.',409);
    const next={enabled:input.enabled,revision:randomUUID()};
    await tx.saveConfig(setting,next);
    await tx.audit(actor,'checkout_assistance_setting_changed',setting,{enabled:next.enabled,previousEnabled:old?.enabled!==false});
    return {available:next.enabled,revision:next.revision};
  });
}

function matchingOrder(order:OrderRecord|null|undefined,customerId:string|null,productId:string,recipient:string) {
  return order && isDirectDataCheckout(order) && order.user_id===customerId &&
    order.product_id===productId && canonicalGhanaPhone(order.recipient_phone)===recipient ? order : null;
}
export async function requestAssistance(input:Record<string,unknown>,customerId:string|null):Promise<AssistanceSaved> {
  if(!await assistanceStatus().then(s=>s.available))throw new FinanceError('Checkout assistance is disabled.',404);
  if(!input||Object.keys(input).some(k=>!['productId','recipient','reason','requestKey','attemptKey','orderReference'].includes(k))||
      typeof input.productId!=='string'||input.productId.length>64||typeof input.requestKey!=='string'||!uuid.test(input.requestKey)||
      !assistanceReasons.includes(input.reason as AssistanceReason))throw new FinanceError('Invalid assistance request.');
  const recipient=typeof input.recipient==='string'&&input.recipient.length<=32 ? canonicalGhanaPhone(input.recipient) : null;
  if(!recipient)throw new FinanceError('Enter a valid Ghana recipient number.');
  let original:OrderRecord|null=null;
  if(customerId && typeof input.orderReference==='string' && /^MH-[A-Z0-9-]{4,55}$/i.test(input.orderReference))
    original=matchingOrder(await OrdersStore.findOrder(input.orderReference),customerId,input.productId,recipient);
  if(!original && typeof input.attemptKey==='string' && uuid.test(input.attemptKey)) {
    const id=customerId
      ? await FinanceStore.read(customerId,async tx=>(await tx.find('direct:'+input.attemptKey))?.payload.orderId)
      : guestCheckoutId(input.attemptKey);
    if(id)original=matchingOrder(await OrdersStore.findOrder(id),customerId,input.productId,recipient);
  }
  const db=await database();
  const {products,version}=await CommercialService.catalog();
  const product=products.find(p=>p.id===input.productId);
  if(!product)throw new FinanceError('This bundle needs confirmation. Please contact support.',409);
  const reason:AssistanceReason=original?'payment_status':input.reason as AssistanceReason;
  const row=(await db.query(`INSERT INTO ${table} AS existing
    (id,reference,request_key,product_id,network,bundle,recipient,customer_id,minor,revision,promotion,reason,attempt_id)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    ON CONFLICT(request_key) DO UPDATE SET updated_at=existing.updated_at
    WHERE existing.customer_id IS NOT DISTINCT FROM EXCLUDED.customer_id AND existing.product_id=EXCLUDED.product_id AND existing.recipient=EXCLUDED.recipient
    AND existing.reason=EXCLUDED.reason AND existing.attempt_id IS NOT DISTINCT FROM EXCLUDED.attempt_id
    RETURNING reference,minor,promotion,revision`,[randomUUID(),'MH-HELP-'+randomBytes(8).toString('hex').toUpperCase(),
      input.requestKey,product.id,product.network,product.dataAmount,recipient,customerId,product.amountPesewas,version,
      product.campaign?.label??null,reason,original?.id??null])).rows[0];
  if(!row)throw new FinanceError('Request details changed. Continue on WhatsApp or start a fresh request.',409);
  return {reference:row.reference,minor:row.minor,promotion:row.promotion,
    current:row.revision===version,orderReference:original?.public_reference??null};
}

const networks=['mtn','telecel','airteltigo'];
const states=['open','new','follow_up','resolved','closed','expired'];
export async function listAssistance(offset:number,query:Record<string,unknown>={}) {
  const option=(key:string,max:number)=>{
    const value=query[key];
    if(value===undefined||value==='')return null;
    if(typeof value!=='string'||value.length>max)throw new FinanceError('Invalid assistance filter.');
    return value.trim()||null;
  };
  const date=(key:string)=>{
    const value=option(key,10);
    if(value&&(!/^\d{4}-\d{2}-\d{2}$/.test(value)||!Number.isFinite(Date.parse(value))||
      new Date(value).toISOString().slice(0,10)!==value))throw new FinanceError('Choose a valid assistance date.');
    return value;
  };
  const search=option('q',120),network=option('network',20),state=option('state',20),from=date('from'),to=date('to');
  const exactReference=search&&refPattern.test(search.toUpperCase())?search.toUpperCase():null;
  if(network&&!networks.includes(network)||state&&!states.includes(state)||from&&to&&from>to)
    throw new FinanceError('Choose a valid assistance filter.');
  const db=await database();
  const result=await db.query<AssistanceRequest>(`WITH requests AS (SELECT id,${projection} FROM ${table})
    SELECT r.*, u.name AS "customerName",original.public_reference AS "attemptReference",result.public_reference AS "resultReference",
      COALESCE(original.failure_reason='supplier_funding_initialization_never_started'
        AND original.status IN ('cancelled','expired') AND original.payment_status IN ('cancelled','expired') AND original.paid_at IS NULL
        AND original.supplier_order_id IS NULL AND original.submitted_at IS NULL AND NOT COALESCE(original.manual_review,false)
        AND NOT EXISTS (SELECT FROM ${table} replacement WHERE replacement.attempt_id=original.id AND replacement.order_id IS NOT NULL),false) AS "originalNeverStarted"
    FROM requests r LEFT JOIN public.users u ON u.id=r."customerId"
    LEFT JOIN public.orders original ON original.id=r."attemptId"
    LEFT JOIN public.orders result ON result.id=r."orderId"
    WHERE ($8::text IS NULL OR r.reference=$8)
      AND ($1::text IS NULL OR strpos(lower(r.reference),lower($1))>0 OR r.recipient=$2
      OR strpos(lower(u.name),lower($1))>0 OR lower(u.email)=lower($1)
      OR lower(original.public_reference)=lower($1) OR lower(result.public_reference)=lower($1))
      AND ($3::text IS NULL OR r.network=$3)
      AND ($4::text IS NULL OR r.state=$4 OR ($4='open' AND r.state IN ('new','follow_up')))
      AND ($4::text IS DISTINCT FROM 'open' OR r."createdAt">now()-interval '7 days')
      AND ($5::date IS NULL OR r."createdAt">=$5::date AT TIME ZONE 'Africa/Accra')
      AND ($6::date IS NULL OR r."createdAt"<($6::date+1) AT TIME ZONE 'Africa/Accra')
    ORDER BY r."createdAt" DESC,r.id DESC LIMIT 25 OFFSET $7`,
    [exactReference?null:search,search&&canonicalGhanaPhone(search),network,state,from,to,offset,exactReference]);
  const {version,products}=await CommercialService.catalog();
  const currentPrices=new Map(products.map(p=>[p.id,p.amountPesewas]));
  return result.rows.map(({id,...row}:AssistanceRequest & {id?:string})=>({...row,
    currentPrice:row.revision===version&&currentPrices.get(row.productId)===row.minor}));
}

/** Compact snapshot for the existing visible-Admin refresh. The sixth row only signals overflow. */
export async function assistanceAttention():Promise<AssistanceAttention|null> {
  try {
    const db=getPool();
    if(!db)return null;
    const {rows}=await db.query<AssistanceAttention['requests'][number]>(`SELECT reference,state,created_at AS "createdAt"
      FROM ${table}
      WHERE created_at>now()-interval '7 days' AND state IN ('new','follow_up')
      ORDER BY created_at DESC,id DESC LIMIT 6`);
    return {requests:rows.slice(0,5),hasMore:rows.length>5};
  } catch {
    return null;
  }
}

export async function assistanceSummary() {
  const db=await database();
  const row=(await db.query(`SELECT count(*)::int AS "created",
    count(*) FILTER (WHERE r.state IN ('new','follow_up') AND r.created_at>now()-interval '7 days')::int AS "unresolved",
    count(o.id)::int AS "converted",
    count(o.id) FILTER (WHERE o.status='delivered' AND o.delivered_at IS NOT NULL AND o.supplier_order_id IS NOT NULL
      AND NOT COALESCE(o.manual_review,false))::int AS "delivered",
    coalesce(sum(o.amount) FILTER (WHERE o.payment_status='recorded' AND o.status<>'refunded'),0)::float8 AS "externalMinor",
    sum(o.amount-o.supplier_cost_minor-(o.commercial_context->>'reserveMinor')::integer) FILTER
      (WHERE o.payment_status='recorded' AND o.status='delivered' AND o.delivered_at IS NOT NULL
        AND o.supplier_order_id IS NOT NULL AND NOT COALESCE(o.manual_review,false))::float8 AS "contributionMinor"
    FROM ${table} r LEFT JOIN public.orders o ON o.id=r.order_id AND o.payment_provider='admin_external'`)).rows[0];
  return row;
}

export async function updateAssistance(actor:string,reference:string,state:unknown) {
  if(!refPattern.test(reference)||!['follow_up','closed'].includes(String(state)))throw new FinanceError('Invalid assistance update.');
  await database();
  return AdminAssistedStore.transaction(async client=>{
    if(!client)throw new FinanceError('Assistance record storage unavailable.',503);
    const row=(await client.query(`UPDATE ${table} SET state=$2,updated_at=now() WHERE reference=$1
      AND state IN ('new','follow_up') AND created_at>now()-interval '7 days' RETURNING reference`,[reference,state])).rows[0];
    if(!row)throw new FinanceError('Request is no longer open. Refresh the list.',409);
    await new FinanceTx(actor,client).audit(actor,'checkout_assistance_state_changed',reference,{state});
    return row;
  });
}

export async function assistanceForOrder(reference:string,productId:string,recipient:string,customerId:string|null,client?:PoolClient) {
  if(!refPattern.test(reference))throw new FinanceError('Invalid assistance reference.');
  const db=client??await database();
  const request=(await db.query<AssistanceRequest>(`SELECT ${projection} FROM ${table} WHERE reference=$1${client?' FOR UPDATE':''}`,[reference])).rows[0];
  if(!request||!['new','follow_up'].includes(request.state)||request.productId!==productId||
      request.recipient!==recipient||request.customerId!==customerId)throw new FinanceError('Use the open assistance request and its original bundle and recipient.',409);
  if(request.attemptId||request.reason==='payment_status'){
    const original=request.attemptId?await OrdersStore.findOrder(request.attemptId,client):null;
    if(!original||(!reconcilable(original)&&!(closedUnpaid(original)&&original.failure_reason==='supplier_funding_initialization_never_started')))
     throw new FinanceError('Check the original payment in Orders before requesting money or authorizing another purchase. This case is for payment-status follow-up.',409);
    if((await db.query(`SELECT 1 FROM ${table} WHERE attempt_id=$1 AND order_id IS NOT NULL LIMIT 1`,[original.id])).rowCount)
      throw new FinanceError('An assisted order already replaced this checkout. Review the existing order before requesting payment.',409);
  }
  return request;
}

export async function resolveAssistance(reference:string,orderId:string,client:PoolClient) {
  const result=await client.query(`UPDATE ${table} SET state='resolved',order_id=$2,updated_at=now()
    WHERE reference=$1 AND state IN ('new','follow_up') RETURNING reference`,[reference,orderId]);
  if(!result.rowCount)throw new FinanceError('Assistance request changed. No new order was authorized.',409);
}

const noSupplierOrPaymentEvidence=(o:OrderRecord)=>!o.paid_at&&!o.supplier_order_id&&!o.submitted_at&&!o.delivered_at&&
  !o.manual_review&&!o.resolution_json&&!o.admin_note;
const closedUnpaid=(o:OrderRecord)=>['cancelled','expired'].includes(o.status)&&['cancelled','expired'].includes(o.payment_status)&&
  noSupplierOrPaymentEvidence(o);
const reconcilable=(o:OrderRecord)=>closedUnpaid(o)&&isDirectDataCheckout(o)&&
  ['customer_closed_checkout','paystack_abandoned_reconciled','stale_pending_payment_expired','payment_expired'].includes(o.failure_reason??'');

/** Verify outside the SQL transaction, then pin the exact historical rows under lock at authorization. */
export async function ensureNoConflictingPayment(productId:string,recipient:string,client?:PoolClient,authorizedOriginalId?:string|null,
    reconciled?:readonly ReconciledAssistedPayment[], delayedCollectionOrderId?:string):Promise<ReconciledAssistedPayment[]> {
  const variants=getGhanaPhoneLookupVariants(recipient);
  const db=client??getPool();
  const attempts=db?(await db.query<OrderRecord>(`SELECT * FROM orders WHERE product_id=$1 AND recipient_phone=ANY($2::text[])
    AND payment_provider IN ('paystack','wallet','admin_external') AND store_context IS NULL
    AND (service_type='data' OR service_type IS NULL)
    AND (payment_status IN ('pending','cancelled','expired','failed')
      OR status IN ('pending_payment','paid','queued','submitted','processing','refund_pending')
      OR (status IN ('cancelled','expired','failed') AND (payment_status='success' OR paid_at IS NOT NULL
        OR supplier_order_id IS NOT NULL OR submitted_at IS NOT NULL))
      OR manual_review OR (payment_status IN ('success','recorded') AND created_at>now()-interval '5 minutes')
      OR (payment_provider='admin_external' AND status='failed'))
    ORDER BY id${client?' FOR UPDATE':''}`,[productId,variants])).rows
    :OrdersStore.adminDevOrders().filter(o=>o.product_id===productId&&canonicalGhanaPhone(o.recipient_phone)===recipient&&
      ['paystack','wallet','admin_external'].includes(o.payment_provider)&&!o.store_context&&
      (o.service_type==='data'||o.service_type==null)&&
      (['pending','cancelled','expired','failed'].includes(o.payment_status)||
        ['pending_payment','paid','queued','submitted','processing','refund_pending'].includes(o.status)||
        ['cancelled','expired','failed'].includes(o.status)&&(o.payment_status==='success'||o.paid_at||o.supplier_order_id||o.submitted_at)||
        o.manual_review||
        ['success','recorded'].includes(o.payment_status)&&Date.parse(o.created_at)>Date.now()-300000||
        o.payment_provider==='admin_external'&&o.status==='failed'));
  const conflict=()=>new FinanceError('An existing payment attempt for this bundle needs review. Paystack must confirm any closed attempt is unpaid before another order can be authorized.',409);
  const unresolved=attempts.filter(o=>!(o.payment_provider==='admin_external'&&o.commercial_context?.paidWaiting&&closedUnpaid(o)&&
    o.failure_reason==='delayed_collection_never_offered')&&!(o.id===authorizedOriginalId&&closedUnpaid(o)&&
    o.failure_reason==='supplier_funding_initialization_never_started') &&
    !(o.id===delayedCollectionOrderId && o.payment_provider==='admin_external' && ['pending_payment','paid','queued'].includes(o.status) &&
      ['pending','recorded'].includes(o.payment_status) && o.commercial_context?.paidWaiting && !o.supplier_order_id && !o.paid_at));
  if(unresolved.some(o=>!reconcilable(o)))throw conflict();
  const matches=(o:OrderRecord,e:ReconciledAssistedPayment)=>e.orderId===o.id&&e.reference===o.payment_reference&&
    e.amountMinor===o.amount&&e.currency===o.currency&&Date.now()-Date.parse(e.checkedAt)<60_000;
  if(client||reconciled){
    if(!reconciled||reconciled.length!==unresolved.length||unresolved.some(o=>!reconciled.some(e=>matches(o,e))))throw conflict();
    return [...reconciled];
  }
  const verify=async (o:OrderRecord):Promise<ReconciledAssistedPayment>=>{
    const result=await PaystackServerService.verifyTransaction(o.payment_reference,5000);
    if(result.error||result.isSimulated||result.isTestMode||result.isVerified||!['abandoned','failed'].includes(result.status)||
       result.providerDomain!=='live'||result.providerPaidAt!==null||!Number.isSafeInteger(result.transactionId)||result.transactionId!<=0||
       result.reference!==o.payment_reference||result.amountPesewas!==o.amount||result.currency!==o.currency||o.currency!=='GHS'||o.amount<=0)
      throw conflict();
    return {orderId:o.id,reference:o.payment_reference,amountMinor:o.amount,currency:o.currency,transactionId:result.transactionId!,
      status:result.status as 'abandoned'|'failed',checkedAt:new Date().toISOString()};
  };
  const verified:ReconciledAssistedPayment[]=[];
  for(let offset=0;offset<unresolved.length;offset+=4)
    verified.push(...await Promise.all(unresolved.slice(offset,offset+4).map(verify)));
  return verified;
}
