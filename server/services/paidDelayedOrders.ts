import {createHash,randomUUID} from 'node:crypto';
import type {PoolClient} from 'pg';
import {getPool} from '../db/connection.js';
import {AdminAssistedStore} from '../db/adminAssistedStore.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {lockAssistedRecipient} from '../db/assistedOrderConcurrency.js';
import {FinanceError,FinanceStore,FinanceTx} from '../db/financeStore.js';
import {OrdersStore} from '../db/ordersStore.js';
import {SupplierFundingStore,fundingTransaction,supplierFundingEnabled} from '../db/supplierFundingStore.js';
import {getAuthoritativeProduct} from '../data/productCatalog.js';
import {TelcoghClient,telcoghCompletedStatuses} from '../suppliers/telcogh/client.js';
import {getTelcoghReadiness,observeTelcoghWallet} from '../suppliers/telcogh/readiness.js';
import {resolveSupplierPackage} from '../suppliers/successBizHub/catalogResolver.js';
import {recipientVerification} from '../suppliers/recipientVerification.js';
import {canonicalGhanaPhone,getGhanaPhoneLookupVariants} from '../utils/phone.js';
import {CommercialService} from './commercialService.js';
import {ServiceControlService} from './serviceControlService.js';
import {FulfilmentService} from './fulfilmentService.js';
import {ensureNoConflictingPayment} from './checkoutAssistance.js';
import {collectionSetting} from './adminAssistedOrders.js';
import {directRoutePolicy} from './directRoutePolicy.js';
import {PAID_WAITING_POLICY,paidWaitingTerms,paidDelayedStage} from '../../shared/paidDelayedOrders.js';
import type {AssistedQuote} from '../../shared/adminAssistedOrders.js';
import type {OrderRecord} from '../types/orders.js';

const routes='mysteryhub_operations.delayed_routes', delayed='mysteryhub_operations.delayed_orders';
const audit='mysteryhub_operations.delayed_audit', health='mysteryhub_operations.recipient_check_health';
type Route={product_id:string;provider:'telcogh';mode:'manual'|'automatic';offer_ref:string;supplier_name:string;
  supplier_size:string;eligibility_offer:string;review_hours:number;policy_version:string;qualification_reference:string;enabled:boolean};
type DelayedRow={route:Route;request_id:string;collection_revision:string;instructions_issued_at:Date|null;collected_at:Date|null;review_at:Date|null;reviewed_at:Date|null;
  eligibility:'eligible'|'ineligible'|'unknown';eligibility_at:Date;claim_actor:string|null;claim_until:Date|null;
  evidence:{operatorDelivery?:string;actualCostMinor?:number;unknown?:string;
    providerOrder?:{state:string;orderAmountMinor:number;observedAt:string}}};
const flag=(key:string)=>process.env[key]==='true';
const intake=()=>flag('PAID_DELAYED_ORDER_INTAKE_ENABLED')&&supplierFundingEnabled();
const enabled=(route:Route)=>route.enabled&&flag(route.mode==='manual'?'PAID_DELAYED_MANUAL_ENABLED':'PAID_DELAYED_AUTO_ENABLED')&&supplierFundingEnabled();
const unavailable=()=>new FinanceError('Paid waiting is temporarily unavailable for this bundle. You can contact support.',503);
const conflict=(hint='The order changed or needs review. No new purchase was authorized.')=>new FinanceError(hint,409);
const db=()=>{const pool=getPool();if(!pool)throw unavailable();return pool;};
const reference=(value:unknown)=>typeof value==='string'&&/^[-\w.:]{3,120}$/.test(value.trim())?value.trim():null;
const token=(value:unknown)=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value);
const publicRef=(value:unknown)=>typeof value==='string'&&/^MH-WAIT-[0-9A-F]{12}$/.test(value);
const providerClient=()=>new TelcoghClient(process.env.TELCOGH_API_KEY??'');
const installed=async()=>!!(getPool()&&(await db().query('SELECT to_regclass($1) AS installed',[delayed])).rows[0]?.installed);
const terms=(network:string)=>network==='mtn'||network==='telecel';
const same=(a: Route,b:Route)=>['product_id','provider','mode','offer_ref','supplier_name','supplier_size','eligibility_offer','review_hours','policy_version','qualification_reference']
  .every(key=>a[key as keyof Route]===b[key as keyof Route]);

