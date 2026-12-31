import { directCatalogue, expansionCandidates } from '../data/directSupplierCatalog.js';
import { supplierFundingEnabled } from '../db/supplierFundingStore.js';
import { TelcoghClient, TelcoghError } from '../suppliers/telcogh/client.js';
import { SuccessBizHubClient } from '../suppliers/successBizHub/client.js';
import { CommercialService } from './commercialService.js';
import { readSbhDataCatalogue } from './sbhDataCatalogue.js';

// The Dec 4 observation identifies rows to compare. These are never purchase selectors.
const observed: Record<string, [number, string]> = {
  'mtn-50gb': [48, '50GB'], 'mtn-100gb': [49, '100GB'], 'telecel-5gb': [8, '5'],
};

export async function checkBundleCoverage(
  sbh = new SuccessBizHubClient(),
  telco = new TelcoghClient(process.env.TELCOGH_API_KEY || ''),
) {
  const [catalog, primary, secondary] = await Promise.all([
    CommercialService.catalog(),
    sbh.isConfigured() ? readSbhDataCatalogue(sbh).catch(()=>null) : null,
    telco.catalogue().catch((e:unknown)=>e instanceof TelcoghError ? e.reason : 'unavailable' as const),
  ]);
  const listed = new Set(catalog.products.map(p=>p.id));
  const fundingEnabled = supplierFundingEnabled();
  const telcoStatus = typeof secondary==='string' ? secondary : secondary.rejected.length ? 'partial' : 'checked';
  const sbhStatus = !sbh.isConfigured() ? 'not_configured' : !primary ? 'unavailable' :
    !primary.granted ? 'permission' : !primary.networks.length ? 'unavailable' : 'checked';
  const candidates = [...expansionCandidates] as {id:string;network:string;dataAmount:string}[];
  function discover(network:string, size:string) {
    if (directCatalogue.some(e=>e.product.network===network && e.product.dataAmount===size) ||
        candidates.some(e=>e.network===network && e.dataAmount===size)) return;
    candidates.push({network,dataAmount:size,id:(network==='airteltigo'?'at':network)+'-'+size.toLowerCase()});
  }
  if (typeof secondary!=='string') for (const e of secondary.entries) discover(e.network,e.size);
  for (const n of primary?.networks ?? []) for (const p of n.packages) {
    if (p.resolution!=='missing_or_ambiguous') discover(n.network,p.size);
  }
  const rows = candidates.map(({id,network,dataAmount})=>{
    const entry = directCatalogue.find(e=>e.product.id===id);
    const sbhRow = primary?.networks.find(n=>n.network===network)?.packages.find(p=>p.size===dataAmount);
    const matches = typeof secondary==='string' ? [] : secondary.entries.filter(e=>e.network===network && e.size===dataAmount);
    const t = matches.length===1 ? matches[0] : null;
    const prior = observed[id];
    return {
      id, listed:listed.has(id), qualified:!!entry,
      sbh: sbhStatus!=='checked' ? 'unchecked' : sbhRow?.resolution ?? 'not_listed',
      sbhCostMinor: sbhRow?.supplierMinor ?? null,
      sbhValidity:sbhRow?.packageValidity ?? sbhRow?.offerValidity ?? null,
      sbhIssues: sbhRow?.reviewReasons?.filter(Boolean) ?? [],
      telco: t ? prior && (prior[0]!==t.productId || prior[1]!==t.supplierSize || t.name!==dataAmount)
        ? 'selector_changed' : 'observed' : matches.length>1 ? 'ambiguous' : telcoStatus==='checked' ? 'not_listed' : 'unchecked',
      telcoId:t?.productId ?? null, telcoCostMinor:t?.costMinor ?? null,
      validity:t?.validity ?? null, stock:t?.availability ?? 'unspecified',
    };
  });
  const networks = ['mtn','airteltigo','telecel'].map(network=>{
    const plans = directCatalogue.filter(e=>e.product.network===network && e.product.isActive);
    return {network, configured:plans.length, listed:plans.filter(e=>listed.has(e.product.id)).length};
  });
  return {checkedAt:new Date().toISOString(),fundingEnabled,sbhStatus,telcoStatus,networks,rows};
}
