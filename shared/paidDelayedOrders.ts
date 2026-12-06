export const PAID_WAITING_POLICY = 'paid-waiting-v1';
export const paidWaitingTerms = (reviewHours:number) =>
  `Delivery may be delayed while eligibility is checked. We review paid orders within ${reviewHours} hours of recording payment. This is a review deadline. Contact Mystery Hub for assistance or a refund review if we cannot fulfill your order.`;
export type DelayedStage =
  'awaiting_collection' | 'collection_review' | 'waiting_eligibility' | 'ready_manual' |
  'ready_automatic' | 'manual_claimed' | 'supplier_uncertain' | 'operator_recorded_submission' | 'supplier_processing' |
  'operator_attested_delivery' | 'delivered' | 'review' | 'refund_pending' | 'refunded' | 'cancelled';

export const delayedStageLabels: Record<DelayedStage,string> = {
  awaiting_collection:'Awaiting authorized collection', collection_review:'Collection under review',
  waiting_eligibility:'Payment recorded · awaiting eligibility', ready_manual:'Ready for manual fulfillment',
  ready_automatic:'Ready for dispatch', manual_claimed:'Manual fulfillment claimed',
  operator_recorded_submission:'Manual submission recorded · awaiting supplier confirmation',
  supplier_uncertain:'Supplier outcome needs investigation', supplier_processing:'Supplier accepted · processing',
  operator_attested_delivery:'Manual delivery recorded', delivered:'Delivered', review:'Under review',
  refund_pending:'Refund review', refunded:'External refund recorded', cancelled:'Cancelled without payment',
};

export function paidDelayedStage(order:{
  status:string;payment_status:string;manual_review?:boolean|null;failure_reason?:string|null;
  resolution_json?:{stage:string;outcome?:string|null}|null;
}):DelayedStage {
  if(order.status==='delivered')return 'delivered';
  if(order.resolution_json?.stage==='resolved'&&order.resolution_json.outcome==='manual_fulfillment'||
    order.failure_reason==='delayed_operator_delivered')return 'operator_attested_delivery';
  if(order.status==='refunded'&&order.resolution_json?.stage==='resolved')return 'refunded';
  if(order.status==='refund_pending'||order.resolution_json?.stage==='refund_pending')return 'refund_pending';
  if(order.status==='cancelled'&&order.payment_status==='cancelled')return 'cancelled';
  if(order.status==='pending_payment')return order.manual_review?'collection_review':'awaiting_collection';
  if(order.failure_reason==='supplier_submission_uncertain')return 'supplier_uncertain';
  if(order.failure_reason==='delayed_operator_submission')return 'operator_recorded_submission';
  if(['submitted','processing'].includes(order.status))return 'supplier_processing';
  if(order.failure_reason==='delayed_manual_claimed')return 'manual_claimed';
  if(order.failure_reason==='delayed_ready_manual')return 'ready_manual';
  if(order.failure_reason==='delayed_ready_auto')return 'ready_automatic';
  if(order.failure_reason==='delayed_waiting_eligibility')return 'waiting_eligibility';
  return 'review';
}

export interface DelayedCustomerStatus {
  status:DelayedStage;
  updatedAt:string;
  reviewAt?:string|null;
}