function productFor(id:unknown) {
  const product=typeof id==='string'&&getAuthoritativeProduct(id);
  if (!product||!product.isActive||!terms(product.network)) throw unavailable();
  return product;
}
async function readRoute(id:string,client?:PoolClient) {
  const row=(await (client??db()).query<Route>(`SELECT product_id,provider,mode,offer_ref,supplier_name,supplier_size,eligibility_offer,review_hours,policy_version,qualification_reference,enabled
    FROM ${routes} WHERE product_id=$1${client?' FOR SHARE':''}`,[id])).rows[0];
  if (!row || !enabled(row) || row.policy_version!==PAID_WAITING_POLICY ||
      row.mode==='automatic'&&!TelcoghClient.qualifications().some(m=>m.hubProductId===id && String(m.productId)===row.offer_ref &&
        m.sbhEligibilityOffer===row.eligibility_offer&&m.auth==='bearer'&&m.statusParameter==='order_reference')) throw unavailable();
  return row;
}
async function commerceAllowed(product:ReturnType<typeof productFor>,client?:PoolClient) {
  const policy=await directRoutePolicy(client,Boolean(client));
  const network=product.network as 'mtn'|'telecel';
  if(policy.networks[network].paused.includes('telcogh')) throw new FinanceError('TELCOGH is manually suspended.',503);
  if(client)await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('service-control',0))");
  const paused=client
    ?(await ServiceControlService.blockedNetworks('data',new FinanceTx('',client))).has(network)
    :await ServiceControlService.purchaseBlock('data',network);
  if(paused)throw unavailable();
}
async function supplierEvidence(route:Route,product:ReturnType<typeof productFor>) {
  const provider=providerClient();
  const balance=await observeTelcoghWallet(provider);
  const catalog=await provider.catalogue();
  const entry=catalog.entries.find(item=>String(item.productId)===route.offer_ref);
  if(!entry||entry.network!==product.network||entry.size!==product.dataAmount||entry.name!==route.supplier_name||
      entry.supplierSize!==route.supplier_size||entry.availability==='unavailable')throw unavailable();
  if(balance.balancePesewas<entry.costMinor)throw new FinanceError('Supplier funding is insufficient. No payment or supplier purchase was authorized.',503);
  return entry;
}
async function checkRecipient(route:Route,product:ReturnType<typeof productFor>,recipient:string) {
  const sbh=FulfilmentService.getProvider();
  const catalogue=await sbh.getRawCatalog(true);
  const offer=resolveSupplierPackage(catalogue,product.network,product.dataAmount).resolved;
  if(!offer||route.eligibility_offer!==(offer.offerSlug||offer.offerId))return 'unknown';
  const result=await sbh.checkBeneficiaryEligibility(recipient,{offerId:offer.offerId,offerSlug:offer.offerSlug});
  const decision=recipientVerification({provider:'success_biz_hub',recipient,network:product.network,offer:route.eligibility_offer},result);
  return decision.outcome==='eligible'||decision.outcome==='ineligible'?decision.outcome:'unknown';
}
async function activeUser(client:PoolClient,id:string,role:'admin'|'customer') {
  const user=(await client.query(`SELECT name,email,phone FROM public.users WHERE id=$1 AND role=$2 AND status='active'
    AND NOT coalesce(must_change_password,false) FOR SHARE`,[id,role])).rows[0];
  if(!user)throw new FinanceError('An active authorized account is required.',403);
  return user;
}
async function recipientLock(client:PoolClient,productId:string,network:string,recipient:string) {
  if(network==='mtn')await client.query("SELECT pg_advisory_xact_lock(hashtext('mtn_' || $1))",[recipient]);
  await lockAssistedRecipient(client,productId,recipient);
}
async function otherActive(client:PoolClient,productId:string,network:string,recipient:string,exclude?:string) {
  const active=await client.query(`SELECT 1 FROM public.orders
    WHERE recipient_phone=ANY($1) AND network=$2 AND id IS DISTINCT FROM $4 AND (status IN ('paid','queued','submitted','processing','refund_pending')
      OR (product_id=$3 AND (status='pending_payment' OR (payment_status IN ('success','recorded') AND created_at>now()-interval '5 minutes'))))
    LIMIT 1`,[getGhanaPhoneLookupVariants(recipient),network,productId,exclude??null]);
  if(active.rowCount)throw conflict('Another active order matches this recipient. Contact support before paying or purchasing again.');
}
async function event(client:PoolClient,id:string,actor:string|null,action:string,facts:Record<string,unknown>={}) {
  await client.query(`INSERT INTO ${audit}(order_id,actor_id,action,facts) VALUES($1,$2,$3,$4)`,[id,actor,action,JSON.stringify(facts)]);
  if(actor&&action!=='consent')await AdminAuditStore.record({adminUserId:actor,entityType:'order',entityId:id,
    action:'paid_delayed_'+action,metadata:{}},client);
}
async function load(ref:string,client?:PoolClient) {
  if(!publicRef(ref))throw new FinanceError('Delayed order not found.',404);
  const result=await (client??db()).query<{record:OrderRecord;details:DelayedRow}>(`SELECT row_to_json(o) AS record,row_to_json(d) AS details
    FROM ${delayed} d JOIN public.orders o ON o.id=d.order_id WHERE o.public_reference=$1${client?' FOR UPDATE OF d,o':''}`,[ref]);
  if(!result.rowCount)throw new FinanceError('Delayed order not found.',404);
  return result.rows[0];
}

async function collection(client?:PoolClient) {
  const setting=(client?(await client.query('SELECT value FROM finance_config WHERE id=$1 FOR SHARE',[collectionSetting])).rows[0]?.value
    :await FinanceStore.readConfig(collectionSetting));
  if(!setting?.authorizedAt||!setting.revision||!canonicalGhanaPhone(setting.phone)||typeof setting.accountName!=='string')throw unavailable();
  return {revision:String(setting.revision),phone:String(setting.phone),accountName:String(setting.accountName)};
}
async function currentCollectionInstruction(order:OrderRecord,details:DelayedRow) {
  const product=productFor(order.product_id),route=await readRoute(order.product_id);
  if(!same(route,details.route))return null;
  await commerceAllowed(product);
  const reconciled=await ensureNoConflictingPayment(order.product_id,order.recipient_phone,undefined,null,undefined,order.id);
  const supplier=await supplierEvidence(route,product);
  if(supplier.costMinor!==order.supplier_cost_minor)return null;
  return fundingTransaction(async client=>{
    const current=await readRoute(order.product_id,client);
    await commerceAllowed(product,client);
    if(!same(current,route))return null;
    await recipientLock(client,order.product_id,order.network,order.recipient_phone);
    await ensureNoConflictingPayment(order.product_id,order.recipient_phone,client,null,reconciled,order.id);
    await otherActive(client,order.product_id,order.network,order.recipient_phone,order.id);
    await SupplierFundingStore.lockForDelayedOrder(client,order);
    const latest=await load(order.public_reference,client);
    if(delayedStage(latest.record,latest.details)!=='awaiting_collection')return null;
    const config=await collection(client);
    if(config.revision!==latest.details.collection_revision)return null;
    if(!latest.details.instructions_issued_at)await client.query(`UPDATE ${delayed} SET instructions_issued_at=clock_timestamp() WHERE order_id=$1`,[order.id]);
    return config;
  });
}
async function viewCollection(order:OrderRecord,details:DelayedRow) {
  const status=delayedStage(order,details);
  const config=status==='awaiting_collection'&&intake()?await currentCollectionInstruction(order,details).catch(()=>null):null;
  return {reference:order.public_reference,product:order.product_name_snapshot,ending:order.recipient_phone.slice(-4),amountMinor:order.amount,
    status,updatedAt:order.updated_at,reviewAt:details.review_at,
    collection:config?.revision===details.collection_revision?{phone:config.phone,accountName:config.accountName}:null};
}

export async function delayedIntakeAvailable(id:string) {
  if(!intake()||!await installed())return {available:false};
  try {
    const product=productFor(id);
    await readRoute(product.id);
    await commerceAllowed(product);
    await collection();
    return {available:true};
  }catch{return {available:false};}
}

export async function delayedQuote(owner:string,id:unknown,rawPhone:unknown) {
  if(!intake()||!await installed())return {available:false as const};
  const product=productFor(id),recipient=typeof rawPhone==='string'&&canonicalGhanaPhone(rawPhone);
  if(!recipient)throw new FinanceError('Enter a valid Ghana recipient number.');
  const route=await readRoute(product.id);
  await commerceAllowed(product);
  await collection();
  const outcome=await checkRecipient(route,product,recipient).catch(()=>'unknown');
  if(outcome!=='ineligible')throw conflict(outcome==='eligible'?'This number passed eligibility. Review ordinary checkout or contact support.':'Recipient eligibility could not be verified. Please contact support before paying.');
  const quote=await FinanceStore.read(owner,tx=>CommercialService.quote(product.id,owner,tx));
  return {available:true as const,policy:PAID_WAITING_POLICY,terms:paidWaitingTerms(route.review_hours),reviewHours:route.review_hours,product:`${product.networkName} ${product.dataAmount}`,
    amountMinor:quote.totalMinor,revision:quote.pricingRevision,promotionRevision:quote.promotionRevision};
}

