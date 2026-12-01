import { SupplierFundingStore, supplierFundingEnabled } from '../../db/supplierFundingStore.js';
import type {OrderRecord} from '../../types/orders.js';
import { parseGhs } from '../../../shared/money.js';
import { validateAndNormalizeGhanaPhone } from '../../utils/phone.js';

type ObjectRow = Record<string, unknown>;
const row = (value: unknown): ObjectRow => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as ObjectRow : {};
export type TelcoghFailure = 'not_configured' | 'low_float_paused' | 'insufficient_funds' | 'account_restricted' |
  'permission' | 'rate_limited' | 'unavailable' | 'unknown_response' | 'unqualified_product' | 'uncertain_submission';
export class TelcoghError extends Error {
  constructor(readonly reason: TelcoghFailure) { super(reason); }
}
function invalid(): never { throw new TelcoghError('unknown_response'); }
function minor(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return invalid();
  if (/^0(?:\.0{1,2})?$/.test(String(value))) return 0;
  try { return parseGhs(String(value)); } catch { return invalid(); }
}
const maxBytes = 128 * 1024;
async function readJson(response: Response): Promise<ObjectRow> {
  const reader = response.body?.getReader();
  if (!reader) return invalid();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); return invalid(); }
      chunks.push(value);
    }
    try { return row(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { return invalid(); }
  } finally { reader.releaseLock(); }
}

export type DataNetwork = 'mtn' | 'telecel';
export interface TelcoghProduct {
  productId: number; network: DataNetwork; size: string; name: string; validity: string; costMinor: number;
}
// A release-reviewed association includes the family, validity and cross-provider beneficiary selector.
// No product is operationally qualified merely by appearing in GET /products.
export interface TelcoghMapping extends Omit<TelcoghProduct, 'costMinor'> {
  hubProductId: string; sbhEligibilityOffer: string;
  auth: 'bearer' | 'x-api-key';
  statusParameter: 'order_reference' | 'reference';
  submissionSelector: 'product_id' | 'network_size';
  statuses: QualifiedStatuses;
}
export const qualifiedTelcoghMappings: readonly TelcoghMapping[] = Object.freeze([]);

export function matchTelcoghProduct(products: readonly TelcoghProduct[], mapping: TelcoghMapping) {
  const matches = products.filter(p => p.productId === mapping.productId);
  const p = matches[0];
  if (matches.length !== 1 || (mapping.submissionSelector === 'network_size' &&
      products.filter(other => other.network === mapping.network && other.size === mapping.size).length !== 1) || p.network !== mapping.network || p.size !== mapping.size ||
      p.name !== mapping.name || p.validity !== mapping.validity) throw new TelcoghError('unqualified_product');
  return p;
}
const referenceOk = (ref: unknown): ref is string => typeof ref === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(ref);
const publicLabel = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max &&
  /^[A-Za-z0-9 ()+.,_/-]+$/.test(v) && !/\d{7}/.test(v);
const networkOf = (v: unknown) => typeof v === 'string' ? v.toLowerCase() : '';
const sizeOf = (v: unknown) => typeof v === 'string' ? v.trim().replaceAll(' ', '').toUpperCase() : '';
const phoneOf = (v: unknown) => typeof v === 'string' ? validateAndNormalizeGhanaPhone(v).formattedLocal : null;

export interface TelcoghOrderEvidence { reference: string; recipient: string; size: string; network: DataNetwork; costMinor: number }
export interface QualifiedStatuses { processing: readonly string[]; delivered: readonly string[]; failed: readonly string[] }
const noTerminals: QualifiedStatuses = {processing:[],delivered:[],failed:[]};
export function telcoghStatus(status: unknown, contract = noTerminals, completedAt?:unknown) {
  if (status === 'PAID') return 'accepted' as const;
  if (typeof status !== 'string') return 'unknown' as const;
  const matches = (['processing','delivered','failed'] as const).filter(k => contract[k].includes(status));
  if (matches.length !== 1) return 'unknown' as const;
  if (matches[0] === 'delivered' && (typeof completedAt !== 'string' || !Number.isFinite(Date.parse(completedAt)) ||
      Date.parse(completedAt) > Date.now())) return 'unknown' as const;
  return matches[0];
}

export class TelcoghClient {
  constructor(private readonly key: string, private readonly request = fetch,
    private readonly auth: 'bearer' | 'x-api-key' = 'bearer') {}

