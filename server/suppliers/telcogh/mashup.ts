import {mappingFor,mashupRegistry,mashupPlans,readiness,type MashupMapping,type MashupPlan} from '../../data/mashup.js';
import {OrdersStore} from '../../db/ordersStore.js';
import {SupplierFundingStore} from '../../db/supplierFundingStore.js';
import type {OrderRecord} from '../../types/orders.js';
import {TelcoghClient,TelcoghError} from './client.js';
import {observeTelcoghWallet} from './readiness.js';

const client=(m:MashupMapping)=>new TelcoghClient(process.env.TELCOGH_API_KEY?.trim()||'',fetch,m.auth);
let retryAfter=0;
export async function mashupPreflight(p:MashupPlan,m:MashupMapping) {
  if(readiness(p)!=='qualified'||mappingFor(p)!==m||Date.now()<retryAfter)throw new TelcoghError('unqualified_product');
  const provider=client(m);
  try {
    const wallet=await observeTelcoghWallet(provider);
    if(wallet.balancePesewas<p.costMinor)throw new TelcoghError('insufficient_funds');
    const observedAt=Date.now();
    await provider.checkMashup(p,m);
    return observedAt;
  } catch(e) {
    if(e instanceof TelcoghError&&['permission','rate_limited','unavailable'].includes(e.reason))retryAfter=Date.now()+60000;
    throw e;
  }
}

export async function dispatchMashup(o:OrderRecord) {
  const p=mashupPlans.find(p=>p.id===o.product_id);
  const m=p&&mappingFor(p);
  try {
    if(p&&m&&readiness(p)==='qualified'){
      const provider=client(m);
      await observeTelcoghWallet(provider);
      const receipt=await provider.submitMashup(o,p,m);
      return await OrdersStore.saveSupplierSubmission(o.id,receipt.reference,p.costMinor,String(m.apiId),
        'submitted',{status:receipt.status},true);
    }
  } catch {
    // beginAttempt commits the review marker before the one permitted POST.
    // A missing receipt (even after a timeout) is never permission to repeat.
  }
  return await SupplierFundingStore.holdUnattempted(o)||await OrdersStore.findOrder(o.id);
}

export async function refreshMashup(o:OrderRecord,force:boolean) {
  if(!o.supplier_order_id||!['submitted','processing'].includes(o.status)||
     (!force&&Date.now()-Date.parse(o.supplier_last_checked_at||'1970-01-01')<30000))return o;
  const matches=mashupRegistry.approved().filter(m=>m.id===o.product_id&&m.apiId===o.commercial_context?.mashup?.apiId);
  if(matches.length!==1||o.supplier_provider!=='telcogh')throw new TelcoghError('unqualified_product');
  const status=await client(matches[0]).mashupStatus(o,matches[0]);
  if(status==='processing'||status==='delivered'||status==='failed')
    return await OrdersStore.updateOrderStatus(o.id,status==='failed'?'refund_pending':status,undefined,o.supplier_order_id,
      JSON.stringify({status}),{expectedSupplierId:o.supplier_order_id})||o;
  return await OrdersStore.recordSupplierCheck(o.id,o.supplier_order_id)||o;
}
