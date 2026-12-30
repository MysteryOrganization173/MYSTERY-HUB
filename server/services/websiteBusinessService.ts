import {AuthStore} from '../db/authStore.js';
import { SupplierFundingStore } from '../db/supplierFundingStore.js';
import { PAYMENT_UNAVAILABLE } from '../../shared/paymentAvailability.js';
import { isManagedDataStoreOrder, managedDataStoreCheckoutEnabled, managedStoreIntentMatches } from './paymentScope.js';
import { ServiceControlService } from './serviceControlService.js';
import { randomUUID, createHash } from 'node:crypto';
import { FinanceStore, FinanceError, type FinanceOperation, type FinanceTx } from '../db/financeStore.js';
import { FinanceService, operationKey, maskWithdrawal } from './financeService.js';
import { WebsiteStore } from '../db/websiteStore.js';
import { WebsiteAssetStore } from '../db/websiteAssetStore.js';
import { OrdersStore } from '../db/ordersStore.js';
import { getPool } from '../db/connection.js';
import { AUTHORITATIVE_PRODUCTS, getAuthoritativeProduct } from '../data/productCatalog.js';
import { FulfilmentService } from './fulfilmentService.js';
import { PaystackServerService } from './paystackService.js';
import { moneyMinor } from '../../shared/money.js';
import { STORE_POLICY_DEFAULTS, minimumStorePrice, storeReserve, type StorePolicy, type StoreSnapshot } from '../../shared/storeEconomics.js';
import { validateAndNormalizeGhanaPhone, canonicalGhanaPhone, getGhanaPhoneLookupVariants } from '../utils/phone.js';
import { toSafePublicOrder, maskOrderRecipient, type OrderRecord } from '../types/orders.js';
import {websiteBusinessCapabilities} from '../../src/utils/websiteBusinessCapabilities.js';
import {AdminAuditStore} from '../db/adminAuditStore.js';
import {CheckoutFailure,rejectPreflight,requireCheckoutRecovery} from './checkoutFailure.js';
import {isPreflightCode} from '../../shared/checkoutFailure.js';

interface Wholesale { enabled:boolean; wholesaleMinor:number; version:string; updatedAt:string; actorId:string; supplierCostMinor:number }
interface Price { enabled:boolean; retailMinor:number }
interface Prices { version:string; products:Record<string,Price> }
const exact=(input:Record<string,unknown>,keys:string[])=>{if(Object.keys(input).some(key=>!keys.includes(key)))throw new FinanceError('Unexpected request field.');};
const currentPolicy=async(tx?:FinanceTx):Promise<StorePolicy>=>({...STORE_POLICY_DEFAULTS,...await(tx?tx.config('store-policy'):FinanceStore.readConfig('store-policy'))});
const wholesale=async(tx?:FinanceTx):Promise<Record<string,Wholesale>>=>await(tx?tx.config('store-wholesale'):FinanceStore.readConfig('store-wholesale'))||{};
const priceConfig=async(id:string,tx?:FinanceTx):Promise<Prices>=>await(tx?tx.config(`store:${id}`):FinanceStore.readConfig(`store:${id}`))||{version:'empty',products:{}};
async function configLock(tx:FinanceTx,exclusive=false){if(tx.client)await tx.client.query(`SELECT pg_advisory_xact_lock${exclusive?'':'_shared'}(hashtextextended($1,0))`,['store-config']);}

export class WebsiteBusinessService {
  static checkoutEnabled(): boolean {
    if (!managedDataStoreCheckoutEnabled()) return false;
    const supplier = FulfilmentService.getProvider().client;
    return process.env.NODE_ENV !== 'production' || (supplier.isFulfillmentEnabled() && supplier.isConfigured());
  }

