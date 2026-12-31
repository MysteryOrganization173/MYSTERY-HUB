import React, { useEffect, useRef, useState } from 'react';
import type { checkBundleCoverage } from '../../../../server/services/bundleCoverage';
import { commercialRequest } from '../../../services/commercialApi';
import { AdminButton } from '../ui/AdminUi';

type Report = Awaited<ReturnType<typeof checkBundleCoverage>>;
const label = (value:string)=>value.replaceAll('_',' ');
const cost = (minor:number|null)=>minor==null ? '' : ' · GH₵'+(minor/100).toFixed(2);

export function BundleCoverage({token}:{token:string}) {
  const [report,setReport]=useState<Report|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>()=>pending.current?.abort(),[]);
  async function check() {
    if(pending.current) return;
    const controller=new AbortController();
    pending.current=controller;
    setBusy(true); setError(''); setReport(null);
    const timeout=setTimeout(()=>controller.abort(),35000);
    try {
      const next=await commercialRequest('admin/commercial/supplier-routing/bundles',token,undefined,controller.signal);
      if(!Array.isArray(next?.rows)||!Array.isArray(next.networks)||!next.checkedAt) throw Error();
      setReport(next);
    } catch {
      setError('Could not check the catalogues. Wait a minute and try again.');
    } finally {
      clearTimeout(timeout);
      pending.current=null;
      setBusy(false);
    }
  }
  return <details className="rounded-xl border border-slate-800 p-3 text-sm">
    <summary className="min-h-11 content-center font-semibold">Standard bundle availability</summary>
    <p className="mb-3 text-slate-400">Compare the store with supplier catalogues. This check cannot change prices, publish a bundle or place an order.</p>
    <AdminButton disabled={busy} onClick={()=>void check()}>{busy?'Checking…':'Check suppliers'}</AdminButton>
    {error&&<p role="alert" className="mt-2 text-rose-300">{error}</p>}
    {report&&<div className="mt-3 space-y-2 break-words text-slate-300" aria-live="polite">
      <p>Checked {new Date(report.checkedAt).toLocaleString('en-GH',{timeZone:'Africa/Accra'})} GMT</p>
      <p>SBH · {label(report.sbhStatus)}<br/>TELCOGH · {label(report.telcoStatus)}</p>
      <p>Funding checks {report.fundingEnabled?'enabled':'off'}</p>
      {report.networks.map(n=><p key={n.network}>{n.network.toUpperCase()} · {n.listed} of {n.configured} listed</p>)}
      <p className="text-amber-200">A supplier listing alone cannot confirm delivery. Check stock and validity before approval.</p>
      <ul className="divide-y divide-slate-800">{report.rows.map(r=><li key={r.id} className="py-3">
        <strong className="text-white">{r.id.toUpperCase()} · {r.listed?'Listed':r.qualified?'Hidden':'Pending qualification'}</strong>
        <p>SBH · {label(r.sbh)}{cost(r.sbhCostMinor)}{r.sbhValidity&&' · '+r.sbhValidity}</p>
        {r.sbhIssues.length>0&&<p>{r.sbhIssues.map(String).map(label).join(', ')}</p>}
        <p>TELCOGH {r.telcoId!=null&&'#'+r.telcoId} · {label(r.telco)}{cost(r.telcoCostMinor)}</p>
        {r.telcoId!=null&&<p>Stock {r.stock} · {r.validity || 'Validity unconfirmed'}</p>}
      </li>)}</ul>
    </div>}
  </details>;
}
