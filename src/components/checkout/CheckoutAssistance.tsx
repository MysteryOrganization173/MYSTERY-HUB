import React,{useEffect,useRef,useState} from 'react';
import { API_BASE_URL } from '../../services/apiClient';
import { validateAndNormalizeGhanaPhone } from '../../../server/utils/phone';
import { BUSINESS_CONFIG } from '../../config/business';
import { assistanceReasonText,type AssistanceReason,type AssistanceSaved } from '../../../shared/checkoutAssistance';

interface CheckoutAssistanceProps {
  productId:string; network:string; bundle:string; recipient:string; displayedMinor:number|null; displayedPromotion?:string;
  attemptKey?:string; orderReference?:string|null; token?:string|null; accountId?:string|null;
  reason:AssistanceReason; compact?:boolean; actionLabel?:string;
}

export function assistanceMessage(input:CheckoutAssistanceProps,saved?:AssistanceSaved) {
  const paymentStatus=input.reason==='payment_status'||Boolean(saved?.orderReference||input.orderReference);
  const minor=saved?.minor??input.displayedMinor;
  const amount=typeof minor==='number'&&Number.isSafeInteger(minor)&&minor>0?'GH₵'+(minor/100).toFixed(2):'To be confirmed';
  const reference=saved?.orderReference;
  const phone=validateAndNormalizeGhanaPhone(input.recipient);
  const recipient=phone.formattedLocal?(saved||input.compact?'ending in '+phone.formattedLocal.slice(-4):phone.formattedLocal):(input.recipient?'Invalid number; please confirm':'Not entered');
  return [
    'Hello Mystery Hub!', '',
    paymentStatus?'Please help me check my existing payment or checkout attempt.':"I'd like help completing a data order.", '',
    'Network: '+input.network,'Bundle: '+input.bundle,'Recipient: '+recipient,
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
    input.accountId??null,input.productId,validateAndNormalizeGhanaPhone(input.recipient).normalized,input.reason,input.orderReference??null,input.attemptKey??null,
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
    let active=true;
    const timer=window.setTimeout(()=>controller.abort(),3500);
    fetch(API_BASE_URL+'/api/checkout-assistance',{cache:'no-store',signal:controller.signal})
      .then(async res=>res.ok?(await res.json()).available!==false:true).catch(()=>true)
      .then(value=>{if(active)setAvailable(value);}).finally(()=>window.clearTimeout(timer));
    return ()=>{active=false;window.clearTimeout(timer);controller.abort();};
  },[]);
  if(!available){
    if(!props.compact)return null;
    if(available===null)return <span className="text-sm text-slate-400" role="status">Preparing support options…</span>;
    return <a className="mh-button-secondary" href={BUSINESS_CONFIG.getGeneralWhatsAppUrl(assistanceMessage(props))}>
      {props.actionLabel??'Contact Mystery Hub'}
    </a>;
  }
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
  async function continueOnWhatsApp() {
    if(request.current)return;
    const controller=new AbortController();
    request.current=controller;setBusy(true);
    const timer=window.setTimeout(()=>controller.abort(),3500);
    let saved:AssistanceSaved|undefined;
    try {
      const recipient=validateAndNormalizeGhanaPhone(props.recipient).normalized;
      if(recipient) {
        const response=await fetch(API_BASE_URL+'/api/checkout-assistance',{method:'POST',
          signal:controller.signal,
          headers:{'Content-Type':'application/json',...(props.token?{Authorization:'Bearer '+props.token}:{})},
          body:JSON.stringify({productId:props.productId,recipient,reason:props.reason,
            requestKey:await stableKey(props),attemptKey:props.attemptKey,orderReference:props.orderReference??undefined})});
        if(response.status===404&&response.headers.get('content-type')?.includes('application/json')&&
           (await response.json()).error==='Checkout assistance is disabled.'&&mounted.current){
          props.onDisabled();return;
        }
        if(response.ok) {const data=await response.json();if(typeof data.reference==='string'&&/^MH-HELP-[A-Z0-9]{16}$/.test(data.reference))saved=data;}
      }
    } catch { /* The customer can still contact the official support number. */ }
    finally {window.clearTimeout(timer);request.current=null;if(mounted.current)setBusy(false);}
    if(!mounted.current)return;
    const body=assistanceMessage(props,saved);
    setDraft({body,saved:Boolean(saved)});
    window.location.assign(BUSINESS_CONFIG.getGeneralWhatsAppUrl(body));
  }
  async function copyMessage() {
    const body=draft?.body??assistanceMessage(props);
    try {
      await navigator.clipboard.writeText(body);
      setCopy('Message copied.');
    } catch {
      draftRef.current?.focus();
      draftRef.current?.select();
      setCopy('Select and copy the message below.');
    }
  }
  const paymentStatus=props.reason==='payment_status'||Boolean(props.orderReference);
  const controls=<>
    {!props.compact&&<p className="mb-2 text-slate-300">{paymentStatus?'We can help you check the original attempt before you pay again.':'Let us help you complete your purchase.'}</p>}
    {props.recipient&&!validateAndNormalizeGhanaPhone(props.recipient).isValid&&
      <p className="mb-2 text-amber-200">Enter a valid Ghana recipient number to include it in the request.</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className="mh-button" onClick={()=>void continueOnWhatsApp()} disabled={busy}>
        {busy?'Preparing…':props.actionLabel??'Continue on WhatsApp'}
      </button>
      <button type="button" className="mh-button-secondary" disabled={busy}
        onClick={()=>{void copyMessage();if(!draft){setDraft({body:assistanceMessage(props),saved:false});}}}>
        Copy message
      </button>
    </div>
    {draft&&<div className="mt-2 space-y-2">
      <p role="status" className="text-xs text-slate-300">{draft.saved?'Request saved for support.':'No saved request was confirmed. You can still contact support directly.'}</p>
      <textarea ref={draftRef} aria-label="WhatsApp message preview" readOnly value={draft.body} className="min-h-24 w-full rounded-lg bg-slate-950 p-2 text-slate-200"/>
    </div>}
    <p className="mt-2 text-xs text-slate-400" role="status">{copy||'Review or edit the message in WhatsApp before sending.'}</p>
  </>;
  if(props.compact)return <div className="min-w-0 text-sm">{controls}</div>;
  return <details className="rounded-xl border border-slate-700 bg-slate-900/60 p-3 text-sm" open={paymentStatus||props.reason==='payment_unavailable'||undefined}>
    <summary className="min-h-10 cursor-pointer content-center font-semibold text-slate-100">{paymentStatus?'Need help checking your payment?':'Having trouble with your order?'}</summary>
    {controls}
  </details>;
}
