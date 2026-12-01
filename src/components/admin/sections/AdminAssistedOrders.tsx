import React,{useEffect,useRef,useState} from 'react';
import {operationsRequest} from '../../../services/adminOperationsApi';
import {getAdminUserDetailsOnServer,getAdminUsersOnServer,type AdminCustomerProfile} from '../../../services/apiClient';
import {AdminPanel,AdminSheet,AdminButton,AdminError,adminField,ghs} from '../ui/AdminUi';
import type {AssistedProduct,AssistedQuote,AssistedSource} from '../../../../shared/adminAssistedOrders';
import {assistanceReasonText,type AssistanceRequest} from '../../../../shared/checkoutAssistance';
import type {AdminOrderDetails} from '../../../../server/types/orders';
export function AdminAssistedOrders({token,onCreated}:{token:string;onCreated:(o:AdminOrderDetails)=>void}){
 const [open,setOpen]=useState(false),[products,setProducts]=useState<AssistedProduct[]>([]),[productId,setProductId]=useState(''),[source,setSource]=useState<AssistedSource>('complimentary');
 const [customerSearch,setCustomerSearch]=useState(''),[customers,setCustomers]=useState<AdminCustomerProfile[]>([]),[customer,setCustomer]=useState<AdminCustomerProfile|null>(null),[name,setName]=useState(''),[phone,setPhone]=useState(''),[recipient,setRecipient]=useState(''),[reason,setReason]=useState(''),[externalReference,setExternalReference]=useState('');
 const [quote,setQuote]=useState<AssistedQuote|null>(null),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const [assistance,setAssistance]=useState<AssistanceRequest|null>(null),[assistanceOpen,setAssistanceOpen]=useState(false);
 const [rows,setRows]=useState<(AssistanceRequest & {attemptReference?:string})[]>([]);
 const [settings,setSettings]=useState<{available:boolean;revision:string}|null>(null),[assistanceError,setAssistanceError]=useState('');
 const [assistancePage,setAssistancePage]=useState(1),[assistanceBusy,setAssistanceBusy]=useState(false);
 const [received,setReceived]=useState('');
 const receivedMinor=/^\d{1,8}(?:\.\d{1,2})?$/.test(received.trim())?Math.round(Number(received)*100):null;
 const [checked,setChecked]=useState<{key:string;price:number}|null>(null);
 const [smsAvailable,setSmsAvailable]=useState(false);
 const [transactionalSms,setTransactionalSms]=useState(false);
 async function loadAssistance(page=1){
   setAssistanceBusy(true);setAssistanceError('');
   const [policy,requests]=await Promise.allSettled([
     operationsRequest(token,'assistance/status'),operationsRequest(token,'assistance?page='+page),
   ]);
   if(policy.status==='fulfilled')setSettings(policy.value);else setAssistanceError(policy.reason.message);
   if(requests.status==='fulfilled'){setRows(requests.value.requests);setAssistancePage(page);}
   else setAssistanceError('Private request storage is unavailable. Existing assisted orders are still available.');
   setAssistanceBusy(false);
 }
 async function changeAssistance(path:string,body:unknown){
   setAssistanceBusy(true);setAssistanceError('');
   try{await operationsRequest(token,path,body);await loadAssistance(assistancePage);}
   catch(e){setAssistanceError(e instanceof Error?e.message:'Could not update assistance.');setAssistanceBusy(false);}
 }
 const guard=useRef(false),request=useRef<string|null>(null);
 async function start(selected?:AssistanceRequest) {
   setOpen(true);setAssistance(selected??null);setError('');setBusy(true);setQuote(null);setConfirmed(false);request.current=null;
   setCustomer(null);setName('');setPhone('');setExternalReference('');setReceived('');setTransactionalSms(false);setSmsAvailable(false);setChecked(null);
   setSource(selected?'admin_external':'complimentary');setRecipient(selected?.recipient??'');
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
 const precheckKey=JSON.stringify([productId,recipient,customer?.id??null,assistance?.reference??null]);
 async function precheck(){
   setBusy(true);setError('');setChecked(null);
   try{
     const result=await operationsRequest(token,'assisted/check',{productId,recipient,customerId:customer?.id??null,
       ...(assistance?{assistanceReference:assistance.reference}:{})});
     setChecked({key:precheckKey,price:result.product.retailMinor});
   }catch(e:any){setError(e.message);}finally{setBusy(false);}
 }
 async function review(){if(guard.current)return;guard.current=true;setBusy(true);setError('');try{const r=await operationsRequest(token,'assisted/quotes',{productId,source,customerId:customer?.id||null,customerName:name,customerPhone:phone,recipient,reason,...(source==='admin_external'?{externalReference,transactionalSms,externalReceivedMinor:receivedMinor}:{ }),...(assistance?{assistanceReference:assistance.reference}:{})});setQuote(r.quote);setConfirmed(false);request.current=crypto.randomUUID();}catch(e:any){setError(e.message);}finally{guard.current=false;setBusy(false);}}
 async function submit(){if(guard.current||!confirmed||!quote)return;guard.current=true;setBusy(true);setError('');try{const r=await operationsRequest(token,'assisted/orders',{quoteId:quote.id,requestId:request.current,confirmed:true});onCreated(r.order);setOpen(false);setQuote(null);setConfirmed(false);if(assistance)void loadAssistance(assistancePage);}catch(e:any){setError(e.message);}finally{guard.current=false;setBusy(false);}}
 const label='block space-y-1 text-sm text-slate-300';
 return <><AdminButton onClick={()=>{setAssistanceOpen(true);void loadAssistance();}}>Checkout assistance</AdminButton>
 {assistanceOpen&&!open&&<AdminSheet title="Checkout assistance" subtitle="Requests for support, with no payment recorded." onClose={()=>setAssistanceOpen(false)}>
  <div className="space-y-3">
   {assistanceError&&<AdminError message={assistanceError}/>}
   {settings&&<div className="flex flex-wrap items-center gap-2"><span>Checkout fallback {settings.available?'available':'disabled'}</span>
    <AdminButton disabled={assistanceBusy} onClick={()=>void changeAssistance('assistance/status',{enabled:!settings.available,revision:settings.revision})}>
     {settings.available?'Disable fallback':'Enable fallback'}
    </AdminButton></div>}
   {assistanceBusy&&<p role="status">Loading assistance…</p>}
   {!assistanceBusy&&!assistanceError&&!rows.length&&<p>No requests on this page.</p>}
   {rows.map(row=><article key={row.reference} className="space-y-2 rounded-lg border border-slate-700 p-3 text-sm">
    <p className="flex flex-wrap justify-between gap-2"><strong>{row.reference}</strong><span>{row.state.replace('_',' ')}</span></p>
    <p>{row.network.toUpperCase()} · {row.bundle} · {row.recipient} · {ghs(row.minor)} at request time</p>
    <p>{assistanceReasonText[row.reason]}</p>
    {row.attemptReference&&<p>Original order {row.attemptReference}</p>}
    {row.orderId&&<p>Assisted order authorized. Check Orders for delivery.</p>}
    {['new','follow_up'].includes(row.state)&&<div className="flex flex-wrap gap-2">
     {!row.attemptId&&row.reason!=='payment_status'&&<AdminButton disabled={assistanceBusy} onClick={()=>void start(row)}>Use assisted order form</AdminButton>}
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
 <AdminButton onClick={()=>void start()}>Place assisted Data order</AdminButton>{open&&<AdminSheet title="Admin-assisted Data order" subtitle="A real supplier charge requires your explicit confirmation." onClose={()=>{if(!busy)setOpen(false);}}><div className="space-y-4">{error&&<AdminError message={error}/>}<p className="text-sm text-slate-400">Uses the existing supplier catalogue. No Paystack payment, Wallet debit, Welcome Offer or referral reward is created. Airtime/AFA assistance remains in its service-specific workflow.</p>{quote?<><h3 className="font-semibold">Review this exact authorization</h3><dl className="grid grid-cols-[auto_1fr] gap-2 text-sm"><dt>Bundle</dt><dd>{quote.product.name}</dd><dt>Recipient</dt><dd>{quote.recipient}</dd><dt>Customer</dt><dd>{quote.customerName} · {quote.customerPhone}</dd><dt>Source</dt><dd>{quote.source==='complimentary'?'Complimentary giveaway':'Externally collected · operator attested'}</dd><dt>Retail</dt><dd>{ghs(quote.product.retailMinor)}</dd><dt>Supplier cost</dt><dd>{ghs(quote.product.supplierCostMinor)}</dd><dt>Contribution</dt><dd>{ghs((quote.source==='complimentary'?0:quote.product.retailMinor)-quote.product.supplierCostMinor)} before fees</dd><dt>Evidence</dt><dd className="break-words">{quote.externalReference||quote.reason}</dd></dl><p className="text-sm text-amber-200">Quote expires {new Date(quote.expiresAt).toLocaleTimeString()}. After a timeout, retry this same confirmation to inspect the original order; never create another order before checking it.</p><label className="flex gap-3 text-sm"><input type="checkbox" checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.target.checked)}/>I checked the customer, recipient, source and cost. I authorize one supplier wallet charge. {quote.source==='admin_external'&&'The external payment evidence is genuine; it is not Paystack verification.'}</label><div className="flex flex-wrap gap-2"><AdminButton busy={busy} disabled={!confirmed} onClick={()=>void submit()}>Authorize one supplier order</AdminButton><AdminButton disabled={busy} onClick={()=>{setQuote(null);setConfirmed(false);request.current=null;}}>Edit details</AdminButton></div></>:<><label className={label}>Available Data bundle<select className={adminField} value={productId} disabled={busy||!!assistance} onChange={e=>setProductId(e.target.value)}>{products.map(p=><option key={p.id} value={p.id}>{p.name} · retail {ghs(p.retailMinor)} · supplier {ghs(p.supplierCostMinor)}</option>)}</select></label><label className={label}>Order source<select className={adminField} value={source} disabled={busy||!!assistance} onChange={e=>setSource(e.target.value as AssistedSource)}><option value="complimentary">Complimentary / giveaway</option><option value="admin_external">Payment collected externally</option></select></label>{!assistance&&<details><summary className="min-h-11 cursor-pointer text-sm">Find a registered customer (optional)</summary><div className="flex gap-2"><input aria-label="Find customer" className={adminField} value={customerSearch} onChange={e=>setCustomerSearch(e.target.value)} placeholder="Name, phone or email"/><AdminButton busy={busy} disabled={customerSearch.trim().length<2} onClick={()=>void search()}>Search</AdminButton></div>{customers.map(u=><button key={u.id} className="block min-h-11 w-full border-b border-slate-800 text-left text-sm" onClick={()=>{setCustomer(u);setName(u.name);setPhone(u.phone||'');}}>{u.name} · {u.phone||u.email}</button>)}{customer&&<p className="py-2 text-sm">Linked: {customer.name} <button className="underline" onClick={()=>setCustomer(null)}>Use separate contact instead</button></p>}</details>}<label className={label}>Customer name<input className={adminField} value={name} disabled={busy||!!customer} maxLength={100} onChange={e=>setName(e.target.value)}/></label><label className={label}>Customer contact number<input className={adminField} value={phone} disabled={busy||!!customer} inputMode="tel" onChange={e=>setPhone(e.target.value)}/></label><label className={label}>Bundle recipient<input className={adminField} value={recipient} disabled={busy||!!assistance} inputMode="tel" onChange={e=>setRecipient(e.target.value)}/></label>{source==='admin_external'&&<div className="space-y-2 text-sm text-slate-300">
  <p>Confirm recipient eligibility and the actual total with the customer before requesting an external payment. Independently verify receipt before authorizing an order.</p>
  <AdminButton disabled={busy||!productId||!recipient} onClick={()=>void precheck()}>Check eligibility and price</AdminButton>
  {checked?.key===precheckKey&&<p role="status">Current assisted total {ghs(checked.price)}. Eligibility passed. Supplier and price are checked again before authorization.</p>}
 </div>}
 {source==='admin_external'&&<label className={label}>Verified amount received (GH₵)<input className={adminField} inputMode="decimal" value={received} disabled={busy} onChange={e=>setReceived(e.target.value)}/></label>}
 {source==='admin_external'&&<label className={label}>External payment reference / evidence<input className={adminField} value={externalReference} disabled={busy} maxLength={160} onChange={e=>setExternalReference(e.target.value)}/></label>}{source==='admin_external'&&smsAvailable&&<label className="flex gap-2 text-sm"><input type="checkbox" checked={transactionalSms} disabled={busy} onChange={e=>setTransactionalSms(e.target.checked)}/>The buyer confirmed that the contact number may receive updates for this order.</label>}
 <label className={label}>Reason and source evidence<textarea className={adminField} value={reason} disabled={busy} maxLength={1000} onChange={e=>setReason(e.target.value)}/></label><AdminButton busy={busy} disabled={!productId||!name.trim()||!phone||!recipient||reason.trim().length<10||source==='admin_external'&&(checked?.key!==precheckKey||receivedMinor!==checked?.price||!externalReference.trim())} onClick={()=>void review()}>Check availability and review quote</AdminButton></>}</div></AdminSheet>}</>;
}
export function AdminAssistedEvidence({id,token}:{id:string;token:string}){
 const [quote,setQuote]=useState<AssistedQuote|null>(null),[error,setError]=useState('');
 useEffect(()=>{let active=true;operationsRequest(token,`assisted/orders/${encodeURIComponent(id)}`).then(r=>{if(active)setQuote(r.authorization.snapshot);}).catch(e=>{if(active)setError(e.message);});return()=>{active=false;};},[id,token]);
 return <AdminPanel title="Assisted authorization">{error?<AdminError message={error}/>:!quote?<p role="status">Loading authorization…</p>:<div className="space-y-2 text-sm"><p>{quote.source==='complimentary'?'Complimentary · no customer payment':'External payment · operator recorded, not Paystack verified'}</p><p>Authorized by {quote.actorId} · {new Date(quote.createdAt).toLocaleString()}</p><p>Customer: {quote.customerName} · {quote.customerPhone}</p><p>Reason: {quote.reason}</p>{quote.externalReference&&<p>External evidence/reference: {quote.externalReference}</p>}<p>Reviewed supplier cost: {ghs(quote.product.supplierCostMinor)}. Actual recorded cost is shown separately with the supplier result. No automatic resend, customer refund or reward is available for this source.</p></div>}</AdminPanel>;
}
