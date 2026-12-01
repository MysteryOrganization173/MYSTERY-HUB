import {moneyMinor, percentMinor} from '../../shared/money.js';
import type {SupplierId} from '../../shared/supplierRouting.js';
import type {DirectRoutePolicy, DirectRouteSnapshot, RoutedNetwork} from '../../shared/directRoutePolicy.js';

// Candidates originate from server preflight. They are short-lived and bound to one recipient and canonical product.
export interface VerifiedRouteOffer {
  provider: SupplierId; productId: string; network: RoutedNetwork; recipient: string; offerRef: string; packageId: string;
  costMinor: number; observedAt: number;
}
export interface RouteAssessment {
  candidate: VerifiedRouteOffer; availableMinor: bigint | null; referralMinor: number | null;
}
export function rankDirectOffers(input: {
  network: RoutedNetwork; productId: string; recipient: string; paidMinor: number; promoted: boolean;
  payment: 'paystack' | 'wallet'; reserveMinor: number | null; policy: DirectRoutePolicy; now: number;
}, candidates: readonly RouteAssessment[]) {
  const {policy,paidMinor,network} = input;
  const config = policy.networks[network];
  const bound = policy.costs[input.payment];
  const maximum = bound && input.reserveMinor !== null ? Math.max(moneyMinor(input.reserveMinor,true),
    percentMinor(paidMinor,bound.bps) + bound.fixedMinor) : null;
  const ranked: DirectRouteSnapshot[] = [];
  for (const {candidate:c, availableMinor, referralMinor} of candidates) {
    if (c.network !== network || c.productId !== input.productId || c.recipient !== input.recipient ||
        !c.offerRef || !c.packageId || !Number.isFinite(c.observedAt) || c.observedAt > input.now || input.now - c.observedAt >= 30_000 ||
        config.paused.includes(c.provider) || candidates.filter(x => x.candidate.provider === c.provider).length !== 1 ||
        !Number.isSafeInteger(c.costMinor) || c.costMinor <= 0 || availableMinor === null || availableMinor < BigInt(c.costMinor) ||
        maximum === null || referralMinor === null || !Number.isSafeInteger(referralMinor) || referralMinor < 0) continue;
    const contributionMinor = moneyMinor(paidMinor) - c.costMinor - maximum - referralMinor;
    if (contributionMinor < 0) continue;
    ranked.push({revision:policy.revision,supplier:c.provider,offer:c.offerRef,packageId:c.packageId,costMinor:c.costMinor,
      variableMinor:maximum,referralMinor,contributionMinor,observedAt:c.observedAt});
  }
  const preference = (a: DirectRouteSnapshot,b: DirectRouteSnapshot) => Number(b.supplier === config.preferred) - Number(a.supplier === config.preferred);
  return ranked.sort((a,b) => (network === 'mtn' && input.promoted ? b.contributionMinor-a.contributionMinor : 0) ||
    preference(a,b) || b.contributionMinor-a.contributionMinor || a.supplier.localeCompare(b.supplier));
}