export async function admitDelayedOrder(owner:string,input:Record<string,unknown>) {
  if(!intake()||!await installed())throw unavailable();
  const product=productFor(input.productId),recipient=typeof input.recipient==='string'&&canonicalGhanaPhone(input.recipient);
  if(!recipient||!token(input.requestId)||input.consent!==true||input.policy!==PAID_WAITING_POLICY||
     !Number.isSafeInteger(input.amountMinor)||typeof input.revision!=='string'||typeof input.promotionRevision!=='string')
    throw new FinanceError('Review the current price and explicitly accept the waiting terms.');
  const requestId=input.requestId as string;
  const prior=(await db().query<{ref:string;owner:string;product:string;recipient:string}>(`SELECT o.public_reference ref,o.user_id owner,o.product_id product,o.recipient_phone recipient
    FROM ${delayed} d JOIN orders o ON o.id=d.order_id WHERE d.request_id=$1`,[requestId])).rows[0];
  if(prior){
    if(prior.owner!==owner||prior.product!==product.id||prior.recipient!==recipient)throw conflict();
    return customerDelayedOrder(owner,prior.ref);
  }
  const route=await readRoute(product.id);
  await commerceAllowed(product);
  const [supplier,eligibility,reconciled]=await Promise.all([
    supplierEvidence(route,product),checkRecipient(route,product,recipient),ensureNoConflictingPayment(product.id,recipient),
  ]);
  if(eligibility!=='ineligible')throw conflict(eligibility==='eligible'?'This number passed eligibility. Return to ordinary checkout.':'Recipient eligibility could not be verified. Contact support before paying.');
  const ref='MH-WAIT-'+randomUUID().replaceAll('-','').slice(0,12).toUpperCase();
  const admitted=await fundingTransaction(async client=>{
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['finance:'+owner]);
    const user=await activeUser(client,owner,'customer');
    const customerPhone=canonicalGhanaPhone(user.phone);
    if(!customerPhone)throw new FinanceError('Add an account phone number to continue.',409);
    await client.query("SELECT pg_advisory_xact_lock_shared(hashtextextended('commercial-policy',0))");
    const current=await readRoute(product.id,client);
    await commerceAllowed(product,client);
    if(!intake()||!same(route,current)||current.review_hours!==input.reviewHours)throw conflict('Price, route or waiting terms changed. Review a fresh quote.');
    await recipientLock(client,product.id,product.network,recipient);
    const duplicate=(await client.query(`SELECT o.public_reference AS reference FROM ${delayed} d JOIN orders o ON o.id=d.order_id
      WHERE d.request_id=$1 AND o.user_id=$2 AND o.product_id=$3 AND o.recipient_phone=$4`,[requestId,owner,product.id,recipient])).rows[0];
    if(duplicate)return String(duplicate.reference);
    await ensureNoConflictingPayment(product.id,recipient,client,null,reconciled);
    await otherActive(client,product.id,product.network,recipient);
    const config=await collection(client);
    const now=new Date().toISOString();
    const order:OrderRecord={id:'do_'+randomUUID(),user_id:owner,service_type:'data',
      public_reference:ref,customer_name:user.name,customer_phone:customerPhone,customer_email:user.email??'',recipient_phone:recipient,
      network:product.network,product_id:product.id,product_name_snapshot:`${product.networkName} ${product.dataAmount}`,bundle_size_snapshot:product.dataAmount,
      amount:Number(input.amountMinor),currency:'GHS',status:'pending_payment',payment_provider:'admin_external',payment_reference:'MH_WAIT_'+randomUUID(),
      payment_status:'pending',paid_at:null,supplier_provider:'telcogh',supplier_offer_ref:route.offer_ref,supplier_cost_minor:supplier.costMinor,
      supplier_order_id:null,supplier_response:null,supplier_last_checked_at:null,created_at:now,updated_at:now,
      submitted_at:null,delivered_at:null,failure_reason:'delayed_awaiting_collection'};
    const prepared=await CommercialService.prepare(order,{expectedTotalMinor:input.amountMinor,pricingRevision:input.revision,
      promotionRevision:input.promotionRevision},new FinanceTx(owner,client),[],true);
    const price=prepared.commercial_context!;
    if(price.normalReserveMinor===null||price.normalReserveMinor===undefined||
       price.regularMinor-supplier.costMinor-price.normalReserveMinor<0)throw conflict('Current commercial terms do not cover this supplier cost.');
    prepared.commercial_context={...price,paidWaiting:{version:PAID_WAITING_POLICY}};
    await OrdersStore.createOrder(prepared,client);
    await client.query(`INSERT INTO ${delayed}(order_id,request_id,route,consent_version,collection_revision,eligibility,eligibility_at)
      VALUES($1,$2,$3,$4,$5,'ineligible',clock_timestamp())`,[order.id,requestId,JSON.stringify(route),PAID_WAITING_POLICY,config.revision]);
    await event(client,order.id,owner,'consent',{policy:PAID_WAITING_POLICY,reviewHours:route.review_hours,amountMinor:prepared.amount,reconciledAttempts:reconciled});
    return ref;
  });
  return customerDelayedOrder(owner,admitted);
}

export async function customerDelayedOrder(owner:string,ref:string) {
  const {record,details}=await load(ref);
  if(record.user_id!==owner)throw new FinanceError('Delayed order not found.',404);
  return viewCollection(record,details);
}

function delayedStage(order:OrderRecord,row:DelayedRow) {
  const stage=paidDelayedStage(order);
  return stage==='manual_claimed'&&new Date(row.claim_until??0)<=new Date()?'ready_manual':stage;
}

