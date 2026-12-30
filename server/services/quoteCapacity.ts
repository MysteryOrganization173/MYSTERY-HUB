import type { SupplierFundingOverview, SupplierId } from '../../shared/supplierRouting.js';

/** Indicative capacity for a single SKU if it used this wallet alone. No provider
 * calls, fund reservations, recipient checks or automatic routing decisions. */
export function quoteCapacity(funding: SupplierFundingOverview, quote: { provider: SupplierId, costMinor: number }) {
  const wallet = funding.wallets.find(w => w.provider === quote.provider);
  if (!wallet?.observationFresh || wallet.availableMinor == null ||
      !/^-?\d+$/.test(wallet.availableMinor) || !Number.isSafeInteger(quote.costMinor) || quote.costMinor <= 0)
    return null;
  const available = BigInt(wallet.availableMinor), cost = BigInt(quote.costMinor);
  const units = available < 0n ? 0n : available / cost;
  const shortfall = available < cost ? cost - available : 0n;
  if (shortfall > BigInt(Number.MAX_SAFE_INTEGER) || units > BigInt(Number.MAX_SAFE_INTEGER)) return null;
  return { units: Number(units), shortfallMinor: Number(shortfall), observedAt: wallet.observedAt };
}
