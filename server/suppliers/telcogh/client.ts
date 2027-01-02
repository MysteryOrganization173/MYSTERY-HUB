import {mashupPlans,type MashupPlan,type MashupMapping,mappingFor,readiness,matchesMashupOrder} from '../../data/mashup.js';
import { SupplierFundingStore, supplierFundingEnabled } from '../../db/supplierFundingStore.js';
import type {OrderRecord} from '../../types/orders.js';
import { parseGhs } from '../../../shared/money.js';
import { validateAndNormalizeGhanaPhone } from '../../utils/phone.js';

type ObjectRow = Record<string, unknown>;
const row = (value: unknown): ObjectRow => typeof value === 'object' && value !== null && !Array.isArray(value) ? value as ObjectRow : {};
export type TelcoghFailure = 'not_configured' | 'low_float_paused' | 'insufficient_funds' | 'account_restricted' |
  'permission' | 'rate_limited' | 'unavailable' | 'unknown_response' | 'unqualified_product' | 'uncertain_submission';
export class TelcoghError extends Error {
  constructor(readonly reason: TelcoghFailure,readonly schemaIssue?:string) { super(reason); }
}
function invalid(schemaIssue?:string): never { throw new TelcoghError('unknown_response',schemaIssue); }
function minor(value: unknown) {
  if (typeof value !== 'number' && typeof value !== 'string') return invalid();
  if (/^0(?:\.0{1,2})?$/.test(String(value))) return 0;
  try { return parseGhs(String(value)); } catch { return invalid(); }
}
const maxBytes = 128 * 1024;
async function readJson(response: Response): Promise<ObjectRow> {
  const reader = response.body?.getReader();
  if (!reader) return invalid('body_missing');
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { await reader.cancel(); return invalid('body_too_large'); }
      chunks.push(value);
    }
    try { return row(JSON.parse(Buffer.concat(chunks).toString('utf8'))); } catch { return invalid('body_not_json'); }
  } finally { reader.releaseLock(); }
}

export type DataNetwork = 'mtn' | 'telecel';
export interface TelcoghProduct {
  productId: number; network: DataNetwork; size: string; name: string; validity: string | null; costMinor: number; supplierSize?: string; networkSizeAmbiguous?: true;
}
export interface TelcoghCatalogueEntry {
  productId: number;
  network: DataNetwork | 'airteltigo';
  size: string;
  supplierSize: string;
  name: string;
  validity: string | null;
  costMinor: number;
  availability: 'available' | 'unavailable' | 'unspecified';
}

// A release-reviewed association includes the family, validity and cross-provider beneficiary selector.
// No product is operationally qualified merely by appearing in GET /products.
export interface TelcoghMapping extends Omit<TelcoghProduct, 'costMinor'> {
  hubProductId: string; sbhEligibilityOffer: string;
  supplierSize?: string;
  auth: 'bearer' | 'x-api-key';
  statusParameter: 'order_reference' | 'reference';
  submissionSelector: 'product_id' | 'network_size';
  statuses: QualifiedStatuses;
  supplierStatedValidityDays?: 90;
}
export const qualifiedTelcoghMappings: readonly TelcoghMapping[] = Object.freeze([]);
// Developer qualification is independent. Adding a reviewed retail offer must
// never route API orders, or vice versa. No recipient API is currently attested.
export type VerificationState = 'verified'|'unverified'|'pending'|'unavailable'|'suspended'|'ineligible'|'invalid'|'unknown';
export type DeveloperMapping = Omit<TelcoghMapping,'sbhEligibilityOffer'> & {
  version:string;
  allowDelayed:boolean;
  verify:(phone:string)=>Promise<VerificationState>;
  retired?:boolean;
};
export const developerMappings:readonly DeveloperMapping[]=Object.freeze([]);