  /** Read-only preview and apply share the same calculation; the server recomputes costs, floors and changes before every write. */
  static async resellerBulkPreview(adminId:string,input:Record<string,unknown>,tx?:FinanceTx) {
    exact(input,['productIds','perGbMinor','discountFromGb','discountBps','activation','pricesMinor','developerTargetsMinor']);
    if(!Array.isArray(input.productIds)||!input.productIds.length||input.productIds.length>Object.keys(AUTHORITATIVE_PRODUCTS).length||new Set(input.productIds).size!==input.productIds.length)throw new FinanceError('Select unique configured plans.');
    if(!['preserve','enable','disable'].includes(String(input.activation)))throw new FinanceError('Choose an activation action.');
    const rate=input.perGbMinor===null?null:moneyMinor(input.perGbMinor);
    const discount=input.discountBps as number,threshold=input.discountFromGb as number;
    if(!Number.isInteger(discount)||discount<0||discount>5000||!Number.isInteger(threshold)||threshold<1||threshold>10000||rate===null&&discount!==0)throw new FinanceError('Invalid larger-bundle discount.');
    // Nonlinear bundle prices are exact totals in pesewas, never a client-supplied cost or margin.
    const totals=new Map<string,number>();
    if(input.pricesMinor!==undefined){
      if(rate!==null||!input.pricesMinor||typeof input.pricesMinor!=='object'||Array.isArray(input.pricesMinor))
        throw new FinanceError('Use either a per-GB rate or exact bundle prices.');
      for(const [id,value] of Object.entries(input.pricesMinor)){
        if(!input.productIds.includes(id))throw new FinanceError('Unexpected bundle price.');
        totals.set(id,moneyMinor(value));
      }
      if(totals.size!==input.productIds.length)throw new FinanceError('Price every selected bundle.');
    }
    // A proposed developer price is a comparison for this batch only. It can
    // raise the floor, never lower the real supplier cost or configure the API.
    const targets=new Map<string,number>();
    if(input.developerTargetsMinor!==undefined){
      if(!totals.size||!input.developerTargetsMinor||typeof input.developerTargetsMinor!=='object'||Array.isArray(input.developerTargetsMinor))
        throw new FinanceError('Compare developer prices against exact wholesale totals.');
      for(const [id,value] of Object.entries(input.developerTargetsMinor)){
        if(!totals.has(id))throw new FinanceError('Unexpected developer comparison.');
        targets.set(id,moneyMinor(value));
      }
      if(targets.size!==totals.size)throw new FinanceError('Compare every selected bundle.');
    }
    const repricing=rate!==null||totals.size>0;
    const policy=await currentPolicy(tx),costs=await wholesale(tx);
    // Resolve every plan against one fresh supplier snapshot. Never fall back to stale cached cost.
    const provider=FulfilmentService.getProvider();
    const catalogSnapshot=await provider.getRawCatalog(true).catch(()=>null);
    const rows=await Promise.all((input.productIds as unknown[]).map(async id=>{
      if(typeof id!=='string')throw new FinanceError('Invalid plan.');
      const p=getAuthoritativeProduct(id);if(!p||!p.isActive||p.id!==id)throw new FinanceError('Plan is no longer available. Refresh.');
      const previous=costs[id]||null;
      const resolved=catalogSnapshot===null?null:await provider.resolvePackage(p.network,p.dataAmount,catalogSnapshot).catch(()=>null);
      const rawCost=resolved?.resolved?.supplierCostMinor;
      const supplierCostMinor=Number.isSafeInteger(rawCost)&&Number(rawCost)>0?Number(rawCost):null;
      const size=/^(\d+(?:\.\d+)?)GB$/i.exec(p.dataAmount),gb=size?Number(size[1]):null;
      const enabled=input.activation==='preserve'?previous?.enabled||false:input.activation==='enable';
      let proposedMinor=totals.get(id)??previous?.wholesaleMinor??null;
      if(rate!==null){if(gb===null)throw new FinanceError('Plan size cannot be priced per GB. Use manual pricing.');proposedMinor=moneyMinor(Math.round(rate*gb*(gb>=threshold?10000-discount:10000)/10000));}
      const errors:string[]=[];
      if((enabled||repricing)&&(supplierCostMinor===null||proposedMinor===null||proposedMinor<supplierCostMinor))errors.push('Wholesale must cover this plan’s current supplier cost.');
      const developerTargetMinor=targets.get(id)??null;
      if(developerTargetMinor!==null&&proposedMinor!==null&&proposedMinor<developerTargetMinor)
        errors.push('Reseller wholesale is below the proposed developer price.');
      const minimumWholesaleMinor=supplierCostMinor===null?null:Math.max(supplierCostMinor,developerTargetMinor??0);
      if(enabled&&(!policy.enabled||policy.reserveBps===0&&policy.reserveFixedMinor===0))errors.push('Configure and enable the processing policy first.');
      let minimumRetailMinor:number|null=null;
      try {minimumRetailMinor=proposedMinor===null?null:minimumStorePrice(proposedMinor,policy);}catch {if(enabled||repricing)errors.push('No permitted retail price exists under the current reserve policy.');}
      return {productId:id,network:p.network,dataAmount:p.dataAmount,previous,enabled,proposedMinor,supplierCostMinor,minimumWholesaleMinor,developerTargetMinor,minimumRetailMinor,reserveAtMinimumMinor:minimumRetailMinor===null?null:storeReserve(minimumRetailMinor,policy),platformSpreadMinor:proposedMinor===null||supplierCostMinor===null?null:proposedMinor-supplierCostMinor,errors};
    }));
    if(rate!==null&&new Set(rows.map(r=>r.network)).size!==1)throw new FinanceError('Set a per-GB rate for one network at a time.');
    rows.sort((a,b)=>a.productId.localeCompare(b.productId));
    const revision=createHash('sha256').update(JSON.stringify({adminId,input,policy,rows})).digest('hex');
    const changeCount=rows.filter(row=>row.proposedMinor!==null&&(!row.previous||row.previous.wholesaleMinor!==row.proposedMinor||row.previous.enabled!==row.enabled)).length;
    return {revision,policy,rows,changeCount,valid:changeCount>0&&rows.every(r=>!r.errors.length)};
  }
  static async resellerBulkApply(adminId:string,input:Record<string,unknown>) {
    exact(input,['confirmed','revision','proposal']);
    if(input.confirmed!==true||typeof input.revision!=='string'||!input.proposal||typeof input.proposal!=='object'||Array.isArray(input.proposal))throw new FinanceError('Preview and confirm the proposed changes.');
    return FinanceStore.transaction(adminId,async tx=>{
      await configLock(tx,true);
      const preview=await this.resellerBulkPreview(adminId,input.proposal as Record<string,unknown>,tx);
      if(preview.revision!==input.revision)throw new FinanceError('Pricing, supplier costs or policy changed. Preview again.',409);
      if(!preview.changeCount)throw new FinanceError('No prices or activation states would change.');
      if(!preview.valid)throw new FinanceError('Resolve every validation error before applying.');
      const costs={...await wholesale(tx)};
      const changes=preview.rows.filter(row=>row.proposedMinor!==null&&(!row.previous||row.previous.wholesaleMinor!==row.proposedMinor||row.previous.enabled!==row.enabled));
      for(const row of changes){
        if(row.proposedMinor===null)continue;
        costs[row.productId]={enabled:row.enabled,wholesaleMinor:row.proposedMinor,version:randomUUID(),updatedAt:new Date().toISOString(),actorId:adminId,supplierCostMinor:row.supplierCostMinor??row.previous?.supplierCostMinor??0};
      }
      await tx.saveConfig('store-wholesale',costs);
      await tx.audit(adminId,'store_wholesale_bulk_changed','store-wholesale',{revision:preview.revision,proposal:input.proposal,policyVersion:preview.policy.version,changes:changes.map(row=>({productId:row.productId,previous:row.previous,next:costs[row.productId]||null,supplierCostMinor:row.supplierCostMinor}))});
      return {applied:changes.length};
    });
  }
  static async owned(siteId:string,userId:string){return WebsiteAssetStore.ownedSite(siteId,userId);}
  static async catalog(siteId:string,userId?:string) {
    const site=userId?await this.owned(siteId,userId):await WebsiteStore.findPublishedSiteById(siteId);
    if(!site||!userId&&site.status!=='published')throw new FinanceError('Store not found.',404);
    if(site.template_id!=='tmpl-data-reseller')return {version:'empty',products:[],managed:false,checkoutAvailable:false};
    const [policy,costs,prices,blocked]=await Promise.all([currentPolicy(),wholesale(),priceConfig(site.id),ServiceControlService.blockedNetworks('data')]);
    const commercial=userId?await FinanceStore.readConfig('direct-pricing'):null;
    const products=Object.values(AUTHORITATIVE_PRODUCTS).filter(product=>product.isActive).flatMap(product=>{
      const cost=costs[product.id],price=prices.products[product.id];
      const floor=cost&&policy.enabled?minimumStorePrice(cost.wholesaleMinor,policy):null;
      const eligible=!!(!blocked.has(product.network)&&policy.enabled&&cost?.enabled&&price?.enabled&&floor!==null&&price.retailMinor>=floor);
      if(!userId&&!eligible)return [];
      return [{id:product.id,network:product.network,networkName:product.networkName,dataAmount:product.dataAmount,validity:product.validity,description:product.description,retailMinor:price?.retailMinor||0,enabled:price?.enabled||false,...(userId?{wholesaleMinor:cost?.wholesaleMinor??null,minimumMinor:floor,recommendedMinor:Math.max(floor??0,commercial?.products?.[product.id]?.recommendedMinor??commercial?.products?.[product.id]?.retailMinor??product.amountPesewas),estimatedMinor:eligible?price.retailMinor-cost.wholesaleMinor-storeReserve(price.retailMinor,policy):null,eligible,configured:!!cost?.enabled}: {})}];
    });
    const checkoutAvailable=policy.enabled && this.checkoutEnabled() && products.some(p=>!userId||p.eligible) &&
      (await AuthStore.findUserById(site.user_id))?.status==='active';
    return {managed:true,version:prices.version,products,checkoutAvailable,...(userId?{policy}:{})};
  }
  static async savePrices(siteId:string,userId:string,input:Record<string,unknown>) {
    exact(input,['expectedVersion','products']);
    if(!Array.isArray(input.products)||input.products.length>Object.keys(AUTHORITATIVE_PRODUCTS).length)throw new FinanceError('Invalid bundle prices.');
    return FinanceStore.transaction(userId,async tx=>{
      await configLock(tx);
      // Reuse this transaction's connection: five simultaneous saves must not each hold one
      // of the five pool slots while waiting for a second slot to check website ownership.
      const site=tx.client?(await tx.client.query("SELECT id,template_id FROM website_sites WHERE id=$1 AND user_id=$2 AND status<>'archived' FOR UPDATE",[siteId,userId])).rows[0]:await this.owned(siteId,userId);
      if(!site)throw new FinanceError('Website not found.',404);
      if(site.template_id!=='tmpl-data-reseller')throw new FinanceError('Select the Data Reseller template first.');
      const existing=await priceConfig(siteId,tx);if(input.expectedVersion!==existing.version)throw new FinanceError('Prices changed. Refresh before saving.',409);
      const policy=await currentPolicy(tx),costs=await wholesale(tx),products={...existing.products};const seen=new Set<string>();
      for(const item of input.products as any[]) {
        exact(item,['productId','retailMinor','enabled']);const product=getAuthoritativeProduct(item.productId);
        if(!product||!product.isActive||seen.has(product.id)||typeof item.enabled!=='boolean')throw new FinanceError('Invalid or duplicate bundle.');seen.add(product.id);
        const retail=moneyMinor(item.retailMinor,true),cost=costs[product.id];
        if(cost?.enabled&&policy.enabled&&retail>0&&retail<minimumStorePrice(cost.wholesaleMinor,policy))throw new FinanceError('Set a price at or above the configured minimum online price.');
        if(item.enabled&&(!policy.enabled||!cost?.enabled||retail<minimumStorePrice(cost.wholesaleMinor,policy)))throw new FinanceError('Set a price at or above the configured minimum online price.');
        products[product.id]={enabled:item.enabled,retailMinor:retail};
      }
      const result={version:randomUUID(),products};await tx.saveConfig(`store:${siteId}`,result);await tx.audit(userId,'store_prices_changed',siteId,{version:result.version,product_count:seen.size});return result;
    });
  }
  static async adminConfig() {
    const provider=FulfilmentService.getProvider();
    const [policy,costs,snapshot]=await Promise.all([currentPolicy(),wholesale(),provider.getRawCatalog(true).catch(()=>null)]);
    const products=await Promise.all(Object.values(AUTHORITATIVE_PRODUCTS).filter(p=>p.isActive).map(async p=>{
      const resolved=snapshot===null?null:await provider.resolvePackage(p.network,p.dataAmount,snapshot).catch(()=>null);
      return {id:p.id,network:p.network,dataAmount:p.dataAmount,supplierCostMinor:resolved?.resolved?.supplierCostMinor??null,wholesale:costs[p.id]||null};
    }));return {policy,products,audit:(await AdminAuditStore.findRecent(100)).filter(a=>['store_wholesale_bulk_changed','store_wholesale_changed','store_policy_changed'].includes(a.action)).slice(0,25)};
  }
  static async savePolicy(adminId:string,input:Record<string,unknown>) {
    exact(input,['confirmed','expectedVersion','enabled','reserveBps','reserveFixedMinor','withdrawalMinimumMinor','withdrawalFeeBps']);
    if(input.confirmed!==true||typeof input.enabled!=='boolean'||!Number.isInteger(input.reserveBps)||Number(input.reserveBps)<0||Number(input.reserveBps)>=10000||!Number.isInteger(input.withdrawalFeeBps)||Number(input.withdrawalFeeBps)<0||Number(input.withdrawalFeeBps)>5000)throw new FinanceError('Confirm a valid processing and withdrawal policy.');
    const policy:StorePolicy={enabled:input.enabled,reserveBps:Number(input.reserveBps),reserveFixedMinor:moneyMinor(input.reserveFixedMinor,true),withdrawalMinimumMinor:moneyMinor(input.withdrawalMinimumMinor),withdrawalFeeBps:Number(input.withdrawalFeeBps),version:randomUUID()};
    // Zero processing reserve is not a safe implicit assumption about external fees.
    if(policy.enabled&&policy.reserveBps===0&&policy.reserveFixedMinor===0)throw new FinanceError('Configure a conservative payment-processing reserve before enabling stores.');
    return FinanceStore.transaction(adminId,async tx=>{await configLock(tx,true);const previous=await currentPolicy(tx);if(previous.version!==input.expectedVersion)throw new FinanceError('Policy changed. Refresh.',409);await tx.saveConfig('store-policy',policy);await tx.audit(adminId,'store_policy_changed','store-policy',{previous,next:policy});return policy;});
  }
  static async saveWholesale(adminId:string,input:Record<string,unknown>) {
    exact(input,['confirmed','productId','expectedVersion','wholesaleMinor','enabled']);
    const product=getAuthoritativeProduct(String(input.productId));if(!product||input.confirmed!==true||typeof input.enabled!=='boolean')throw new FinanceError('Confirm a valid product configuration.');
    const amount=moneyMinor(input.wholesaleMinor);
    const provider=FulfilmentService.getProvider();
    const snapshot=input.enabled?await provider.getRawCatalog(true).catch(()=>null):null;
    const resolved=snapshot===null?null:await provider.resolvePackage(product.network,product.dataAmount,snapshot).catch(()=>null);
    const cost=resolved?.resolved?.supplierCostMinor;
    if(input.enabled&&(!Number.isSafeInteger(cost)||Number(cost)<=0||amount<Number(cost)))throw new FinanceError('Wholesale must cover the current authoritative supplier cost.');
    return FinanceStore.transaction(adminId,async tx=>{await configLock(tx,true);const costs=await wholesale(tx);if((costs[product.id]?.version||'empty')!==input.expectedVersion)throw new FinanceError('Wholesale changed. Refresh.',409);
      const previous=costs[product.id]||null;const row:Wholesale={enabled:input.enabled as boolean,wholesaleMinor:amount,version:randomUUID(),updatedAt:new Date().toISOString(),actorId:adminId,supplierCostMinor:cost??previous?.supplierCostMinor??0};costs[product.id]=row;await tx.saveConfig('store-wholesale',costs);await tx.audit(adminId,'store_wholesale_changed',product.id,{previous,next:row});return row;});
  }
  private static async existingCheckout(ownerId:string,siteId:string,key:string,input:Record<string,unknown>,recipient:string,customerId?:string){
    const row=await FinanceStore.read(ownerId,tx=>tx.find(key));if(!row)return null;
    if(row.payload.siteId!==siteId||row.payload.productId!==input.productId||row.payload.recipient!==recipient||row.payload.email!==input.customerEmail||row.payload.customerId!==(customerId||null))throw requireCheckoutRecovery();
    return this.checkoutResponse(row);
  }
  private static async checkoutResponse(row:FinanceOperation){
    const order=await OrdersStore.findOrder(row.payload.orderId);
    if(!order||!isManagedDataStoreOrder(order)||order.status!=='pending_payment'||order.payment_status!=='pending'||
       order.paid_at||order.supplier_order_id||row.state!=='pending'||!managedStoreIntentMatches(order,row)||
       typeof row.payload.accessCode!=='string'||!row.payload.accessCode||!await SupplierFundingStore.canPresentPayment(order))throw requireCheckoutRecovery(row.payload.publicRef);
    return {success:true,orderRef:row.payload.publicRef,reference:row.payload.reference,amountPesewas:row.amount_minor,currency:'GHS',accessCode:row.payload.accessCode,authorizationUrl:row.payload.authorizationUrl,isSimulated:row.payload.isSimulated};
  }
  static async initialize(siteId:string,input:Record<string,unknown>,customerId?:string) {
    if (!this.checkoutEnabled()) throw new FinanceError(PAYMENT_UNAVAILABLE.error,503);
    exact(input,['productId','recipientPhone','customerEmail','requestId','expectedMinor','campaignToken','campaignVisitorId','campaignAttemptId']);
    const phone=validateAndNormalizeGhanaPhone(input.recipientPhone as string);if(!phone.isValid||!phone.normalized!)throw new FinanceError('Enter a valid Ghana recipient number.');
    if(typeof input.customerEmail!=='string'||input.customerEmail.length>254||!/^\S+@\S+\.\S+$/.test(input.customerEmail))throw new FinanceError('Enter a valid receipt email.');
    const initialSite=await WebsiteStore.findPublishedSiteById(siteId);if(!initialSite||initialSite.status!=='published'||initialSite.template_id!=='tmpl-data-reseller')throw new FinanceError('Store not found.',404);
    const key=`store-checkout:${operationKey(input.requestId)}`;
    const previous=await this.existingCheckout(initialSite.user_id,siteId,key,input,phone.normalized!,customerId);
    const reject=async(code:import('../../shared/checkoutFailure.js').PreflightCode):Promise<never>=>{const concurrent=await this.existingCheckout(initialSite.user_id,siteId,key,input,phone.normalized!,customerId);if(concurrent||previous)throw requireCheckoutRecovery((concurrent||previous)!.orderRef);throw rejectPreflight(code);};
    const product=getAuthoritativeProduct(String(input.productId));if(!product?.isActive||product.id!==input.productId){return reject('PACKAGE_UNAVAILABLE');}
    // 3.6.3: a network whose Data is paused in the Service Control Center refuses new store purchases too (an existing
    // checkout still goes to recovery through reject()).
    if(await ServiceControlService.purchaseBlock('data',product.network))return reject('SERVICE_TEMPORARILY_UNAVAILABLE');
    let supplierRoute:ReturnType<typeof FulfilmentService.resolveRoute>;
    try {supplierRoute=FulfilmentService.resolveRoute({service:'data',network:product.network,productId:product.id});}
    catch {return reject('SERVICE_TEMPORARILY_UNAVAILABLE');}
    const preflight=await FulfilmentService.preflightCheck(product.network,product.dataAmount,phone.normalized!);
    if(!preflight.allowed||!Number.isSafeInteger(preflight.supplierCostMinor)||Number(preflight.supplierCostMinor)<=0||!preflight.supplierOfferRef){
      return reject(!preflight.allowed&&isPreflightCode(preflight.code)?preflight.code:'PACKAGE_UNAVAILABLE');
    }
    const created=await FinanceStore.transaction(initialSite.user_id,async tx=>{
      await configLock(tx);
      const old=await tx.find(key);
      if(old&&(old.kind!=='store_checkout'||old.payload.siteId!==siteId||old.payload.productId!==product.id||
        old.payload.recipient!==phone.normalized!||old.payload.email!==input.customerEmail||
        old.payload.customerId!==(customerId||null)))throw requireCheckoutRecovery();
      const block=(code:import('../../shared/checkoutFailure.js').PreflightCode):never=>{
        if(old||previous)throw requireCheckoutRecovery(old?.payload.publicRef||previous?.orderRef);
        throw rejectPreflight(code);
      };
      const site=await WebsiteStore.findPublishedSiteById(siteId,tx.client);
      if(!site||site.user_id!==initialSite.user_id||site.template_id!=='tmpl-data-reseller'||
        (await ServiceControlService.blockedNetworks('data',tx)).has(product.network))return block('SERVICE_TEMPORARILY_UNAVAILABLE');
      const ownerActive=tx.client ? (await tx.client.query("SELECT 1 FROM users WHERE id=$1 AND status='active' FOR SHARE",[site.user_id])).rowCount===1 :
        (await AuthStore.findUserById(site.user_id))?.status==='active';
      if (!ownerActive) return block('SERVICE_TEMPORARILY_UNAVAILABLE');
      const policy=await currentPolicy(tx),costs=await wholesale(tx),prices=await priceConfig(siteId,tx),cost=costs[product.id],price=prices.products[product.id];
      if(!policy.enabled||!cost?.enabled||!price?.enabled||cost.wholesaleMinor<Number(preflight.supplierCostMinor)||
        price.retailMinor<minimumStorePrice(cost.wholesaleMinor,policy))return block('PACKAGE_UNAVAILABLE');
      if(input.expectedMinor!==price.retailMinor)return block('CHECKOUT_REVIEW_REQUIRED');
      if(old){
        const order=await OrdersStore.findOrder(old.payload.orderId,tx.client);
        if(old.amount_minor!==price.retailMinor||order?.store_context?.ownerId!==site.user_id||
          order.supplier_provider!==supplierRoute.providerId||order.supplier_offer_ref!==preflight.supplierOfferRef||
          order.supplier_cost_minor!==preflight.supplierCostMinor||order.store_context.policyVersion!==policy.version||
          order.store_context.wholesaleVersion!==cost.version||order.store_context.priceVersion!==prices.version)
          return block('CHECKOUT_REVIEW_REQUIRED');
        return {row:old,fresh:false};
      }
      if(previous)throw requireCheckoutRecovery(previous.orderRef);
      const snapshot:StoreSnapshot={channel:'website_store',siteId,ownerId:site.user_id,productId:product.id,retailMinor:price.retailMinor,wholesaleMinor:cost.wholesaleMinor,reserveMinor:storeReserve(price.retailMinor,policy),earningMinor:price.retailMinor-cost.wholesaleMinor-storeReserve(price.retailMinor,policy),supplierCostMinor:preflight.supplierCostMinor!,currency:'GHS',policyVersion:policy.version,wholesaleVersion:cost.version,priceVersion:prices.version};
      if(product.network==='mtn') {
        if(tx.client){await tx.client.query("SELECT pg_advisory_xact_lock(hashtext('mtn_' || $1))",[canonicalGhanaPhone(phone.normalized!)]);const active=await tx.client.query("SELECT id FROM orders WHERE network='mtn' AND recipient_phone=ANY($1::text[]) AND status IN ('paid','queued','submitted','processing','refund_pending') LIMIT 1",[getGhanaPhoneLookupVariants(phone.normalized!)]);if(active.rows.length)throw rejectPreflight('ACTIVE_MTN_ORDER');}
        else if(await OrdersStore.findActiveMtnOrder(phone.normalized!))throw rejectPreflight('ACTIVE_MTN_ORDER');
      }
      const id=`ord_${randomUUID()}`,reference=`MH_STORE_${randomUUID()}`,publicRef=`MH-${randomUUID()}`,now=new Date().toISOString();
      const order:OrderRecord={id,user_id:customerId||null,public_reference:publicRef,customer_name:null,customer_email:input.customerEmail as string,customer_phone:phone.normalized!,recipient_phone:phone.normalized!,network:product.network,service_type:'data',product_id:product.id,product_name_snapshot:`${product.networkName} ${product.dataAmount}`,bundle_size_snapshot:product.dataAmount,amount:snapshot.retailMinor,currency:'GHS',status:'pending_payment',payment_provider:'paystack',payment_reference:reference,payment_status:'pending',supplier_provider:supplierRoute.providerId,supplier_order_id:null,supplier_response:null,supplier_cost_minor:snapshot.supplierCostMinor,supplier_offer_ref:preflight.supplierOfferRef??null,supplier_last_checked_at:null,failure_reason:null,created_at:now,updated_at:now,paid_at:null,submitted_at:null,delivered_at:null,referrer_user_id:null,referral_attribution_id:null,referral_code:null,store_context:snapshot};
      await OrdersStore.createOrder(order,tx.client);
      const row=await tx.create('store_checkout',key,order.amount,{siteId,productId:product.id,recipient:phone.normalized!,email:input.customerEmail,customerId:customerId||null,orderId:id,reference,publicRef,managedPaymentVersion:1},'initializing');return {row,fresh:true};
    });
    let row=created.row;
    try{
    if(created.fresh) {
      const payment=await PaystackServerService.initializeManagedDataStoreTransaction(row.payload.reference,key);
      const ready=payment.success&&payment.reference===row.payload.reference&&typeof payment.accessCode==='string'&&!!payment.accessCode;
      row=await FinanceStore.transaction(initialSite.user_id,async tx=>{const current=(await tx.find(key))!;return tx.update(current,ready?'pending':'initialization_uncertain',{...current.payload,...(ready?{accessCode:payment.accessCode,authorizationUrl:payment.authorizationUrl,isSimulated:payment.isSimulated===true}:{})});});
    }
    return await this.checkoutResponse(row);
    }catch(error){if(error instanceof CheckoutFailure)throw error;throw requireCheckoutRecovery(row.payload.publicRef);}
  }
  /** Durable order is authority. Repeat calls recover missing effects without duplicate credits. */
  static async syncOrder(input:OrderRecord) {
    if(!input.store_context)return;
    return FinanceStore.transaction(input.store_context.ownerId,async tx=>{
      const order=await OrdersStore.findOrder(input.id,tx.client);if(!order?.store_context||order.payment_status!=='success')return;
      const snapshot=order.store_context,key=`store-sale:${order.id}`;let row=await tx.find(key);
      if(!row)row=await tx.create('store_sale',key,snapshot.earningMinor,{orderId:order.id,siteId:snapshot.siteId,snapshot},'pending');
      if(order.status==='delivered'&&!order.manual_review&&row.state==='pending') {
        if(snapshot.earningMinor>0)await tx.append(row,'store',snapshot.earningMinor,'Delivered store sale');
        await tx.update(row,'available',{...row.payload,availableAt:order.delivered_at||new Date().toISOString()});
      } else if(['failed','cancelled','refunded'].includes(order.status)&&!order.manual_review&&['pending','available','manual_review'].includes(row.state)) {
        if(row.payload.availableAt) {
          const earnings=await tx.storeEarnings();if(earnings.availableMinor<row.amount_minor){await tx.update(row,'manual_review');await tx.restrict();return;}
          const reversal=await tx.create('reversal',`store-reversal:${order.id}`,row.amount_minor,{orderId:order.id,source:'store'});
          if(row.amount_minor>0)await tx.append(reversal,'store',-row.amount_minor,'Store sale reversal');
        }
        await tx.update(row,'reversed',{...row.payload,reversedAt:new Date().toISOString()});
      }
    });
  }
  static async publicOrder(siteId:string,reference:string) {
    if(!/^MH-[a-zA-Z0-9-]{1,60}$/.test(reference))throw new FinanceError('Order not found.',404);
    let order=await OrdersStore.findOrder(reference);
    if(!order?.store_context||order.store_context.siteId!==siteId)throw new FinanceError('Order not found.',404);
    order=await FulfilmentService.refreshOrderStatusIfDue(order);
    return toSafePublicOrder(order);
  }
  static async siteOrders(siteId:string,offset=0,lastFour=''):Promise<OrderRecord[]> {
    if(lastFour && !/^\d{4}$/.test(lastFour))throw new FinanceError('Enter exactly the last four recipient digits.');
    offset=Math.max(0,Math.min(100000,Math.floor(Number(offset)||0)));
    const db=getPool();return db?(await db.query<OrderRecord>("SELECT * FROM orders WHERE store_context->>'siteId'=$1 AND ($3::text = '' OR right(regexp_replace(recipient_phone, '[^0-9]', '', 'g'),4)=$3) ORDER BY created_at DESC,id DESC LIMIT 25 OFFSET $2",[siteId,offset,lastFour])).rows:OrdersStore.adminDevOrders().filter(o=>o.store_context?.siteId===siteId&&(!lastFour||o.recipient_phone.replace(/\D/g,'').slice(-4)===lastFour)).sort((a,b)=>b.created_at.localeCompare(a.created_at)||b.id.localeCompare(a.id)).slice(offset,offset+25);
  }
  static async recoverEffects() {
    const db=getPool();
    // Use the same owner/key as syncOrder. A delivered sale whose earnings
    // are already available has no transition to apply and must not fill the batch.
    const orders:OrderRecord[]=db?(await db.query<OrderRecord>(`
      SELECT o.* FROM orders o
      LEFT JOIN finance_operations f
        ON f.user_id=o.store_context->>'ownerId' AND f.idempotency_key='store-sale:'||o.id
      WHERE o.store_context IS NOT NULL AND o.payment_status='success'
        AND (o.status='paid' OR f.id IS NULL OR (
          f.state IN ('pending','available','manual_review')
          AND o.status IN ('delivered','failed','refunded','cancelled')
          AND (
            (COALESCE(o.manual_review,false) AND o.supplier_order_id IS NOT NULL)
            OR (NOT COALESCE(o.manual_review,false) AND (o.status<>'delivered' OR f.state='pending'))
          )
        ))
      ORDER BY o.updated_at,o.id LIMIT 50`)).rows:OrdersStore.adminDevOrders().filter(o=>o.store_context&&o.payment_status==='success');
    for(const order of orders){try{if(order.manual_review&&order.supplier_order_id)await FulfilmentService.refreshOrderStatusIfDue(order,true);await this.syncOrder(order);if(order.status==='paid')await FulfilmentService.processPaidOrder(order.payment_reference,order.paid_at!,'Managed store recovery');}catch{ /* Durable order remains eligible on the next pass. */ }}
  }
  static safeStoreOrder(o:OrderRecord) {return {id:o.id,reference:o.public_reference,createdAt:o.created_at,network:o.network,bundle:o.bundle_size_snapshot,recipient:maskOrderRecipient(o.recipient_phone),retailMinor:o.amount,earningMinor:o.store_context!.earningMinor,status:o.status,manualReview:!!o.manual_review,paid:o.payment_status==='success',snapshot:o.store_context};}
  /** `resolved` is only passed by staff history views, which may read an archived (deleted) website. */
  static async ownerSummary(siteId:string,userId:string,offset=0,resolved?:Awaited<ReturnType<typeof WebsiteStore.findSiteRecordById>>,lastFour='') {
    const site=resolved||await this.owned(siteId,userId);const orders=await this.siteOrders(siteId,offset,lastFour);for(const order of orders)await this.syncOrder(order);
    const hasOrders=orders.length>0 || ((offset>0||!!lastFour) && (await this.siteOrders(siteId,0)).length>0);
    return FinanceStore.transaction(userId,async tx=>{const operations=await tx.operations(),ledger=await tx.ledger();return {capabilities:websiteBusinessCapabilities(site,hasOrders,operations,ledger.some(e=>e.bucket==='store')),orders:orders.map(o=>({...this.safeStoreOrder(o),earningState:operations.find(row=>row.idempotency_key===`store-sale:${o.id}`)?.state||(o.payment_status==='success'?'awaiting_reconciliation':'awaiting_payment')})),earnings:await tx.storeEarnings(),policy:await currentPolicy(tx),withdrawals:operations.filter(o=>o.kind==='withdrawal'&&o.payload.source==='store').slice(offset,offset+25).map(maskWithdrawal),ledger:ledger.filter(e=>e.bucket==='store').slice(offset,offset+25),activity:operations.filter(o=>o.payload.siteId===siteId||o.kind==='withdrawal'&&o.payload.source==='store').slice(0,15).map(o=>({id:o.id,kind:o.kind,state:o.state,createdAt:o.created_at,amountMinor:o.amount_minor}))};});
  }
  static async withdraw(siteId:string,userId:string,input:Record<string,unknown>){await this.owned(siteId,userId);exact(input,['confirmed','amountMinor','requestId','phone','network','recipientName']);return FinanceService.requestWithdrawal(userId,{...input,source:'store'});}
  static async reconcileReversal(adminId:string,orderId:string,input:Record<string,unknown>) {
    exact(input,['confirmed','reason']);
    if(input.confirmed!==true||typeof input.reason!=='string'||!input.reason.trim()||input.reason.length>160)throw new FinanceError('Confirm reconciliation with an operational reason.');
    const order=await OrdersStore.findOrder(orderId);if(!order?.store_context||!['refunded','failed','cancelled'].includes(order.status)||order.manual_review)throw new FinanceError('A definitive store reversal is required.',409);
    await this.syncOrder(order);
    return FinanceStore.transaction(order.store_context.ownerId,async tx=>{const row=await tx.find(`store-sale:${order.id}`);if(row?.state!=='reversed')throw new FinanceError('Recover funds or release unpaid reservations before reconciliation.',409);await tx.clearRestriction();await tx.audit(adminId,'store_reversal_reconciled',order.id,{reason:input.reason,amount_minor:row.amount_minor});return {reconciled:true};});
  }
}
