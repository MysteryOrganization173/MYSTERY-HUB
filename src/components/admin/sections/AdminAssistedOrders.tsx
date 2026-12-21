import React,{useEffect,useRef,useState} from 'react';
import {BUSINESS_CONFIG} from '../../../config/business';
import {operationsRequest} from '../../../services/adminOperationsApi';
import {getAdminUserDetailsOnServer,getAdminUsersOnServer,type AdminCustomerProfile} from '../../../services/apiClient';
import {AdminPanel,AdminSheet,AdminButton,AdminError,adminField,ghs} from '../ui/AdminUi';
import {validateAndNormalizeGhanaPhone} from '../../../../server/utils/phone';
import type {AssistedCheck,AssistedCollectionStatus,AssistedProduct,AssistedQuote,AssistedSource} from '../../../../shared/adminAssistedOrders';
import {assistanceReasonText,type AssistanceRequest} from '../../../../shared/checkoutAssistance';
import type {AdminOrderDetails} from '../../../../server/types/orders';
import type {AssistanceAttention} from '../../../../shared/adminAlerts';
const localPhone=(phone:string)=>validateAndNormalizeGhanaPhone(phone).formattedLocal??'';
const assistanceFilters={q:'',network:'',state:'',from:'',to:''};
type Summary={created:number;unresolved:number;converted:number;delivered:number;externalMinor:number;contributionMinor:number|null};
export function AdminAssistedOrders({token,onCreated,onOpenOrder,initialAssistance,attention,onCloseAssistance,onAssistanceChanged}:{
 token:string;onCreated:(o:AdminOrderDetails)=>void;onOpenOrder:(reference:string)=>void;
 initialAssistance?:string;attention?:AssistanceAttention|null;onCloseAssistance?:()=>void;onAssistanceChanged?:()=>void;
}){
 const [open,setOpen]=useState(false),[products,setProducts]=useState<AssistedProduct[]>([]),[productId,setProductId]=useState(''),[source,setSource]=useState<AssistedSource>('complimentary');
 const [customerSearch,setCustomerSearch]=useState(''),[customers,setCustomers]=useState<AdminCustomerProfile[]>([]),[customer,setCustomer]=useState<AdminCustomerProfile|null>(null),[name,setName]=useState(''),[phone,setPhone]=useState(''),[recipient,setRecipient]=useState(''),[reason,setReason]=useState(''),[externalReference,setExternalReference]=useState('');
 const [quote,setQuote]=useState<AssistedQuote|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [assistance,setAssistance]=useState<AssistanceRequest|null>(null),[assistanceOpen,setAssistanceOpen]=useState(initialAssistance!==undefined);
 const [rows,setRows]=useState<AssistanceRequest[]>([]);
 const [settings,setSettings]=useState<{available:boolean;revision:string}|null>(null),[assistanceError,setAssistanceError]=useState('');
 const [assistancePage,setAssistancePage]=useState(1),[assistanceBusy,setAssistanceBusy]=useState(false);
 const [received,setReceived]=useState('');
 const receivedMinor=/^\d{1,8}(?:\.\d{1,2})?$/.test(received.trim())?Math.round(Number(received)*100):null;
 const [checked,setChecked]=useState<(AssistedCheck & {key:string})|null>(null);
 const [summary,setSummary]=useState<Summary|null>(null);
 const initialFilters={...assistanceFilters,q:initialAssistance??'',state:initialAssistance?'':'open'};
 const [filters,setFilters]=useState(initialFilters),[applied,setApplied]=useState(initialFilters);
 const [collection,setCollection]=useState<AssistedCollectionStatus|null>(null);
 const [collectionPhone,setCollectionPhone]=useState(''),[collectionName,setCollectionName]=useState('');
 const [collectionAuthorized,setCollectionAuthorized]=useState(false);
 const [copyStatus,setCopyStatus]=useState(''),[manualCopy,setManualCopy]=useState('');
 const assistanceRead=useRef(0);
 useEffect(()=>{
   if(initialAssistance!==undefined)void loadAssistance(1,initialFilters);
   return ()=>{assistanceRead.current++;};
 },[token,initialAssistance]);
 useEffect(()=>{
   if(!checked)return;
   const timeout=window.setTimeout(()=>{setChecked(null);setManualCopy('');},Math.max(0,Date.parse(checked.expiresAt)-Date.now()));
   return ()=>window.clearTimeout(timeout);
 },[checked]);
 async function copyText(value:string){
   setManualCopy('');
   try{await navigator.clipboard.writeText(value);setCopyStatus('Copied.');}
   catch{setManualCopy(value);setCopyStatus('Select the text below to copy it.');}
 }
 async function saveCollection(){
   if(!collection)return;
   setAssistanceBusy(true);setAssistanceError('');
   try{
     const result=await operationsRequest<AssistedCollectionStatus>(token,'assisted/collection',{
       phone:collectionPhone,accountName:collectionName,authorized:collectionAuthorized,revision:collection.revision,
     });
     setCollection(result);setCollectionAuthorized(false);setCollectionPhone('');setCollectionName('');setChecked(null);
   }catch(e){setAssistanceError(e instanceof Error?e.message:'Could not save the collection account.');}
   finally{setAssistanceBusy(false);}
 }
 const [smsAvailable,setSmsAvailable]=useState(false);
 const [transactionalSms,setTransactionalSms]=useState(false);
 async function loadAssistance(page=1,selectedFilters=applied){
   const version=++assistanceRead.current;
   setAssistanceBusy(true);setAssistanceError('');
   const query=new URLSearchParams({...selectedFilters,page:String(page)});
   const [policy,requests,metrics,account]=await Promise.allSettled([
     operationsRequest(token,'assistance/status'),operationsRequest(token,'assistance?'+query),
     operationsRequest(token,'assistance/summary'),operationsRequest(token,'assisted/collection'),
   ]);
   if(version!==assistanceRead.current)return;
   if(policy.status==='fulfilled')setSettings(policy.value);else setAssistanceError(policy.reason.message);
   if(requests.status==='fulfilled'){setRows(requests.value.requests);setAssistancePage(page);}
   else {setRows([]);setAssistanceError(requests.reason.message);}
   setSummary(metrics.status==='fulfilled'?metrics.value.summary:null);
   setCollection(account.status==='fulfilled'?account.value:null);
   setAssistanceBusy(false);
 }
 async function changeAssistance(path:string,body:unknown){
   setAssistanceBusy(true);setAssistanceError('');
   try{await operationsRequest(token,path,body);}
   catch(e){
     await loadAssistance(assistancePage);
     setAssistanceError(e instanceof Error?e.message:'Could not update assistance.');
     onAssistanceChanged?.();
     return;
   }
   await loadAssistance(assistancePage);
   onAssistanceChanged?.();
 }
 const guard=useRef(false),request=useRef<string|null>(null);
 async function start(selected?:AssistanceRequest) {
   setOpen(true);setAssistance(selected??null);setError('');setBusy(true);setQuote(null);setConfirmed(false);request.current=null;
   setCustomer(null);setName('');setPhone('');setExternalReference('');setReceived('');setTransactionalSms(false);setSmsAvailable(false);setChecked(null);
   setCopyStatus('');setManualCopy('');setSource(selected?'admin_external':'complimentary');setRecipient(selected?.recipient??'');
   setReason(selected?'Checkout assistance '+selected.reference:'');
   try{
     const r=await operationsRequest(token,'assisted/catalogue');setProducts(r.products);setSmsAvailable(r.transactionalSmsAllowed===true);
     setProductId(selected?.productId??r.products[0]?.id??'');
     if(selected?.customerId){
       const {user}=await getAdminUserDetailsOnServer(token,selected.customerId);
       setCustomer(user);setName(user.name);setPhone(user.phone??'');
     }
   }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function search(){setBusy(true);setError('');try{const r=await getAdminUsersOnServer(token,{q:customerSearch,limit:10,page:1});setCustomers(r.users.filter(u=>u.role==='customer'&&u.status==='active'));}catch(e:any){setError(e.message);}finally{setBusy(false);}}
 const precheckKey=JSON.stringify([source,productId,recipient,customer?.id??null,assistance?.reference??null]);
 const currentPrecheck=useRef(precheckKey);
 currentPrecheck.current=precheckKey;
 const precheckInput={productId,recipient,customerId:customer?.id??null,...(assistance?{assistanceReference:assistance.reference}:{})};
 useEffect(()=>{setManualCopy('');setCopyStatus('');setTransactionalSms(false);},[precheckKey,phone]);
 async function precheck(copyInstructions=false){
   setBusy(true);setError('');setManualCopy('');setCopyStatus('');
   if(!copyInstructions)setChecked(null);
   try{
     const result=await operationsRequest<AssistedCheck>(token,'assisted/check',precheckInput);
     if(currentPrecheck.current!==precheckKey)return;
     setChecked({...result,key:precheckKey});
     if(copyInstructions){
       if(!checked||result.totalMinor!==checked.totalMinor||result.discountMinor!==checked.discountMinor){
         setError('The final amount changed. Review the new total before copying payment instructions.');
       }else if(result.paymentInstructions)await copyText(result.paymentInstructions);
       else setError('An authorized collection account is required.');
     }
   }catch(e:any){setChecked(null);setError(e.message);}finally{setBusy(false);}
 }
 async function review(){if(guard.current)return;guard.current=true;setBusy(true);setError('');setManualCopy('');try{const r=await operationsRequest(token,'assisted/quotes',{productId,source,customerId:customer?.id||null,customerName:name,customerPhone:phone,recipient,reason,...(source==='admin_external'?{externalReference,transactionalSms,externalReceivedMinor:receivedMinor}:{ }),...(assistance?{assistanceReference:assistance.reference}:{})});setQuote(r.quote);setConfirmed(false);request.current=crypto.randomUUID();}catch(e:any){setError(e.message);}finally{guard.current=false;setBusy(false);}}
 async function submit(){if(guard.current||!confirmed||!quote)return;guard.current=true;setBusy(true);setError('');try{const r=await operationsRequest(token,'assisted/orders',{quoteId:quote.id,requestId:request.current,confirmed:true});onCreated(r.order);setOpen(false);setQuote(null);setConfirmed(false);if(assistance){setAssistanceOpen(false);void loadAssistance(assistancePage);}}catch(e:any){setError(e.message);}finally{guard.current=false;setBusy(false);}}
 const label='block space-y-1 text-sm text-slate-300';
 const copyResult=<><p role="status" className="text-xs text-slate-300">{copyStatus}</p>
   {manualCopy&&<textarea aria-label="Text to copy" readOnly className={adminField} value={manualCopy}
     onFocus={event=>event.currentTarget.select()}/>}</>;
 const openCount=attention?.requests.length;
 return <><AdminButton onClick={()=>{setAssistanceOpen(true);void loadAssistance();}}>Checkout assistance{openCount?' ('+openCount+(attention?.hasMore?'+':'')+' open)':''}</AdminButton>
 {assistanceOpen&&!open&&<AdminSheet title="Checkout assistance" subtitle="Requests for staff support." onClose={()=>{setAssistanceOpen(false);if(initialAssistance!==undefined)onCloseAssistance?.();}}>
  <div className="space-y-3">
   {assistanceError&&<AdminError message={assistanceError}/>}
   {settings&&<div className="flex flex-wrap items-center gap-2"><span>Checkout fallback {settings.available?'available':'disabled'}</span>
    <AdminButton disabled={assistanceBusy} onClick={()=>void changeAssistance('assistance/status',{enabled:!settings.available,revision:settings.revision})}>
     {settings.available?'Disable fallback':'Enable fallback'}
    </AdminButton></div>}
   {collection&&<details>
    <summary className="min-h-10 cursor-pointer content-center">MTN MoMo collection account {collection.configured?'configured':'required for payment instructions'}</summary>
    <div className="space-y-2 pb-2">
     <label className={label}>Collection number<input inputMode="tel" className={adminField} value={collectionPhone} onChange={e=>setCollectionPhone(e.target.value)}/></label>
     <label className={label}>Verified account name<input className={adminField} maxLength={100} value={collectionName} onChange={e=>setCollectionName(e.target.value)}/></label>
     <label className="flex gap-2 text-sm"><input type="checkbox" checked={collectionAuthorized} onChange={e=>setCollectionAuthorized(e.target.checked)}/>I have verified this account is authorized to collect Mystery Hub payments.</label>
     <AdminButton disabled={assistanceBusy||!collectionAuthorized||!localPhone(collectionPhone)||!collectionName.trim()} onClick={()=>void saveCollection()}>Save collection account</AdminButton>
    </div>
   </details>}
   {summary&&<p className="text-sm text-slate-300">{summary.created} requests · {summary.unresolved} open · {summary.converted} authorized · {summary.delivered} delivered · {ghs(summary.externalMinor)} recorded externally{summary.contributionMinor!==null?' · '+ghs(summary.contributionMinor)+' contribution on deliveries with recorded costs and reserves':''}</p>}
   <form className="space-y-2" onSubmit={e=>{e.preventDefault();setApplied(filters);void loadAssistance(1,filters);}}>
    <label className={label}>Search assistance<input maxLength={120} className={adminField} placeholder="Reference, recipient or customer" value={filters.q} onChange={e=>setFilters({...filters,q:e.target.value})}/></label>
    <div className="grid grid-cols-2 gap-2">
     <label className={label}>Network<select className={adminField} value={filters.network} onChange={e=>setFilters({...filters,network:e.target.value})}>
      <option value="">All networks</option><option value="mtn">MTN</option><option value="telecel">Telecel</option><option value="airteltigo">AirtelTigo</option>
     </select></label>
     <label className={label}>Status<select className={adminField} value={filters.state} onChange={e=>setFilters({...filters,state:e.target.value})}>
      <option value="">All statuses</option><option value="open">Open requests</option><option value="new">New</option><option value="follow_up">Follow-up</option><option value="resolved">Resolved</option><option value="closed">Closed</option><option value="expired">Expired</option>
     </select></label>
     <label className={label}>From<input type="date" className={adminField} value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
     <label className={label}>Through<input type="date" className={adminField} value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
    </div>
    <AdminButton type="submit" disabled={assistanceBusy}>Apply filters</AdminButton>
    <AdminButton disabled={assistanceBusy} onClick={()=>void loadAssistance(assistancePage)}>Refresh requests</AdminButton>
   </form>
   {copyResult}
   {assistanceBusy&&<p role="status">Loading assistance…</p>}
   {!assistanceBusy&&!assistanceError&&!rows.length&&<p>No requests on this page.</p>}
   {rows.map(row=><article key={row.reference} className="space-y-2 rounded-lg border border-slate-700 p-3 text-sm">
    <p className="flex flex-wrap justify-between gap-2"><strong>{row.reference}</strong><span>{row.state.replace('_',' ')}</span></p>
    <p>{row.network.toUpperCase()} · {row.bundle} · {ghs(row.minor)} {row.currentPrice?'still listed':'at request time'}</p>
    {row.promotion&&<p>{row.promotion} at request time</p>}
    <p>{new Date(row.createdAt).toLocaleString('en-GH',{timeZone:'Africa/Accra'})} · {row.customerName||'Guest'}</p>
    <div className="flex flex-wrap items-center gap-2"><span>Bundle recipient {localPhone(row.recipient)}</span>
     <AdminButton onClick={()=>void copyText(localPhone(row.recipient))}>Copy recipient</AdminButton>
    </div>
    <p>{assistanceReasonText[row.reason]}</p>
    {row.attemptReference&&<AdminButton onClick={()=>{setAssistanceOpen(false);onOpenOrder(row.attemptReference!);}}>Original order {row.attemptReference}</AdminButton>}
    {row.resultReference&&<AdminButton onClick={()=>{setAssistanceOpen(false);onOpenOrder(row.resultReference!);}}>Assisted order {row.resultReference}</AdminButton>}
    {['new','follow_up'].includes(row.state)&&<div className="flex flex-wrap gap-2">
     {(row.attemptId||row.reason!=='payment_status')&&<AdminButton disabled={assistanceBusy} onClick={()=>void start(row)}>Check price and open assisted form</AdminButton>}
     {row.state==='new'&&<AdminButton disabled={assistanceBusy} onClick={()=>void changeAssistance('assistance/'+row.reference,{state:'follow_up'})}>Mark follow-up</AdminButton>}
     <AdminButton disabled={assistanceBusy} onClick={()=>void changeAssistance('assistance/'+row.reference,{state:'closed'})}>Close request</AdminButton>
    </div>}
   </article>)}
   <div className="flex gap-2">
    <AdminButton disabled={assistanceBusy||assistancePage===1} onClick={()=>void loadAssistance(assistancePage-1)}>Previous</AdminButton>
    <AdminButton disabled={assistanceBusy||rows.length<25} onClick={()=>void loadAssistance(assistancePage+1)}>Next</AdminButton>
   </div>
  </div>
 </AdminSheet>}
 <AdminButton onClick={()=>void start()}>Place assisted Data order</AdminButton>{open&&<AdminSheet title="Admin-assisted Data order" subtitle="A real supplier charge requires your explicit confirmation." onClose={()=>{if(!busy)setOpen(false);}}><div className="space-y-4">{error&&<AdminError message={error}/>}<p className="text-sm text-slate-400">Uses the existing supplier catalogue. No Paystack payment, Wallet debit or referral reward is created. Eligible accounts can use their Welcome Offer. Airtime/AFA assistance remains in its service-specific workflow.</p>{quote?<><h3 className="font-semibold">Review this exact authorization</h3><dl className="grid grid-cols-[auto_1fr] gap-2 text-sm"><dt>Bundle</dt><dd>{quote.product.name}</dd><dt>Recipient</dt><dd>{localPhone(quote.recipient)}</dd><dt>Customer</dt><dd>{quote.customerName||'Guest'} · {localPhone(quote.customerPhone)}</dd><dt>Source</dt><dd>{quote.source==='complimentary'?'Complimentary giveaway':'Externally collected · operator attested'}</dd><dt>Bundle price</dt><dd>{ghs(quote.product.retailMinor)}</dd>{!!quote.discountMinor&&<><dt>Welcome Offer</dt><dd>−{ghs(quote.discountMinor)}</dd></>}{quote.source==='admin_external'&&<><dt>Received</dt><dd>{ghs(quote.externalReceivedMinor??quote.product.retailMinor)}</dd></>}<dt>Supplier cost</dt><dd>{ghs(quote.product.supplierCostMinor)}</dd><dt>Contribution</dt><dd>{ghs((quote.source==='complimentary'?0:(quote.externalReceivedMinor??quote.product.retailMinor))-quote.product.supplierCostMinor)} before fees</dd><dt>Evidence</dt><dd className="break-words">{quote.externalReference||quote.reason}</dd></dl><p className="text-sm text-amber-200">Quote expires {new Date(quote.expiresAt).toLocaleTimeString()}. After a timeout, retry this same confirmation to inspect the original order; never create another order before checking it.</p><label className="flex gap-3 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>I checked the customer, recipient, source and cost. I authorize one supplier wallet charge. {quote.source==='admin_external'&&'The external payment evidence is genuine; it is not Paystack verification.'}</label><div className="flex flex-wrap gap-2"><AdminButton busy={busy} disabled={!confirmed} onClick={()=>void submit()}>Authorize one supplier order</AdminButton><AdminButton disabled={busy} onClick={()=>{setQuote(null);setConfirmed(false);request.current=null;}}>Edit details</AdminButton></div></>:<><label className={label}>Available Data bundle<select className={adminField} value={productId} disabled={busy||!!assistance} onChange={e=>setProductId(e.target.value)}>{products.map(p=><option key={p.id} value={p.id}>{p.name} · retail {ghs(p.retailMinor)} · supplier {ghs(p.supplierCostMinor)}</option>)}</select></label><label className={label}>Order source<select className={adminField} value={source} disabled={busy||!!assistance} onChange={e=>setSource(e.target.value as AssistedSource)}><option value="complimentary">Complimentary / giveaway</option><option value="admin_external">Payment collected externally</option></select></label>{!assistance&&<details><summary className="min-h-11 cursor-pointer text-sm">Find a registered customer (optional)</summary><div className="flex gap-2"><input aria-label="Find customer" className={adminField} value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Name, phone or email"/><AdminButton busy={busy} disabled={customerSearch.trim().length<2} onClick={()=>void search()}>Search</AdminButton></div>{customers.map(u=><button key={u.id} className="block min-h-11 w-full border-b border-slate-800 text-left text-sm" disabled={busy} onClick={()=>{setCustomer(u);setName(u.name);setPhone(u.phone||'');}}>{u.name} · {u.phone||u.email}</button>)}{customer&&<p className="py-2 text-sm">Linked: {customer.name} <button className="underline" disabled={busy} onClick={()=>setCustomer(null)}>Use separate contact instead</button></p>}</details>}<label className={label}>Customer name (optional for guests)<input className={adminField} value={name} disabled={busy||!!customer} maxLength={100} onChange={e=>setName(e.target.value)}/></label><label className={label}>Customer contact number<input className={adminField} value={phone} disabled={busy||Boolean(customer?.phone)} inputMode="tel" onChange={e=>setPhone(e.target.value)}/></label><label className={label}>Bundle recipient<input className={adminField} value={recipient} disabled={busy||!!assistance} inputMode="tel" onChange={e=>setRecipient(e.target.value)}/></label>{source==='admin_external'&&<div className="space-y-2 text-sm text-slate-300">
  <p>Confirm recipient eligibility and the actual total with the customer before requesting an external payment. Independently verify receipt before authorizing an order.</p>
  <AdminButton disabled={busy||!productId||!recipient} onClick={()=>void precheck()}>Check eligibility and price</AdminButton>
  {checked?.key===precheckKey&&<>
    <p role="status">Current assisted total {ghs(checked.totalMinor)}{checked.discountMinor>0?' including '+ghs(checked.discountMinor)+' off with the Welcome Offer':''}. Eligibility and price are checked again before authorization.</p>
    {checked.paymentInstructions?<AdminButton disabled={busy} onClick={()=>void precheck(true)}>Copy payment instructions</AdminButton>:<p>Set up the authorized MTN MoMo account in Checkout assistance to copy payment instructions.</p>}
    {copyResult}
  </>}
 </div>}
 {source==='admin_external'&&<label className={label}>Verified amount received (GH₵)<input className={adminField} inputMode="decimal" value={received} disabled={busy} onChange={e=>setReceived(e.target.value)}/></label>}
 {source==='admin_external'&&<label className={label}>External payment reference / evidence<input className={adminField} value={externalReference} disabled={busy} maxLength={160} onChange={e=>setExternalReference(e.target.value)}/></label>}{source==='admin_external'&&smsAvailable&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={transactionalSms} disabled={busy} onChange={e=>setTransactionalSms(e.target.checked)}/>The buyer confirmed that the contact number may receive updates for this order.</label>}
 <label className={label}>Reason and source evidence<textarea className={adminField} value={reason} disabled={busy} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label><AdminButton busy={busy} disabled={!productId||!phone||!recipient||reason.trim().length<10||source==='admin_external'&&(checked?.key!==precheckKey||receivedMinor!==checked?.totalMinor||!externalReference.trim())} onClick={()=>void review()}>Check availability and review quote</AdminButton></>}</div></AdminSheet>}</>;
}
export function assistedReply(order:AdminOrderDetails,tracking=false) {
 const accepted=Boolean(order.supplier_order_id&&order.submitted_at);
 const delivered=Boolean(accepted&&order.status==='delivered'&&order.delivered_at&&!order.manual_review);
 if(tracking)return `Order reference: ${order.public_reference}\nTrack your order at https://${BUSINESS_CONFIG.domain}/orders#mh-track-order using that reference.`;
 if(order.payment_provider!=='admin_external'||order.payment_status!=='recorded'||order.manual_review||
    ['failed','refunded','refund_pending','cancelled','expired'].includes(order.status))return null;
 const product=order.product_name_snapshot;
 const update=delivered?`Your ${product} order was confirmed delivered.`:accepted
   ?`We received your payment and your ${product} order was submitted for processing.`
   :`We received your payment for ${product}. We'll update you once supplier submission is confirmed.`;
 return `Hello!\n\n${update}\n\nOrder reference: ${order.public_reference}\n\nThank you for choosing Mystery Hub!`;
}

