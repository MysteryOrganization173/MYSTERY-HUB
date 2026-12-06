import {useEffect,useState} from 'react';
import {formatGhs} from '../../../../shared/money';
import {delayedStageLabels,type DelayedStage} from '../../../../shared/paidDelayedOrders';
import {notificationHttp} from '../../../services/notificationHttp';
import {AdminButton,AdminPanel,adminField} from '../ui/AdminUi';

interface QueueItem {
  reference:string; product:string; recipient:string; amountMinor:number; payment:string; eligibility:string;
  status:DelayedStage; reviewAt:string|null; updatedAt:string; supplierReference:string|null; costMinor:number;
  supplier:string; offer:string; mode:'automatic'|'manual'; claimUntil:string|null;
}
interface Details extends QueueItem {
  history:{action:string;created_at:string;actor_id:string|null}[];
  funding:{attempted_at:string|null;deduction_confirmed_at:string|null;settled_observed_at:string|null}|null;
  externalReceipt:string|null;
  instructionsIssued:boolean;
  evidence?:{providerOrder?:{state:string;orderAmountMinor:number;observedAt:string};actualCostMinor?:number;unknown?:string};
}
interface Queue {
  installed:boolean;intake:boolean;orders:QueueItem[];
  counts:{status:string;reason:string|null;count:number;overdue:number}[];
  telcogh:{state:string;observedAt:string|null;reason?:string|null;balanceMinor?:string|null;
    availableMinor?:string|null;balanceAt?:string|null;manuallySuspended?:string[]};
}
const telcoghLabels:Record<string,string>={unknown:'Unverified',ready:'Balance verified',low_balance:'Below GH₵10 advisory threshold',
  provider_paused:'Provider paused API access',restricted:'Provider access restricted'};
const date=(value:string)=>new Date(value).toLocaleString('en-GH',{timeZone:'Africa/Accra'});
const actionLabels:Record<string,string>={
 record_collection:'Record verified collection',collection_review:'Flag collection discrepancy',recheck:'Recheck eligibility',
 claim:'Claim manual fulfillment',release:'Release unstarted claim',start:'Record start of portal attempt',
 record:'Record supplier reference',reconcile:'Check provider delivery',attest_delivery:'Record evidenced manual delivery',
 escalate:'Escalate for review',recover_reference:'Reconcile an original supplier reference',cancel_unoffered:'Cancel unoffered collection',refund_review:'Open refund review',record_external_refund:'Record verified external refund',
};
function suggestedActions(order:Details) {
  const unattempted=Boolean(order.funding&&!order.funding.attempted_at);
  const review=unattempted?['refund_review']:[];
  if(order.status==='awaiting_collection'||order.status==='collection_review')
    return ['record_collection','collection_review',...(!order.instructionsIssued&&unattempted?['cancel_unoffered']:[])];
  if(order.status==='waiting_eligibility'||order.status==='review')return ['recheck','escalate',...review];
  if(order.status==='ready_manual')return ['claim','recheck','escalate',...review];
  if(order.status==='manual_claimed')return ['start','release','escalate',...review];
  if(order.status==='supplier_uncertain')return order.mode==='manual'?['record','recover_reference','escalate']:['recover_reference','escalate'];
  if(order.status==='supplier_processing'||order.status==='operator_recorded_submission')return order.mode==='manual'?['reconcile','attest_delivery','escalate']:['reconcile','escalate'];
  if(order.status==='operator_attested_delivery')return ['reconcile'];
  if(order.status==='refund_pending'&&unattempted)return ['record_external_refund'];
  return [];
}

