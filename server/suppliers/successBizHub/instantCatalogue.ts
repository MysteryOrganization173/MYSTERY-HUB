import type { SbhInstantBundlesResponse, SbhInstantBundlePackage } from './types.js';

export function instantNetwork(value: unknown): 'mtn'|'telecel'|'airteltigo'|null {
  const name=typeof value==='string'?value.trim().toLowerCase().replace(/[\s_-]+/g,''):'';
  if(['mtn','mtnghana'].includes(name))return 'mtn';
  if(['telecel','telecelghana','vodafone','vodafoneghana','t'].includes(name))return 'telecel';
  if(['airtel','tigo','airteltigo','airteltigoghana','at','atghana'].includes(name))return 'airteltigo';
  return null;
}

export function failedSupplierEnvelope(response: unknown): boolean {
  if (!response || typeof response !== 'object') return true;
  const {success,status} = response as {success?:unknown,status?:unknown};
  return (success !== undefined && success !== true) ||
    (typeof status==='string' && ['error','failed','failure','unavailable'].includes(status.trim().toLowerCase()));
}

export function instantRows(response: SbhInstantBundlesResponse) {
  if (failedSupplierEnvelope(response)) return null;
  const data = response.data;
  const list = Array.isArray(data) ? data : data?.packages ?? data?.products ?? data?.items;
  return Array.isArray(list) && list.length<=1000 ? list : null;
}

const decimal = (value:unknown) => {
  const n = typeof value==='string' && /^\d+(\.\d+)?$/.test(value.trim()) ? Number(value) : value;
  return typeof n==='number' && Number.isFinite(n) && n>0 ? n : null;
};

/** Display, quote, reorder and dispatch use the same package identities and Flexi terms. */
export function instantPackages(response: SbhInstantBundlesResponse): SbhInstantBundlePackage[] {
  const list=instantRows(response);
  if (!list) return [];
  const metadata=Array.isArray(response.data)?null:response.data;
  if (metadata?.available!==undefined && metadata.available!==true) return [];
  const unique = new Map<string, SbhInstantBundlePackage | null>();
  for (const pkg of list) {
    if (!pkg) continue;
    const raw:unknown=pkg.id;
    const id=typeof raw==='number' && Number.isSafeInteger(raw) && raw>=0 ? String(raw) : raw;
    if (typeof id!=='string' || !id.trim() || id.trim()!==id) continue;
    // Both forms can be accepted as a checkout key. Never pick between duplicates.
    const key=id.replace(/^instant-/,'');
    if (!key || unique.has(key)) {unique.set(key,null);continue;}
    unique.set(key,null);
    if (typeof pkg.name!=='string'||!pkg.name.trim()||!instantNetwork(pkg.network)||
        (pkg.enabled!==undefined && typeof pkg.enabled!=='boolean')||
        (pkg.available!==undefined && typeof pkg.available!=='boolean')||
        (pkg.mode!==undefined && !['flexi','fixed'].includes(pkg.mode))||
        (pkg.isFlexi!==undefined && (typeof pkg.isFlexi!=='boolean'||(pkg.mode!==undefined && pkg.isFlexi!==(pkg.mode==='flexi'))))) continue;
    const row={...pkg,id};
    if (row.isFlexi || row.mode==='flexi') {
      const ratio=decimal(row.payableRatio ?? metadata?.flexiPayRatio ?? 1);
      const min=decimal(row.minAmountMajor ?? 1),max=decimal(row.maxAmountMajor ?? 500);
      if (ratio===null || min===null || max===null || min>max) continue;
      Object.assign(row,{payableRatio:ratio,minAmountMajor:min,maxAmountMajor:max});
    }
    unique.set(key,row);
  }
  return [...unique.values()].filter((pkg): pkg is SbhInstantBundlePackage => !!pkg);
}