  private async call(path: string, payload?: Record<string, unknown>) {
    if (!this.key || /\s/.test(this.key)) throw new TelcoghError('not_configured');
    try {
      const headers: Record<string,string> = { Accept: 'application/json' };
      if (this.auth === 'bearer') headers.Authorization = 'Bearer ' + this.key;
      else headers['X-API-Key'] = this.key;
      if (payload) headers['Content-Type'] = 'application/json';
      const response = await this.request('https://telcogh.com/api/v1/' + path, {
        method: payload ? 'POST' : 'GET', redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
        headers, ...(payload ? {body: JSON.stringify(payload)} : {}),
      });
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel();
        throw new TelcoghError(response.status === 429 ? 'rate_limited' : 'unavailable');
      }
      const body = await readJson(response);
      if (response.ok && body.status === 'success' && !body.code) return body;
      if (['LOW_FLOAT_PAUSED','API_KEY_REVOKED_LOW_BALANCE'].includes(String(body.code))) throw new TelcoghError('low_float_paused');
      if (body.code === 'ZERO_BALANCE_ORDER_STRIKE') throw new TelcoghError('account_restricted');
      if (body.code === 'INSUFFICIENT_FUNDS') throw new TelcoghError('insufficient_funds');
      if ([401,403].includes(response.status)) throw new TelcoghError('permission');
      return invalid();
    } catch (err) {
      // This provider documents no merchant idempotency key. Any failed POST remains uncertain.
      if (payload) throw new TelcoghError('uncertain_submission');
      throw err instanceof TelcoghError ? err : new TelcoghError('unavailable');
    }
  }

  async balance() {
    const body = await this.call('balance');
    const data = row(body.data);
    const samples: number[] = [];
    if ('balance' in body || 'currency' in body) {
      if (body.currency !== 'GHS') return invalid();
      samples.push(minor(body.balance));
    }
    if ('data' in body) {
      if (data.currency !== 'GHS') return invalid();
      samples.push(minor(data.wallet_balance));
    }
    if (!samples.length || samples.some(n => n !== samples[0])) return invalid();
    return {currency: 'GHS' as const, balancePesewas: samples[0]};
  }

  async products(): Promise<TelcoghProduct[]> {
    const body = await this.call('products');
    if (!Array.isArray(body.data) || body.data.length > 500 || body.count !== body.data.length) return invalid();
    const seen = new Set<number>();
    return body.data.flatMap(raw => {
      const p = row(raw);
      if (!Number.isSafeInteger(p.product_id) || Number(p.product_id) < 1 || seen.has(Number(p.product_id))) return invalid();
      seen.add(Number(p.product_id));
      const network = networkOf(p.network);
      if (network !== 'mtn' && network !== 'telecel') return [];
      const size = sizeOf(p.package_size);
      if (p.available === false || p.enabled === false) return [];
      if (!/^[1-9]\d{0,3}(?:\.\d{1,2})?(?:GB|MB)$/.test(size) || !publicLabel(p.name, 100) || !publicLabel(p.validity, 60) || typeof p.price !== 'string') return invalid();
      const costMinor = minor(p.price);
      if (!costMinor) return invalid();
      return [{productId: Number(p.product_id), network, size, name: p.name, validity: p.validity, costMinor}];
    });
  }

  async status(order: TelcoghOrderEvidence, parameter: 'order_reference' | 'reference' = 'order_reference', contract = noTerminals) {
    if (!referenceOk(order.reference) || !phoneOf(order.recipient)) return invalid();
    const data = row((await this.call('status?' + parameter + '=' + encodeURIComponent(order.reference))).data);
    if (data.order_reference !== order.reference || phoneOf(data.customer_phone) !== phoneOf(order.recipient) ||
        sizeOf(data.package_size) !== order.size) return invalid();
    return telcoghStatus(data.order_status,contract,data.completed_at);
  }

  async history(order: TelcoghOrderEvidence, contract = noTerminals) {
    if (!referenceOk(order.reference) || !phoneOf(order.recipient)) return invalid();
    const result = await this.call('orders?limit=20');
    if (!Array.isArray(result.data) || result.count !== result.data.length || result.data.length > 20) return invalid();
    const matches = result.data.map(row).filter(o => o.order_reference === order.reference);
    if (!matches.length) return 'unknown' as const;
    const o = matches[0];
    if (matches.length !== 1 || networkOf(o.network) !== order.network || sizeOf(o.package_size) !== order.size ||
        phoneOf(o.recipient) !== phoneOf(order.recipient) || minor(o.total_amount) !== order.costMinor) return invalid();
    return telcoghStatus(o.order_status,contract,o.completed_at);
  }

  /** Only for the funded fulfillment boundary. The latch must commit before the single external POST. */
  async submit(order: OrderRecord, products: readonly TelcoghProduct[], mapping:TelcoghMapping) {
    const product = matchTelcoghProduct(products,mapping);
    const phone = phoneOf(order.recipient_phone);
    if (mapping.auth !== this.auth || !process.env.PAYSTACK_SECRET_KEY?.trim().startsWith('sk_live_') ||
        mapping.hubProductId !== order.product_id || !supplierFundingEnabled() || order.supplier_provider !== 'telcogh' || order.service_type !== 'data' ||
        order.store_context || order.marketplace_context || order.payment_status !== 'success' || !order.paid_at ||
        !['wallet','paystack'].includes(order.payment_provider) || order.network !== product.network ||
        order.bundle_size_snapshot !== product.size || order.supplier_offer_ref !== String(product.productId) ||
        order.supplier_cost_minor !== product.costMinor) throw new TelcoghError('unqualified_product');
    if (!phone || !Number.isSafeInteger(product.productId) || product.productId <= 0 ||
        !['mtn','telecel'].includes(product.network)) throw new TelcoghError('unqualified_product');
    if (!await SupplierFundingStore.beginAttempt(order,product.costMinor,String(product.productId))) throw new TelcoghError('uncertain_submission');
    // Use exactly the account-qualified request form. Never retry with the other selector.
    const payload = mapping.submissionSelector === 'product_id' ? {product_id:product.productId,phone}
      : {network:product.network.toUpperCase(),recipient:phone,package_size:product.size};
    const receipt = await this.call('data',payload);
    let charged: number;
    try { charged = minor(receipt.amount); } catch { throw new TelcoghError('uncertain_submission'); }
    if (!referenceOk(receipt.order_reference) || networkOf(receipt.network) !== product.network ||
        sizeOf(receipt.package) !== product.size || phoneOf(receipt.recipient) !== phone ||
        charged !== product.costMinor) throw new TelcoghError('uncertain_submission');
    return {reference: receipt.order_reference, status: telcoghStatus(receipt.order_status)};
  }
}
