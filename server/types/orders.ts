import {paidDelayedStage,type DelayedCustomerStatus} from '../../shared/paidDelayedOrders.js';
import {isUnpaidFailedAttempt} from '../services/orderManagementPolicy.js';
/**
 * Controlled Order Status Types & Core Server Domain Model
 */

export type OrderStatus =
  | 'pending_payment'
  | 'paid'
  | 'queued'
  | 'submitted'
  | 'processing'
  | 'delivered'
  | 'failed'
  | 'refund_pending'
  | 'refunded'
  | 'cancelled'
  | 'expired';

export interface OrderRecord {
  archived_at?: string | null;
  resolution_json?: import('./orderResolution.js').OrderResolution | null;
  delayed_review_at?: string | null;
  commercial_context?: import('../../shared/directPricing.js').CommercialSnapshot | null;
  campaign_context?: import('../../shared/campaigns.js').CampaignSnapshot|null;
  store_context?: import('../../shared/storeEconomics.js').StoreSnapshot | null;
  marketplace_context?: Record<string, unknown> | null;
  id: string;
  user_id?: string | null;
  public_reference: string;
  customer_name: string | null;
  customer_email: string;
  customer_phone: string;
  recipient_phone: string;
  network: 'mtn' | 'telecel' | 'airteltigo';
  service_type?: 'data' | 'airtime' | 'instant_bundle' | 'marketplace' | 'afa' | 'results_checker';
  product_id: string;
  product_name_snapshot: string;
  bundle_size_snapshot: string;
  product_slug?: string | null;
  variant_id?: string | null;
  variant_snapshot?: string | null;
  amount: number; // Stored safely in pesewas (customer total e.g. 1020 for GH₵10.20)
  face_value_minor?: number | null; // Airtime face value in pesewas (e.g. 1000 for GH₵10.00)
  service_fee_minor?: number | null; // Service fee in pesewas (e.g. 20 for GH₵0.20)
  currency: 'GHS';
  status: OrderStatus;
  payment_provider: 'paystack' | 'wallet' | 'complimentary' | 'admin_external';
  payment_reference: string;
  payment_status: 'pending' | 'success' | 'failed' | 'cancelled' | 'expired' | 'not_required' | 'recorded';
  supplier_provider: string | null;
  supplier_order_id: string | null;
  supplier_response: string | null;
  supplier_cost_minor: number | null;
  supplier_offer_ref: string | null;
  supplier_last_checked_at: string | null;
  failure_reason: string | null;
  manual_review?: boolean;
  admin_note?: string | null;
  fulfilment_method?: 'pickup' | 'delivery' | 'digital_delivery' | 'manual_activation' | null;
  pickup_location_id?: string | null;
  pickup_location_snapshot?: string | null;
  delivery_city?: string | null;
  delivery_area?: string | null;
  delivery_landmark?: string | null;
  delivery_note?: string | null;
  marketplace_status?: 'pending_payment' | 'paid' | 'awaiting_fulfilment' | 'ready_for_pickup' | 'out_for_delivery' | 'completed' | 'cancelled' | 'refund_pending' | 'refunded' | null;
  created_at: string; // ISO 8601
  updated_at: string; // ISO 8601
  paid_at: string | null;
  submitted_at: string | null;
  delivered_at: string | null;
  payment_closed_at?: string | null;
  referrer_user_id?: string | null;
  referral_attribution_id?: string | null;
  referral_code?: string | null;
}

export type SafePublicOrderDetails = Pick<
  OrderRecord,
  | 'public_reference'
  | 'recipient_phone'
  | 'network'
  | 'product_name_snapshot'
  | 'bundle_size_snapshot'
  | 'amount'
  | 'currency'
  | 'status'
  | 'created_at'
  | 'paid_at'
  | 'delivered_at'
> & {
  classification?: 'unpaid_attempt'|'order';
  payment_basis?: 'complimentary'|'operator_recorded';
  delayed_status?: DelayedCustomerStatus;
  commercial_pricing?: {regularMinor:number;discountMinor:number;paidMinor:number};
  customer_resolution?: import('./orderResolution.js').CustomerResolution;
  amount_ghc: number;
  manual_review?: boolean;
  service_type?: 'data' | 'airtime' | 'instant_bundle' | 'marketplace' | 'afa' | 'results_checker';
  face_value_ghc?: number;
  service_fee_ghc?: number;
  fulfilment_method?: 'pickup' | 'delivery' | 'digital_delivery' | 'manual_activation' | null;
  marketplace_status?: string | null;
};

