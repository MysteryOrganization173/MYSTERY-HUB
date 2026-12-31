import React,{useEffect,useRef,useState} from 'react';
import {AdminPanel,AdminButton,adminField} from '../ui/AdminUi';
import {smsAllowances} from '../../../utils/smsReadiness';
import {smsRequest} from '../../../services/smsCommunications';
import {SMS_ACCOUNT_EVENTS,SMS_AUTO_EVENTS,SMS_DEFAULT_AUTO_EVENTS,SMS_EVENT_LABELS,SMS_SELECTABLE_EVENTS} from '../../../../shared/smsTransactional';

export function AdminAutomaticMessages({token,ready,onRefresh,onReports}:{token:string;ready:any;onRefresh:()=>void;onReports:(sandbox:boolean)=>void}) {
  const [types,setTypes]=useState<string[]>([]),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
  const [error,setError]=useState('');
  const [versions,setVersions]=useState<Record<string,string>>({});
  const controller=useRef<AbortController|null>(null);
  useEffect(()=>()=>controller.current?.abort(),[]);
  useEffect(()=>{
    const legacy=ready?.autoTypes?.includes('payment_confirmed');
    setTypes(legacy&&!ready.autoEnabled?[...SMS_DEFAULT_AUTO_EVENTS]:(ready?.autoTypes||[]).filter((v:string)=>(SMS_SELECTABLE_EVENTS as readonly string[]).includes(v)));
    setVersions(Object.fromEntries((ready?.automaticTemplates||[]).map((t:any)=>[t.id,t.wordingId])));
  },[ready?.settingsRevision,ready?.automaticTemplates?.map((t:any)=>t.version).join(',')]);
  if(!ready)return <AdminPanel title="Automatic messages"><p role="status">Loading automatic message settings...</p></AdminPanel>;
  const act=async(path:string,input:any,method='PUT')=>{
    if(busy)return;const c=new AbortController();controller.current=c;setBusy(true);setNotice('');setError('');
    try{await smsRequest(token,path,input,method,c.signal);if(!c.signal.aborted){setNotice('Saved. The displayed policy will refresh.');onRefresh();}}
    catch(e){if(!c.signal.aborted)setError((e as Error).message);}finally{if(!c.signal.aborted)setBusy(false);}
  };
  const save=(enabled:boolean,paused=ready.paused)=>void act('settings',{paused,autoEnabled:enabled,recipientUpdates:false,
    autoTypes:types,expectedRevision:ready.settingsRevision,confirmed:true});
  const canActivate=ready.automaticActivationReady;
  const allowance=smsAllowances(ready);
  const week=ready.deliveryHealth?.week;
  const active=ready.autoEnabled&&!ready.paused;
  const enable=()=>{
    const action=ready.paused?'Resume SMS for the whole account, including queued manual messages, and enable selected automatic updates?':
      'Enable these automatic SMS updates for new eligible activity?';
    if(window.confirm(action))save(true,false);
  };
  const renderChoice=(kind:string)=><label key={kind} className="flex min-h-12 items-center gap-3 rounded-xl border border-slate-700 px-3 py-2"><input type="checkbox" checked={types.includes(kind)} onChange={e=>setTypes(e.target.checked?[...types,kind]:types.filter(t=>t!==kind))}/><span>{SMS_EVENT_LABELS[kind]}</span></label>;
  return <div className="space-y-4">
    {week && <section aria-label="Automatic SMS delivery over seven days" className="space-y-1 text-sm text-slate-300">
      <h3 className="font-semibold">{ready.deliveryHealth.sandbox ? 'Sandbox' : 'Live'} automatic SMS · Last 7 days</h3>
      {week.total === 0 ? <p>No automatic messages created.</p> : <>
        <p>{week.total} created · {week.delivered} delivered · {week.accepted} awaiting confirmation · {week.pending} queued or sending</p>
        <p className={week.undelivered || week.failed || week.uncertain ? 'text-amber-200' : undefined}>
          {week.undelivered} undelivered · {week.failed} failed to send · {week.uncertain} uncertain · {week.cancelled} cancelled
        </p>
        {!!(week.undelivered || week.failed || week.uncertain) && <p>Check the delivery report before resending.</p>}
        <button type="button" className="min-h-11 text-emerald-300" onClick={()=>onReports(ready.deliveryHealth.sandbox)}>View all automatic delivery reports</button>
      </>}
    </section>}
    <details className="text-sm text-slate-300">
      <summary className="cursor-pointer py-2">Automatic SMS delivery · Last 24 hours</summary>
      {!ready.deliveryHealth ? <p>Delivery history unavailable. Refresh to try again.</p> : <>
        <p>{ready.deliveryHealth.sandbox ? 'Sandbox' : 'Live'} messages created during this period. Accepted means the provider has not yet confirmed delivery.</p>
        {ready.deliveryHealth.events.map((row: {event:string; total:number; queued:number; submitting:number; accepted:number; delivered:number;
          failed:number; uncertain:number; cancelled:number; oldest_queued:string|null; oldest_unconfirmed:string|null}) =>
          <div key={row.event} className="py-2 border-b border-slate-800">
            <strong>{SMS_EVENT_LABELS[row.event]}</strong>
            {row.total === 0 ? <p>No messages created.</p> : <>
              <p>{row.delivered} delivered · {row.accepted} accepted · {row.queued} queued · {row.submitting} submitting</p>
              <p>{row.failed} failed · {row.uncertain} uncertain · {row.cancelled} cancelled</p>
              {row.oldest_queued && <p>Oldest queued since {new Date(row.oldest_queued).toLocaleString('en-GH')}</p>}
              {row.oldest_unconfirmed && <p>Waiting for delivery confirmation since {new Date(row.oldest_unconfirmed).toLocaleString('en-GH')}</p>}
              {(row.uncertain > 0 || row.failed > 0) && <p className="text-amber-200">Check message history before resending.</p>}
            </>}
          </div>)}
      </>}
    </details>
    <AdminPanel title="Automatic SMS">
      <div className="space-y-4 text-sm">
        <p className={ready.autoEnabled?'text-emerald-200':'text-amber-200'}>{ready.autoEnabled&&!ready.paused?(canActivate?'Automatic messages are on.':'Automatic messages are enabled but unavailable.'):'Automatic messages are off.'} {ready.paused?'SMS is paused.':''}</p>
        {ready.automaticSenderId&&<p>Automatic sender: {ready.automaticSenderId}</p>}
        <p className="text-slate-300">Account customers receive updates on their account number. Guests receive neutral updates on the bundle recipient number. Explicit SMS opt-outs apply. Web Push permission is separate.</p>
        <fieldset className="space-y-2"><legend className="mb-2 font-semibold">Order updates</legend>
          {SMS_AUTO_EVENTS.map(renderChoice)}
        </fieldset>
        <fieldset className="space-y-2"><legend className="mb-2 font-semibold">Account updates</legend>
          {SMS_ACCOUNT_EVENTS.map(renderChoice)}
        </fieldset>
        <p className="text-xs text-slate-400">Wallet confirmations use verified credits. New-browser sign-in alerts send at most once per account in 24 hours.</p>
        <p className="text-xs text-slate-400">One received/processing update, then delivery. Fast deliveries skip stale processing messages. Refunds are optional and off in the rollout default. Registered recipient updates, automatic marketing and reminders are off.</p>
        <div className="flex flex-wrap gap-2">
          <AdminButton disabled={busy||!ready.installed||(active&&!types.length)} onClick={()=>save(active)}>Save selected policy</AdminButton>
          {!active&&<AdminButton variant="primary" disabled={busy||!canActivate||!types.length} onClick={enable}>Enable selected automatic updates</AdminButton>}
          {ready.autoEnabled&&<AdminButton disabled={busy} onClick={()=>save(false)}>Turn automatic updates off</AdminButton>}
        </div>
        {!types.length&&<p className="text-amber-200">Select an event to enable updates. To stop automatic messages, use the turn-off control.</p>}
        <p className="text-xs text-slate-400">{active?'Saving applies the selected events immediately.':'Saving a policy keeps automatic updates off.'} {ready.paused?'Enabling updates also resumes manual SMS.':''} Remaining automatic allowance today · {allowance.automatic??'Unknown'} credits within the shared daily limit.</p>
        {allowance.automatic===0&&<p className="text-amber-200">No automatic allowance remains. Check daily limits before expecting deliveries.</p>}
        {error&&<p role="alert" className="break-words text-rose-300">{error}</p>}
        <p className="text-xs text-slate-400">Order rollout began {ready.cutoff?new Date(ready.cutoff).toLocaleString():'when automatic updates were enabled'}. Adding an order event starts a new order cutoff. Daily automatic limit is {ready.limits?.autoDailyCredits} credits, with a {ready.limits?.lowCreditThreshold}-credit reserve.</p>
        {!ready.autoConfigured&&<p className="text-amber-200">The server automatic-message gate is off. Saving a policy does not change the server gate.</p>}
        {ready.autoConfigured&&!canActivate&&<p className="text-amber-200">Check the automatic allowance, sender approval, signing and worker in Settings / Readiness.</p>}
        {notice&&<p role="status" className="break-words text-emerald-200">{notice}</p>}
      </div>
    </AdminPanel>
    <AdminPanel title="Approved automatic wording">
      <p className="mb-4 text-sm text-slate-300">Compare and publish reviewed wording. Every network, bundle and number comes from the order. Sent messages stay unchanged; pending messages are rechecked. These are examples.</p>
      <div className="grid gap-4 lg:grid-cols-2">{(ready.automaticTemplates||[]).map((t:any)=>{
        if(!t.variants?.length)return <p key={t.id}>{t.title||t.id} wording is unavailable.</p>;
        const selected=t.variants.find((v:any)=>v.id===(versions[t.id]||t.wordingId))||t.variants[0];
        return <article key={t.id} className="min-w-0 rounded-2xl border border-slate-700 p-4 space-y-3">
          <h3 className="font-semibold">{SMS_EVENT_LABELS[t.id]}</h3>
          <label className="block text-sm">Approved wording<select className={adminField+' mt-1 w-full'} value={versions[t.id]||t.wordingId} onChange={e=>setVersions({...versions,[t.id]:e.target.value})}>{t.variants.map((v:any)=><option key={v.id} value={v.id}>{v.id==='standard'?'Standard':'Concise'}</option>)}</select></label>
          <p className="rounded-xl bg-slate-900 p-3 text-sm leading-relaxed break-words">{selected.example}</p>
          <p className="text-xs text-slate-400">Guest example: {selected.guestExample}</p>
          <p className="text-xs text-emerald-200">{selected.estimate.characters} characters · {selected.estimate.encoding} · {selected.estimate.segments} estimated credit per recipient</p>
          <AdminButton disabled={busy||!ready.installed||(selected.id===t.wordingId&&t.published)} onClick={()=>{if(window.confirm('Publish this reviewed wording for future messages? Order facts stay locked.'))void act('automatic-templates',{id:t.id,wordingId:selected.id,expectedVersion:t.version,confirmed:true},'POST');}}>Publish approved wording</AdminButton>
          <details className="text-xs text-slate-400"><summary className="min-h-10 cursor-pointer">Trigger and version details</summary><p>{t.published?`Published version ${t.version}.`:'Reviewed built-in default; database publication is available.'} {t.id==='order_processing'?'Verified payment and supplier acceptance are required.':t.id==='order_delivered'?'Delivered status, delivery time and fulfillment evidence are required.':'The paid order must be in the active Admin attention queue.'} Version history is available in Templates.</p></details>
        </article>;
      })}</div>
    </AdminPanel>
  </div>;
}
