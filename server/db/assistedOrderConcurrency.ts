import type {PoolClient} from 'pg';
import type {OrderRecord} from '../types/orders.js';
import {canonicalGhanaPhone,getGhanaPhoneLookupVariants} from '../utils/phone.js';
import {FinanceError} from './financeStore.js';

export function isAutomaticDirectData(order:OrderRecord) {
  return order.service_type==='data' && ['paystack','wallet'].includes(order.payment_provider) && !order.store_context && !order.marketplace_context;
}

export async function lockAssistedRecipient(client:PoolClient,productId:string,recipient:string) {
  await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['assisted-data:'+productId+':'+(canonicalGhanaPhone(recipient)??recipient)]);
}

export async function checkAutomaticAssistedConflict(client:PoolClient,order:OrderRecord) {
  await lockAssistedRecipient(client,order.product_id,order.recipient_phone);
  const active=await client.query(`SELECT 1 FROM orders WHERE product_id=$1 AND recipient_phone=ANY($2::text[])
    AND payment_provider='admin_external' AND (status IN ('paid','queued','submitted','processing','refund_pending')
      OR (status='pending_payment' AND commercial_context ? 'paidWaiting')
      OR manual_review OR created_at>now()-interval '5 minutes') LIMIT 1`,
  [order.product_id,getGhanaPhoneLookupVariants(order.recipient_phone)]);
  if(active.rowCount)throw new FinanceError('An assisted order for this bundle and recipient already exists. Contact support before paying again.',409);
}
