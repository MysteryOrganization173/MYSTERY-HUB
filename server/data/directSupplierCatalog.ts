import {AUTHORITATIVE_PRODUCTS, getAuthoritativeProduct, type AuthoritativeProduct} from './productCatalog.js';
import {qualifiedTelcoghMappings} from '../suppliers/telcogh/client.js';
import type {SupplierId} from '../../shared/supplierRouting.js';

const candidates = [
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
    ...candidates.flatMap(candidate=>{
      const approvalsForProduct=approvals.filter(a=>a.id===candidate.id);
      const approval=approvalsForProduct[0];
      if (approvalsForProduct.length!==1 || !Number.isSafeInteger(approval.approvedRetailMinor) ||
          approval.approvedRetailMinor<=0 || approval.approvedRetailMinor>100_000_000) return [];
      const matching=mappings.filter(m=>m.hubProductId===candidate.id && m.network===candidate.network && m.size===candidate.dataAmount);
      const telcogh=matching.length===1 && (!approval.sbh || approval.sbh.validity===matching[0].validity);
      if (!approval.sbh && !telcogh) return [];
      const product:AuthoritativeProduct={...candidate,networkName:candidate.network==='mtn'?'MTN Ghana':'Telecel Ghana',
        priceGhc:approval.approvedRetailMinor/100,amountPesewas:approval.approvedRetailMinor,currency:'GHS',
        description:'Standard data bundle',isActive:true};
      return [{product,requiresFunding:true,sbh:approval.sbh || false,telcogh}];
    }),
  ];
}

export const directCatalogue = buildDirectSupplierCatalog();
export function getDirectCanonicalProduct(id:string) {
  return getAuthoritativeProduct(id) ?? directCatalogue.find(p=>p.requiresFunding && p.product.isActive && p.product.id===id)?.product ?? null;
}

// Existing Paystack attempts remain verifiable when a previously sold expansion is withdrawn.
export function isDirectExpansionIdentity(id:string,network:string,size:string) {
  return candidates.some(candidate=>candidate.id===id && candidate.network===network && candidate.dataAmount===size);
}
