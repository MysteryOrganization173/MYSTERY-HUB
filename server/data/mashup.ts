import type {MashupBenefits} from '../../shared/mashup.js';
import type {QualifiedStatuses} from '../suppliers/telcogh/client.js';

export interface MashupPlan extends MashupBenefits {
  id:string; portalId:number; costMinor:number; priceMinor:number; enabled:boolean;
}
// Portal evidence only. Never derive a selector from a portal number, sort position or data volume.
const schedule:readonly [string,number,number,number,number,number,number][] = [
  ['mashup-01',111,198,512,45,1200,1499],
  ['mashup-02',222,442,1015,90,2200,2499],
  ['mashup-03',333,514,2000,90,3200,3499],
  ['mashup-04',444,222,4000,90,4200,4599],
  ['mashup-05',555,718,3500,90,5150,5599],
  ['mashup-06',6,355,5500,90,5600,5999],
  ['mashup-07',7,460,6000,90,6100,6599],
  ['mashup-08',8,575,7000,90,7600,8099],
  ['mashup-09',9,975,6500,90,8100,8699],
  ['mashup-10',10,712,7900,90,8600,9199],
  ['mashup-11',11,1325,7900,90,10000,10699],
];
export const mashupPlans:readonly MashupPlan[] = schedule.map(([id,portalId,minutes,mb,sms,costMinor,priceMinor])=>({
  id,portalId,minutes,mb,sms,costMinor,priceMinor,enabled:true,
}));

export interface MashupMapping extends MashupBenefits {
  id:string; apiId:number; network:string; name:string; size:string; validity:string|null;
  auth:'bearer'|'x-api-key'; statusParameter:'reference'|'order_reference'; statuses:QualifiedStatuses;
  evidence:string; eligibility:'confirmed-mtn'; retired?:boolean;
}
// Phase 2 must review each complete tuple and its status semantics. Retain retired rows for reconciliation.
export const mashupRegistry = { approved: ():readonly MashupMapping[] => [] };
export function mappingFor(p:MashupPlan, mappings=mashupRegistry.approved()) {
  const active=mappings.filter(m=>!m.retired&&m.id===p.id);
  const m=active[0];
  if(!p.enabled||active.length!==1||!Number.isSafeInteger(m.apiId)||m.apiId<1||
    mappings.some(x=>x!==m&&x.apiId===m.apiId)||!m.network||!m.size||!m.name||!m.evidence.trim()||
    !m.statuses.delivered.length||m.eligibility!=='confirmed-mtn'||m.minutes!==p.minutes||m.mb!==p.mb||m.sms!==p.sms)return null;
  return m;
}

export const releaseMode=()=>process.env.MASHUP_RELEASE==='public'?'public':
  process.env.MASHUP_RELEASE==='off'?'off':'preview';
export const instantRetired=()=>releaseMode()==='public';
export function readiness(p:MashupPlan, mappings=mashupRegistry.approved()) {
  if (!p.enabled) return 'package-paused';
  if (!mappingFor(p,mappings)) return 'mapping-unverified';
  if (!process.env.TELCOGH_API_KEY?.trim()) return 'credentials-missing';
  if (process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED!=='true') return 'funding-disabled';
  if (process.env.MASHUP_TELCOGH_DISPATCH!=='true') return 'dispatch-disabled';
  if (releaseMode()!=='public'||process.env.MASHUP_PURCHASES!=='true') return 'preview-only';
  if (!process.env.PAYSTACK_SECRET_KEY?.trim().startsWith('sk_live_')) return 'gateway-unavailable';
  return 'qualified';
}

export function matchesMashupOrder(o:import('../types/orders.js').OrderRecord,p:MashupPlan,m:MashupMapping) {
  const s=o.commercial_context?.mashup;
  return !!s&&s.apiId===m.apiId&&s.minutes===p.minutes&&s.mb===p.mb&&s.sms===p.sms&&s.validity===m.validity&&
    o.product_id===p.id&&m.id===p.id&&o.network==='mtn'&&o.service_type==='data'&&o.currency==='GHS'&&
    !o.store_context&&!o.marketplace_context&&o.payment_provider==='paystack'&&o.supplier_provider==='telcogh'&&
    o.supplier_cost_minor===p.costMinor&&o.supplier_offer_ref===String(m.apiId)&&o.amount===p.priceMinor&&
    o.commercial_context?.paidMinor===o.amount&&o.service_fee_minor===0;
}
