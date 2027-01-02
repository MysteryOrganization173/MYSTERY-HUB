import {randomInt} from 'node:crypto';
import type {Request,Response} from 'express';
import {benefits, type MashupTicket} from '../../shared/mashup.js';
import {underNodeTest} from '../../shared/testRuntime.js';
import {mappingFor,mashupPlans,readiness,releaseMode,type MashupPlan} from '../data/mashup.js';
import {getPool} from '../db/connection.js';
import {FinanceStore} from '../db/financeStore.js';
import {SupplierFundingStore} from '../db/supplierFundingStore.js';
import {mashupPreflight} from '../suppliers/telcogh/mashup.js';
import type {OrderRecord} from '../types/orders.js';
import {normalizeEmail} from '../utils/authValidation.js';
import {canonicalGhanaPhone} from '../utils/phone.js';
import {rejectPreflight,requireCheckoutRecovery} from './checkoutFailure.js';
import {directProcessingConfig} from './commercialService.js';
import {createFundedTelecomCheckoutOnce,guestCheckoutId} from './directCheckoutRecovery.js';
import {directRoutePolicy} from './directRoutePolicy.js';
import {activeMtnOrderConflict} from './duplicateOrderProtection.js';
import {newPaystackPaymentsAllowed} from './operatingMode.js';
import {PaystackServerService} from './paystackService.js';
import {blocksPurchases,controlFor,normalizeControls} from '../../shared/serviceControls.js';

export function mashupMargin(p:MashupPlan,fee:{bps:number;fixedMinor:number}|null,reserve:{reserveConfigured:boolean;reserveBps:number;reserveFixedMinor:number}) {
  if(!fee||reserve?.reserveConfigured!==true)return null;
  const amounts=[fee.bps,fee.fixedMinor,reserve.reserveBps,reserve.reserveFixedMinor,p.priceMinor,p.costMinor];
  if(!amounts.every(n=>Number.isSafeInteger(n)&&n>=0&&n<=100_000_000)||!p.costMinor||!p.priceMinor)return null;
  const variableMinor=Math.max(Math.ceil(p.priceMinor*fee.bps/10000)+fee.fixedMinor,
    Math.ceil(p.priceMinor*reserve.reserveBps/10000)+reserve.reserveFixedMinor);
  const contributionMinor=p.priceMinor-p.costMinor-variableMinor;
  return contributionMinor>0?{variableMinor,contributionMinor}:null;
}
async function commercialTerms(){
  const [policy,reserve]=await Promise.all([directRoutePolicy(),directProcessingConfig()]);
  return {policy,margin:(p:MashupPlan)=>mashupMargin(p,policy.costs.paystack,reserve)};
}
export async function mashupOpen(){
  const doc=normalizeControls(await FinanceStore.readConfig('service-controls'));
  return !doc.unreadable&&!blocksPurchases(controlFor(doc,'mashup','mtn')?.state);
}
export async function mashupCatalogue():Promise<MashupTicket[]> {
  if(releaseMode()==='off')return [];
  const sales=newPaystackPaymentsAllowed()&&mashupPlans.some(p=>readiness(p)==='qualified')&&await mashupOpen();
  const terms=sales?await commercialTerms():null;
  return mashupPlans.map(p=>({id:p.id,minutes:p.minutes,mb:p.mb,sms:p.sms,priceMinor:p.priceMinor,
    validity:mappingFor(p)?.validity??null,available:!!terms&&readiness(p)==='qualified'&&!!terms.margin(p)}));
}

