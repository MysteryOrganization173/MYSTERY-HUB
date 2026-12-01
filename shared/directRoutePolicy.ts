import type {SupplierId} from './supplierRouting.js';

export type RoutedNetwork = 'mtn' | 'telecel';
export type CostBound = { bps: number; fixedMinor: number };
export interface DirectRoutePolicy {
  revision: string;
  networks: Record<RoutedNetwork, { preferred: SupplierId; paused: SupplierId[] }>;
  // Operator-confirmed upper bound for processing and other variable payment costs.
  costs: Record<'paystack' | 'wallet', CostBound | null>;
}
export const defaultDirectRoutePolicy = (): DirectRoutePolicy => ({
  revision: 'initial',
  networks: {mtn: {preferred:'success_biz_hub',paused:[]}, telecel: {preferred:'telcogh',paused:[]}},
  costs: {paystack:null, wallet:null},
});

export function isDirectRoutePolicy(v: unknown): v is DirectRoutePolicy {
  const p = v as DirectRoutePolicy | null;
  const supplier = (id: unknown) => id === 'success_biz_hub' || id === 'telcogh';
  return !!p && typeof p.revision === 'string' && p.revision.length > 0 && p.revision.length < 80 &&
    (['mtn','telecel'] as const).every(n => {
      const entry = p.networks?.[n];
      return entry && supplier(entry.preferred) && Array.isArray(entry.paused) &&
        entry.paused.length <= 2 && entry.paused.every(supplier) && new Set(entry.paused).size === entry.paused.length;
    }) && (['paystack','wallet'] as const).every(method => {
      const cost = p.costs?.[method];
      return cost === null || !!cost && Number.isSafeInteger(cost.bps) && cost.bps >= 0 && cost.bps <= 10000 &&
        Number.isSafeInteger(cost.fixedMinor) && cost.fixedMinor >= 0 && cost.fixedMinor <= 100_000_000;
    });
}

export interface DirectRouteSnapshot {
  revision: string; supplier: SupplierId; offer: string; packageId: string; costMinor: number; variableMinor: number;
  referralMinor: number; contributionMinor: number; observedAt: number;
}