export function AdminAssistedEvidence({order,token}:{order:AdminOrderDetails;token:string}){
 const [quote,setQuote]=useState<AssistedQuote|null>(null),[error,setError]=useState('');
 const [manual,setManual]=useState(''),[copyState,setCopyState]=useState('');
 useEffect(()=>{let active=true;setQuote(null);setError('');setManual('');setCopyState('');operationsRequest(token,`assisted/orders/${encodeURIComponent(order.id)}`).then(r=>{if(active)setQuote(r.authorization.snapshot);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[order.id,token]);
 async function copy(value:string) {
   setManual('');
   try{await navigator.clipboard.writeText(value);setCopyState('Copied.');}
   catch{setManual(value);setCopyState('Select and copy the message below.');}
 }
 const reply=assistedReply(order);
 return <AdminPanel title="Assisted authorization">{error?<AdminError message={error}/>:!quote?<p role="status">Loading authorization…</p>:<div className="space-y-2 text-sm">
  <p>{quote.source==='complimentary'?'Complimentary · no customer payment':'External payment · operator recorded'}</p>
  <p>Authorized by {quote.actorId} · {new Date(quote.createdAt).toLocaleString()}</p>
  <p>Customer: {quote.customerName||'Guest'} · {localPhone(quote.customerPhone)}</p>
  <p>Reason: {quote.reason}</p>
  {quote.externalReference&&<p className="break-words">External evidence/reference: {quote.externalReference}</p>}
  <p>Reviewed supplier cost: {ghs(quote.product.supplierCostMinor)}. Actual recorded cost appears with the supplier result.</p>
  <div className="flex flex-wrap gap-2">
   {reply&&<AdminButton onClick={()=>void copy(reply)}>Copy customer update</AdminButton>}
   <AdminButton onClick={()=>void copy(assistedReply(order,true)!)}>Copy tracking instructions</AdminButton>
  </div>
  <p role="status">{copyState}</p>
  {manual&&<textarea readOnly value={manual} onFocus={event=>event.currentTarget.select()} aria-label="Customer reply" className={adminField}/>}
 </div>}</AdminPanel>;
}

const smsStage:Record<string,string>={order_processing:'Processing',order_delivered:'Delivered order',delivery_attention:'Delivery attention',payment_confirmed:'Payment confirmation',refund_initiated:'Refund initiated',refund_completed:'Refund confirmed'};
const smsState:Record<string,string>={draft:'Prepared',queued:'Queued',submission_started:'Submission started',accepted:'Accepted by provider',delivered:'Provider reports SMS delivered',not_delivered:'SMS undelivered',prohibited:'Blocked by provider',failed:'Provider rejected or failed',uncertain:'Submission outcome uncertain',cancelled:'Cancelled',expired:'Expired'};
type OrderSms={messages:{id:string;stage:string;state:string;destination:string|null;providerIdRecorded:boolean;providerStatus:string|null;errorCode:string|null;createdAt:string;updatedAt:string}[];reason:string|null;sandbox?:boolean};
export function AdminOrderSms({id,token,updatedAt}:{id:string;token:string;updatedAt:string}){
 const [data,setData]=useState<OrderSms|null>(null),[error,setError]=useState(''),[revision,refresh]=useState(0);
 useEffect(()=>{
   let active=true;
   setData(null);setError('');
   operationsRequest<OrderSms>(token,`orders/${encodeURIComponent(id)}/sms`).then(result=>{if(active)setData(result);}).catch(()=>{if(active)setError('SMS history could not load.');});
   return()=>{active=false;};
 },[id,token,updatedAt,revision]);
 return <AdminPanel title="Order SMS" actions={<AdminButton onClick={()=>refresh(x=>x+1)}>Refresh SMS history</AdminButton>}>
  {error?<AdminError message={error}/>:!data?<p role="status">Loading SMS history…</p>:<div className="space-y-2 text-sm">
   {data.reason&&<p>{data.reason}</p>}
   {data.sandbox&&<p>Sandbox mode. Handset delivery is not verified here.</p>}
   {!data.messages.length&&!data.reason&&<p>No transactional SMS recorded for this order yet.</p>}
   {data.messages.map(message=><article key={message.id} className="rounded-lg border border-slate-700 p-2">
    <p><strong>{smsStage[message.stage]??'Transactional update'}</strong> · {message.destination??'Destination removed'}</p>
    <p>{smsState[message.state]??'Unknown'}{message.providerIdRecorded?' · Provider ID recorded':''}</p>
    {message.errorCode&&<p className="break-words">{message.errorCode==='VALIDATION_FIELD:message'?'Arkesel rejected the message field.':message.errorCode==='VALIDATION'?'Arkesel rejected this submission without a field-level reason.':message.errorCode.replaceAll('_',' ')}</p>}
    <p className="text-xs text-slate-400">Updated {new Date(message.updatedAt).toLocaleString('en-GH',{timeZone:'Africa/Accra'})}</p>
   </article>)}
  </div>}
 </AdminPanel>;
}
