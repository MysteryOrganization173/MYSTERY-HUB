import {isMashup} from '../../shared/mashup.js';
import type { OrderRecord } from '../types/orders.js';
import type { PaystackVerifyResult } from './paystackService.js';

/** Shared validation for server verification, signed webhooks and reconciliation. */
export function validateOrderPayment(
  order: OrderRecord,
  payment: Pick<PaystackVerifyResult, 'isVerified' | 'status' | 'amountPesewas' | 'currency' | 'reference' | 'isSimulated' | 'isTestMode' | 'metadata'>
): string | null {
  if (order.payment_provider === 'wallet') return 'wallet_payment_not_external';
  if (order.payment_provider !== 'paystack') return 'order_payment_not_provider_verified';
  if (!payment.isVerified || payment.status !== 'success') return 'payment_not_successful';
  if (payment.reference !== order.payment_reference) return 'payment_reference_mismatch';
  if (typeof payment.currency !== 'string' || payment.currency.toUpperCase() !== order.currency) {
    return 'payment_currency_mismatch';
  }
  // Only the explicitly generated, keyless development simulation can omit an amount.
  const devSimulation = payment.isSimulated === true && process.env.NODE_ENV !== 'production'
    && !(process.env.PAYSTACK_SECRET_KEY || '').trim();
  if (!devSimulation && (!Number.isSafeInteger(payment.amountPesewas)
    || payment.amountPesewas <= 0 || payment.amountPesewas !== order.amount)) {
    return 'payment_amount_mismatch';
  }
  if(isMashup(order.product_id)&&(payment.isSimulated||payment.isTestMode||payment.metadata?.product_id!==order.product_id||
    payment.metadata?.public_reference!==order.public_reference||payment.metadata?.service_type!=='data'||
    payment.metadata?.purpose!==undefined))return 'mashup_payment_identity_mismatch';
  if (order.service_type==='afa' && order.commercial_context?.afaCostConfirmed) {
    const metadata=payment.metadata;
    if (payment.isSimulated || payment.isTestMode || metadata?.service_type!=='afa' || metadata.product_id!=='afa-registration' ||
        metadata.public_reference!==order.public_reference || metadata.purpose!==undefined) return 'afa_payment_identity_mismatch';
  }
  if(order.store_context) {
    const metadata=payment.metadata;
    if(!metadata||metadata.purpose!=='website_store_order'||metadata.store_id!==order.store_context.siteId||metadata.order_id!==order.id||metadata.product_id!==order.product_id)return 'store_payment_identity_mismatch';
  }
  return null;
}
