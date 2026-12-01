import {TelcoghClient, TelcoghError, matchTelcoghProduct, qualifiedTelcoghMappings} from './client.js';
import {SupplierFundingStore, supplierFundingEnabled} from '../../db/supplierFundingStore.js';
import type {SuccessBizHubProvider} from '../successBizHub/provider.js';
import {recipientVerification} from '../recipientVerification.js';
import type {VerifiedRouteOffer} from '../directRouteSelection.js';
import {OrdersStore} from '../../db/ordersStore.js';
import type {OrderRecord} from '../../types/orders.js';

const client = (auth: 'bearer' | 'x-api-key') => new TelcoghClient(process.env.TELCOGH_API_KEY || '',fetch,auth);
let nextDiscovery = 0;
// There is no live mapping. Credentials or a saved Admin preference cannot activate a supplier.
function mapping(id: string, network: string, size: string) {
  const rows = qualifiedTelcoghMappings.filter(m => m.hubProductId === id && m.network === network && m.size === size);
  return rows.length === 1 ? rows[0] : undefined;
}
export async function telcoghOffer(id: string, network: string, size: string, recipient: string, sbh: SuccessBizHubProvider) {
  const m = mapping(id,network,size);
  if (!supplierFundingEnabled() || !m || Date.now() < nextDiscovery || !process.env.TELCOGH_API_KEY) return null;
  const provider = client(m.auth), observedAt = Date.now();
  try {
    const products = await provider.products();
    const product = matchTelcoghProduct(products,m);
    const balance = await SupplierFundingStore.observe('telcogh',() => provider.balance().catch(error => {
      if (error instanceof TelcoghError && error.reason === 'low_float_paused') nextDiscovery = Date.now()+60_000;
      throw error;
    }));
    if (balance.balancePesewas < product.costMinor + 1000) return null;
    const eligibility = await sbh.checkBeneficiaryEligibility(recipient,{offerSlug:m.sbhEligibilityOffer});
    if (recipientVerification({provider:'success_biz_hub',recipient,network,offer:m.sbhEligibilityOffer},eligibility).outcome !== 'eligible') return null;
    const candidate: VerifiedRouteOffer = {provider:'telcogh',network:m.network,productId:id,recipient,offerRef:String(product.productId),
      packageId:String(product.productId),costMinor:product.costMinor,observedAt};
    return {candidate,product,products,mapping:m};
  } catch (error) {
    if (error instanceof TelcoghError && error.reason === 'unqualified_product') return null;
    nextDiscovery = Date.now()+60_000;
    return null;
  }
}

export async function dispatchTelcogh(order: OrderRecord, sbh: SuccessBizHubProvider) {
  const matched = await telcoghOffer(order.product_id,order.network,order.bundle_size_snapshot,order.recipient_phone,sbh);
  if (!matched || matched.candidate.offerRef !== order.supplier_offer_ref || matched.product.costMinor !== order.supplier_cost_minor)
    return await SupplierFundingStore.holdUnattempted(order) || await OrdersStore.findOrder(order.id);
  try {
    const receipt = await client(matched.mapping.auth).submit(order,matched.products,matched.mapping);
    return await OrdersStore.saveSupplierSubmission(order.id,receipt.reference,matched.product.costMinor,matched.candidate.offerRef,
      'submitted',{status:receipt.status},true);
  } catch {
    // The durable marker precedes POST and survives either an invalid response or a local persistence failure.
    return await SupplierFundingStore.holdUnattempted(order) || await OrdersStore.findOrder(order.id);
  }
}
export async function refreshTelcogh(order: OrderRecord, force: boolean) {
  if (!order.supplier_order_id || !['processing','submitted'].includes(order.status) ||
      !mapping(order.product_id,order.network,order.bundle_size_snapshot) || !order.supplier_cost_minor ||
      (!force && Date.now()-Date.parse(order.supplier_last_checked_at || '1970-01-01') < 30_000)) return order;
  const m = mapping(order.product_id,order.network,order.bundle_size_snapshot)!;
  const evidence = {reference:order.supplier_order_id,recipient:order.recipient_phone,size:m.size,network:m.network,costMinor:order.supplier_cost_minor};
  const provider = client(m.auth);
  let status = await provider.status(evidence,m.statusParameter,m.statuses);
  if (status === 'unknown' && force) status = await provider.history(evidence,m.statuses);
  if (status === 'processing' || status === 'delivered' || status === 'failed') {
    // Use the existing monotonic order transition and original supplier reference check. No provider refund is inferred.
    const next = status === 'failed' ? 'refund_pending' : status;
    return await OrdersStore.updateOrderStatus(order.id,next,undefined,order.supplier_order_id,JSON.stringify({status}),
      {expectedSupplierId:order.supplier_order_id}) || order;
  }
  // An unrecognized later observation cannot overwrite an established delivery.
  return await OrdersStore.recordSupplierCheck(order.id,order.supplier_order_id, status === 'accepted' ? JSON.stringify({status}) : undefined) || order;
}
