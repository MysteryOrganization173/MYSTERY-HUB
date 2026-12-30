import React, {useEffect, useRef, useState} from 'react';
import {commercialRequest} from '../../../services/commercialApi';

interface Row {
  provider:string; network:string; service:string; paid:number; delivered:number;
  refunded:number; remedied:number; review:number; pending:number; oldest_open:string|null;
  median_seconds:number|null; p90_seconds:number|null;
}
const duration=(seconds:number|null)=>seconds==null?'—':seconds<60?`${seconds}s`:`${Math.floor(seconds/60)}m ${seconds%60}s`;
const label=(row:Row)=>[
  row.provider==='success_biz_hub'?'SBH':row.provider==='telcogh'?'TELCOGH':'Unassigned',
  row.network.toUpperCase(),row.service==='instant_bundle'?'Instant':row.service==='airtime'?'Airtime':'Data'
].join(' · ');

export function AdminDeliveryReport({token}:{token:string}){
  const [rows,setRows]=useState<Row[]|null>(null),[error,setError]=useState(false),[busy,setBusy]=useState(false);
  const request=useRef<AbortController|null>(null);
  useEffect(()=>()=>{request.current?.abort();request.current=null;},[]);
  const load=async()=>{
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;
    const timer=setTimeout(()=>controller.abort(),15000);
    setBusy(true);setError(false);setRows(null);
    try{
      const data=await commercialRequest('admin/commercial/delivery-report',token,undefined,controller.signal);
      if(!Array.isArray(data.groups))throw Error();
      if(request.current===controller)setRows(data.groups);
    }catch{if(request.current===controller)setError(true);}
    finally{clearTimeout(timer);if(request.current===controller){request.current=null;setBusy(false);}}
  };
  return <details className="rounded-xl border border-slate-800 p-3 text-sm">
    <summary className="cursor-pointer font-semibold">Delivery history · last 7 days</summary>
    <p className="my-2 text-slate-400">Paid via Paystack or wallet. Times run from payment to recorded delivery. Refunds and manual resolutions are counted separately.</p>
    <button type="button" className="min-h-11 text-emerald-300" disabled={busy} onClick={load}>{busy?'Loading…':rows?'Refresh history':'Load history'}</button>
    {error&&<p role="alert">Couldn’t load delivery history. Try again.</p>}
    {rows?.length===0&&<p>No matching paid orders in this period.</p>}
    {rows?.map(row=><section key={label(row)} className="border-t border-slate-800 py-2">
      <h4 className="font-semibold">{label(row)}</h4>
      <p>{row.delivered} delivered of {row.paid} paid · {row.pending} pending · {row.review} for review</p>
      <p>{row.refunded} refunded · {row.remedied} manually resolved</p>
      <p>Median {duration(row.median_seconds)} · 90th percentile {duration(row.p90_seconds)}</p>
      {row.oldest_open&&<p className="text-amber-300">Oldest open payment · {new Date(row.oldest_open).toLocaleString('en-GH',{timeZone:'Africa/Accra'})}</p>}
    </section>)}
  </details>;
}