export function matchTelcoghProduct(products: readonly TelcoghProduct[], mapping: TelcoghMapping|DeveloperMapping) {
  const matches = products.filter(p => p.productId === mapping.productId);
  const p = matches[0];
  if (matches.length !== 1 || !(mapping.validity?.trim() || mapping.validity === null && mapping.supplierStatedValidityDays === 90) || (mapping.submissionSelector === 'network_size' &&
      (p.networkSizeAmbiguous || products.filter(other => other.network === mapping.network && other.size === mapping.size).length !== 1)) || p.network !== mapping.network || p.size !== mapping.size ||
      p.name !== mapping.name || p.validity !== mapping.validity || (p.supplierSize??p.size)!==(mapping.supplierSize??mapping.size)) throw new TelcoghError('unqualified_product');
  return p;
}
const referenceOk = (ref: unknown): ref is string => typeof ref === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(ref);
const publicLabel = (v: unknown, max: number): v is string => typeof v === 'string' && v.length > 0 && v.length <= max &&
  /^[A-Za-z0-9 ()+.,_/-]+$/.test(v) && !/\d{7}/.test(v);
const networkOf = (v: unknown) => typeof v === 'string' ? v.toLowerCase() : '';
const sizeOf = (v: unknown) => typeof v === 'string' ? v.trim().replaceAll(' ', '').toUpperCase() : '';
const phoneOf = (v: unknown) => typeof v === 'string' ? validateAndNormalizeGhanaPhone(v).formattedLocal : null;

export interface TelcoghOrderEvidence { reference: string; recipient: string; size: string; network: DataNetwork; costMinor: number; notBefore?:string|Date }
export interface QualifiedStatuses { processing: readonly string[]; delivered: readonly string[]; failed: readonly string[] }
export const telcoghCompletedStatuses: QualifiedStatuses = {processing:[],delivered:['completed'],failed:[]};
const noTerminals: QualifiedStatuses = {processing:[],delivered:[],failed:[]};
export function telcoghStatus(status: unknown, contract = noTerminals, completedAt?:unknown) {
  if (typeof status !== 'string') return 'unknown' as const;
  const normalized = status.trim().toLowerCase();
  if (normalized === 'paid') return 'accepted' as const;
  const matches = (['processing','delivered','failed'] as const).filter(k => contract[k].some(value=>value.trim().toLowerCase()===normalized));
  if (matches.length !== 1) return 'unknown' as const;
  if (matches[0] === 'delivered' && (typeof completedAt !== 'string' || !Number.isFinite(Date.parse(completedAt)) ||
      Date.parse(completedAt) > Date.now())) return 'unknown' as const;
  return matches[0];
}

function happenedSince(value:unknown,notBefore:string|Date) {
  if(typeof value!=='string'||!/T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[-+]\d{2}:\d{2})$/.test(value))return false;
  const observed=Date.parse(value),start=new Date(notBefore).getTime();
  // Provider timestamps may be truncated to whole seconds.
  return Number.isFinite(observed)&&Number.isFinite(start)&&observed>=Math.floor(start/1000)*1000&&observed<=Date.now();
}

const rootFields=['status','code','data','count','balance','currency','available','enabled','services','products','message'];
const knownDataFields=['currency','wallet_balance','balance','available_balance','product_id','network','package_size','name','validity','price','available','enabled','services','products'];
export interface TelcoghReadObservation {
  endpoint:'balance'|'products';httpStatus:number;mediaType:'json'|'html'|'other'|'missing';
  authorization:'denied'|'doubtful'|'envelope_accepted';rootFields?:string[];dataFields?:string[];
  envelope?:'array'|'object'|'missing'|'scalar';rowCount?:number;declaredCount?:number;
  networkCounts?:Record<string,number>;availabilitySignals?:{enabled:number;disabled:number;omitted:number};
}
function catalogShape(data:unknown[]) {
  const networkCounts:Record<string,number>={mtn:0,telecel:0,airteltigo:0,other:0};
  const availabilitySignals={enabled:0,disabled:0,omitted:0};
  for(const item of data.slice(0,500)){
    const product=row(item),network=networkOf(product.network);
    networkCounts[['mtn','telecel','airteltigo'].includes(network)?network:'other']++;
    if(product.available===false||product.enabled===false)availabilitySignals.disabled++;
    else if(product.available===true||product.enabled===true)availabilitySignals.enabled++;
    else availabilitySignals.omitted++;
  }
  return {networkCounts,availabilitySignals};
}

export class TelcoghClient {
  static qualifications() { return qualifiedTelcoghMappings; }