async function recordCollection(actor:string,ref:string,input:Record<string,unknown>) {
  const receipt=reference(input.receipt);
  if(!receipt||input.confirmed!==true)throw new FinanceError('Confirm an independently verified collection reference and its exact received amount.');
  const initial=await load(ref);
  const {record:first,details:prior}=initial;
  if(prior.collected_at) {
    const decision=await AdminAssistedStore.decision({order:first.id});
    if(decision?.snapshot.externalReference?.toLowerCase()===receipt.toLowerCase()&&input.amountMinor===first.amount)return;
    throw conflict('This order already has a recorded collection.');
  }
  if(first.amount!==input.amountMinor)throw conflict('The received amount must exactly match the accepted price. Record a collection discrepancy for review.');
  const reconciled=await ensureNoConflictingPayment(first.product_id,first.recipient_phone,undefined,null,undefined,first.id);
  await fundingTransaction(async client=>{
    // Serialize with normal Admin assisted receipts and serialize customer promotion state first.
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended('admin:assisted-orders',0))");
    await activeUser(client,actor,'admin');
    if(!first.user_id)throw conflict();
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['finance:'+first.user_id]);
    await recipientLock(client,first.product_id,first.network,first.recipient_phone);
    const {record:order,details}=await load(ref,client);
    if(details.collected_at) {
      const current=await AdminAssistedStore.decision({order:order.id},client);
      if(current?.snapshot.externalReference?.toLowerCase()===receipt.toLowerCase()&&order.amount===input.amountMinor)return;
      throw conflict();
    }
    const context=order.commercial_context;
    if(!context?.paidWaiting||!details.instructions_issued_at||order.status!=='pending_payment'||order.payment_status!=='pending'||order.amount!==input.amountMinor||
      order.supplier_order_id||order.resolution_json)throw conflict();
    await ensureNoConflictingPayment(order.product_id,order.recipient_phone,client,null,reconciled,order.id);
    await otherActive(client,order.product_id,order.network,order.recipient_phone,order.id);
    if(await AdminAssistedStore.externalReferenceUsed(receipt,client))throw conflict('This collection reference already belongs to another order.');
    const tx=new FinanceTx(first.user_id,client);
    const now=new Date(),reviewAt=new Date(+now+details.route.review_hours*60*60_000).toISOString();
    if(context.promotionId){
      const welcome=await tx.find('welcome:'+order.id);
      const entitlement=await tx.config('welcome-phone:'+welcome?.payload.phone);
      if(welcome?.state!=='reserved'||entitlement?.orderId!==order.id||entitlement?.state!=='reserved')throw conflict('Welcome evidence needs review before recording this collection.');
      await tx.update(welcome,'redeemed',{...welcome.payload,redeemedAt:now.toISOString()});
      await tx.saveConfig('welcome-phone:'+welcome.payload.phone,{...entitlement,state:'redeemed'});
    }
    const quoteId='aq_'+randomUUID();
    const quote:AssistedQuote={id:quoteId,actorId:actor,product:{id:order.product_id,network:order.network as AssistedQuote['product']['network'],
      name:order.product_name_snapshot,size:order.bundle_size_snapshot,retailMinor:context.regularMinor,supplierCostMinor:order.supplier_cost_minor!,
      offerRef:order.supplier_offer_ref!,pricingRevision:context.pricingRevision},source:'admin_external',customerId:order.user_id??null,
      customerName:order.customer_name??null,customerPhone:order.customer_phone??'',customerEmail:order.customer_email??'',
      recipient:order.recipient_phone,reason:'Authorized collection for an explicitly accepted delayed order',externalReference:receipt,
      externalReceivedMinor:order.amount,discountMinor:context.discountMinor,promotionRevision:context.promotionRevision??undefined,
      reconciledPaymentAttempts:reconciled,createdAt:now.toISOString(),expiresAt:reviewAt};
    await client.query('INSERT INTO admin_assisted_quotes(id,actor_id,snapshot,expires_at) VALUES($1,$2,$3,$4)',
      [quoteId,actor,JSON.stringify(quote),reviewAt]);
    await AdminAssistedStore.append({order_id:order.id,quote_id:quoteId,actor_id:actor,source:'admin_external',request_id:details.request_id,
      snapshot:quote,input_hash:createHash('sha256').update(order.id+':'+receipt.toLowerCase()).digest('hex'),created_at:now.toISOString()},client);
    await client.query(`UPDATE ${delayed} SET collected_at=$2,review_at=$3,next_check_at=$2 WHERE order_id=$1`,[order.id,now,reviewAt]);
    await client.query(`UPDATE orders SET payment_status='recorded',status='paid',manual_review=true,
      failure_reason='delayed_waiting_eligibility',updated_at=clock_timestamp(),delayed_review_at=$2 WHERE id=$1`,
    [order.id,reviewAt]);
    await event(client,order.id,actor,'collection_recorded',{reconciledAttempts:reconciled,amountMinor:order.amount});
  });
}

function recheckAllowed(order:OrderRecord,row:DelayedRow) {
  if(!row.collected_at||order.supplier_order_id||order.resolution_json)return false;
  return order.status==='paid'&&(['delayed_waiting_eligibility','delayed_funding_hold','delayed_ready_manual'].includes(order.failure_reason??'')||
    order.failure_reason==='delayed_manual_claimed'&&new Date(row.claim_until??0).getTime()<=Date.now())||
    order.status==='queued'&&row.route.mode==='automatic'&&(order.failure_reason==='supplier_funding_unavailable'||
      order.failure_reason==='delayed_ready_auto'&&!order.manual_review);
}

function reviewRequired(details:DelayedRow) {
  return details.review_at&&new Date(details.review_at).getTime()<=Date.now()&&
    (!details.reviewed_at||Date.now()-new Date(details.reviewed_at).getTime()>4*60*60_000);
}

async function recheck(actor:string|null,ref:string,explicitReview=false) {
  const {record:first,details:prior}=await load(ref);
  if(!recheckAllowed(first,prior))throw conflict();
  if(reviewRequired(prior)&&(!actor||!explicitReview))throw conflict('Open and confirm a fresh operator review before progressing this overdue order.');
  const product=productFor(first.product_id),route=await readRoute(product.id);
  if(!same(prior.route,route))throw conflict('The qualified route changed. Review the existing paid order without switching suppliers.');
  await commerceAllowed(product);
  const eligibility=await checkRecipient(route,product,first.recipient_phone).catch(()=>'unknown' as const);
  const supplier=eligibility==='eligible'?await supplierEvidence(route,product).catch(()=>null):null;
  const amountMatches=supplier?.costMinor===first.supplier_cost_minor;
  const auto=await fundingTransaction(async client=>{
    if(actor)await activeUser(client,actor,'admin');
    const current=await readRoute(product.id,client);
    await commerceAllowed(product,client);
    if(!same(current,route))throw conflict();
    if(eligibility==='eligible'&&amountMatches)await SupplierFundingStore.lockForDelayedOrder(client,first);
    const {record:order,details}=await load(ref,client);
    if(!recheckAllowed(order,details)||!await SupplierFundingStore.exactTelecomPayment(client,order))throw conflict();
    const reviewed=Boolean(reviewRequired(details));
    if(reviewed&&(!actor||!explicitReview))throw conflict('The paid-order review deadline has elapsed.');
    const ready=eligibility==='eligible'&&amountMatches;
    const auto=ready&&route.mode==='automatic';
    const next=ready?(auto?'delayed_ready_auto':'delayed_ready_manual'):eligibility==='eligible'?'delayed_funding_hold':'delayed_waiting_eligibility';
    await client.query(`UPDATE ${delayed} SET eligibility=$2,eligibility_at=clock_timestamp(),claim_actor=NULL,claim_until=NULL,
      reviewed_at=CASE WHEN $4 THEN clock_timestamp() ELSE reviewed_at END,
      next_check_at=CASE WHEN $3 THEN NULL WHEN $5 THEN now()+interval '15 minutes'
        ELSE GREATEST(coalesce(next_check_at,now()),now()+interval '4 hours') END WHERE order_id=$1`,[order.id,eligibility,ready&&!auto,reviewed,auto]);
    await client.query('UPDATE orders SET status=$2,manual_review=$3,failure_reason=$4,updated_at=clock_timestamp() WHERE id=$1',
      [order.id,auto?'queued':'paid',!auto,next]);
    await event(client,order.id,actor,reviewed?'overdue_review_authorized':'eligibility_checked',{eligibility,ready});
    return auto;
  });
  if(auto)await runAutomatic(ref);
}