/** Only for an authenticated account's user_id-owned history, never reference-only lookup. */
export interface AuthenticatedCustomerOrderDetails extends SafePublicOrderDetails {
  product_slug?: string | null;
  variant_snapshot?: string | null;
  pickup_location_snapshot?: string | null;
  delivery_city?: string | null;
  delivery_area?: string | null;
  delivery_landmark?: string | null;
  delivery_note?: string | null;
}

export interface AdminOrderDetails extends AuthenticatedCustomerOrderDetails {
  resolution?: import('./orderResolution.js').OrderResolution | null;
  /** Facts about a voucher purchase. PINs are never part of any Admin response. */
  results_checker?: {product:string; qty:number; supplierPurchaseId:string|null; quotedCostMinor:number; submissionAttemptedAt:string|null; pinsExpected:number; pinsStored:number; pinsStoredAt:string|null; customerViewedAt:string|null} | null;
  afa_registration?: {name:string; region:string; location:string; occupation?:string; maskedIdNumber:string; supplierStatus:string|null; supplierPublicId:string|null; submittedAt:string|null; registeredAt:string|null; createdAt:string; sensitivePayloadPurgedAt:string|null} | null;
  marketplace_context?: Record<string,unknown> | null;
  id: string;
  user_id?: string | null;
  customer_name: string | null;
  customer_email: string;
  customer_phone: string;
  payment_provider: string;
  payment_reference: string;
  payment_status: string;
  supplier_provider: string | null;
  supplier_order_id: string | null;
  supplier_response: string | null;
  supplier_cost_minor: number | null;
  supplier_cost_ghc?: number;
  supplier_offer_ref: string | null;
  supplier_last_checked_at: string | null;
  failure_reason: string | null;
  manual_review: boolean;
  admin_note: string | null;
  updated_at: string;
  archived_at?: string | null;
  submitted_at: string | null;
  payment_closed_at?: string | null;
  referrer_user_id?: string | null;
  referral_code?: string | null;
  product_id?: string;
  pickup_location_id?: string | null;
  variant_id?: string | null;
}

export function toAdminOrderDetails(order: OrderRecord): AdminOrderDetails {
  const safe = toAuthenticatedCustomerOrder(order);
  return {
    ...safe,
    status: order.status,
    resolution: order.resolution_json || null,
    marketplace_context: order.marketplace_context || null,
    id: order.id,
    user_id: order.user_id || null,
    customer_name: order.customer_name || null,
    customer_email: order.customer_email,
    customer_phone: order.customer_phone,
    payment_provider: order.payment_provider,
    payment_reference: order.payment_reference,
    payment_status: order.payment_status,
    supplier_provider: order.supplier_provider || null,
    supplier_order_id: order.supplier_order_id || null,
    supplier_response: order.supplier_response || null,
    supplier_cost_minor: order.supplier_cost_minor != null ? order.supplier_cost_minor : null,
    supplier_cost_ghc: order.supplier_cost_minor != null ? Number((order.supplier_cost_minor / 100).toFixed(2)) : undefined,
    supplier_offer_ref: order.supplier_offer_ref || null,
    supplier_last_checked_at: order.supplier_last_checked_at || null,
    failure_reason: order.failure_reason || null,
    manual_review: Boolean(order.manual_review),
    admin_note: order.admin_note || null,
    updated_at: order.updated_at,
    archived_at: order.archived_at || null,
    submitted_at: order.submitted_at || null,
    payment_closed_at: order.payment_closed_at || null,
    referrer_user_id: order.referrer_user_id || null,
    referral_code: order.referral_code || null,
    product_id: order.product_id,
    pickup_location_id: order.pickup_location_id || null,
    variant_id: order.variant_id || null,
  };
}

