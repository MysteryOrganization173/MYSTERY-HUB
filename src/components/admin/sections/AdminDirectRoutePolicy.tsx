import React,{useState} from 'react';
import type {DirectRoutePolicy} from '../../../../shared/directRoutePolicy';
import {isDirectRoutePolicy} from '../../../../shared/directRoutePolicy';
import type {SupplierId} from '../../../../shared/supplierRouting';
import {DIRECT_RETAIL_MINOR} from '../../../../shared/directPricing';
import {formatGhs} from '../../../../shared/money';
import {commercialRequest} from '../../../services/commercialApi';

const names = {success_biz_hub:'Success Biz Hub',telcogh:'TELCOGH'};
export function AdminDirectRoutePolicy({token,confirmed,refresh}:{token:string;confirmed:DirectRoutePolicy;refresh:()=>void}) {
  const [product,setProduct]=useState('mtn-1gb'), [inspection,setInspection]=useState<{productId:string;scenarios:{paidMinor:number;netMinor:number|null;reason:string}[]} | null>(null);
  const [checking,setChecking]=useState(false),[inspectionError,setInspectionError]=useState('');
  const inspect=async()=>{
    setChecking(true);setInspection(null);setInspectionError('');
    try { const value=await commercialRequest('admin/commercial/supplier-routing/economics/'+product,token);
      if(value.productId!==product || !Array.isArray(value.scenarios))throw Error();
      setInspection(value);
    } catch {setInspectionError('Current economics could not be verified.');}
    finally {setChecking(false);}
  };
  const [draft,setDraft] = useState<DirectRoutePolicy>(()=>structuredClone(confirmed));
  const [busy,setBusy] = useState(false), [message,setMessage] = useState(''), [review,setReview] = useState(false);
  const edit = (change:(p:DirectRoutePolicy)=>void) => {
    const next = structuredClone(draft); change(next); setDraft(next); setReview(false); setMessage('');
  };
  const save = async () => {
    if (!review || busy) return;
    setBusy(true);
    try {
      await commercialRequest('admin/commercial/supplier-routing/policy',token,{policy:draft,confirmed:true});
      refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Refresh to check whether the policy was saved.');
    } finally {setBusy(false);}
  };
  return <fieldset disabled={busy} className="space-y-3 rounded-xl border border-slate-800 p-3 text-sm">
    <legend className="px-1 font-semibold">Funded direct Data routing</legend>
    <p>These preferences apply when funding admission is enabled. Product qualification, recipient checks and funding can exclude either supplier.</p>
    {(['mtn','telecel'] as const).map(n=><div key={n} className="space-y-2 border-t border-slate-800 pt-2">
      <label>{n.toUpperCase()} preferred supplier <select className="rounded bg-slate-900 p-2" value={draft.networks[n].preferred}
        onChange={e=>edit(p=>{p.networks[n].preferred=e.target.value as SupplierId;})}>
        {Object.entries(names).map(([id,name])=><option key={id} value={id}>{name}</option>)}</select></label>
      <div className="flex flex-wrap gap-3">{(['success_biz_hub','telcogh'] as const).map(id=><label key={id}>
        <input type="checkbox" checked={draft.networks[n].paused.includes(id)} onChange={e=>edit(p=>{
          p.networks[n].paused=e.target.checked?[...p.networks[n].paused,id]:p.networks[n].paused.filter(s=>s!==id);
        })}/> Pause {names[id]} for new {n.toUpperCase()} commitments</label>)}</div>
    </div>)}
    <details className="space-y-2"><summary>Check current SBH contribution</summary>
      <p>Estimated Paystack contribution for a referred buyer at current prices and the saved cost bounds. Recipient and funding checks still apply.</p>
      <label>Product <select value={product} disabled={checking} className="rounded bg-slate-900 p-2" onChange={e=>{setProduct(e.target.value);setInspection(null);setInspectionError('');}}>
        {Object.keys(DIRECT_RETAIL_MINOR).filter(id=>/^(mtn|telecel)-/.test(id)).map(id=><option key={id}>{id}</option>)}
      </select></label>
      <button type="button" className="rounded border px-2 py-1" disabled={checking} onClick={()=>void inspect()}>{checking?'Checking…':'Check contribution'}</button>
      {inspectionError && <p role="alert">{inspectionError}</p>}
      {inspection?.productId===product && inspection.scenarios.map(s=><p key={s.paidMinor}>{formatGhs(s.paidMinor)} customer price · {s.reason}{s.netMinor!==null?' · '+formatGhs(s.netMinor)+' after costs':''}</p>)}
    </details>
    <p>Confirm an upper bound covering processing fees and other variable costs for each payment method. An unknown bound blocks that method under funded routing.</p>
    {(['paystack','wallet'] as const).map(method=><div key={method} className="flex flex-wrap items-center gap-2">
      <label><input type="checkbox" checked={draft.costs[method]!==null} onChange={e=>edit(p=>{p.costs[method]=e.target.checked?{bps:0,fixedMinor:0}:null;})}/> Known {method} cost</label>
      {draft.costs[method] && (['bps','fixedMinor'] as const).map(k=><label key={k}>
        {k==='bps'?'Basis points':'Fixed pesewas'} <input className="w-20 rounded bg-slate-900 p-1" type="number" min={0} step={1} value={draft.costs[method]![k]}
          onChange={e=>edit(p=>{p.costs[method]![k]=e.target.valueAsNumber;})}/></label>)}
    </div>)}
    <label className="block"><input type="checkbox" checked={review} onChange={e=>setReview(e.target.checked)}/> I verified these preferences and cost bounds.</label>
    <button className="rounded border border-emerald-700 px-3 py-2 disabled:opacity-50" disabled={!review || busy || !isDirectRoutePolicy(draft)} type="button" onClick={()=>void save()}>Save routing policy</button>
    {message && <p role="alert">{message}</p>}
  </fieldset>;
}
