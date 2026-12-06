import {useEffect,useRef,useState} from 'react';
import {formatGhs} from '../../../shared/money';
import {delayedStageLabels,type DelayedCustomerStatus} from '../../../shared/paidDelayedOrders';
import {notificationHttp} from '../../services/notificationHttp';
import {BUSINESS_CONFIG} from '../../config/business';

interface Quote {
  available:true; product:string; policy:string; reviewHours:number; terms:string; amountMinor:number; revision:string; promotionRevision:string;
}
interface WaitingOrder extends DelayedCustomerStatus {
  reference:string;product:string;ending:string;amountMinor:number;collection:{phone:string;accountName:string}|null;
}
const support=(reference:string)=>{
  const url=new URL(BUSINESS_CONFIG.contact.supportWhatsAppUrl);
  url.searchParams.set('text',`Hello Mystery Hub, I need help with order ${reference}.`);
  return url.href;
};
const localDate=(value:string)=>new Date(value).toLocaleString('en-GH',{timeZone:'Africa/Accra'});
export function PaidWaitingSummary({status,reference}:{status:DelayedCustomerStatus;reference:string}) {
  return <section aria-label="Delayed order" className="space-y-2 rounded-xl border border-emerald-800/60 bg-slate-950/80 p-3 text-sm">
    <p className="font-semibold text-white">{delayedStageLabels[status.status]}</p>
    <p className="text-slate-300">Updated {localDate(status.updatedAt)}</p>
    {status.reviewAt&&!['operator_attested_delivery','delivered','refunded','cancelled'].includes(status.status)
      &&<p className="text-slate-300">Review due {localDate(status.reviewAt)}</p>}
    <a className="inline-flex min-h-11 items-center text-emerald-300 underline" href={support(reference)}>Contact Mystery Hub</a>
  </section>;
}

export function PaidWaitingCollection({order}:{order:WaitingOrder}) {
  if(order.status!=='awaiting_collection')return null;
  return order.collection?<div className="space-y-1 rounded-xl border border-slate-700 p-3 text-slate-200">
    <p>Authorized MTN MoMo collection</p>
    <p className="break-words font-semibold">{order.collection.accountName} · {order.collection.phone}</p>
    <p>Confirm the account name and send {formatGhs(order.amountMinor)} once. Share the MoMo transaction reference and order reference with support for verification.</p>
    <p>Already paid? Contact support with your reference. Keep your PIN and OTP private.</p>
  </div>:<p className="text-slate-300">Contact Mystery Hub before making a payment for this order.</p>;
}

export function PaidDelayedOrder({token,productId,recipient,track}:{token:string;productId:string;recipient:string;track:(reference:string)=>void}){
  const [available,setAvailable]=useState(false);
  const [quote,setQuote]=useState<Quote|null>(null);
  const [order,setOrder]=useState<WaitingOrder|null>(null);
  const [consent,setConsent]=useState(false);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const request=useRef<string|null>(null);
  const active=useRef<AbortController|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void notificationHttp(token,'paid-delayed-orders/availability/'+encodeURIComponent(productId),'GET',undefined,controller.signal)
      .then(status=>{if(!controller.signal.aborted)setAvailable(status.available===true);}).catch(()=>{});
    return ()=>{controller.abort();active.current?.abort();};
  },[token,productId]);
  async function send(submit:boolean) {
    if(busy||submit&&(!quote||!consent))return;
    const controller=new AbortController();
    active.current=controller;setBusy(true);setError('');
    try {
      if(submit&&quote){
        request.current??=crypto.randomUUID();
        const result=await notificationHttp(token,'paid-delayed-orders','POST',{productId,recipient,
          requestId:request.current,consent,amountMinor:quote.amountMinor,policy:quote.policy,reviewHours:quote.reviewHours,revision:quote.revision,
          promotionRevision:quote.promotionRevision},controller.signal);
        if(!controller.signal.aborted)setOrder(result);
      }else{
        const result=await notificationHttp(token,'paid-delayed-orders/quote','POST',{productId,recipient},controller.signal);
        if(!controller.signal.aborted){
          if(result.available){setQuote(result);setConsent(false);}
          else setError('Paid waiting is currently unavailable. Contact Mystery Hub for help.');
        }
      }
    }catch(error){if(!controller.signal.aborted)setError((error as Error).message);}
    finally{if(!controller.signal.aborted)setBusy(false);}
  }
  if(!available)return null;
  if(order)return <section aria-label="Delayed order saved" className="space-y-3 rounded-xl border border-emerald-700 bg-slate-950 p-4 text-sm">
    <p className="font-semibold text-white" role="status">Order saved · {order.reference}</p>
    <p className="text-slate-300">{order.product} · Number ending {order.ending} · {formatGhs(order.amountMinor)}</p>
    <PaidWaitingCollection order={order}/>
    <PaidWaitingSummary status={order} reference={order.reference}/>
    <button type="button" className="mh-button-secondary" onClick={()=>track(order.reference)}>Track order</button>
  </section>;
  return <section aria-label="Paid delayed order" className="space-y-3 rounded-xl border border-slate-700 bg-slate-950 p-4 text-sm text-slate-200">
    {quote?<><h3 className="font-semibold text-white">Place order and wait</h3>
      <p>{quote.product} · {recipient} · {formatGhs(quote.amountMinor)}</p>
      <p>This number has not passed the eligibility check for this bundle.</p>
      <p>{quote.terms}</p>
      <label className="flex min-h-11 items-start gap-3"><input type="checkbox" className="mt-1" checked={consent}
        onChange={event=>setConsent(event.target.checked)}/>I accept the exact amount and delayed fulfillment terms for this number.</label>
      <div className="flex flex-wrap gap-2"><button type="button" className="mh-button" disabled={!consent||busy} onClick={()=>void send(true)}>
        {busy?'Saving…':'Confirm waiting order'}
      </button><button type="button" className="mh-button-secondary" disabled={busy} onClick={()=>{setQuote(null);setError('');}}>Back</button></div>
    </>:<button type="button" className="mh-button-secondary" disabled={busy} onClick={()=>void send(false)}>{busy?'Checking…':'Check paid waiting options'}</button>}
    {error&&<p role="alert" className="text-amber-200">{error}</p>}
  </section>;
}

export function OwnerPaidWaitingCollection({token,reference}:{token:string;reference:string}) {
  const [order,setOrder]=useState<WaitingOrder|null>(null);
  useEffect(()=>{
    const controller=new AbortController();
    void notificationHttp(token,'paid-delayed-orders/'+encodeURIComponent(reference),'GET',undefined,controller.signal)
      .then(record=>{if(!controller.signal.aborted)setOrder(record);}).catch(()=>{});
    return ()=>controller.abort();
  },[token,reference]);
  return order?<PaidWaitingCollection order={order}/>:null;
}
