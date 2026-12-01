import type {SupplierId} from '../../shared/supplierRouting.js';

/** Only a server-side qualified readiness reader may issue these facts. This is never an HTTP request schema. */
export interface MtnRestorationEvidence {
  provider: SupplierId; observedAt: number; orderAdmissionConfirmed: boolean;
  deliveryResumptionConfirmed: boolean; verificationAvailable: boolean; financialRecoveryQualified: boolean;
  // All enabled canonical products must match family, validity, economics and current supplier cost.
  products: ReadonlyArray<{id:string;costMinor:number;commerciallySupported:boolean}>;
  policyRevision:string;
  // The reader and the commit must observe the same authoritative commercial configuration.
  commercialRevision:string;
}
export type RestorationReader = () => Promise<MtnRestorationEvidence | null>;
// Neither supplier has a qualified, non-chargeable network-resumption and financial-recovery contract yet.
export const qualifiedRestorationReader: RestorationReader | null = null;
export function coversMtnRestoration(e: MtnRestorationEvidence, ids:string[], available:bigint, now:number) {
  if (!Number.isFinite(e.observedAt) || e.observedAt > now || now-e.observedAt >= 30_000 ||
      e.orderAdmissionConfirmed !== true || e.deliveryResumptionConfirmed !== true || e.verificationAvailable !== true ||
      e.financialRecoveryQualified !== true || !ids.length || e.products.length !== ids.length) return false;
  return ids.every(id => {
    const matches = e.products.filter(p=>p.id===id);
    const p = matches[0];
    return matches.length === 1 && p.commerciallySupported === true && Number.isSafeInteger(p.costMinor) && p.costMinor > 0 && BigInt(p.costMinor)<=available;
  });
}