export function AdminPaidDelayedOrders({token,onChanged,openOrder}:{token:string;onChanged:()=>void;openOrder:(reference:string)=>void}) {
  const [expanded,setExpanded]=useState(false);
  const [queue,setQueue]=useState<Queue|null>(null);
  const [scope,setScope]=useState('active');
  const [page,setPage]=useState(0);
  const [search,setSearch]=useState('');
  const [query,setQuery]=useState('');
  const [revision,refresh]=useState(0);
  const [selected,select]=useState<string|null>(null);
  const [detail,setDetail]=useState<Details|null>(null);
  const [loadError,setLoadError]=useState('');
  const [actionError,setActionError]=useState('');
  const [action,setAction]=useState('');
  const [evidence,setEvidence]=useState('');
  const [cost,setCost]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [busy,setBusy]=useState(false);
  const [portalRef,setPortalRef]=useState<string|null>(null);
  useEffect(()=>{
    if(!expanded)return;
    const controller=new AbortController();
    setLoadError('');
    const params=new URLSearchParams({scope,offset:String(page*25),q:query});
    void notificationHttp(token,'admin/paid-delayed-orders?'+params,'GET',undefined,controller.signal)
      .then(result=>{if(!controller.signal.aborted)setQueue(result);})
      .catch(error=>{if(!controller.signal.aborted)setLoadError(error.message);});
    return()=>controller.abort();
  },[expanded,token,scope,page,query,revision]);
  useEffect(()=>{
    if(!selected||!expanded)return;
    const controller=new AbortController();
    void notificationHttp(token,'admin/paid-delayed-orders/'+encodeURIComponent(selected),'GET',undefined,controller.signal)
      .then(result=>{if(!controller.signal.aborted)setDetail(result);})
      .catch(error=>{if(!controller.signal.aborted)setActionError(error.message);});
    return()=>controller.abort();
  },[token,selected,revision,expanded]);
  function choose(reference:string) {
    setDetail(null);setAction('');setActionError('');setPortalRef(null);select(reference);
  }
  function begin(next:string) {
    setAction(next);setConfirmed(false);setEvidence('');setCost('');setActionError('');
    setPortalRef(null);
  }
  async function submit() {
    if(!detail||!action||busy||!confirmed)return;
    setBusy(true);setActionError('');
    const body:Record<string,unknown>={action,confirmed};
    if(action==='record_collection'){body.receipt=evidence;body.amountMinor=Number(cost);}
    else if(action==='recover_reference'){body.supplierReference=evidence;}
    else if(action==='record'){body.supplierReference=evidence;body.actualCostMinor=Number(cost);body.outcome='accepted';}
    else if(action==='record_external_refund'){body.evidence=evidence;body.amountMinor=Number(cost);}
    else if(['attest_delivery','escalate','collection_review','refund_review','cancel_unoffered'].includes(action))body.evidence=evidence;
    try {
      const updated=await notificationHttp(token,'admin/paid-delayed-orders/'+encodeURIComponent(detail.reference),'POST',body);
      setDetail(updated);setAction('');refresh(current=>current+1);onChanged();
      if(action==='start')setPortalRef(detail.reference);
      if(action==='record'&&updated.status==='supplier_uncertain')setActionError('Actual cost did not match the commitment. Evidence saved for review. Do not purchase again.');
    }catch(error){setActionError((error as Error).message);}
    finally{setBusy(false);}
  }
  const needsEvidence=['record_collection','collection_review','record','attest_delivery','escalate','cancel_unoffered','refund_review','record_external_refund','recover_reference'].includes(action);
  const needsAmount=['record_collection','record','record_external_refund'].includes(action);
  return <AdminPanel className="mb-4">
    <button type="button" onClick={()=>setExpanded(value=>!value)} aria-expanded={expanded} className="flex min-h-11 w-full items-center justify-between gap-3 text-left font-semibold text-white">
      Paid delayed orders <span className="text-sm text-emerald-300">{expanded?'Collapse':'Open queue'}</span>
    </button>
    {expanded&&<div className="mt-2 space-y-3 text-sm text-slate-200">
      {loadError&&<p role="alert" className="text-amber-200">{loadError}{queue?' Showing last loaded results.':''}</p>}
      {!queue&&!loadError&&<p role="status">Loading paid delayed orders…</p>}
      {queue&&!queue.installed&&<p>Paid delayed order storage is pending installation.</p>}
      {queue?.installed&&<>
       <p>{queue.intake?'New delayed orders can be admitted when checks pass.':'New orders are paused. Previously recorded orders remain available.'}</p>
       <details className="space-y-1 rounded-lg border border-slate-800 px-3 py-2">
        <summary className="cursor-pointer">TELCOGH wallet · {telcoghLabels[queue.telcogh.state]??'Unverified'}</summary>
        <p>Last observed balance {queue.telcogh.balanceMinor==null?'unavailable':formatGhs(Number(queue.telcogh.balanceMinor))}
          {queue.telcogh.balanceAt?' · '+date(queue.telcogh.balanceAt):''}</p>
        <p>Fresh uncommitted capacity {queue.telcogh.availableMinor==null?'unavailable':formatGhs(Number(queue.telcogh.availableMinor))}</p>
        {Boolean(queue.telcogh.manuallySuspended?.length)&&<p>Manually suspended for {queue.telcogh.manuallySuspended?.map(network=>network.toUpperCase()).join(', ')}.</p>}
       </details>
       <ul className="flex flex-wrap gap-2">
        <li className="rounded-lg bg-slate-800 px-2 py-1">Review due {queue.counts.reduce((sum,row)=>sum+row.overdue,0)}</li>
        {[
          ['Waiting eligibility',(row:Queue['counts'][number])=>row.reason==='delayed_waiting_eligibility'],
          ['Manual queue',(row:Queue['counts'][number])=>row.reason==='delayed_ready_manual'],
          ['Claimed',(row:Queue['counts'][number])=>row.reason==='delayed_manual_claimed'],
          ['Supplier processing',(row:Queue['counts'][number])=>['submitted','processing'].includes(row.status)&&row.reason!=='delayed_operator_delivered'],
          ['Uncertain',(row:Queue['counts'][number])=>row.reason==='supplier_submission_uncertain'],
          ['Refund review',(row:Queue['counts'][number])=>row.status==='refund_pending'],
        ].map(([label,match])=><li key={String(label)} className="rounded-lg bg-slate-800 px-2 py-1">{String(label)} {queue.counts.filter(match as (row:Queue['counts'][number])=>boolean).reduce((sum,row)=>sum+row.count,0)}</li>)}
       </ul>
       <form className="flex flex-wrap items-end gap-2" onSubmit={event=>{event.preventDefault();setPage(0);setQuery(search.trim());}}>
        <label>Queue view<select className={adminField} value={scope} onChange={event=>{setScope(event.target.value);setPage(0);}}>
          <option value="active">Active</option><option value="overdue">Review due</option><option value="all">All records</option>
        </select></label>
        <label>Reference or recipient<input maxLength={32} className={adminField} value={search} onChange={event=>setSearch(event.target.value)}/></label>
        <button className="mh-button-secondary" type="submit">Search</button>
        <button className="mh-button-secondary" type="button" onClick={()=>refresh(current=>current+1)}>Refresh</button>
       </form>
       {!queue.orders.length&&<p>No matching delayed orders.</p>}
       {!!queue.orders.length&&<ul className="divide-y divide-slate-800">{queue.orders.map(order=><li key={order.reference} className="py-2">
        <button type="button" onClick={()=>choose(order.reference)} className="w-full rounded-lg p-2 text-left hover:bg-slate-800">
         <span className="block font-semibold">{order.product} · {formatGhs(order.amountMinor)}</span>
         <span className="block break-words text-slate-300">{order.reference} · {delayedStageLabels[order.status]}</span>
        </button>
       </li>)}</ul>}
       {(page>0||queue.orders.length===25)&&<div className="flex flex-wrap items-center gap-2">
        <AdminButton disabled={page===0} onClick={()=>setPage(current=>current-1)}>Previous</AdminButton>
        <span>Page {page+1}</span>
        <AdminButton disabled={queue.orders.length<25} onClick={()=>setPage(current=>current+1)}>Next</AdminButton>
       </div>}
      </>}
      {selected&&<section aria-label="Paid order details" className="space-y-3 rounded-xl border border-slate-700 p-3">
       {detail?<><div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="break-all font-semibold text-white">{detail.reference}</h3>
        <button type="button" onClick={()=>{select(null);setDetail(null);}}>Close detail</button>
       </div>
       <p>{detail.product} · {detail.recipient} · {formatGhs(detail.amountMinor)}</p>
       <p>{delayedStageLabels[detail.status]} · {detail.payment==='recorded'?'External collection recorded by Admin':'Collection unconfirmed'}</p>
       <p className="break-words">TELCOGH offer {detail.offer} · {formatGhs(detail.costMinor)} · Eligibility {detail.eligibility}</p>
       {detail.reviewAt&&<p>Review due {date(detail.reviewAt)}</p>}
       {detail.claimUntil&&detail.status==='manual_claimed'&&<p>Claim expires {date(detail.claimUntil)}</p>}
       <details className="space-y-1"><summary className="min-h-9 cursor-pointer">Payment, funding and audit</summary>
        <p className="break-all">Collection reference {detail.externalReceipt??'pending'}</p>
        <p className="break-all">Supplier reference {detail.supplierReference??'pending'}</p>
        <p>Supplier attempt {detail.funding?.attempted_at?date(detail.funding.attempted_at):'not started'}</p>
        {detail.evidence?.providerOrder&&<p>Authenticated order-history amount {formatGhs(detail.evidence.providerOrder.orderAmountMinor)}.
          Observed {date(detail.evidence.providerOrder.observedAt)}.</p>}
        {detail.evidence?.unknown==='actual_cost_mismatch'&&<p>Recorded actual cost {formatGhs(detail.evidence.actualCostMinor??0)} differs from the commitment.</p>}
        <p>Funding {detail.funding?.settled_observed_at?'settled':detail.funding?'commitment retained':'not confirmed'}</p>
        {detail.history.map((event,index)=><p key={index}>{date(event.created_at)} · {actionLabels[event.action]??event.action.replaceAll('_',' ')}</p>)}
       </details>
       <div className="flex flex-wrap gap-2">
        {suggestedActions(detail).map(next=><AdminButton key={next} disabled={busy} onClick={()=>begin(next)}>{actionLabels[next]}</AdminButton>)}
        <AdminButton onClick={()=>openOrder(detail.reference)}>Open order history</AdminButton>
       </div>
       {portalRef===detail.reference&&detail.status==='supplier_uncertain'&&<div className="space-y-2 rounded-lg border border-amber-400/50 p-3">
        <p>The attempt was recorded. Complete this purchase once, then record the provider reference. If uncertain, reconcile the original attempt.</p>
        <a className="inline-flex min-h-11 items-center text-emerald-300 underline" href="https://telcogh.com/" target="_blank" rel="noopener noreferrer">Open TELCOGH portal</a>
       </div>}
       {action&&<form className="space-y-2" onSubmit={event=>{event.preventDefault();void submit();}}>
        <h4>{actionLabels[action]}</h4>
        {action==='start'&&<p>Starting records an irreversible attempt. Check the recipient and supplier offer before opening the portal.</p>}
        {needsEvidence&&<label>Evidence reference<input className={adminField} required minLength={3} maxLength={120} value={evidence} onChange={event=>setEvidence(event.target.value)}/></label>}
        {needsAmount&&<label>Exact amount in pesewas<input className={adminField} type="number" required min={1} step={1} value={cost} onChange={event=>setCost(event.target.value)}/></label>}
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" checked={confirmed} onChange={event=>setConfirmed(event.target.checked)}/>Confirm this action and its evidence.</label>
        <button type="submit" disabled={!confirmed||busy} className="mh-button">{busy?'Confirming…':'Confirm action'}</button>
       </form>}
       </>:!actionError&&<p role="status">Loading order details…</p>}
       {actionError&&<p role="alert" className="text-amber-200">{actionError}</p>}
      </section>}
    </div>}
  </AdminPanel>;
}
