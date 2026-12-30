import type { SbhInstantBundlesResponse, SbhInstantBundlePackage } from './types.js';

/** Use exactly the same supplier catalogue for display, quote, reorder and dispatch.
 * Never interpret an error body, even one containing cached products, as a live offer.
 */
export function instantPackages(response: SbhInstantBundlesResponse): SbhInstantBundlePackage[] {
  if (!response || response.success === false) return [];
  const data = response.data;
  const list = Array.isArray(data) ? data : data?.packages ?? data?.products ?? data?.items;
  if (!Array.isArray(list)) return [];
  const unique = new Map<string, SbhInstantBundlePackage | null>();
  for (const pkg of list) {
    if (!pkg || typeof pkg.id !== 'string' || !pkg.id.trim()) continue;
    // Ambiguous identifiers are unsafe to quote, even when one row is disabled.
    const id = pkg.id.replace(/^instant-/, '');
    unique.set(id, unique.has(id) ? null : pkg);
  }
  return [...unique.values()].filter((pkg): pkg is SbhInstantBundlePackage =>
    !!pkg && typeof pkg.network === 'string' && typeof pkg.name === 'string');
}