export function toSafePublicOrder(order: OrderRecord): SafePublicOrderDetails {
  const serviceType = order.service_type || (order.product_id.startsWith('airtime-') ? 'airtime' : 'data');

  return {
    public_reference: order.public_reference,
    ...((order.payment_provider==='complimentary'||order.payment_provider==='admin_external'&&order.payment_status==='recorded')?{payment_basis:order.payment_provider==='complimentary'?'complimentary' as const:'operator_recorded' as const}:{}),
    ...(order.resolution_json?.outcome ? {customer_resolution: order.resolution_json.stage==='resolved'?(order.resolution_json.outcome==='manual_fulfillment'?'manual_fulfillment' as const:order.resolution_json.outcome==='external_compensation'?'external_compensation' as const:'refund_confirmed' as const):order.resolution_json.stage==='refund_pending'?'refund_pending' as const:'review' as const} : ['refund_pending','failed','refunded','cancelled','expired'].includes(order.status)&&order.payment_status==='success'?{customer_resolution:'review' as const}:{}),
    ...(order.commercial_context?.paidWaiting?{delayed_status:{status:paidDelayedStage(order),updatedAt:order.updated_at,reviewAt:order.delayed_review_at}}:{}),
    manual_review: Boolean(order.manual_review),
    recipient_phone: maskOrderRecipient(order.recipient_phone),
    network: order.network,
    service_type: serviceType,
    product_name_snapshot: publicOrderSummary(order.product_name_snapshot, order),
    bundle_size_snapshot: publicOrderSummary(order.bundle_size_snapshot, order),
    amount: order.amount,
    ...(order.commercial_context?{commercial_pricing:{regularMinor:order.commercial_context.regularMinor,discountMinor:order.commercial_context.discountMinor,paidMinor:order.commercial_context.paidMinor,...(Number.isSafeInteger(order.commercial_context.standardMinor)?{standardMinor:order.commercial_context.standardMinor}:{})}}:{}),
    currency: order.currency,
    status: isUnpaidFailedAttempt(order) && Date.now()-new Date(order.created_at).getTime()>=86_400_000 ? 'expired' : order.status,
    classification: isUnpaidFailedAttempt(order) ? 'unpaid_attempt' : 'order',
    created_at: order.created_at,
    paid_at: order.paid_at,
    delivered_at: order.delivered_at,
    amount_ghc: Number((order.amount / 100).toFixed(2)),
    face_value_ghc: order.face_value_minor != null ? Number((order.face_value_minor / 100).toFixed(2)) : undefined,
    service_fee_ghc: order.service_fee_minor != null ? Number((order.service_fee_minor / 100).toFixed(2)) : undefined,
    fulfilment_method: order.fulfilment_method || null,
    marketplace_status: order.marketplace_status || null,
  };
}

/** A reference holder gets only the last four digits, independently of UI masking. */
export function maskOrderRecipient(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  return digits.length >= 7 ? `******${digits.slice(-4)}` : '******';
}

// Catalogue summaries are useful publicly; legacy snapshots may embed contact details.
// Never pass private delivery/variant snapshots through this projection.
function publicOrderSummary(value: string, order: OrderRecord): string {
  let result = value;
  for (const privateValue of [order.customer_name, order.customer_email, order.delivery_city,
    order.delivery_area, order.delivery_landmark, order.delivery_note, order.pickup_location_snapshot]) {
    if (privateValue) result = result.split(privateValue).join('[private]');
  }
  return result.replace(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/g, '[private]')
    .replace(/\+?\d(?:[\s().-]*\d){6,}/g, '[private]');
}

/** Call only after verifying the account owns the row by user_id. No admin/economic fields. */
export function toAuthenticatedCustomerOrder(order: OrderRecord): AuthenticatedCustomerOrderDetails {
  return {
    ...toSafePublicOrder(order),
    recipient_phone: order.recipient_phone,
    product_name_snapshot: order.product_name_snapshot,
    bundle_size_snapshot: order.bundle_size_snapshot,
    product_slug: order.product_slug || null,
    variant_snapshot: order.variant_snapshot || null,
    pickup_location_snapshot: order.pickup_location_snapshot || null,
    delivery_city: order.delivery_city || null,
    delivery_area: order.delivery_area || null,
    delivery_landmark: order.delivery_landmark || null,
    delivery_note: order.delivery_note || null,
  };
}
