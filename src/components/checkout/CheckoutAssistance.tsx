import React,{useEffect,useRef,useState} from 'react';
import { API_BASE_URL } from '../../services/apiClient';
import { BUSINESS_CONFIG } from '../../config/business';
import { assistanceReasonText,type AssistanceReason,type AssistanceSaved } from '../../../shared/checkoutAssistance';

interface CheckoutAssistanceProps {
  productId:string; network:string; bundle:string; recipient:string; displayedMinor:number|null; displayedPromotion?:string;
  attemptKey?:string; orderReference?:string|null; token?:string|null; accountId?:string|null;
  reason:AssistanceReason;
}

export function assistanceMessage(input:CheckoutAssistanceProps,saved?:AssistanceSaved) {
  const paymentStatus=input.reason==='payment_status'||Boolean(saved?.orderReference||input.orderReference);
  const minor=saved?.minor??input.displayedMinor;
  const amount=typeof minor==='number'&&Number.isSafeInteger(minor)&&minor>0?'GH₵'+(minor/100).toFixed(2):'To be confirmed';
  const reference=saved?.orderReference??input.orderReference;
  return [
    'Hello Mystery Hub!', '',
    paymentStatus?'Please help me check my existing payment or checkout attempt.':"I'd like help completing a data order.", '',
    'Network: '+input.network,'Bundle: '+input.bundle,'Recipient: '+(input.recipient||'Not entered'),
    'Bundle price: '+amount+(amount==='To be confirmed'?'':saved?.current?' (current catalogue price)':' (last displayed; please confirm)'),
    ...(saved?.promotion?['Promotion: '+saved.promotion+(saved.current?'':' (at request time; please confirm)')]:
        !saved&&input.displayedPromotion?['Promotion shown: '+input.displayedPromotion+' (please confirm)']:[]),
    ...(saved?['Request reference: '+saved.reference]:[]),
    ...(reference?['Existing order reference: '+reference]:[]), '',
    assistanceReasonText[paymentStatus?'payment_status':input.reason],
    ...(!paymentStatus?['Please confirm availability and the final assisted total, including any eligible discount, before I pay.']:[]),
  ].join('\n');
}

async function stableKey(input:CheckoutAssistanceProps) {
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([
    input.accountId??null,input.productId,input.recipient.replace(/\D/g,''),input.reason,input.orderReference??null,
  ])));
  const key='mh-help:'+Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
  try {
    const saved=sessionStorage.getItem(key);
    if(saved){const old=JSON.parse(saved);if(Date.now()-old.time<600000 && old.id)return old.id as string;}
    const id=crypto.randomUUID();
    sessionStorage.setItem(key,JSON.stringify({id,time:Date.now()}));
    return id;
  } catch {return crypto.randomUUID();}
}

export function CheckoutAssistance(props:CheckoutAssistanceProps) {
  const [available,setAvailable]=useState<boolean|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    fetch(API_BASE_URL+'/api/checkout-assistance',{cache:'no-store',signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3500)])})
      .then(async res=>res.ok?(await res.json()).available!==false:true).catch(()=>true)
      .then(value=>{if(!controller.signal.aborted)setAvailable(value);});
    return ()=>controller.abort();
  },[]);
  if(!available)return null;
  // Remount only the draft when the buyer, order or recipient changes.
  const key=JSON.stringify([props.accountId,props.productId,props.recipient,props.attemptKey,props.orderReference,props.reason]);
  return <AssistanceAction key={key} {...props} onDisabled={()=>setAvailable(false)} />;
}

function AssistanceAction(props:CheckoutAssistanceProps & {onDisabled:()=>void}) {
  const [draft,setDraft]=useState<{body:string;saved:boolean}|null>(null);
  const [busy,setBusy]=useState(false),[copy,setCopy]=useState('');
  const request=useRef<AbortController|null>(null),draftRef=useRef<HTMLTextAreaElement>(null),mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;request.current?.abort();};
  },[]);
  async function prepare() {
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);
    let saved:AssistanceSaved|undefined;
    try {
      if(props.recipient && /^\+?[\d\s()-]{9,20}$/.test(props.recipient)) {
        const response=await fetch(API_BASE_URL+'/api/checkout-assistance',{method:'POST',
          signal:AbortSignal.any([controller.signal,AbortSignal.timeout(3500)]),
          headers:{'Content-Type':'application/json',...(props.token?{Authorization:'Bearer '+props.token}:{})},
          body:JSON.stringify({productId:props.productId,recipient:props.recipient,reason:props.reason,
            requestKey:await stableKey(props),attemptKey:props.attemptKey,orderReference:props.orderReference??undefined})});
        if(response.status===404 && mounted.current&&!controller.signal.aborted){props.onDisabled();return;}
        if(response.ok) {const data=await response.json();if(typeof data.reference==='string'&&/^MH-HELP-[A-Z0-9]{16}$/.test(data.reference))saved=data;}
      }
    } catch { /* The customer can still contact the official support number. */ }
    finally {request.current=null;if(mounted.current&&!controller.signal.aborted)setBusy(false);}
    if(mounted.current&&!controller.signal.aborted)setDraft({body:assistanceMessage(props,saved),saved:Boolean(saved)});
  }
  const paymentStatus=props.reason==='payment_status'||Boolean(props.orderReference);
  return <details className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-sm" open={paymentStatus||props.reason==='payment_unavailable'||undefined}>
    <summary className="min-h-10 cursor-pointer content-center font-semibold text-slate-100">{paymentStatus?'Need help checking your payment?':'Having trouble with your order?'}</summary>
    <p className="mb-2 text-slate-300">{paymentStatus?'We can help you check the original attempt before you pay again.':'Let us help you complete your purchase.'}</p>
    {!draft ? <button type="button" className="mh-button-secondary" onClick={()=>void prepare()} disabled={busy}>{busy?'Preparing…':'Prepare WhatsApp message'}</button> :
      <div className="space-y-2">
        <p role="status" className="text-xs text-slate-300">{draft.saved?'Request saved for support.':'No saved request was confirmed. You can still contact support directly.'}</p>
        <textarea ref={draftRef} aria-label="WhatsApp message preview" readOnly value={draft.body} className="min-h-24 w-full rounded-lg bg-slate-950 p-2 text-slate-200"/>
        <div className="flex flex-wrap gap-2">
          <a className="mh-button" href={BUSINESS_CONFIG.getGeneralWhatsAppUrl(draft.body)} target="_blank" rel="noopener noreferrer">Continue on WhatsApp</a>
          <button type="button" className="mh-button-secondary" onClick={async()=>{try{await navigator.clipboard.writeText(draft.body);setCopy('Message copied.');}catch{draftRef.current?.focus();draftRef.current?.select();setCopy('Copy the selected text.');}}}>Copy message</button>
        </div><span className="text-xs text-slate-400" role="status">{copy||'Review or edit the message in WhatsApp before sending.'}</span>
      </div>}
  </details>;
}
