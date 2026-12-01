import {qualifiedTelcoghMappings} from '../suppliers/telcogh/client.js';
import { supplierFundingEnabled, SupplierFundingStore } from '../db/supplierFundingStore.js';
import {createHash} from 'node:crypto';
import {OrdersStore} from '../db/ordersStore.js';
import {OrderResolutionStore} from '../db/orderResolutionStore.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {FinanceError,FinanceStore} from '../db/financeStore.js';
import {PaystackServerService} from './paystackService.js';
import {FulfilmentService} from './fulfilmentService.js';
import {toAdminOrderDetails,type OrderRecord} from '../types/orders.js';

const isFundingHold = (o: OrderRecord) => supplierFundingEnabled() && o.failure_reason === 'supplier_funding_unavailable' && o.manual_review === true;

export function recoveryBlock(o:OrderRecord):string|null {
  if(o.supplier_order_id)return 'Refresh the original supplier identifier. This action never sends a second supplier request.';
  if(o.status!=='paid'||o.submitted_at||o.resolution_json||(!isFundingHold(o)&&(o.manual_review||o.failure_reason)))
    return 'Only an unclaimed, verified paid order is eligible. Claimed, failed or uncertain submissions require supplier reconciliation; missing ID is not proof of nonacceptance.';
  if(o.service_type!=='data'||o.store_context||o.payment_status!=='success'||!o.paid_at||o.currency!=='GHS'||!Number.isSafeInteger(o.amount)||o.amount<=0)
    return 'This recovery action supports direct paid Data orders only. Use the existing service-specific reconciliation for other services.';
  if(o.supplier_provider==='telcogh' && (!isFundingHold(o) || !qualifiedTelcoghMappings.some(m=>
      m.hubProductId===o.product_id && m.network===o.network && m.size===o.bundle_size_snapshot && String(m.productId)===o.supplier_offer_ref)))
    return 'The original TELCOGH route is unavailable for recovery. Keep this payment in review.';
  return null;
}
const intentKey='admin-supplier-recovery-once';
export class AdminOrderRecovery {

