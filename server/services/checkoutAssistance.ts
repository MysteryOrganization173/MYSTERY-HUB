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
import { assistanceReasons,type AssistanceRequest,type AssistanceReason,type AssistanceSaved } from '../../shared/checkoutAssistance.js';
import type { OrderRecord } from '../types/orders.js';

const table='mysteryhub_operations.checkout_assistance';
const setting='checkout-assistance';
const refPattern=/^MH-HELP-[A-Z0-9]{16}$/;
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

export async function listAssistance(offset:number) {
  const db=await database();
  return (await db.query<AssistanceRequest & {attemptReference?:string}>(`SELECT ${projection},
    (SELECT o.public_reference FROM public.orders o WHERE o.id=attempt_id) AS "attemptReference"
    FROM ${table} ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET $1`,[offset])).rows;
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
  if(request.attemptId||request.reason==='payment_status')
    throw new FinanceError('Check the original payment in Orders before requesting money or authorizing another purchase. This case is for payment-status follow-up.',409);
  return request;
}

export async function resolveAssistance(reference:string,orderId:string,client:PoolClient) {
  const result=await client.query(`UPDATE ${table} SET state='resolved',order_id=$2,updated_at=now()
    WHERE reference=$1 AND state IN ('new','follow_up') RETURNING reference`,[reference,orderId]);
  if(!result.rowCount)throw new FinanceError('Assistance request changed. No new order was authorized.',409);
}

/** An earlier checkout may still be confirmed after an apparent cancellation or a browser timeout. */
export async function ensureNoConflictingPayment(productId:string,recipient:string,client?:PoolClient) {
  const variants=getGhanaPhoneLookupVariants(recipient);
  const db=client??getPool();
  const blocking=db?(await db.query(`SELECT id FROM orders WHERE product_id=$1 AND recipient_phone=ANY($2::text[])
    AND payment_provider IN ('paystack','wallet') AND store_context IS NULL AND (service_type='data' OR service_type IS NULL)
    AND ((payment_status IN ('pending','cancelled','expired','failed') AND
      failure_reason IS DISTINCT FROM 'supplier_funding_initialization_never_started')
      OR status IN ('paid','queued','submitted','processing','refund_pending')
      OR manual_review OR (payment_status='success' AND created_at>now()-interval '5 minutes'))
    LIMIT 1`,[productId,variants])).rowCount:OrdersStore.adminDevOrders().some(o=>
      o.product_id===productId&&canonicalGhanaPhone(o.recipient_phone)===recipient&&['paystack','wallet'].includes(o.payment_provider)&&!o.store_context&&
      (['pending','cancelled','expired','failed'].includes(o.payment_status)&&o.failure_reason!=='supplier_funding_initialization_never_started'||
        ['paid','queued','submitted','processing','refund_pending'].includes(o.status)||o.manual_review||
        o.payment_status==='success'&&Date.parse(o.created_at)>Date.now()-300000));
  if(blocking)throw new FinanceError('An existing payment attempt for this bundle needs review. Check its payment and delivery status before collecting or authorizing another order.',409);
}
