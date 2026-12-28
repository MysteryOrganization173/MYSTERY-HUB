import { canonicalGhanaPhone } from '../utils/phone.js';

export function assistedSmsStart() {
  const value=process.env.ARKESEL_ASSISTED_TRANSACTIONAL_START_AT;
  return process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED==='true' && value &&
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null;
}

// The authorization row is immutable. It is independent of Paystack evidence and opted in per new order.
export const assistedSmsCandidate = `o.payment_provider='admin_external' AND o.payment_status='recorded'
 AND o.service_type='data' AND a.source='admin_external' AND a.snapshot->'transactionalSms'='true'::jsonb
 AND length(btrim(a.snapshot->>'externalReference')) BETWEEN 1 AND 160
 AND a.created_at>=o.created_at AND a.created_at<=now() AND a.created_at >= $3::timestamptz
 AND COALESCE(a.snapshot->>'externalReceivedMinor',a.snapshot->'product'->>'retailMinor')=o.amount::text
 AND (a.snapshot->>'recipient')=o.recipient_phone
 AND (a.snapshot->>'customerId') IS NOT DISTINCT FROM o.user_id
 AND (a.snapshot->>'customerPhone')=o.customer_phone`;

export function assistedBuyer(order:any,evidence:any,template:string) {
  const start=assistedSmsStart();
  if(!start||!['order_processing','order_delivered','delivery_attention'].includes(template)||
     order.payment_provider!=='admin_external'||order.payment_status!=='recorded'||order.service_type!=='data'||
     !Number.isSafeInteger(order.amount)||order.amount<=0||order.currency!=='GHS'||
     evidence?.source!=='admin_external'||!evidence.snapshot||evidence.snapshot.transactionalSms!==true||
     typeof evidence.snapshot.externalReference!=='string'||evidence.snapshot.externalReference.trim().length<1||evidence.snapshot.externalReference.trim().length>160||
     (evidence.snapshot.externalReceivedMinor??evidence.snapshot.product?.retailMinor)!==order.amount||evidence.snapshot.recipient!==order.recipient_phone||
     evidence.snapshot.customerId!==order.user_id||evidence.snapshot.customerPhone!==order.customer_phone||
     !evidence.created_at||!order.created_at||!(+new Date(evidence.created_at)>=Math.max(+new Date(order.created_at),Date.parse(start))&&+new Date(evidence.created_at)<=Date.now()))return null;
  const phone=canonicalGhanaPhone(evidence.snapshot.customerPhone);
  return phone?{phone,authorizedAt:evidence.created_at}:null;
}
