import {useEffect,useState} from 'react';
import {notificationHttp} from '../../services/notificationHttp';
import {RECIPIENT_WATCH_CONSENT,type RecipientWatchView} from '../../../shared/recipientWatch';

export function RecipientWatchPanel({token,productId,recipient,purchase,listedProducts}:{token:string;productId?:string;recipient?:string;purchase?:(id:string)=>void;listedProducts?:readonly string[]}){
 const [state,setState]=useState<{available:boolean;watches:RecipientWatchView[]}|null>(null);
 const [revision,refresh]=useState(0);
 const [confirmed,setConfirmed]=useState(false);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  const controller=new AbortController();
  void notificationHttp(token,'recipient-watches','GET',undefined,controller.signal)
   .then(data=>{if(!controller.signal.aborted)setState(data);})
   .catch(()=>{if(!controller.signal.aborted)setError('Eligibility monitoring could not be checked. Try refreshing.');});
  return ()=>controller.abort();
 },[token,revision]);
 async function action(method:'POST'|'DELETE',id?:string){
  setBusy(true);setError('');
  try{
   await notificationHttp(token,'recipient-watches'+(id?'/'+encodeURIComponent(id):''),method,
     method==='POST'?{productId,recipient,consentVersion:RECIPIENT_WATCH_CONSENT}:undefined);
   setConfirmed(false);refresh(n=>n+1);
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 if(productId&&!state?.available)return error?<p className="text-sm text-slate-300" role="status">{error}</p>:null;
 if(!productId&&!state?.available&&!state?.watches.length&&!error)return null;
 const records=productId?state?.watches.filter(x=>x.productId===productId):state?.watches;
 return <section aria-label="Recipient eligibility monitoring" className="space-y-3 rounded-2xl border border-emerald-900/70 bg-slate-950/80 p-4 text-sm text-slate-200">
  <h3 className="font-semibold text-white">{productId?'Notify me when ready':'Bundle eligibility monitoring'}</h3>
  {productId&&<><p>Check this number for the selected bundle for up to 72 hours. This is free. You can see updates and cancel from Data while signed in.</p>
   <p>We check price, eligibility and availability again when you buy.</p>
   <label className="flex min-h-11 items-center gap-3"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/>I agree to eligibility checks and updates for this bundle.</label>
   <button type="button" className="mh-button-secondary" disabled={busy||!confirmed} onClick={()=>void action('POST')}>{busy?'Saving…':'Start free monitoring'}</button></>}
  {!!records?.length&&<ul className="divide-y divide-slate-800">{records.map(entry=><li key={entry.id} className="space-y-1 py-2">
   <p className="font-medium">{entry.productId.toUpperCase()} · Number ending {entry.ending}</p>
   <p>{entry.state==='eligible'?'Eligibility confirmed at the last check':entry.state==='active'?
     entry.outcome==='technical_failure'||entry.outcome==='supplier_unavailable'?'Supplier check temporarily unavailable':'Monitoring active':
     entry.state==='expired'?'Monitoring ended':'Cancelled'}</p>
   {entry.state==='active'&&entry.nextCheckAt&&<p className="text-slate-400">Next check {new Date(entry.nextCheckAt).toLocaleString('en-GH',{timeZone:'Africa/Accra'})}</p>}
   {entry.state==='eligible'&&<p className="text-slate-400">{entry.pushDelivery==='accepted'?'Update accepted by the push service':entry.pushDelivery==='queued'?'Push update queued':entry.notification==='failed'?'Notification unavailable. Review this update here.':entry.pushDelivery==='failed'?'Push update could not be delivered':'Review this update here'}</p>}
   <div className="flex flex-wrap gap-2">
    {entry.state==='eligible'&&purchase&&listedProducts?.includes(entry.productId)&&<button type="button" className="mh-button-secondary" onClick={()=>purchase(entry.productId)}>Review bundle</button>}
    {['active','eligible'].includes(entry.state)&&<button type="button" className="min-h-11 px-2 text-emerald-300" disabled={busy} onClick={()=>void action('DELETE',entry.id)}>Cancel monitoring</button>}
   </div>
  </li>)}</ul>}
  {error&&<p role="alert" className="text-amber-200">{error}</p>}
  {!productId&&<button type="button" className="min-h-11 text-emerald-300" onClick={()=>{setError('');refresh(n=>n+1);}}>Refresh monitoring status</button>}
 </section>;
}