  constructor(private readonly key: string, private readonly request = fetch,
    private readonly auth: 'bearer' | 'x-api-key' = 'bearer',
    private readonly observeRead?: (data:TelcoghReadObservation)=>void) {}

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
      const media=response.headers.get('content-type')?.split(';',1)[0].trim().toLowerCase();
      const observation:TelcoghReadObservation|null=!payload&&(path==='products'||path==='balance')&&this.observeRead?{
        endpoint:path,httpStatus:response.status,mediaType:!media?'missing':media==='application/json'||media.endsWith('+json')?'json':media==='text/html'?'html':'other',
        authorization:[401,403].includes(response.status)?'denied':'doubtful',
      }:null;
      const report=(body?:ObjectRow)=>{
        if(!observation||!this.observeRead)return;
        if(body){
          const data=body.data;
          observation.authorization=response.ok&&body.status==='success'&&!body.code?'envelope_accepted':observation.authorization;
          observation.rootFields=rootFields.filter(field=>Object.hasOwn(body,field));
          observation.envelope=Array.isArray(data)?'array':data==null?'missing':typeof data==='object'?'object':'scalar';
          const sample=Array.isArray(data)?data.slice(0,20).map(row):[row(data)];
          observation.dataFields=knownDataFields.filter(field=>sample.some(item=>Object.hasOwn(item,field)));
          if(Array.isArray(data))Object.assign(observation,{rowCount:data.length,...(path==='products'?catalogShape(data):{})});
          if(Number.isSafeInteger(body.count)&&Number(body.count)>=0)observation.declaredCount=Number(body.count);
        }
        this.observeRead(observation);
      };
      if (response.status === 429 || response.status >= 500) {
        await response.body?.cancel();
        report();
        throw new TelcoghError(response.status === 429 ? 'rate_limited' : 'unavailable');
      }
      const body = await readJson(response).catch(error=>{
        report();
        if([401,403].includes(response.status))throw new TelcoghError('permission');
        throw error;
      });
      report(body);
      if (response.ok && body.status === 'success' && !body.code) return body;
      if (['LOW_FLOAT_PAUSED','API_KEY_REVOKED_LOW_BALANCE'].includes(String(body.code))) throw new TelcoghError('low_float_paused');
      if (body.code === 'ZERO_BALANCE_ORDER_STRIKE') throw new TelcoghError('account_restricted');
      if (body.code === 'INSUFFICIENT_FUNDS') throw new TelcoghError('insufficient_funds');
      if ([401,403].includes(response.status)) throw new TelcoghError('permission');
      return invalid('unexpected_response_envelope');
    } catch (err) {
      // This provider documents no merchant idempotency key. Any failed POST remains uncertain.
      if (payload) throw new TelcoghError('uncertain_submission');
      throw err instanceof TelcoghError ? err : new TelcoghError('unavailable');
    }
  }

  /** A portal number and a data size are never sufficient evidence for a combined product. */
  async checkMashup(plan:MashupPlan, mapping:MashupMapping) {
    const result=await this.call('products');
    if(!Array.isArray(result.data)||result.data.length>500||result.count!==result.data.length||
       ('currency' in result&&result.currency!=='GHS'))return invalid();
    const hits=result.data.map(row).filter(p=>String(p.product_id)===String(mapping.apiId));
    const p=hits[0];
    if(hits.length!==1||p.product_id!==mapping.apiId||p.network!==mapping.network||p.name!==mapping.name||
       p.package_size!==mapping.size||p.validity!==(mapping.validity??'')||
       ('currency' in p&&p.currency!=='GHS')||('available' in p&&p.available!==true)||('enabled' in p&&p.enabled!==true)||
       minor(p.price)!==plan.costMinor||mapping.auth!==this.auth||mapping.id!==plan.id||
       ['minutes','sms','mb'].some(k=>k in p&&p[k]!==plan[k as 'minutes'|'sms'|'mb']))
      throw new TelcoghError('unqualified_product');
  }

  async submitMashup(order:OrderRecord, plan:MashupPlan, m:MashupMapping) {
    const phone=phoneOf(order.recipient_phone);
    if(!phone||!mashupPlans.includes(plan)||m.auth!==this.auth||mappingFor(plan)!==m||readiness(plan)!=='qualified'||
      !matchesMashupOrder(order,plan,m)||order.status!=='queued'||order.manual_review||!order.paid_at||
      order.payment_status!=='success'||order.supplier_order_id||order.submitted_at||!supplierFundingEnabled())
      throw new TelcoghError('unqualified_product');
    await this.checkMashup(plan,m);
    if(!await SupplierFundingStore.beginAttempt(order,plan.costMinor,String(m.apiId),undefined,true))
      throw new TelcoghError('uncertain_submission');
    const receipt=await this.call('data',{product_id:m.apiId,phone,quantity:1});
    if(!referenceOk(receipt.order_reference)||receipt.network!==m.network||receipt.package!==m.size||
       phoneOf(receipt.recipient)!==phone||minor(receipt.amount)!==plan.costMinor||
       ('currency' in receipt&&receipt.currency!=='GHS')||('product_id' in receipt&&receipt.product_id!==m.apiId))
      throw new TelcoghError('uncertain_submission');
    return {reference:receipt.order_reference,status:telcoghStatus(receipt.order_status)};
  }

  async mashupStatus(order:OrderRecord,m:MashupMapping) {
    const ref=order.supplier_order_id;
    if(!referenceOk(ref)||this.auth!==m.auth||order.supplier_offer_ref!==String(m.apiId))return invalid();
    const data=row((await this.call('status?'+m.statusParameter+'='+encodeURIComponent(ref))).data);
    if(data.order_reference!==ref||!phoneOf(data.customer_phone)||phoneOf(data.customer_phone)!==phoneOf(order.recipient_phone)||
       data.package_size!==m.size||data.package_name!==m.name||('network' in data&&data.network!==m.network)||
       ('product_id' in data&&data.product_id!==m.apiId)||('currency' in data&&data.currency!=='GHS')||
       ('total_amount' in data&&minor(data.total_amount)!==order.supplier_cost_minor))return invalid();
    const state=telcoghStatus(data.order_status,m.statuses,data.completed_at);
    if((state==='delivered'||state==='failed')&&(!happenedSince(data.completed_at,order.created_at)||
       !happenedSince(data.created_at,order.created_at)))return 'unknown';
    return state;
  }

  async balance() {
    const body = await this.call('balance');
    const data = row(body.data);
    const samples: number[] = [];
    if ('balance' in body || 'currency' in body) {
      if (body.currency !== 'GHS') return invalid('balance_currency_missing_or_unsupported');
      try { samples.push(minor(body.balance)); } catch { return invalid('root_balance_invalid'); }
    }
    if ('data' in body) {
      if (data.currency !== 'GHS') return invalid('balance_currency_missing_or_unsupported');
      try { samples.push(minor(data.wallet_balance)); } catch { return invalid('wallet_balance_invalid'); }
    }
    if (!samples.length || samples.some(n => n !== samples[0])) return invalid('balance_missing_or_inconsistent');
    return {currency: 'GHS' as const, balancePesewas: samples[0]};
  }

  /** Provider observations only. Keep the raw selector distinct from the canonical allowance. */
  async catalogue() {
    const body = await this.call('products');
    if (!Array.isArray(body.data)) return invalid('catalogue_data_not_array');
    if (body.data.length > 500 || body.count !== body.data.length) return invalid('catalogue_count_mismatch');
    if ('currency' in body && body.currency !== 'GHS') return invalid('catalogue_currency_unsupported');
    const seen = new Set<number>();
    const entries: TelcoghCatalogueEntry[] = [];
    const rejected: {productId: number | null; network: TelcoghCatalogueEntry['network'] | 'other'; issue: string}[] = [];
    let unsupported = 0;
    for (const raw of body.data) {
      const product = row(raw), id = Number(product.product_id), network = networkOf(product.network);
      const supported = network === 'mtn' || network === 'telecel' || network === 'airteltigo';
      if (!Number.isSafeInteger(product.product_id) || id < 1) {
        rejected.push({productId:null,network:supported?network:'other',issue:'catalogue_selector_invalid'});
        continue;
      }
      if (seen.has(id)) return invalid('catalogue_selector_missing_or_duplicate');
      seen.add(id);
      if (!supported) { unsupported++; continue; }
      try {
        const supplierSize = product.package_size;
        if (typeof supplierSize !== 'string' || supplierSize.length > 16) invalid('catalogue_size_missing_or_invalid');
        const observedAlias = network === 'telecel' && id === 8 && supplierSize === '5' && product.name === '5GB';
        const size = observedAlias ? '5GB' : sizeOf(supplierSize);
        if (!/^[1-9]\d{0,3}(?:\.\d{1,2})?(?:GB|MB)$/.test(size)) invalid('catalogue_size_missing_or_invalid');
        if (!publicLabel(product.name, 100) || !(product.validity === '' || publicLabel(product.validity, 60) && product.validity.trim()))
          invalid('catalogue_name_or_validity_invalid');
        const labelSize = sizeOf(product.name);
        if (/^[1-9]\d{0,3}(?:\.\d{1,2})?(?:GB|MB)$/.test(labelSize) && labelSize !== size)
          invalid('catalogue_name_size_conflict');
        if ('currency' in product && product.currency !== 'GHS') invalid('catalogue_currency_unsupported');
        if (['available','enabled'].some(key=>Object.hasOwn(product,key)&&typeof product[key]!=='boolean'))
          invalid('catalogue_availability_invalid');
        if (typeof product.price !== 'string') invalid('catalogue_price_not_string');
        let costMinor:number;
        try { costMinor=minor(product.price); } catch { invalid('catalogue_cost_invalid'); }
        if (!costMinor) invalid('catalogue_cost_invalid');
        const availability = product.available === false || product.enabled === false ? 'unavailable'
          : product.available === true || product.enabled === true ? 'available' : 'unspecified';
        entries.push({productId:id, network, size, supplierSize, name:product.name,
          validity:product.validity||null, costMinor, availability});
      } catch (error) {
        if (!(error instanceof TelcoghError)) throw error;
        rejected.push({productId:id,network,issue:error.schemaIssue??'catalogue_entry_invalid'});
      }
    }
    return {entries,rejected,unsupported};
  }

  async products(allowBlankValidityIds:readonly number[]=[],requireAvailability=false): Promise<TelcoghProduct[]> {
    const catalogue = await this.catalogue();
    // A bad row in an executable network may conflict with a route using network+size.
    const unresolved = catalogue.rejected.find(p=>p.network!=='airteltigo');
    if (unresolved) return invalid(unresolved.issue);
    const sizes = new Map<string,number>();
    for(const item of catalogue.entries){
      const key=item.network+':'+item.size;
      sizes.set(key,(sizes.get(key)??0)+1);
    }
    return catalogue.entries.flatMap(p=>p.network==='airteltigo'||p.availability==='unavailable'||requireAvailability&&p.availability!=='available'||!p.validity&&!allowBlankValidityIds.includes(p.productId)
      ? [] : [{productId:p.productId,network:p.network,size:p.size,name:p.name,validity:p.validity,costMinor:p.costMinor,
        ...(p.supplierSize!==p.size?{supplierSize:p.supplierSize}:{}),
        ...((sizes.get(p.network+':'+p.size)??0)>1?{networkSizeAmbiguous:true as const}:{})}]);
  }

  async status(order: TelcoghOrderEvidence, parameter: 'order_reference' | 'reference' = 'order_reference', contract = noTerminals, verifyTerminalInHistory = false, requireExact=false) {
    if (!referenceOk(order.reference) || !phoneOf(order.recipient)) return invalid();
    const data = row((await this.call('status?' + parameter + '=' + encodeURIComponent(order.reference))).data);
    if (data.order_reference !== order.reference || phoneOf(data.customer_phone) !== phoneOf(order.recipient) ||
        sizeOf(data.package_size) !== order.size) return invalid();
    const status=telcoghStatus(data.order_status,contract,data.completed_at);
    if (('network' in data && networkOf(data.network)!==order.network) ||
        ('total_amount' in data && minor(data.total_amount)!==order.costMinor)) return invalid();
    // A status response without the network cannot verify a terminal outcome.
    if(status==='delivered'||status==='failed'){
      if(order.notBefore&&!happenedSince(data.completed_at,order.notBefore))return 'unknown';
      if(!('network' in data)||requireExact&&(!('total_amount' in data)||order.notBefore&&!happenedSince(data.created_at,order.notBefore)))return verifyTerminalInHistory?this.history(order,contract):'unknown';
    }
    return status;
  }

  async history(order: TelcoghOrderEvidence, contract = noTerminals) {
    return (await this.historyReceipt(order,contract))?.state??'unknown';
  }

  async historyReceipt(order: TelcoghOrderEvidence, contract = noTerminals) {
    if (!referenceOk(order.reference) || !phoneOf(order.recipient)) return invalid();
    const result = await this.call('orders?limit=20');
    if (!Array.isArray(result.data) || result.count !== result.data.length || result.data.length > 20) return invalid();
    const matches = result.data.map(row).filter(o => o.order_reference === order.reference);
    if (!matches.length) return null;
    const o = matches[0];
    if (matches.length !== 1 || networkOf(o.network) !== order.network || sizeOf(o.package_size) !== order.size ||
        phoneOf(o.recipient) !== phoneOf(order.recipient) || minor(o.total_amount) !== order.costMinor) return invalid();
    let state=telcoghStatus(o.order_status,contract,o.completed_at);
    if(order.notBefore&&(!happenedSince(o.created_at,order.notBefore)||
        ['delivered','failed'].includes(state)&&!happenedSince(o.completed_at,order.notBefore)))state='unknown';
    return {reference:order.reference,state,orderAmountMinor:order.costMinor,observedAt:new Date().toISOString()};

  }

  /** Only for the funded fulfillment boundary. The latch must commit before the single external POST. */
  async submit(order: OrderRecord, products: readonly TelcoghProduct[], mapping:TelcoghMapping, beforeAttempt?: (client: import('pg').PoolClient) => Promise<void>) {
    const product = matchTelcoghProduct(products,mapping);
    const phone = phoneOf(order.recipient_phone);
    if (mapping.auth !== this.auth || order.payment_provider==='paystack' && !process.env.PAYSTACK_SECRET_KEY?.trim().startsWith('sk_live_') ||
        mapping.hubProductId !== order.product_id || !supplierFundingEnabled() || order.supplier_provider !== 'telcogh' || order.service_type !== 'data' ||
        order.store_context || order.marketplace_context || order.payment_provider==='admin_external'&&!beforeAttempt ||
        !(order.payment_provider==='admin_external' ? order.payment_status==='recorded' :
          ['wallet','paystack'].includes(order.payment_provider) && order.payment_status==='success' && order.paid_at) ||
        order.network !== product.network ||
        order.bundle_size_snapshot !== product.size || order.supplier_offer_ref !== String(product.productId) ||
        order.supplier_cost_minor !== product.costMinor) throw new TelcoghError('unqualified_product');
    if (!phone || !Number.isSafeInteger(product.productId) || product.productId <= 0 ||
        !['mtn','telecel'].includes(product.network)) throw new TelcoghError('unqualified_product');
    if (!await SupplierFundingStore.beginAttempt(order,product.costMinor,String(product.productId),undefined,true,beforeAttempt)) throw new TelcoghError('uncertain_submission');
    return this.submitQualified(product,mapping,phone);
  }

  async submitDeveloper(product:TelcoghProduct,mapping:DeveloperMapping,recipient:string){
    const phone=phoneOf(recipient);
    if(!phone || !developerMappings.includes(mapping) || mapping.retired || mapping.auth!==this.auth ||
      process.env.DEVELOPER_DISPATCH_PAUSED==='true' || !supplierFundingEnabled() ||
      process.env.DEVELOPER_RESALE_APPROVED!=='true' || process.env.DEVELOPER_LIVE_ORDERS!=='true')
      throw new TelcoghError('unqualified_product');
    return this.submitQualified(matchTelcoghProduct([product],mapping),mapping,phone);
  }

  private async submitQualified(product:TelcoghProduct,mapping:TelcoghMapping|DeveloperMapping,phone:string){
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
