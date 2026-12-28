import type {PoolClient} from 'pg';
import {assistedSmsStart} from '../sms/assistedEvidence.js';
import {lockAssistedRecipient} from '../db/assistedOrderConcurrency.js';
import {assistanceForOrder,ensureNoConflictingPayment,resolveAssistance} from './checkoutAssistance.js';
import { supplierFundingEnabled } from '../db/supplierFundingStore.js';
import {createHash,randomUUID} from 'node:crypto';
import {AdminAssistedStore} from '../db/adminAssistedStore.js';
import {OrdersStore} from '../db/ordersStore.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {AuthStore} from '../db/authStore.js';
import {getPool} from '../db/connection.js';
import {FinanceError,FinanceStore,FinanceTx} from '../db/financeStore.js';
import {CommercialService} from './commercialService.js';
import {FulfilmentService} from './fulfilmentService.js';
import {normalizeGhanaPhoneIdentifier} from '../utils/authValidation.js';
import {getGhanaPhoneLookupVariants,validateAndNormalizeGhanaPhone} from '../utils/phone.js';
import {resolveSupplierPackage} from '../suppliers/successBizHub/catalogResolver.js';
import {toAdminOrderDetails,type OrderRecord} from '../types/orders.js';
import type {AssistedProduct,AssistedQuote,AssistedDecision,AssistedSource,AssistedCheck} from '../../shared/adminAssistedOrders.js';
export const collectionSetting='assisted-momo-collection';
const text=(value:unknown,label:string,min=2,max=1000)=>{if(typeof value!=='string'||value.trim().length<min||value.trim().length>max||/[<>\x00-\x1f]|sk_(live|test)_|Bearer\s/i.test(value))throw new FinanceError(`Provide ${label} without secrets.`);return value.trim();};
const canonical=(value:any):any=>Array.isArray(value)?value.map(canonical):value&&typeof value==='object'?Object.fromEntries(Object.keys(value).sort().map(k=>[k,canonical(value[k])])):value;
const digest=(value:unknown)=>createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');
const amount=(minor:number)=>'GH₵'+(minor/100).toFixed(2);
const quoteLifetimeMs=120_000;
const blank=(value:unknown)=>value==null||typeof value==='string'&&!value.trim();
const unavailable='This package is currently unavailable. Check network availability and refresh the catalogue.';
export class AdminAssistedOrders {
 static async catalogue():Promise<AssistedProduct[]>{
   const provider=FulfilmentService.getProvider();
   if(!provider.client.isConfigured())throw new FinanceError('Supplier catalogue is not configured.',503);
   const [catalogue,raw,available]=await Promise.all([CommercialService.catalog(),provider.getRawCatalog(true),provider.checkServicesAvailable()]).catch((error:unknown)=>{
     if(error instanceof FinanceError)throw error;
     throw new FinanceError('The supplier catalogue could not be checked. Retry before collecting payment.',503);
   });
   if(!available.available)throw new FinanceError('Supplier Data service is unavailable.',503);
   return catalogue.products.flatMap(p=>{const resolved=resolveSupplierPackage(raw,p.network,p.dataAmount).resolved;
     if(!resolved||!Number.isSafeInteger(resolved.supplierCostMinor)||resolved.supplierCostMinor<=0)return [];
     return [{id:p.id,name:`${p.networkName} ${p.dataAmount}`,network:p.network,size:p.dataAmount,retailMinor:p.amountPesewas,supplierCostMinor:resolved.supplierCostMinor,offerRef:resolved.offerSlug||resolved.offerId||'',pricingRevision:catalogue.version}];
   });
 }
 static async collectionStatus(){
   const config=await FinanceStore.readConfig(collectionSetting);
   return {configured:Boolean(config?.phone&&config?.accountName),revision:config?.revision??'initial'};
 }
 static async saveCollection(actor:string,input:Record<string,unknown>){
   if(!input||Object.keys(input).some(k=>!['revision','authorized','phone','accountName'].includes(k))||
      input.authorized!==true||typeof input.revision!=='string')
     throw new FinanceError('Confirm that the MTN MoMo account is authorized for business collections.');
   const phone=normalizeGhanaPhoneIdentifier(input.phone);
   if(!phone)throw new FinanceError('Enter the authorized Ghana collection number.');
   const accountName=text(input.accountName,'the verified collection account name',2,100);
   return FinanceStore.transaction(actor,async tx=>{
     if(tx.client)await tx.client.query("SELECT pg_advisory_xact_lock(hashtext('assisted-momo-collection'))");
     const old=await tx.config(collectionSetting);
     if((old?.revision??'initial')!==input.revision)throw new FinanceError('Collection settings changed. Reload them before saving.',409);
     const revision=randomUUID();
     await tx.saveConfig(collectionSetting,{phone,accountName,revision,authorizedAt:new Date().toISOString(),authorizedBy:actor});
     await tx.audit(actor,'assisted_collection_account_authorized',collectionSetting,{revision});
     return {configured:true,revision};
   });
 }
 private static async customer(value:unknown){
   if(value==null||value==='')return null;
   const user=await AuthStore.findUserById(text(value,'an existing customer ID',1,64));
   if(!user||user.role!=='customer'||user.status!=='active')throw new FinanceError('Select an enabled customer account.',409);
   return user;
 }
 private static async externalPrice(product:AssistedProduct,customerId?:string,tx?:FinanceTx) {
   const price=customerId&&!tx
     ?await FinanceStore.read(customerId,reader=>CommercialService.quote(product.id,customerId,reader))
     :await CommercialService.quote(product.id,customerId,tx);
   if(price.pricingRevision!==product.pricingRevision||price.regularMinor!==product.retailMinor)
     throw new FinanceError('The catalogue price changed. Check eligibility and price again.',409);
   return price;
 }
 static async checkExternalOrder(input:Record<string,unknown>):Promise<AssistedCheck>{
   if(!input||Object.keys(input).some(k=>!['productId','recipient','customerId','assistanceReference'].includes(k)))
     throw new FinanceError('Choose a bundle and recipient.');
   const recipient=normalizeGhanaPhoneIdentifier(input.recipient);
   if(!recipient)throw new FinanceError('Enter a valid Ghana recipient number.');
   const user=await this.customer(input.customerId);
   const product=(await this.catalogue()).find(p=>p.id===input.productId);
   if(!product)throw new FinanceError(unavailable,409);
   if(product.retailMinor<product.supplierCostMinor)throw new FinanceError('The current retail price is below supplier cost. Review Commercial Pricing first.',409);
   const assistance=typeof input.assistanceReference==='string'
     ?await assistanceForOrder(input.assistanceReference,product.id,recipient,user?.id??null):null;
   const reconciled=await ensureNoConflictingPayment(product.id,recipient,undefined,assistance?.attemptId);
   await this.ensureNoActiveRecipientOrder(product,recipient,undefined,assistance?.attemptId,reconciled);
   await this.preflight(product,recipient);
   const price=await this.externalPrice(product,user?.id);
   const collection=await FinanceStore.readConfig(collectionSetting);
   const local=(phone:string)=>validateAndNormalizeGhanaPhone(phone).formattedLocal;
   const paymentInstructions=collection?.phone&&collection?.accountName?[
     'Hello! Thank you for choosing Mystery Hub.','',
     'Bundle: '+product.name,'Recipient: '+local(recipient),'Amount: GH₵'+(price.totalMinor/100).toFixed(2),'',
     'PAYMENT DETAILS','','Network: MTN MoMo','Number: '+local(collection.phone),'Account Name: '+collection.accountName,'',
     'Please confirm the account name before sending payment. Once completed, send your transaction reference so we can verify and process your order.',
     'Never share your Mobile Money PIN or OTP.','', 'Thank you for your support!',
   ].join('\n'):null;
   return {product,totalMinor:price.totalMinor,discountMinor:price.discountMinor,expiresAt:new Date(Date.now()+quoteLifetimeMs).toISOString(),paymentInstructions};
 }
 static async quote(actor:string,input:Record<string,unknown>){
   if(!input||Object.keys(input).some(k=>!['productId','source','customerId','customerName','customerPhone','recipient','reason','externalReference','assistanceReference','transactionalSms','externalReceivedMinor'].includes(k)))throw new FinanceError('Unexpected quote field. Prices are set by the server.');
   const source=input.source as AssistedSource;if(!['complimentary','admin_external'].includes(source))throw new FinanceError('Choose a complimentary giveaway or an externally collected payment.');
   const recipient=normalizeGhanaPhoneIdentifier(input.recipient);if(!recipient)throw new FinanceError('Enter a valid Ghana recipient number.');
   const user=await this.customer(input.customerId),customerId=user?.id??null;
   const name=user?.name||(blank(input.customerName)?null:text(input.customerName,'the intended customer name',1,100));
   const phone=normalizeGhanaPhoneIdentifier(user?.phone||(blank(input.customerPhone)?recipient:input.customerPhone));
   if(!phone)throw new FinanceError('Enter a valid Ghana contact number, or leave it blank to use the recipient.');
   const description=source==='complimentary'?'Authorized complimentary order':input.assistanceReference?'Customer support assistance · external payment':'Assisted external payment order';
   const note=typeof input.reason==='string'?input.reason.replace(/[\r\n\t]+/g,' '):input.reason;
   const reason=blank(note)?description:description+' · '+text(note,'an optional note',1);
   const externalReference=source==='admin_external'?text(input.externalReference,'one external payment evidence reference from the transaction receipt',1,160):null;
   if(externalReference){
     if(!/[\p{L}\p{N}]/u.test(externalReference)||/[\p{Cf}\p{Cc}]/u.test(externalReference))
       throw new FinanceError('Enter the transaction reference shown on the receipt.');
     // Guide staff to the recorded payment even if supplier availability has since changed.
     // Authorization repeats the uniqueness check under the shared receipt lock.
     const id=await AdminAssistedStore.externalOrderId(externalReference);
     if(id){
       const previous=await OrdersStore.findOrder(id);
       throw new FinanceError('This payment reference already authorized an order. Open '+(previous?.public_reference||'the original order')+' in Orders to check its status.',409);
     }
   }
   const product=(await this.catalogue()).find(p=>p.id===input.productId);if(!product)throw new FinanceError(unavailable,409);
   if(source==='admin_external'&&product.retailMinor<product.supplierCostMinor)throw new FinanceError('The current retail price is below supplier cost. Review Commercial Pricing first.',409);
   const received=input.externalReceivedMinor;
   const price=source==='admin_external'?await this.externalPrice(product,customerId??undefined):null;
   if(price&&received!==price.totalMinor)
     throw new FinanceError(`Verified amount received${typeof received==='number'&&Number.isSafeInteger(received)?' '+amount(received):' required'}. The current total is ${amount(price.totalMinor)}. Check the receipt and settle any difference before ordering.`,409);
   const assistanceReference=input.assistanceReference===undefined?undefined:text(input.assistanceReference,'the assistance reference',8,40);
   if(assistanceReference&&source!=='admin_external')throw new FinanceError('Use verified external payment for a customer assistance order.');
   const assistance=assistanceReference?await assistanceForOrder(assistanceReference,product.id,recipient,customerId):null;
   const reconciled=source==='admin_external'?await ensureNoConflictingPayment(product.id,recipient,undefined,assistance?.attemptId):[];
   await this.ensureNoActiveRecipientOrder(product,recipient,undefined,assistance?.attemptId,reconciled);
   await this.preflight(product,recipient);
   const now=new Date(),q:AssistedQuote={id:'aq_'+randomUUID(),actorId:actor,product,source,customerId,customerName:name,customerPhone:phone,customerEmail:user?.email||'',recipient,reason,externalReference,...(price?{externalReceivedMinor:received as number,discountMinor:price.discountMinor,promotionRevision:price.promotionRevision}:{}),...(assistanceReference?{assistanceReference}:{}),...(source==='admin_external'&&input.transactionalSms===true&&Boolean(assistedSmsStart())?{transactionalSms:true as const}:{}),createdAt:now.toISOString(),expiresAt:new Date(+now+quoteLifetimeMs).toISOString()};
   return AdminAssistedStore.addQuote(q);
 }
 private static async ensureNoActiveRecipientOrder(product:AssistedProduct,recipient:string,client?:PoolClient,originalId?:string|null,reconciled:Awaited<ReturnType<typeof ensureNoConflictingPayment>>=[]) {
   // A recent cancellation only clears the time guard if the provider verified it unpaid.
   // At authorization ensureNoConflictingPayment has re-checked the exact rows under lock.
   const cleared=reconciled.map(entry=>entry.orderId);
   const variants=getGhanaPhoneLookupVariants(recipient);
   const db=client??getPool();
   const blocking=db?(await db.query(`SELECT 1 FROM orders WHERE network=$1 AND recipient_phone=ANY($2::text[])
     AND id IS DISTINCT FROM $4::text AND (manual_review OR status IN ('paid','queued','submitted','processing','refund_pending')
       OR (product_id=$3 AND status='pending_payment')
       OR (product_id=$3 AND created_at>NOW()-interval '5 minutes'
         AND NOT (id=ANY($5::text[]) AND status IN ('cancelled','expired')
           AND payment_status IN ('cancelled','expired') AND paid_at IS NULL AND supplier_order_id IS NULL
           AND submitted_at IS NULL AND delivered_at IS NULL))) LIMIT 1`,[product.network,variants,product.id,originalId??null,cleared])).rowCount:
     OrdersStore.adminDevOrders().some(o=>o.network===product.network&&o.id!==originalId&&
       normalizeGhanaPhoneIdentifier(o.recipient_phone)===recipient&&(o.manual_review||['paid','queued','submitted','processing','refund_pending'].includes(o.status)||
       o.product_id===product.id&&o.status==='pending_payment'||
       o.product_id===product.id&&Date.parse(o.created_at)>Date.now()-300000&&
         !(cleared.includes(o.id)&&['cancelled','expired'].includes(o.status)&&['cancelled','expired'].includes(o.payment_status)&&
           !o.paid_at&&!o.supplier_order_id&&!o.submitted_at&&!o.delivered_at)));
   if(blocking)throw new FinanceError('An active, flagged or recently placed order matches this recipient. Inspect it before collecting payment or ordering again.',409);
 }
 private static async preflight(p:AssistedProduct,recipient:string){
   if(FulfilmentService.resolveRoute({service:'data',network:p.network,productId:p.id}).providerId!=='success_biz_hub')
     throw new FinanceError('This bundle is not eligible for the existing assisted supplier route.',409);
   const provider=FulfilmentService.getProvider();if(!provider.client.isConfigured()||!provider.client.isFulfillmentEnabled())throw new FinanceError('Supplier dispatch is disabled. No order was sent.',503);
   const result=await FulfilmentService.preflightCheck(p.network,p.size,recipient).catch(()=>null);
   if(!result?.allowed){
     const messages={
       BENEFICIARY_NOT_ELIGIBLE:'This recipient is ineligible for the package. Confirm their network and number.',
       BENEFICIARY_CHECK_UNAVAILABLE:'The supplier could not check this recipient. Retry before requesting payment.',
       ACTIVE_MTN_ORDER:'An MTN order is already processing for this recipient. Check Orders before continuing.',
       SUPPLIER_WALLET_LOW:'Insufficient supplier funds. Check the supplier balance before continuing.',
       PACKAGE_UNAVAILABLE:unavailable,
       SERVICE_TEMPORARILY_UNAVAILABLE:'The supplier is unavailable. Retry before collecting payment.',
     };
     throw new FinanceError(messages[result?.code??'SERVICE_TEMPORARILY_UNAVAILABLE'],409);
   }
   if(result.supplierCostMinor!==p.supplierCostMinor||result.supplierOfferRef&&result.supplierOfferRef!==p.offerRef)
     throw new FinanceError('The supplier offer or cost changed. Refresh availability and review the new quote.',409);
 }
 static async confirm(actor:string,input:Record<string,unknown>){
   if(!input||Object.keys(input).some(k=>!['quoteId','requestId','confirmed','refreshIfUnchanged'].includes(k))||input.confirmed!==true)throw new FinanceError('Explicit confirmation is required.');
   const quoteId=text(input.quoteId,'the reviewed quote',1,64),requestId=text(input.requestId,'a stable request ID',8,80);
   if(!/^[-\w]+$/.test(requestId))throw new FinanceError('Invalid request ID.');
   const hash=digest([actor,quoteId,requestId]),previous=await AdminAssistedStore.decision({request:requestId,quote:quoteId});
   if(previous){if(previous.input_hash!==hash||previous.actor_id!==actor)throw new FinanceError('This quote/request already authorized another order. Review the original order.',409);return this.inspect(previous.order_id);}
   const quote=await AdminAssistedStore.quote(quoteId);if(!quote||quote.actorId!==actor)throw new FinanceError('Quote not found for this administrator.',404);
   // Renew the review window only for a fresh, identical server-side check. Keep the
   // original quote/request pair so uncertain confirmations always inspect the first order.
   const checkedAt=Date.now();
   const validUntil=input.refreshIfUnchanged===true?checkedAt+quoteLifetimeMs:Date.parse(quote.expiresAt);
   if(!Number.isFinite(validUntil)||validUntil<=checkedAt)throw new FinanceError('Quote expired. Review a new quote before confirming.',409);
   const fresh=(await this.catalogue()).find(p=>p.id===quote.product.id);
   if(!fresh)throw new FinanceError(unavailable,409);
   if(digest(fresh)!==digest(quote.product)){
     const changes=[];
     if(fresh.retailMinor!==quote.product.retailMinor)changes.push('Retail '+amount(quote.product.retailMinor)+' → '+amount(fresh.retailMinor));
     if(fresh.supplierCostMinor!==quote.product.supplierCostMinor)changes.push('Supplier '+amount(quote.product.supplierCostMinor)+' → '+amount(fresh.supplierCostMinor));
     if(fresh.offerRef!==quote.product.offerRef)changes.push('New supplier offer');
     if(fresh.name!==quote.product.name)changes.push(quote.product.name+' → '+fresh.name);
     throw new FinanceError('Supplier or retail terms changed. '+(changes.join('. ')||'New catalogue revision')+'. Review a fresh quote.',409);
   }
   const supplierRoute=FulfilmentService.resolveRoute({service:'data',network:fresh.network,productId:fresh.id});
   await this.preflight(fresh,quote.recipient);
   let reconciled:Awaited<ReturnType<typeof ensureNoConflictingPayment>>=[];
   if(quote.source==='admin_external'){
     try{
       const original=quote.assistanceReference?await assistanceForOrder(quote.assistanceReference,fresh.id,quote.recipient,quote.customerId):null;
       reconciled=await ensureNoConflictingPayment(fresh.id,quote.recipient,undefined,original?.attemptId);
     }catch(error){
       const committed=await AdminAssistedStore.decision({request:requestId,quote:quoteId});
       if(committed?.input_hash===hash&&committed.actor_id===actor)return this.inspect(committed.order_id);
       throw error;
     }
   }
   const created=await AdminAssistedStore.transaction(async client=>{
     const operator=client?(await client.query('SELECT role,status,must_change_password FROM users WHERE id=$1 FOR SHARE',[actor])).rows[0]:await AuthStore.findUserById(actor);
     if(operator?.role!=='admin'||operator.status!=='active'||operator.must_change_password)throw new FinanceError('Administrator access changed. No order was authorized.',403);
     const locked=await AdminAssistedStore.quote(quoteId,client),old=await AdminAssistedStore.decision({request:requestId,quote:quoteId},client);
     if(old){if(old.input_hash!==hash||old.actor_id!==actor)throw new FinanceError('This quote/request already authorized another order.',409);return {id:old.order_id,dispatch:false};}
     if(!locked||locked.actorId!==actor||digest(locked)!==digest(quote)||validUntil<=Date.now())throw new FinanceError('Quote expired or unavailable.',409);
     const finalize=async (tx?:FinanceTx)=>{
       if(client)await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('commercial-policy',0))");
       const retail=await CommercialService.catalog(client?new FinanceTx(actor,client):undefined),product=retail.products.find(p=>p.id===locked.product.id);
       if(retail.version!==locked.product.pricingRevision||!product||product.amountPesewas!==locked.product.retailMinor)throw new FinanceError('Retail terms changed. Review a new quote.',409);
       if(locked.customerId){const user=client?(await client.query('SELECT role,status,phone FROM users WHERE id=$1 FOR UPDATE',[locked.customerId])).rows[0]:await AuthStore.findUserById(locked.customerId);if(!user||user.role!=='customer'||user.status!=='active'||(user.phone&&normalizeGhanaPhoneIdentifier(user.phone)!==locked.customerPhone))throw new FinanceError('Customer account changed. Review before ordering.',409);}
       if(locked.source==='admin_external'){
         const price=await this.externalPrice(locked.product,locked.customerId??undefined,tx);
         if(locked.externalReceivedMinor!==price.totalMinor||(locked.discountMinor??0)!==price.discountMinor||
            (locked.promotionRevision&&locked.promotionRevision!==price.promotionRevision))
           throw new FinanceError(`Price or Welcome eligibility changed. Reviewed ${amount(locked.externalReceivedMinor!)} · current ${amount(price.totalMinor)}. Check the receipt and review a fresh quote.`,409);
       }
       if(client&&locked.product.network==='mtn')await client.query("SELECT pg_advisory_xact_lock(hashtext('mtn_' || $1))",[locked.recipient]);
       let authorizedOriginalId:string|null=null;
       if(locked.source==='admin_external'){
         if(client)await lockAssistedRecipient(client,product.id,locked.recipient);
         if(locked.assistanceReference){
           const assistance=await assistanceForOrder(locked.assistanceReference,product.id,locked.recipient,locked.customerId,client);
           authorizedOriginalId=assistance.attemptId;
         }
         await ensureNoConflictingPayment(product.id,locked.recipient,client,authorizedOriginalId,reconciled);
         if(!locked.externalReference || await AdminAssistedStore.externalReferenceUsed(locked.externalReference,client))
           throw new FinanceError('This external payment reference already authorized an order. Find and review the original.',409);
       }
       await this.ensureNoActiveRecipientOrder(locked.product,locked.recipient,client,authorizedOriginalId,reconciled);
       if(validUntil<=Date.now())throw new FinanceError('Availability check timed out. Review a fresh quote.',409);
       const id='ao_'+randomUUID(),now=new Date().toISOString();let order:OrderRecord={id,user_id:locked.customerId,public_reference:'MH-ADMIN-'+randomUUID().slice(0,8).toUpperCase(),customer_name:locked.customerName,customer_email:locked.customerEmail,customer_phone:locked.customerPhone,recipient_phone:locked.recipient,network:locked.product.network,service_type:'data',product_id:locked.product.id,product_name_snapshot:locked.product.name,bundle_size_snapshot:locked.product.size,amount:locked.source==='complimentary'?0:locked.externalReceivedMinor!,currency:'GHS',status:'queued',payment_provider:locked.source,payment_reference:'MH_ADMIN_'+randomUUID(),payment_status:locked.source==='complimentary'?'not_required':'recorded',paid_at:null,supplier_provider:supplierRoute.providerId,supplier_order_id:null,supplier_response:null,supplier_cost_minor:supplierFundingEnabled()?locked.product.supplierCostMinor:null,supplier_offer_ref:locked.product.offerRef,supplier_last_checked_at:null,failure_reason:null,created_at:now,updated_at:now,submitted_at:null,delivered_at:null};
       if(locked.source==='admin_external'){
         const {supplier_cost_minor}=order;
         order=await CommercialService.prepare({...order,supplier_cost_minor:locked.product.supplierCostMinor},{
           expectedTotalMinor:locked.externalReceivedMinor,expectedRegularMinor:locked.product.retailMinor,
           pricingRevision:locked.product.pricingRevision,promotionRevision:locked.promotionRevision,
         },tx,[],true);
         order={...order,supplier_cost_minor};
         // The real external collection has been independently attested. Consume the
         // same entitlement as online checkout without pretending Paystack paid it.
         if(tx&&order.commercial_context?.promotionId){
           const welcome=await tx.find(`welcome:${id}`);
           if(!welcome)throw new FinanceError('Welcome authorization unavailable.',503);
           await tx.update(welcome,'redeemed',{...welcome.payload,redeemedAt:now});
           await tx.saveConfig(`welcome-phone:${welcome.payload.phone}`,{userId:tx.userId,orderId:id,state:'redeemed'});
         }
       }
       await OrdersStore.createOrder(order,client);
       const decision:AssistedDecision={order_id:id,quote_id:quoteId,actor_id:actor,source:locked.source,request_id:requestId,input_hash:hash,snapshot:{...locked,...(reconciled.length?{reconciledPaymentAttempts:reconciled}:{})},created_at:now};await AdminAssistedStore.append(decision,client);
       if(locked.assistanceReference){
         if(!client)throw new FinanceError('Assistance record storage unavailable.',503);
         await resolveAssistance(locked.assistanceReference,id,client);
       }
       await AdminAuditStore.record({adminUserId:actor,action:'admin_assisted_order_authorized',entityType:'order',entityId:id,metadata:{source:locked.source,quote_id:quoteId,request_id:requestId,outcome:'authorized',before:'quoted',after:order.status,order_reference:order.public_reference,payment_status:order.payment_status,renewed:Date.parse(locked.expiresAt)<=Date.parse(now),retail_minor:locked.product.retailMinor,authorized_minor:order.amount,welcome_minor:locked.discountMinor??0,quoted_cost_minor:locked.product.supplierCostMinor,assistanceReference:locked.assistanceReference??null,reconciled_online_attempt_ids:reconciled.map(e=>e.orderId),reason:locked.reason}},client);
       return {id,dispatch:true};
     };
     if(locked.source!=='admin_external'||!locked.customerId)return finalize();
     if(!client)return FinanceStore.transaction(locked.customerId,finalize);
     await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[`finance:${locked.customerId}`]);
     return finalize(new FinanceTx(locked.customerId,client));
   });
   if(created.dispatch){const order=(await OrdersStore.findOrder(created.id))!;try{await FulfilmentService.dispatchClaimedOrder(order,true,quote.product.supplierCostMinor,quote.product.offerRef);}catch{await OrdersStore.saveSupplierUncertainSubmission(order.id,'Assisted submission interrupted. Reconcile original acceptance; never resend blindly.');}}
   return this.inspect(created.id);
 }
 static async inspect(id:string){const decision=await AdminAssistedStore.decision({order:id});if(!decision)throw new FinanceError('Assisted order not found.',404);const order=await OrdersStore.findOrder(decision.order_id);if(!order)throw new FinanceError('Assisted order record unavailable.',503);return {order:toAdminOrderDetails(order),authorization:decision};}
}
