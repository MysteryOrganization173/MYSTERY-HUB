import {recordTelcoghCapacity} from '../../db/telcoghCapacityIncidents.js';
import {SupplierFundingStore,supplierFundingEnabled} from '../../db/supplierFundingStore.js';
import {TelcoghClient,TelcoghError} from './client.js';

type Readiness = {
  state:'unknown'|'ready'|'low_balance'|'provider_paused'|'restricted';
  observedAt:string|null;
  reason:string|null;
};
let state:Readiness={state:'unknown',observedAt:null,reason:null};
let observedAt=0;
let retryAt=0;
let reported:'paused'|'recovered'|null=null;
async function reportCapacity(paused:boolean,at:Date) {
  const next=paused?'paused':'recovered';
  if(!supplierFundingEnabled()||reported===next)return;
  try{await recordTelcoghCapacity(paused,at);reported=next;}
  catch{console.warn('[TELCOGH] Capacity incident recording deferred.');}
}
let pending:ReturnType<typeof TelcoghClient.prototype.balance>|null=null;
export const getTelcoghReadiness=():Readiness=>({
  ...state,state:Date.now()-observedAt>120_000&&['ready','low_balance'].includes(state.state)?'unknown':state.state,
});
export function observeTelcoghWallet(client:TelcoghClient) {
  if(pending)return pending;
  if(Date.now()<retryAt)throw new TelcoghError(state.state==='provider_paused'?'low_float_paused':'unavailable');
  const startedAt=new Date();
  pending=SupplierFundingStore.observe('telcogh',async()=>{
    try {
      const balance=await client.balance();
      observedAt=Date.now();
      retryAt=0;
      state={state:balance.balancePesewas<1000?'low_balance':'ready',observedAt:new Date(observedAt).toISOString(),reason:null};
      return balance;
    } catch(error) {
      observedAt=Date.now();
      retryAt=observedAt+60_000;
      const reason=error instanceof TelcoghError?error.reason:'unavailable';
      state={state:reason==='low_float_paused'?'provider_paused':
        ['account_restricted','permission'].includes(reason)?'restricted':'unknown',observedAt:new Date(observedAt).toISOString(),reason};
      throw error;
    }
  }).then(async balance=>{
    await reportCapacity(false,startedAt);
    return balance;
  }).catch(async error=>{
    // The funding observer deliberately normalizes errors. Preserve our separately
    // classified provider evidence without treating database errors as provider pauses.
    if(state.state==='provider_paused')await reportCapacity(true,startedAt);
    throw error;
  }).finally(()=>{pending=null;});
  return pending;
}