// Retail Data subtype. Use the same payment, funding, contact and status pipelines, with a separate admission policy.
export async function initializeMashup(req:Request,res:Response){
  const b=req.body;
  const p=mashupPlans.find(x=>x.id===b.productId);
  const m=p&&mappingFor(p);
  if(!p||!m||readiness(p)!=='qualified'||!newPaystackPaymentsAllowed()||(!underNodeTest&&!getPool())||
     b.network!=='mtn'||b.serviceType!=='data'||(b.paymentMethod!==undefined&&b.paymentMethod!=='paystack')||
     b.mashupTotalMinor!==p.priceMinor||b.amount!==p.priceMinor/100||!guestCheckoutId(b.supplierFundingRequestId)||
     !await mashupOpen())throw rejectPreflight('PACKAGE_UNAVAILABLE');
  const recipient=canonicalGhanaPhone(b.recipientPhone);
  const email=normalizeEmail(b.customerEmail||req.user?.email);
  if(!recipient||!email||b.mashupConfirmed!==true){
    res.status(400).json({error:'Confirm the MTN number and receipt email.'});return;
  }
  const terms=await commercialTerms();
  const margin=terms.margin(p);
  if(!margin)throw rejectPreflight('SERVICE_TEMPORARILY_UNAVAILABLE');
  const observedAt=await mashupPreflight(p,m).catch(()=>{throw rejectPreflight('SERVICE_TEMPORARILY_UNAVAILABLE');});
  const time=Date.now(),suffix=randomInt(100000,1000000),now=new Date(time).toISOString();
  const offer=String(m.apiId);
  const label='MTN Mashup · '+benefits(p);
  const buyer=canonicalGhanaPhone(req.user?.phone||'');
  const order:OrderRecord={
    id:guestCheckoutId(b.supplierFundingRequestId)!,public_reference:'MH-'+now.slice(0,10).replaceAll('-','')+'-'+suffix,
    payment_reference:'MH_PAY_MTN_'+time+'_'+suffix,network:'mtn',service_type:'data',
    user_id:req.user?.id??null,customer_name:req.user?.name??null,customer_email:email,
    customer_phone:buyer||recipient,recipient_phone:recipient,product_id:p.id,product_name_snapshot:label,
    bundle_size_snapshot:'Mashup · '+benefits(p),amount:p.priceMinor,face_value_minor:p.priceMinor,
    service_fee_minor:0,currency:'GHS',status:'pending_payment',payment_provider:'paystack',payment_status:'pending',
    supplier_provider:'telcogh',supplier_offer_ref:offer,supplier_cost_minor:p.costMinor,supplier_order_id:null,
    supplier_response:null,supplier_last_checked_at:null,failure_reason:null,created_at:now,updated_at:now,
    paid_at:null,submitted_at:null,delivered_at:null,
    commercial_context:{
      mashup:{minutes:p.minutes,mb:p.mb,sms:p.sms,apiId:m.apiId,portalId:p.portalId,validity:m.validity},
      regularMinor:p.priceMinor,paidMinor:p.priceMinor,discountMinor:0,pricingRevision:'mashup-v1',
      promotionId:null,promotionRevision:null,buyerPhone:buyer,referralSuspended:true,supplierCostMinor:p.costMinor,
      reserveMinor:margin.variableMinor,contributionMinor:margin.contributionMinor,
      routeDecision:{revision:terms.policy.revision,supplier:'telcogh',offer,packageId:offer,costMinor:p.costMinor,
        ...margin,referralMinor:0,observedAt},
    },
  };
  const result=await createFundedTelecomCheckoutOnce(order,b.supplierFundingRequestId);
  if(!result.success){res.status(409).json(activeMtnOrderConflict(result.existingOrder,req.user?.id));return;}
  const ref=order.public_reference;
  try {
    if(!await mashupOpen())throw requireCheckoutRecovery(ref);
    const payment=await PaystackServerService.initializeTransaction({
      reference:order.payment_reference,email,amountPesewas:order.amount,
      metadata:{service_type:'data',product_id:p.id,product_name:label,public_reference:ref,network:'mtn'},
    });
    if(!payment.success||!await SupplierFundingStore.canPresentPayment(result.order)||!await mashupOpen())
      throw requireCheckoutRecovery(ref);
    res.json({success:true,orderRef:ref,reference:order.payment_reference,accessCode:payment.accessCode,
      authorizationUrl:payment.authorizationUrl,amountGhc:order.amount/100,amountPesewas:order.amount,currency:'GHS'});
  } catch {throw requireCheckoutRecovery(ref);}
}
