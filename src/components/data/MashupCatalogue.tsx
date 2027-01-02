import React,{useEffect,useState} from 'react';
import {ArrowDownUp,Mail,Phone} from 'lucide-react';
import {benefits,sortTickets,type MashupTicket,type MashupSort} from '../../../shared/mashup';
import {serviceControl,useServiceStatus} from '../../hooks/useServiceStatus';
import {useApp} from '../../context/AppContext';
import {useOperatingMode} from '../../context/OperatingMode';
import {API_BASE_URL} from '../../services/apiClient';
import {ServiceInlineNotice} from '../service/ServiceUpdate';
import './mashup.css';

const choices:MashupSort[]=['All','Minutes','Data','Under GH₵50'];
const number=new Intl.NumberFormat('en-GH');
const link=()=>new URLSearchParams(location.search).get('package');
export default function MashupCatalogue(){
  const {openCheckout}=useApp();
  const {newPaystackPayments}=useOperatingMode();
  const status=useServiceStatus();
  const control=serviceControl('mashup','mtn',status);
  const [sort,setSort]=useState<MashupSort>('All');
  const [items,setItems]=useState<MashupTicket[]|null>(null);
  const [error,setError]=useState(false);
  const [retry,setRetry]=useState(0);
  const [linked,setLinked]=useState(link);
  useEffect(()=>{
    const abort=new AbortController();
    setError(false);setItems(null);
    fetch(API_BASE_URL+'/api/mashup',{signal:abort.signal,cache:'no-store'})
      .then(async r=>{
        if(!r.ok)throw Error();
        const {tickets}=await r.json();
        if(!Array.isArray(tickets)||!tickets.every(p=>p&&typeof p.id==='string'&&
          [p.priceMinor,p.minutes,p.mb,p.sms].every(n=>Number.isSafeInteger(n)&&n>0)))throw Error();
        if(!abort.signal.aborted)setItems(tickets);
      }).catch(()=>{if(!abort.signal.aborted)setError(true);});
    return ()=>abort.abort();
  },[status.version,retry]);
  useEffect(()=>{
    if(linked&&items)document.getElementById('offer-'+linked)?.scrollIntoView({block:'nearest'});
  },[items,linked]);
  const tickets=sortTickets(items??[],sort);
  const preview=!!items?.length&&!items.some(p=>p.available);
  const paused=control?.blocksPurchases;
  return <section className="mh-mash" aria-label="MTN Mashup">
    <header>
      <img alt="" width="1600" height="500" src="/assets/mashup/talk-1120.webp"
        srcSet="/assets/mashup/talk-640.webp 640w, /assets/mashup/talk-1120.webp 1120w, /assets/mashup/talk-1600.webp 1600w"
        sizes="(min-width: 800px) 800px, 100vw" onError={e=>{e.currentTarget.hidden=true;}}/>
      <div><h1>Talk more.</h1><p>Calls, data and SMS</p></div>
    </header>
    <div role="group" aria-label="Sort or filter Mashup packages" className="mash-filters">
      {choices.map(c=><button type="button" key={c} aria-pressed={sort===c} onClick={()=>{setSort(c);setLinked(null);}}>
        {c}</button>)}
    </div>
    {control&&<ServiceInlineNotice control={control}/>}
    {error?<div role="alert">Couldn’t load packages. <button className="underline min-h-11" onClick={()=>setRetry(x=>x+1)}>Try again</button></div>:
      !items?<div className="mash-grid" aria-busy="true" aria-label="Loading offers">{[1,2,3,4].map(i=><div key={i} className="mash-loading"/>)}</div>:
      !tickets.length?<p role="status">No packages available.</p>:<>
      {preview&&!paused&&<p className="mash-preview" role="status">Preview only. Purchases are closed for now.</p>}
      <div className="mash-grid">
        {tickets.map(p=>{
          const price='GH₵'+(p.priceMinor/100).toFixed(2);
          const buy=p.available===true&&!paused&&newPaystackPayments;
          const action=paused?'Paused':buy?'Buy':preview?'Coming soon':'Unavailable';
          return <button className="mash-ticket" type="button" key={p.id} disabled={!buy}
            id={'offer-'+p.id} data-linked={linked===p.id}
            aria-label={action+' · MTN Mashup · '+benefits(p)+' · '+price}
            onClick={()=>openCheckout({id:p.id,network:'mtn',serviceType:'data',category:'mashup',
              dataAmount:'Mashup · '+benefits(p),dataBytesValue:p.mb,validity:p.validity||'',
              validityCategory:'Unspecified',priceGhc:p.priceMinor/100})}>
            <span className="mash-mins"><Phone aria-hidden="true" fill="currentColor"/><strong>{number.format(p.minutes)}</strong> mins</span>
            <span className="mash-facts">
              <span><ArrowDownUp aria-hidden="true"/>{number.format(p.mb)} MB</span>
              <span><Mail aria-hidden="true"/>{p.sms} SMS</span>
            </span>
            <span className="mash-total">{price}</span>
            <span className="mash-action">{action}</span>
          </button>;
        })}
      </div>
    </>}
  </section>;
}