async function runAutomatic(ref:string) {
  const {record,details}=await load(ref);
  if(!flag('PAID_DELAYED_AUTO_ENABLED')||!supplierFundingEnabled()||record.status!=='queued'||record.manual_review||
    record.failure_reason!=='delayed_ready_auto'||record.supplier_order_id||details.route.mode!=='automatic'||details.claim_actor||
    !details.collected_at||reviewRequired(details)||record.resolution_json)return;
  const product=productFor(record.product_id),route=await readRoute(product.id);
  await commerceAllowed(product);
  if(!same(route,details.route))throw conflict();
  const verified=await ensureNoConflictingPayment(record.product_id,record.recipient_phone,undefined,null,undefined,record.id);
  const {dispatchTelcogh}=await import('../suppliers/telcogh/fulfilment.js');
  const submitted=await dispatchTelcogh(record,FulfilmentService.getProvider(),async client=>{
    const current=await readRoute(product.id,client);
    if(!same(route,current))throw conflict();
    await commerceAllowed(product,client);
    await recipientLock(client,record.product_id,record.network,record.recipient_phone);
    await ensureNoConflictingPayment(record.product_id,record.recipient_phone,client,null,verified,record.id);
    await otherActive(client,record.product_id,record.network,record.recipient_phone,record.id);
    const observed=(await client.query<DelayedRow>(`SELECT collected_at,review_at,reviewed_at FROM ${delayed} WHERE order_id=$1`,[record.id])).rows[0];
    if(!observed?.collected_at||reviewRequired(observed))throw conflict('The paid-order review deadline has elapsed.');
  });
  if(submitted?.supplier_order_id)await scheduleSupplierCheck(record.id);
}

async function manualAction(actor:string,ref:string,action:string,input:Record<string,unknown>) {
  const {record:first,details:prior}=await load(ref);
  const product=productFor(first.product_id);
  const starting=action==='start'||action==='claim';
  if(starting&&(first.status!=='paid'||!['delayed_ready_manual','delayed_manual_claimed'].includes(first.failure_reason??'')||
    first.supplier_order_id||first.submitted_at||first.resolution_json))
    throw conflict('A supplier purchase is not ready or may already have started. Review the current order before acting.');
  const qualification=starting?await readRoute(product.id):null;
  if(starting) {
    if(!qualification||qualification.mode!=='manual'||!same(qualification,prior.route))throw unavailable();
    await commerceAllowed(product);
    const fresh=await supplierEvidence(qualification,product);
    if(fresh.costMinor!==first.supplier_cost_minor)throw conflict('Supplier cost changed. Review funding and contribution before making a purchase.');
  }
  const verified=action==='start'?await ensureNoConflictingPayment(first.product_id,first.recipient_phone,undefined,null,undefined,first.id):[];
  await fundingTransaction(async client=>{
    await activeUser(client,actor,'admin');
    if(starting){
      const route=await readRoute(product.id,client);
      await commerceAllowed(product,client);
      if(!qualification||!same(route,qualification))throw conflict();
      await recipientLock(client,first.product_id,first.network,first.recipient_phone);
      if(action==='start'){
        await ensureNoConflictingPayment(first.product_id,first.recipient_phone,client,null,verified,first.id);
        await otherActive(client,first.product_id,first.network,first.recipient_phone,first.id);
      }
      await SupplierFundingStore.lockForDelayedOrder(client,first);
    }
    const {record:order,details}=await load(ref,client);
    if(!details.collected_at||order.resolution_json||['refunded','delivered','cancelled'].includes(order.status)||
      !await SupplierFundingStore.exactTelecomPayment(client,order))throw conflict();
    if(starting&&reviewRequired(details))throw conflict('Review this overdue paid order before starting a new supplier purchase.');
    const beforeAttempt=order.status==='paid'&&['delayed_ready_manual','delayed_manual_claimed'].includes(order.failure_reason??'')&&
      !order.supplier_order_id&&!order.submitted_at;
    const liveClaim=Boolean(details.claim_until&&new Date(details.claim_until)>new Date());
    if(action==='claim'){
      if(!beforeAttempt||details.eligibility!=='eligible'||Date.now()-new Date(details.eligibility_at).getTime()>4*60*60_000||
        liveClaim&&details.claim_actor!==actor)throw conflict('The claim is held by another operator or eligibility needs a fresh check.');
      await client.query(`UPDATE ${delayed} SET claim_actor=$2,claim_until=now()+interval '10 minutes',next_check_at=NULL WHERE order_id=$1`,[order.id,actor]);
      await client.query("UPDATE orders SET failure_reason='delayed_manual_claimed',updated_at=now() WHERE id=$1",[order.id]);
    } else if(action==='release'){
      if(!beforeAttempt||!details.claim_actor||liveClaim&&details.claim_actor!==actor)throw conflict();
      await client.query(`UPDATE ${delayed} SET claim_actor=NULL,claim_until=NULL WHERE order_id=$1`,[order.id]);
      await client.query("UPDATE orders SET failure_reason='delayed_ready_manual',updated_at=now() WHERE id=$1",[order.id]);
    } else if(action==='start'){
      if(input.confirmed!==true||!beforeAttempt||details.claim_actor!==actor||!liveClaim||
        details.eligibility!=='eligible'||Date.now()-new Date(details.eligibility_at).getTime()>4*60*60_000)throw conflict();
      if(!await SupplierFundingStore.beginAttempt(order,order.supplier_cost_minor!,order.supplier_offer_ref!,{client,manual:true},true))throw conflict();
    } else if(action==='record'){
      const ref=reference(input.supplierReference);
      if(input.confirmed!==true||!ref||!Number.isSafeInteger(input.actualCostMinor)||
        !['accepted','processing'].includes(String(input.outcome))||
        order.failure_reason!=='supplier_submission_uncertain'||order.supplier_order_id||details.route.mode!=='manual')throw conflict();
      if(input.actualCostMinor!==order.supplier_cost_minor){
        await client.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,
          [order.id,JSON.stringify({actualCostMinor:input.actualCostMinor,unknown:'actual_cost_mismatch',candidateReference:ref})]);
        await event(client,order.id,actor,'cost_mismatch',{actualCostMinor:input.actualCostMinor,supplierReference:ref});
        return;
      }
      await client.query(`UPDATE orders SET supplier_order_id=$2,submitted_at=clock_timestamp(),
        status=$3,manual_review=false,failure_reason='delayed_operator_submission',updated_at=clock_timestamp() WHERE id=$1`,
      [order.id,ref,input.outcome==='processing'?'processing':'submitted']);
      await client.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,
        [order.id,JSON.stringify({actualCostMinor:input.actualCostMinor,operatorRecordedAcceptance:true})]);
    } else if(action==='attest_delivery'){
      const evidence=reference(input.evidence);
      if(!evidence||input.confirmed!==true||details.route.mode!=='manual'||!order.supplier_order_id||
        !['submitted','processing'].includes(order.status)||order.failure_reason==='delayed_operator_delivered')throw conflict();
      await client.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,
        [order.id,JSON.stringify({operatorDelivery:evidence})]);
      await client.query("UPDATE orders SET failure_reason='delayed_operator_delivered',manual_review=false,updated_at=clock_timestamp() WHERE id=$1",[order.id]);
    } else if(action==='escalate'){
      const evidence=reference(input.evidence);
      if(!evidence)throw new FinanceError('Provide an investigation reference.');
      await client.query(`UPDATE ${delayed} SET next_check_at=NULL,evidence=evidence || $2::jsonb WHERE order_id=$1`,
        [order.id,JSON.stringify({investigation:evidence})]);
      // Leave the sticky attempt state intact, if one exists.
      await client.query(`UPDATE orders SET manual_review=true,updated_at=clock_timestamp(),
        failure_reason=CASE WHEN failure_reason='supplier_submission_uncertain' THEN failure_reason ELSE 'delayed_review' END WHERE id=$1`,[order.id]);
    } else throw new FinanceError('Unknown delayed order action.');
    await event(client,order.id,actor,action,{supplierReference:reference(input.supplierReference),evidence:reference(input.evidence)});
  });
}