  static async inspect(reference:string){
    const order=await OrdersStore.findOrder(reference);if(!order)throw new FinanceError('Order not found.',404);
    const block=recoveryBlock(order);
    const intent=await OrderResolutionStore.request(order.id,intentKey);
    let reason=block;
    if(!block&&isFundingHold(order)) {
      if(!await SupplierFundingStore.hasUnattemptedCommitment(order))reason='No matching original funding commitment can be verified. Review the payment without resubmitting.';
    } else if(intent)reason='Recovery was already claimed. Inspect its original supplier result; it will not be resent.';
    return {order:toAdminOrderDetails(order),eligible:!reason,reason};
  }
  static async recover(reference:string,actor:string,input:Record<string,unknown>){
    if(Object.keys(input).some(k=>!['confirmed','requestId','expectedUpdatedAt','note'].includes(k))||input.confirmed!==true||typeof input.requestId!=='string'||!/^[-\w]{8,64}$/.test(input.requestId)||typeof input.expectedUpdatedAt!=='string'||typeof input.note!=='string'||input.note.trim().length<10||input.note.length>1000||/[<>\x00-\x1f]|sk_(live|test)_|Bearer\s/i.test(input.note))throw new FinanceError('Confirm the exact order, current revision and operational reason without secrets.');
    if(!Number.isFinite(Date.parse(input.expectedUpdatedAt)))throw new FinanceError('Reload the current order revision.');
    const initial=await OrdersStore.findOrder(reference);if(!initial)throw new FinanceError('Order not found.',404);
    const hash=createHash('sha256').update(JSON.stringify([actor,input.requestId,input.expectedUpdatedAt,input.note])).digest('hex');
    const fundingKey=`funding:${createHash('sha256').update(input.requestId as string).digest('base64url')}`;
    const key=isFundingHold(initial)?fundingKey:intentKey;
    const prior=supplierFundingEnabled()?(await OrderResolutionStore.request(initial.id,fundingKey)) || (key===intentKey?await OrderResolutionStore.request(initial.id,intentKey):null):await OrderResolutionStore.request(initial.id,intentKey);
    if(prior){if(prior.input_hash!==hash||prior.actor_id!==actor)throw new FinanceError('Recovery already claimed; reconcile the original attempt instead of resending.',409);return this.inspect(reference);}
    const blocked=recoveryBlock(initial);if(blocked)throw new FinanceError(blocked,409);
    if(isFundingHold(initial)&&!await SupplierFundingStore.hasUnattemptedCommitment(initial))throw new FinanceError('The original funding commitment is unavailable. Nothing was dispatched.',409);
    // Read-only provenance verification. A stored paid flag or a test-mode
    // transaction cannot authorize a new supplier charge.
    if(initial.payment_provider==='paystack'){
      let tx;try{tx=await PaystackServerService.fetchRefundTransaction(initial.payment_reference);}catch{throw new FinanceError('Original live payment could not be verified. Nothing was dispatched.',503);}
      if(tx.status!=='success'||tx.domain!=='live'||tx.reference!==initial.payment_reference||tx.amountPesewas!==initial.amount||tx.currency!=='GHS')throw new FinanceError('Original payment is not an exact successful live transaction.',409);
    }else if(initial.payment_provider==='wallet'&&initial.user_id){
      const valid=await FinanceStore.read(initial.user_id,async tx=>{const ops=await tx.operations(),purchase=ops.find(p=>p.kind==='purchase'&&p.state==='completed'&&p.payload.orderId===initial.id&&p.amount_minor===initial.amount);return !!purchase&&!ops.some(p=>p.kind==='refund'&&p.payload.orderId===initial.id)&&(await tx.ledger()).filter(e=>e.operation_id===purchase.id&&e.bucket==='wallet').reduce((s,e)=>s+e.delta_minor,0)===-initial.amount;});
      if(!valid)throw new FinanceError('Original Wallet debit could not be verified.',409);
    }else throw new FinanceError('Unsupported payment provenance.',409);
    if(FulfilmentService.isTestPaymentEnvironment())throw new FinanceError('Live supplier dispatch is disabled. Nothing was sent.',503);
    if(initial.supplier_provider!=='telcogh') {
      const provider=FulfilmentService.getProviderForOrder(initial);
      if(!provider.client.isConfigured()||!provider.client.isFulfillmentEnabled())throw new FinanceError('Live supplier dispatch is disabled. Nothing was sent.',503);
    }
    const preflight=await FulfilmentService.preflightExistingData(initial);
    if(!preflight.allowed)throw new FinanceError(preflight.customerMessage||'Supplier preflight did not permit recovery.',409);
    const claimed=await OrderResolutionStore.transaction(initial.id,null,async client=>{
      const current=await OrdersStore.findOrder(initial.id,client);if(!current)throw new FinanceError('Order not found.',404);
      const previous=await OrderResolutionStore.request(current.id,key,client);if(previous)return null;
      const reason=recoveryBlock(current);if(reason||new Date(current.updated_at).toISOString()!==new Date(input.expectedUpdatedAt as string).toISOString()||current.amount!==initial.amount||current.payment_reference!==initial.payment_reference||current.user_id!==initial.user_id)throw new FinanceError(reason||'Order changed. Reload before acting.',409);
      if (isFundingHold(current)) {
        if (!client) throw new FinanceError('Supplier funding database is unavailable. Nothing was sent.',503);
        const cleared = await client.query(`UPDATE orders SET manual_review=false,failure_reason=NULL WHERE id=$1 AND status='paid'
          AND failure_reason='supplier_funding_unavailable' AND supplier_order_id IS NULL AND submitted_at IS NULL
          AND EXISTS (SELECT FROM mysteryhub_operations.supplier_funding_commitments c WHERE c.order_id=orders.id AND c.provider=orders.supplier_provider
            AND c.cost_minor=orders.supplier_cost_minor AND c.offer_ref=orders.supplier_offer_ref AND c.attempted_at IS NULL)`, [current.id]);
        if (!cleared.rowCount) throw new FinanceError('Reconcile the original supplier attempt. No new request was sent.',409);
      }
      const claimed=await OrdersStore.claimOrderForSupplierDispatch(current.id,client);if(!claimed)throw new FinanceError('Another process already claimed this order.',409);
      await OrderResolutionStore.append({order_id:current.id,request_id:key,input_hash:hash,actor_id:actor,action:'supplier_recovery_claimed',result:{version:0,stage:'under_review',lastActor:actor,updatedAt:new Date().toISOString()}},client);
      await AdminAuditStore.record({adminUserId:actor,action:'supplier_recovery_claimed',entityType:'order',entityId:current.id,metadata:{reason:input.note,request_id:input.requestId}},client);
      return claimed;
    });
    if(claimed)try{await FulfilmentService.dispatchClaimedOrder(claimed,true);}catch{await OrdersStore.saveSupplierUncertainSubmission(claimed.id,'Admin recovery interrupted. Inspect original acceptance; automatic resend is blocked.');}
    return this.inspect(reference);
  }
}
