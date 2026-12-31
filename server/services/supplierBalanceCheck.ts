import {directCatalogue} from '../data/directSupplierCatalog.js';
import {normalizeSizeLabel,resolveSupplierPackage} from '../suppliers/successBizHub/catalogResolver.js';
import type {SbhOffer} from '../suppliers/successBizHub/types.js';
import {CommercialService} from './commercialService.js';
import {FulfilmentService} from './fulfilmentService.js';

function observedCost(id:string, offers:SbhOffer[]) {
  const entry = directCatalogue.find(row => row.product.id === id);
  if (!entry?.sbh) return null;
  const {network,dataAmount} = entry.product;
  const {resolved} = resolveSupplierPackage(offers, network, dataAmount);
  if (!resolved) return null;
  const {offer, package:plan, supplierCostMinor} = resolved;
  if (offer.available === false || plan.enabled === false || plan.available === false ||
      !Number.isSafeInteger(supplierCostMinor) || supplierCostMinor <= 0) return null;
  if (offer.packages.filter(p => normalizeSizeLabel(p.sizeLabel) === normalizeSizeLabel(dataAmount)).length !== 1) return null;
  if (entry.sbh !== true && ((resolved.offerSlug || resolved.offerId) !== entry.sbh.offerRef ||
      plan.id !== entry.sbh.packageId || (plan.validity ?? offer.validity) !== entry.sbh.validity)) return null;
  return supplierCostMinor;
}

/** On-demand SBH comparison only. Do not reserve funds, update the funding ledger
 * or treat a wallet snapshot as checkout eligibility. */
export async function supplierBalanceCheck() {
  const provider = FulfilmentService.getProvider();
  if (!provider.client.isConfigured()) throw Error('Supplier not configured');
  const {products} = await CommercialService.catalog();
  const observedAt = new Date().toISOString();
  if (!products.length) return {observedAt, balanceMinor:null, total:0, gaps:[], unknown:[]};
  const [balance, offers] = await Promise.all([provider.getBalance(true), provider.getRawCatalog(true)]);
  const balanceMinor = balance.balancePesewas;
  if (balance.currency !== 'GHS' || !Number.isSafeInteger(balanceMinor) || balanceMinor < 0 || !Array.isArray(offers)) {
    throw Error('Unverified supplier snapshot');
  }
  const gaps: {label:string; costMinor:number; gapMinor:number}[] = [];
  const unknown: string[] = [];
  for (const product of products) {
    const label = `${product.networkName} ${product.dataAmount}`;
    const costMinor = observedCost(product.id, offers);
    if (costMinor === null) unknown.push(label);
    else if (costMinor > balanceMinor) gaps.push({label, costMinor, gapMinor:costMinor - balanceMinor});
  }
  gaps.sort((a,b) => a.gapMinor - b.gapMinor);
  return {observedAt, balanceMinor, total:products.length, gaps, unknown};
}