async function originalAttemptAt(order:OrderRecord) {
  const result=(await db().query<{attempted_at:Date|null}>(`SELECT attempted_at FROM mysteryhub_operations.supplier_funding_commitments
    WHERE order_id=$1 AND provider='telcogh'`,[order.id])).rows[0];
  if(!result?.attempted_at)throw conflict('An immutable supplier attempt is required before reconciling a reference.');
  return result.attempted_at;
}

async function recoverReference(actor:string,ref:string,input:Record<string,unknown>) {
  const supplierReference=reference(input.supplierReference);
  if(!supplierReference||input.confirmed!==true)throw new FinanceError('Confirm the original supplier reference before reconciling.');
  const {record:first,details}=await load(ref);
  if(first.failure_reason!=='supplier_submission_uncertain'||first.supplier_order_id||!first.supplier_cost_minor||
    first.supplier_provider!=='telcogh'||first.resolution_json)throw conflict();
  const product=productFor(first.product_id);
  const supplier=await providerClient().historyReceipt({reference:supplierReference,recipient:first.recipient_phone,
    size:product.dataAmount,network:product.network as 'mtn'|'telecel',costMinor:first.supplier_cost_minor,notBefore:await originalAttemptAt(first)},telcoghCompletedStatuses);
  if(!supplier||!['accepted','processing','delivered'].includes(supplier.state))
    throw conflict('Provider history could not verify the original reference, recipient, package and amount. Do not purchase again.');
  await fundingTransaction(async client=>{
    await activeUser(client,actor,'admin');
    const {record:order}=await load(ref,client);
    if(order.id!==first.id||order.failure_reason!=='supplier_submission_uncertain'||order.supplier_order_id||order.resolution_json||
      !await SupplierFundingStore.exactTelecomPayment(client,order))throw conflict();
    // An order reference recoverable from history is not a new attempt or evidence that the wallet includes this debit.
    const marked=await client.query(`SELECT 1 FROM mysteryhub_operations.supplier_funding_commitments
      WHERE order_id=$1 AND provider='telcogh' AND attempted_at IS NOT NULL`,[order.id]);
    if(!marked.rowCount)throw conflict();
    await client.query(`UPDATE orders SET supplier_order_id=$2,submitted_at=clock_timestamp(),status='submitted',
      manual_review=false,failure_reason=NULL,updated_at=clock_timestamp() WHERE id=$1`,[order.id,supplierReference]);
    await client.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,[order.id,JSON.stringify({providerOrder:supplier})]);
    if(details.route.mode==='automatic')await scheduleSupplierCheck(order.id,client);
    await event(client,order.id,actor,'original_reference_reconciled',{mode:details.route.mode});
  });
}

async function scheduleSupplierCheck(id:string,client?:PoolClient) {
  await (client??db()).query(`UPDATE ${delayed} SET next_check_at=clock_timestamp()+interval '15 minutes' WHERE order_id=$1`,[id]);
}

