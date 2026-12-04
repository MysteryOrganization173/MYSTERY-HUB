import {useEffect,useState} from 'react';
import {notificationHttp} from '../../../services/notificationHttp';
import {WATCH_STATES,type RecipientWatchView} from '../../../../shared/recipientWatch';
import {AdminButton,AdminNotice} from '../ui/AdminUi';

type Overview = {installed:boolean;watches:RecipientWatchView[];counts:{state:string;count:number}[];worker:{last_completed_at:string|null;last_success_at:string|null}|null};
export function AdminRecipientWatch({token}:{token:string}){
 const [open,setOpen]=useState(false);
 const [state,setState]=useState('active');
 const [page,setPage]=useState(0);
 const [revision,refresh]=useState(0);
 const [data,setData]=useState<Overview|null>(null);
 const [cancelling,setCancelling]=useState<string|null>(null);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  void notificationHttp(token,`admin/recipient-watches?state=${state}&offset=${page*25}`,'GET',undefined,controller.signal)
   .then(value=>{if(!controller.signal.aborted)setData(value);})
   .catch(e=>{if(!controller.signal.aborted)setError(e.message);});
  return ()=>controller.abort();
 },[open,token,state,page,revision]);
 async function cancel(id:string){
  if(busy)return;setBusy(true);setError('');
  try{await notificationHttp(token,'admin/recipient-watches/'+encodeURIComponent(id),'DELETE');setCancelling(null);refresh(n=>n+1);}
  catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 return <details className="rounded-2xl border border-slate-800 p-4" onToggle={e=>setOpen(e.currentTarget.open)}>
  <summary className="min-h-11 content-center font-semibold">Free eligibility monitoring</summary>
  {error&&<AdminNotice title="Monitoring could not be checked">{error}</AdminNotice>}
  {open&&!data&&!error&&<p role="status">Loading monitoring records…</p>}
  {data&&!data.installed&&<p className="text-sm text-slate-400">Monitoring storage is pending installation.</p>}
  {data?.installed&&<div className="space-y-3 text-sm">
   <p className="text-slate-300">{data.counts.find(x=>x.state==='active')?.count??0} active watches. Monitoring creates no payment or supplier reservation.</p>
   <p className="text-slate-400">Last completed check {data.worker?.last_completed_at?new Date(data.worker.last_completed_at).toLocaleString('en-GH'):'pending'}</p>
   <label className="flex items-center gap-2">Status<select className="min-h-11 rounded-lg bg-slate-900 px-2" value={state} onChange={e=>{setData(null);setError('');setState(e.target.value);setPage(0);}}>
    <option value="all">All</option>{WATCH_STATES.map(s=><option key={s} value={s}>{s.charAt(0).toUpperCase()+s.slice(1)}</option>)}
   </select></label>
   {!data.watches.length&&<p>No matching watches.</p>}
   <ul className="divide-y divide-slate-800">{data.watches.map(w=><li key={w.id} className="space-y-1 py-2">
    <p>{w.productId.toUpperCase()} · Ending {w.ending} · {w.state}</p>
    <p className="text-slate-400">{w.attempts} check attempts · {w.outcome?.replaceAll('_',' ')??'Awaiting first check'} · Notification {w.pushDelivery??w.notification}</p>
    {w.nextCheckAt&&<p className="text-slate-400">Next check {new Date(w.nextCheckAt).toLocaleString('en-GH')}</p>}
    {w.state==='active'&&(cancelling===w.id?<><AdminButton disabled={busy} onClick={()=>void cancel(w.id)}>Confirm cancellation</AdminButton><AdminButton onClick={()=>setCancelling(null)}>Keep monitoring</AdminButton></>:<AdminButton onClick={()=>setCancelling(w.id)}>Cancel watch</AdminButton>)}
   </li>)}</ul>
   {(page>0||data.watches.length===25)&&<div className="flex gap-2">
    <AdminButton disabled={page===0} onClick={()=>{setData(null);setPage(page-1);}}>Previous</AdminButton>
    <AdminButton disabled={data.watches.length<25} onClick={()=>{setData(null);setPage(page+1);}}>Next</AdminButton>
   </div>}
  </div>}
 </details>;
}
