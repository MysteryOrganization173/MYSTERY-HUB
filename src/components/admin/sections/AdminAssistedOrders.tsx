import React,{useEffect,useRef,useState} from 'react';
import {BUSINESS_CONFIG} from '../../../config/business';
import {operationsRequest} from '../../../services/adminOperationsApi';
import {getAdminUserDetailsOnServer,getAdminUsersOnServer,type AdminCustomerProfile} from '../../../services/apiClient';
import {AdminPanel,AdminSheet,AdminButton,AdminError,adminField,ghs} from '../ui/AdminUi';
import {validateAndNormalizeGhanaPhone} from '../../../../server/utils/phone';
import type {AssistedCheck,AssistedCollectionStatus,AssistedProduct,AssistedQuote,AssistedSource} from '../../../../shared/adminAssistedOrders';
import {assistanceReasonText,type AssistanceRequest} from '../../../../shared/checkoutAssistance';
import type {AdminOrderDetails} from '../../../../server/types/orders';
const localPhone=(phone:string)=>validateAndNormalizeGhanaPhone(phone).formattedLocal??'';
const assistanceFilters={q:'',network:'',state:'',from:'',to:''};
type Summary={created:number;unresolved:number;converted:number;delivered:number;externalMinor:number;contributionMinor:number|null};
export function AdminAssistedOrders({token,onCreated,onOpenOrder}:{token:string;onCreated:(o:AdminOrderDetails)=>void;onOpenOrder:(reference:string)=>void}){
 const [open,setOpen]=useState(false),[products,setProducts]=useState<AssistedProduct[]>([]),[productId,setProductId]=useState(''),[source,setSource]=useState<AssistedSource>('admin_external');
 const [customerSearch,setCustomerSearch]=useState(''),[customers,setCustomers]=useState<AdminCustomerProfile[]>([]),[customer,setCustomer]=useState<AdminCustomerProfile|null>(null),[name,setName]=useState(''),[phone,setPhone]=useState(''),[recipient,setRecipient]=useState(''),[reason,setReason]=useState(''),[externalReference,setExternalReference]=useState('');
 const [quote,setQuote]=useState<AssistedQuote|null>(null),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [assistance,setAssistance]=useState<AssistanceRequest|null>(null),[assistanceOpen,setAssistanceOpen]=useState(false);
 const [rows,setRows]=useState<AssistanceRequest[]>([]);
 const [settings,setSettings]=useState<{available:boolean;revision:string}|null>(null),[assistanceError,setAssistanceError]=useState('');
 const [assistancePage,setAssistancePage]=useState(1),[assistanceBusy,setAssistanceBusy]=useState(false);
 const [received,setReceived]=useState('');
 const receivedMinor=/^\d{1,8}(?:\.\d{1,2})?$/.test(received.trim())?Math.round(Number(received)*100):null;
 const [checked,setChecked]=useState<(AssistedCheck & {key:string})|null>(null);
 const [summary,setSummary]=useState<Summary|null>(null);
 const [filters,setFilters]=useState(assistanceFilters),[applied,setApplied]=useState(assistanceFilters);
 const [collection,setCollection]=useState<AssistedCollectionStatus|null>(null);
 const [collectionPhone,setCollectionPhone]=useState(''),[collectionName,setCollectionName]=useState('');
 const [collectionAuthorized,setCollectionAuthorized]=useState(false);
 const [copyStatus,setCopyStatus]=useState(''),[manualCopy,setManualCopy]=useState('');
 const assistanceRead=useRef(0);
 useEffect(()=>{
   let current=true;
   operationsRequest(token,'assistance/summary').then(r=>{if(current)setSummary(r.summary);}).catch(()=>{});
   return ()=>{current=false;assistanceRead.current++;};
 },[token]);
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
   try{await operationsRequest(token,path,body);await loadAssistance(assistancePage);}
   catch(e){setAssistanceError(e instanceof Error?e.message:'Could not update assistance.');setAssistanceBusy(false);}
 }
 const guard=useRef(false),request=useRef<string|null>(null);
 async function loadCatalogue(selected?:AssistanceRequest,keepProduct='') {
   setBusy(true);setError('');setChecked(null);setManualCopy('');setCopyStatus('');
   try{
     const r=await operationsRequest(token,'assisted/catalogue');
     setProducts(r.products);setSmsAvailable(r.transactionalSmsAllowed===true);
     setProductId(selected?.productId||keepProduct||r.products[0]?.id||'');
     if(selected?.customerId){
       const {user}=await getAdminUserDetailsOnServer(token,selected.customerId);
       setCustomer(user);setName(user.name);setPhone(user.phone??'');
     }
   }catch(e){setError(failure(e));}finally{setBusy(false);}
 }
 async function start(selected?:AssistanceRequest) {
   setOpen(true);setAssistance(selected??null);setQuote(null);request.current=null;
   setProducts([]);setProductId('');setCustomers([]);setCustomerSearch('');
   setCustomer(null);setName('');setPhone('');setExternalReference('');setReceived('');
   setTransactionalSms(false);setSmsAvailable(false);setSource('admin_external');
   setRecipient(selected?.recipient??'');setReason('');
   await loadCatalogue(selected);
 }
 async function search(){setBusy(true);setError('');try{const r=await getAdminUsersOnServer(token,{q:customerSearch,limit:10,page:1});setCustomers(r.users.filter(u=>u.role==='customer'&&u.status==='active'));}catch(e:any){setError(failure(e));}finally{setBusy(false);}}
 const precheckKey=JSON.stringify([source,productId,recipient,customer?.id??null,assistance?.reference??null]);
 const currentPrecheck=useRef(precheckKey);
 currentPrecheck.current=precheckKey;
 const precheckInput={productId,recipient,customerId:assistance?.customerId??customer?.id??null,...(assistance?{assistanceReference:assistance.reference}:{})};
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
   }catch(e:any){setChecked(null);setError(failure(e));}finally{setBusy(false);}
 }
 const product=products.find(item=>item.id===productId);
 const missingAccount=!!assistance?.customerId&&!customer;
 const external=source==='admin_external';
 const current=checked?.key===precheckKey?checked:null;
 const problem=!product?'Choose an available package.':!localPhone(recipient)?'Enter a valid Ghana recipient number.':
   phone.trim()&&!localPhone(phone)?'Check the contact number or leave it blank to use the recipient.':
   external&&(!receivedMinor||receivedMinor<=0)?'Enter the amount received in cedis, with up to two decimal places.':
   external&&!externalReference.trim()?'Enter the transaction reference on the payment receipt.':'';
 const errorBox=useRef<HTMLDivElement>(null);
 const reviewHeading=useRef<HTMLHeadingElement>(null);
 useEffect(()=>{if(open&&error)errorBox.current?.focus();},[open,error,busy]);
 useEffect(()=>{if(quote)reviewHeading.current?.focus();},[quote]);
 function failure(error:unknown) {
   return error instanceof Error&&!(error instanceof TypeError)?error.message:'Connection interrupted. Check your connection and try again.';
 }
 async function review(){
   if(guard.current)return;
   if(problem){setError(problem);errorBox.current?.focus();return;}
   guard.current=true;setBusy(true);setError('');setManualCopy('');
   try{
     const id=crypto.randomUUID();
     const r=await operationsRequest(token,'assisted/quotes',{
       ...precheckInput,source,customerName:name,customerPhone:phone,reason,
       ...(external?{externalReference,transactionalSms,externalReceivedMinor:receivedMinor}:{}),
     });
     setQuote(r.quote);request.current=id;
   }catch(e){setError(failure(e));setChecked(null);}
   finally{guard.current=false;setBusy(false);}
 }
 async function submit(){
   if(guard.current||!quote||!request.current)return;
   guard.current=true;setBusy(true);setError('');
   try{
     const r=await operationsRequest(token,'assisted/orders',{
       quoteId:quote.id,requestId:request.current,confirmed:true,refreshIfUnchanged:true,
     });
     onCreated(r.order);setOpen(false);setQuote(null);
     if(assistance){setAssistanceOpen(false);void loadAssistance(assistancePage);}
   }catch(e){setError(failure(e));}
   finally{guard.current=false;setBusy(false);}
 }
 const label='block space-y-1 text-sm text-slate-300';
 const copyResult=<><p role="status" className="text-xs text-slate-300">{copyStatus}</p>
   {manualCopy&&<textarea aria-label="Text to copy" readOnly className={adminField} value={manualCopy}
     onFocus={event=>event.currentTarget.select()}/>}</>;
 return <><AdminButton onClick={()=>{setAssistanceOpen(true);void loadAssistance();}}>Checkout assistance{summary?.unresolved ? ' ('+summary.unresolved+' open)' : ''}</AdminButton>
 {assistanceOpen&&!open&&<AdminSheet title="Checkout assistance" subtitle="Requests for support, with no payment recorded." onClose={()=>setAssistanceOpen(false)}>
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
      <option value="">All statuses</option><option value="new">New</option><option value="follow_up">Follow-up</option><option value="resolved">Resolved</option><option value="closed">Closed</option><option value="expired">Expired</option>
     </select></label>
     <label className={label}>From<input type="date" className={adminField} value={filters.from} onChange={e=>setFilters({...filters,from:e.target.value})}/></label>
     <label className={label}>Through<input type="date" className={adminField} value={filters.to} onChange={e=>setFilters({...filters,to:e.target.value})}/></label>
    </div>
    <AdminButton type="submit" disabled={assistanceBusy}>Apply filters</AdminButton>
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
 <AdminButton onClick={()=>void start()}>Place assisted Data order</AdminButton>
 {open&&<AdminSheet title="Admin-assisted Data order" busy={busy}
   subtitle={assistance?'Assistance request '+assistance.reference:'Review live availability and cost before ordering.'}
   onClose={()=>setOpen(false)}
   footer={quote?<div className="flex flex-wrap gap-2">
     <AdminButton variant="primary" busy={busy} onClick={()=>void submit()}>Authorize one supplier order</AdminButton>
     <AdminButton disabled={busy} onClick={()=>{setQuote(null);setError('');request.current=null;void loadCatalogue(assistance??undefined,productId);}}>Edit details</AdminButton>
   </div>:<AdminButton className="w-full" variant="primary" busy={busy} disabled={!products.length||missingAccount} onClick={()=>void review()}>Check availability and review quote</AdminButton>}>
  <div className="space-y-4 text-sm text-slate-300">
   {error&&<div ref={errorBox} tabIndex={-1}><AdminError message={error}/></div>}
   {quote?<div className="space-y-4">
    <h3 tabIndex={-1} ref={reviewHeading} className="font-semibold text-white">Review this order</h3>
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-2 rounded-xl bg-slate-900 p-4 [overflow-wrap:anywhere]">
     <dt>Bundle</dt><dd>{quote.product.name}</dd>
     <dt>Recipient</dt><dd>{localPhone(quote.recipient)}</dd>
     <dt>Customer</dt><dd>{quote.customerName||'Guest'} · {localPhone(quote.customerPhone)}</dd>
     <dt>Source</dt><dd>{quote.source==='complimentary'?'Complimentary · no payment':'External payment'}</dd>
     <dt>Retail price</dt><dd>{ghs(quote.product.retailMinor)}</dd>
     {!!quote.discountMinor&&<><dt>Welcome Offer</dt><dd>−{ghs(quote.discountMinor)}</dd></>}
     {quote.source==='admin_external'&&<>
       <dt>Received</dt><dd>{ghs(quote.externalReceivedMinor!)}</dd>
       <dt>Reference</dt><dd>{quote.externalReference}</dd>
       <dt>Buyer SMS</dt><dd>{quote.transactionalSms?'Requested':'Off'}</dd>
     </>}
     <dt>Supplier cost</dt><dd>{ghs(quote.product.supplierCostMinor)}</dd>
     <dt>Contribution</dt><dd>{ghs((quote.externalReceivedMinor??0)-quote.product.supplierCostMinor)} before fees</dd>
    </dl>
    {reason.trim()&&<p className="break-words">{reason}</p>}
    <p>We recheck availability, price and cost when you authorize. Changed terms require a new review.</p>
    <p className="text-amber-200">Authorization charges the supplier wallet once. {quote.source==='admin_external'&&'By authorizing, you confirm that you independently verified this receipt.'}</p>
    {error&&<p>If the result is uncertain, check Orders or retry this same authorization. A saved order will reopen without a second submission. Only edit details after ruling out an existing order.</p>}
   </div>:<>
    {busy&&!products.length?<p role="status">Checking catalogue…</p>:<>
     {(!product||missingAccount)&&<p role="alert" className="text-amber-200">{missingAccount?'Linked customer unavailable. Reload before continuing.':'Package unavailable. Refresh or choose an available package.'}</p>}
     <div className="flex items-center justify-between gap-2">
      <label htmlFor="assisted-package" className="text-white font-medium">Network and package</label>
      <button type="button" className="min-h-10 text-emerald-300" disabled={busy} onClick={()=>void loadCatalogue(assistance??undefined,productId)}>Refresh catalogue</button>
     </div>
     <select id="assisted-package" className={adminField} value={productId} disabled={busy||!!assistance} onChange={e=>setProductId(e.target.value)}>
      {!product&&<option value={productId}>Choose an available package</option>}
      {products.map(p=><option key={p.id} value={p.id}>{p.name} · {ghs(p.retailMinor)}</option>)}
     </select>
     {product&&<p className="text-xs">Retail {ghs(product.retailMinor)} · Supplier {ghs(product.supplierCostMinor)}</p>}
    </>}
    <label className={label}>Bundle recipient<input className={adminField} value={recipient} disabled={busy||!!assistance} inputMode="tel" placeholder="Ghana mobile number" onChange={e=>setRecipient(e.target.value)}/></label>
    {customer&&<p>Linked customer · {customer.name} {customer.phone&&localPhone(customer.phone)}
      {!assistance&&<button className="ml-2 underline" disabled={busy} onClick={()=>{setCustomer(null);setName('');setPhone('');}}>Unlink</button>}
    </p>}
    {(!customer||!customer.phone)&&<details className="space-y-2">
     <summary className="cursor-pointer py-2">{name||phone?'Customer details':'Customer details (optional)'}</summary>
     {!assistance&&!customer&&<>
      <div className="flex gap-2"><input aria-label="Find customer" className={adminField} disabled={busy} value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Name, phone or email"/>
       <AdminButton disabled={busy} onClick={()=>{if(customerSearch.trim().length<2)setError('Enter at least two characters to search for an account.');else void search();}}>Search</AdminButton></div>
      {customers.map(u=><button key={u.id} className="block min-h-11 w-full border-b border-slate-800 text-left text-sm" disabled={busy} onClick={()=>{setCustomer(u);setName(u.name);setPhone(u.phone||'');}}>{u.name} · {u.phone||u.email}</button>)}
     </>}
     {!customer&&<label className={label}>Customer name<input className={adminField} value={name} disabled={busy} maxLength={100} onChange={e=>setName(e.target.value)}/></label>}
     <label className={label}>Contact number<input className={adminField} value={phone} placeholder="Defaults to recipient" disabled={busy} inputMode="tel" onChange={e=>setPhone(e.target.value)}/></label>
    </details>}
    <label className={label}>Payment source<select className={adminField} value={source} disabled={busy||!!assistance} onChange={e=>setSource(e.target.value as AssistedSource)}>
     <option value="admin_external">Payment collected externally</option>
     <option value="complimentary">Complimentary · no customer payment</option>
    </select></label>
    {external?<div className="space-y-3 rounded-xl border border-slate-700 p-3">
     <p>Before collecting money, check eligibility and the current total. Verify the actual receipt in your collection account.</p>
     <AdminButton disabled={busy} onClick={()=>void precheck()}>Check eligibility and price</AdminButton>
     {current&&<>
      <p role="status">Current total {ghs(current.totalMinor)}{current.discountMinor>0?' including '+ghs(current.discountMinor)+' off with the Welcome Offer':''}.</p>
      {current.paymentInstructions?<AdminButton disabled={busy} onClick={()=>void precheck(true)}>Copy payment instructions</AdminButton>:<p>Set up the authorized MTN MoMo account in Checkout assistance to copy payment instructions.</p>}
      {copyResult}
     </>}
     <div className="grid gap-3 sm:grid-cols-2">
      <label className={label}>Amount received (GH₵)<input className={adminField} inputMode="decimal" value={received} disabled={busy} onChange={e=>setReceived(e.target.value)}/></label>
      <label className={label}>Transaction reference<input className={adminField} value={externalReference} disabled={busy} maxLength={160} onChange={e=>setExternalReference(e.target.value)}/></label>
     </div>
     <p className="text-xs">Paste the transaction ID from the original receipt. Keep PINs and one-time codes private.</p>
     {current&&receivedMinor!==null&&current.totalMinor!==receivedMinor&&<p role="alert" className="text-amber-200">Received {ghs(receivedMinor)} · expected {ghs(current.totalMinor)}. Recheck the receipt before continuing.</p>}
     {smsAvailable&&<label className="flex gap-2"><input type="checkbox" checked={transactionalSms} disabled={busy} onChange={e=>setTransactionalSms(e.target.checked)}/>The buyer agreed to receive order updates at {localPhone(phone||recipient)||'the contact number'}.</label>}
    </div>:<p>The business covers the supplier cost. No customer payment, wallet debit or referral reward will be recorded.</p>}
    <label className={label}>Note (optional)<input className={adminField} value={reason} disabled={busy} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label>
   </>}
  </div>
 </AdminSheet>}</>;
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
  {order.failure_reason==='supplier_submission_uncertain'&&<AdminError message="Supplier acceptance is uncertain. Check this order and reconcile with the supplier before taking further action. Do not submit a replacement."/>}
  <p>{quote.source==='complimentary'?'Complimentary · no customer payment':'External payment · operator recorded'}</p>
  <p>Authorized by {quote.actorId} · {new Date(order.created_at).toLocaleString()}</p>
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