async function reconcile(actor:string|null,ref:string) {
  const {record:first,details}=await load(ref);
  if(!first.supplier_order_id||!first.supplier_cost_minor||first.supplier_provider!=='telcogh'||
    !['processing','submitted'].includes(first.status)||first.resolution_json)throw conflict('Record the original supplier reference before checking its outcome.');
  const product=productFor(first.product_id);
  const client=providerClient();
  const evidence={reference:first.supplier_order_id,recipient:first.recipient_phone,size:product.dataAmount,
    costMinor:first.supplier_cost_minor,network:product.network as 'mtn'|'telecel',notBefore:await originalAttemptAt(first)};
  const status=await client.status(evidence,'order_reference',telcoghCompletedStatuses);
  const history=await client.historyReceipt(evidence,telcoghCompletedStatuses);
  // Only history binds the provider's order creation to the immutable attempt.
  // A later completion date by itself cannot turn someone else's older order into a delivery.
  const state=history?.state==='delivered'&&['delivered','unknown'].includes(status)?'delivered':
    history&&['accepted','processing'].includes(history.state)&&['accepted','processing','unknown'].includes(status)?history.state:'unknown';
  const afterCommit:Array<()=>Promise<void>>=[];
  await fundingTransaction(async c=>{
    if(actor)await activeUser(c,actor,'admin');
    const {record:order}=await load(ref,c);
    if(order.supplier_order_id!==first.supplier_order_id||!['processing','submitted'].includes(order.status)||order.resolution_json)throw conflict();
    if(state==='delivered'){
      // The provider's matched completion is authoritative. Operator attestation never fabricates this timestamp.
      await OrdersStore.updateOrderStatus(order.id,'delivered',undefined,order.supplier_order_id!,JSON.stringify({status:'delivered'}),
        {expectedSupplierId:order.supplier_order_id!,client:c,afterCommit});
      await c.query(`UPDATE ${delayed} SET next_check_at=NULL WHERE order_id=$1`,[order.id]);
    }else if((state==='accepted'||state==='processing')&&order.failure_reason==='delayed_operator_submission'){
      await c.query("UPDATE orders SET failure_reason=NULL,updated_at=now() WHERE id=$1",[order.id]);
    }else if(state==='unknown'){
      await c.query(`UPDATE ${delayed} SET evidence=evidence || '{"lastReconciliation":"unknown"}'::jsonb WHERE order_id=$1`,[order.id]);
    }
    if(history)await c.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,[order.id,JSON.stringify({providerOrder:history})]);
    if(state!=='delivered'&&details.route.mode==='automatic')await scheduleSupplierCheck(order.id,c);
    if(actor||state==='delivered')await event(c,order.id,actor,'provider_status_checked',{state,mode:details.route.mode});
  });
  for(const effect of afterCommit)await effect();
}

async function resolveDelayedOrder(actor:string,ref:string,input:Record<string,unknown>) {
  const proof=reference(input.evidence);
  if(!proof||input.confirmed!==true)throw new FinanceError('Confirm the independent evidence reference before acting.');
  const {record:first}=await load(ref);
  if(!first.user_id)throw conflict();
  await fundingTransaction(async client=>{
    await activeUser(client,actor,'admin');
    await client.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",['finance:'+first.user_id]);
    await recipientLock(client,first.product_id,first.network,first.recipient_phone);
    // Follow the funding attempt lock order. Reconciliation remains possible when wallet observations are stale.
    await client.query("SELECT 1 FROM mysteryhub_operations.supplier_funding_wallets WHERE provider='telcogh' AND currency='GHS' FOR UPDATE");
    const commitment=(await client.query(`SELECT attempted_at,released_at FROM mysteryhub_operations.supplier_funding_commitments
      WHERE order_id=$1 FOR UPDATE`,[first.id])).rows[0];
    if(!commitment||commitment.attempted_at||commitment.released_at)
      throw conflict('Supplier submission may already have started. Reconcile the original supplier outcome before refunding or closing.');
    const {record:order,details}=await load(ref,client);
    if(order.supplier_order_id||order.submitted_at||order.resolution_json?.stage==='resolved')throw conflict();
    const now=new Date().toISOString();
    let release:string|null=null;
    if(input.action==='cancel_unoffered'){
      if(order.status!=='pending_payment'||order.payment_status!=='pending'||details.collected_at||details.instructions_issued_at)
        throw conflict('Collection instructions may already have been used. Keep the case open and reconcile the payment first.');
      const tx=new FinanceTx(first.user_id!,client);
      if(order.commercial_context?.promotionId){
        const welcome=await tx.find('welcome:'+order.id);
        const marker=await tx.config('welcome-phone:'+welcome?.payload.phone);
        if(welcome?.state!=='reserved'||marker?.orderId!==order.id||marker?.state!=='reserved')throw conflict('Welcome evidence needs review.');
        await tx.update(welcome,'released',{...welcome.payload,releasedAt:now});
        await tx.saveConfig('welcome-phone:'+welcome.payload.phone,{...marker,state:'released'});
      }
      release='delayed_collection_never_offered';
      await client.query("UPDATE orders SET status='cancelled',payment_status='cancelled',failure_reason=$2,manual_review=false,updated_at=now() WHERE id=$1",[order.id,release]);
    }else{
      if(order.payment_status!=='recorded'||!details.collected_at||
        !await SupplierFundingStore.exactTelecomPayment(client,order))throw conflict('Verified external collection evidence is required.');
      const resolution:import('../types/orderResolution.js').OrderResolution={version:(order.resolution_json?.version??0)+1,
        stage:'refund_pending',amountMinor:order.amount,lastActor:actor,updatedAt:now};
      if(input.action==='refund_review'){
        if(order.status!=='paid'&&order.status!=='queued')throw conflict();
        await OrdersStore.persistResolution({...order,status:'refund_pending',manual_review:true},resolution,client);
      }else{
        if(order.status!=='refund_pending'||order.resolution_json?.stage!=='refund_pending'||input.amountMinor!==order.amount)
          throw conflict('Open refund review first and verify the exact amount returned through the original collection channel.');
        release='delayed_external_refund_recorded';
        await OrdersStore.persistResolution({...order,status:'refunded',manual_review:false},{...resolution,stage:'resolved',outcome:'external_compensation',
          manual:{outcome:'external_compensation',reason:'External refund recorded after verifying return of the original collection',
            evidence:proof,reference:proof,method:'original external collection',actor,at:now}},client);
        await client.query(`UPDATE ${delayed} SET evidence=evidence || $2::jsonb WHERE order_id=$1`,[order.id,JSON.stringify({refundReference:proof})]);
      }
    }
    if(release)await client.query(`UPDATE mysteryhub_operations.supplier_funding_commitments SET released_at=clock_timestamp(),release_evidence=$2 WHERE order_id=$1`,[order.id,release]);
    await client.query(`UPDATE ${delayed} SET next_check_at=NULL,claim_actor=NULL,claim_until=NULL WHERE order_id=$1`,[order.id]);
    await event(client,order.id,actor,String(input.action),{evidence:proof,amountMinor:order.amount});
  });
}

