import {AUTHORITATIVE_PRODUCTS, getAuthoritativeProduct, type AuthoritativeProduct} from './productCatalog.js';
import {qualifiedTelcoghMappings} from '../suppliers/telcogh/client.js';
import type {SupplierId} from '../../shared/supplierRouting.js';

export const proposedDirectExpansionPrices = Object.freeze([
  {id:'mtn-50gb',regularMinor:21999,decemberMinor:21599},
  {id:'mtn-100gb',regularMinor:43799,decemberMinor:42999},
  {id:'telecel-5gb',regularMinor:2299,decemberMinor:2199},
]);
export const expansionCandidates = [
  ...[7, 9, 12, 50, 100].map(gb => ({id:`mtn-${gb}gb`,network:'mtn' as const,dataAmount:`${gb}GB`})),
  {id:'telecel-5gb',network:'telecel' as const,dataAmount:'5GB'},
];
interface QualifiedExpansion {
  id:string;
  approvedRetailMinor:number;
  sbh?:{offerRef:string;packageId:string;validity:string};
}
// Code-reviewed approval. The amount is a retail decision. Costs always come from authenticated provider preflight.
export const approvedDirectExpansions:readonly QualifiedExpansion[] = Object.freeze([]);

export function buildDirectSupplierCatalog(approvals=approvedDirectExpansions,mappings=qualifiedTelcoghMappings) {
  return [
    ...Object.values(AUTHORITATIVE_PRODUCTS).map(product=>({product,requiresFunding:false,sbh:true,
      telcogh:mappings.some(m=>m.hubProductId===product.id && m.network===product.network &&
        m.size===product.dataAmount && m.validity===product.validity)})),
    ...expansionCandidates.flatMap(candidate=>{
      const approvalsForProduct=approvals.filter(a=>a.id===candidate.id);
      const approval=approvalsForProduct[0];
      if (approvalsForProduct.length!==1 || !Number.isSafeInteger(approval.approvedRetailMinor) ||
          approval.approvedRetailMinor<=0 || approval.approvedRetailMinor>100_000_000) return [];
      const matching=mappings.filter(m=>m.hubProductId===candidate.id && m.network===candidate.network && m.size===candidate.dataAmount);
      const route=matching.length===1 ? matching[0] : undefined;
      const term=route?.validity?.trim() || (route?.validity===null && route.supplierStatedValidityDays===90 ? '90 Days' : undefined);
      if (approval.sbh && (!approval.sbh.offerRef.trim() || !approval.sbh.packageId.trim() || !approval.sbh.validity.trim())) return [];
      const telcogh=!!term && (!approval.sbh || approval.sbh.validity===term);
      if (!approval.sbh && !telcogh) return [];
      const product:AuthoritativeProduct={...candidate,networkName:candidate.network==='mtn'?'MTN Ghana':'Telecel Ghana',
        priceGhc:approval.approvedRetailMinor/100,amountPesewas:approval.approvedRetailMinor,currency:'GHS',
        description:'Standard data bundle',validity:approval.sbh?.validity ?? term,isActive:true};
      return [{product,requiresFunding:true,sbh:approval.sbh || false,telcogh}];
    }),
  ];
}

export const directCatalogue = buildDirectSupplierCatalog();
export function getDirectCanonicalProduct(id:string) {
  return getAuthoritativeProduct(id) ?? directCatalogue.find(p=>p.requiresFunding && p.product.isActive && p.product.id===id)?.product ?? null;
}