export async function adminDelayedAction(actor:string,ref:string,input:Record<string,unknown>) {
  if(!await installed())throw unavailable();
  switch(input.action){
    case 'cancel_unoffered':
    case 'refund_review':
    case 'record_external_refund':await resolveDelayedOrder(actor,ref,input);break;
    case 'record_collection':await recordCollection(actor,ref,input);break;
    case 'recheck':await recheck(actor,ref,input.confirmed===true);break;
    case 'reconcile':await reconcile(actor,ref);break;
    case 'recover_reference':await recoverReference(actor,ref,input);break;
    case 'collection_review':{
      const evidence=reference(input.evidence);
      if(!evidence)throw new FinanceError('Provide a collection investigation reference.');
      await fundingTransaction(async client=>{
        await activeUser(client,actor,'admin');
        const {record,details}=await load(ref,client);
        if(record.status!=='pending_payment'||details.collected_at)throw conflict();
        await client.query("UPDATE orders SET manual_review=true,updated_at=now() WHERE id=$1",[record.id]);
        await event(client,record.id,actor,'collection_review',{evidence});
      });
      break;
    }
    default:await manualAction(actor,ref,String(input.action),input);
  }
  return adminDelayedDetails(ref);
}
export async function adminDelayedDetails(ref:string) {
  const {record,details}=await load(ref);
  const [history,payment,funding]=await Promise.all([
    db().query(`SELECT action,created_at,actor_id,facts FROM ${audit} WHERE order_id=$1 ORDER BY id DESC LIMIT 30`,[record.id]),
    AdminAssistedStore.decision({order:record.id}),
    db().query(`SELECT cost_minor,attempted_at,deduction_confirmed_at,settled_observed_at
      FROM mysteryhub_operations.supplier_funding_commitments WHERE order_id=$1`,[record.id]),
  ]);
  return {...queueItem(record,details),evidence:details.evidence,history:history.rows,funding:funding.rows[0]??null,
    externalReceipt:payment?.snapshot.externalReference??null,instructionsIssued:Boolean(details.instructions_issued_at)};
}

function queueItem(record:OrderRecord,details:DelayedRow) {
  return {reference:record.public_reference,product:record.product_name_snapshot,recipient:record.recipient_phone,amountMinor:record.amount,
    status:delayedStage(record,details),payment:record.payment_status,eligibility:details.eligibility,updatedAt:record.updated_at,reviewAt:details.review_at,
    supplier:record.supplier_provider,offer:record.supplier_offer_ref,costMinor:record.supplier_cost_minor,supplierReference:record.supplier_order_id,
    claimedBy:details.claim_actor,claimUntil:details.claim_until,mode:details.route.mode};
}
export async function adminDelayedQueue(search:string,offset:number,scope:string) {
  if(!await installed())return {installed:false,orders:[],counts:[],telcogh:getTelcoghReadiness(),intake:false};
  const counts=await db().query(`SELECT o.status,o.failure_reason AS reason,count(*)::int,
    count(*) FILTER(WHERE d.review_at<=now() AND o.status NOT IN ('delivered','refunded','cancelled') AND
      o.failure_reason IS DISTINCT FROM 'delayed_operator_delivered' AND coalesce(o.resolution_json->>'stage','')<>'resolved')::int AS overdue
    FROM ${delayed} d JOIN orders o ON o.id=d.order_id GROUP BY 1,2`);
  const result=await db().query<{record:OrderRecord;details:DelayedRow;overdue:boolean}>(`SELECT row_to_json(o) record,row_to_json(d) details,
    d.review_at<=now() AS overdue FROM ${delayed} d JOIN orders o ON o.id=d.order_id
    WHERE ($1='' OR o.public_reference=$1 OR o.recipient_phone=$1)
      AND ($2='all' OR ($2='active' AND o.status NOT IN ('delivered','refunded','cancelled') AND o.failure_reason IS DISTINCT FROM 'delayed_operator_delivered'
        AND coalesce(o.resolution_json->>'stage','')<>'resolved') OR ($2='overdue' AND d.review_at<=now()
        AND o.status NOT IN ('delivered','refunded','cancelled') AND o.failure_reason IS DISTINCT FROM 'delayed_operator_delivered'
        AND coalesce(o.resolution_json->>'stage','')<>'resolved'))
    ORDER BY coalesce(d.review_at<=now(),false) DESC,d.review_at NULLS LAST,o.created_at DESC,o.id LIMIT 25 OFFSET $3`,
  [canonicalGhanaPhone(search)??search,scope,offset]);
  const [policy,funding]=await Promise.all([directRoutePolicy(),SupplierFundingStore.snapshot()]);
  const wallet=funding.wallets.find(row=>row.provider==='telcogh');
  const manuallySuspended=(['mtn','telecel'] as const).filter(network=>policy.networks[network].paused.includes('telcogh'));
  return {installed:true,intake:intake(),orders:result.rows.map(row=>queueItem(row.record,row.details)),counts:counts.rows,
    telcogh:{...getTelcoghReadiness(),balanceMinor:wallet?.observedMinor??null,availableMinor:wallet?.availableMinor??null,
      balanceAt:wallet?.observedAt??null,manuallySuspended}};

}

export async function processPaidDelayedOrders() {
  // Paid checks share the free-watch provider budget. They are separately authorized and never collect payment.
  if(!flag('PAID_DELAYED_CHECKS_ENABLED')||!flag('SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED')||!await installed())return;
  const candidate=await fundingTransaction(async client=>{
    const budget=(await client.query(`SELECT next_provider_at<=now() AS ready FROM ${health} WHERE id FOR UPDATE`)).rows[0];
    if(!budget?.ready)return null;
    const row=(await client.query(`SELECT o.public_reference ref,o.id,o.failure_reason reason,o.supplier_order_id IS NOT NULL AS reconcile
      FROM ${delayed} d JOIN orders o ON o.id=d.order_id
      WHERE d.next_check_at<=now() AND d.collected_at IS NOT NULL AND o.resolution_json IS NULL AND (
        (o.supplier_order_id IS NOT NULL AND o.status IN ('submitted','processing') AND d.route->>'mode'='automatic') OR
        (o.supplier_order_id IS NULL AND (d.review_at>now() OR d.reviewed_at>now()-interval '4 hours')
          AND ((o.status='paid' AND o.failure_reason IN ('delayed_waiting_eligibility','delayed_funding_hold'))
            OR (o.status='queued' AND (o.failure_reason='supplier_funding_unavailable'
              OR o.failure_reason='delayed_ready_auto' AND NOT coalesce(o.manual_review,false))))))
      ORDER BY d.next_check_at,d.order_id LIMIT 1 FOR UPDATE OF d SKIP LOCKED`)).rows[0];
    if(!row)return null;
    await client.query(`UPDATE ${delayed} SET next_check_at=now()+interval '10 minutes' WHERE order_id=$1`,[row.id]);
    await client.query(`UPDATE ${health} SET next_provider_at=now()+interval '1 minute' WHERE id`);
    return row as {ref:string;reason:string;reconcile:boolean};
  });
  if(candidate?.reconcile)await reconcile(null,candidate.ref);
  else if(candidate?.reason==='delayed_ready_auto')await runAutomatic(candidate.ref);
  else if(candidate)await recheck(null,candidate.ref);
}
