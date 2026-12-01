import {campaignOrderContext} from '../services/campaignContext.js';
import { PAYMENT_UNAVAILABLE } from '../../shared/paymentAvailability.js';
import { Router } from 'express';
import { FinanceError } from '../db/financeStore.js';
import { ReferralService } from '../services/referralService.js';
import { randomUUID } from 'node:crypto';
import { ALLOWED_ORIGINS } from '../middleware/cors.js';
import { requireAuth } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { AfaService } from '../services/afaService.js';
import { CommercialService } from '../services/commercialService.js';
import { afaRequestMatchesQuote } from '../../shared/afaPricing.js';
import { AfaStore, AfaDuplicateError } from '../db/afaStore.js';
import { OrdersStore } from '../db/ordersStore.js';
import { afaPaystackEnabled } from '../services/paymentScope.js';
import { PaystackServerService } from '../services/paystackService.js';
import { AfaValidationError, validateAfaPayload } from '../../shared/afa.js';
import { validateAndNormalizeGhanaPhone } from '../utils/phone.js';
import type { OrderRecord } from '../types/orders.js';

export const afaRouter = Router();
const checkoutQuote = async (_req:unknown,res:import('express').Response) => {
  res.setHeader('Cache-Control','no-store');
  try { res.json(await CommercialService.afaCheckoutQuote()); }
  catch { res.status(503).json({available:false,enabled:false,standardMinor:null,totalMinor:null,pricingRevision:null,
    retailPriceMinor:null,retailPriceGhc:null,welcomeApplies:false,status:'supplier_error',message:'AFA registration is temporarily unavailable.'}); }
};
afaRouter.get('/config',checkoutQuote);
afaRouter.get('/quote',checkoutQuote);
const reviewBody=(quote:any)=>({error:'The registration fee changed. Review the new total before paying.',code:'AFA_REVIEW_REQUIRED',quote});
afaRouter.post('/payments/initialize', requireAuth,(_req,res,next)=>{
  if (!afaPaystackEnabled() || (_req.body?.paymentMethod!==undefined && _req.body.paymentMethod!=='paystack')) { res.status(503).json(PAYMENT_UNAVAILABLE); return; }
  next();
},campaignOrderContext, createRateLimiter({windowMs:600_000,max:10}), async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  let createdOrderId:string | undefined;
  try {
    if (!req.body || Array.isArray(req.body) || Buffer.byteLength(JSON.stringify(req.body)) > 8192) { res.status(413).json({error:'Registration request is too large.'}); return; }
    if (req.body.consent !== true) { res.status(400).json({error:'Please authorize submission of your registration details.',field:'consent'}); return; }
    const payload = validateAfaPayload(req.body);
    const email = typeof req.body.customerEmail === 'string' ? req.body.customerEmail.trim().toLowerCase() : '';
    if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) { res.status(400).json({error:'Enter a valid receipt email.',field:'customerEmail'}); return; }
    // One authority for the fee: the commercial quote (existing availability + the standard or approved promotional price).
    const quote = await CommercialService.afaCheckoutQuote();
    const supplierCost = await CommercialService.afaCheckoutCost();
    const requestedOrigin = req.headers.origin || '';
    const origin = (process.env.APP_URL || process.env.FRONTEND_URL || (ALLOWED_ORIGINS.includes(requestedOrigin) || (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(requestedOrigin)) ? requestedOrigin : '')).replace(/\/$/, '');
    if (!/^https:\/\/[^\s]+$/.test(origin) && !(process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin))) {res.status(503).json({error:'Registration payment is temporarily unavailable.'});return;}
    if (!quote.available || quote.totalMinor === null || quote.pricingRevision === null || supplierCost===null || supplierCost>quote.totalMinor) { res.status(503).json({error:'AFA registration is temporarily unavailable.'}); return; }
    // A stated total or revision must match exactly; a promotional price must always have been reviewed.
    if (!afaRequestMatchesQuote({totalMinor:quote.totalMinor,pricingRevision:quote.pricingRevision,campaign:quote.campaign},req.body)) { res.status(409).json(reviewBody(quote)); return; }
    const id = `ord_${randomUUID()}`, publicRef = `MH-AFA-${randomUUID()}`, reference = `MH_afa_${randomUUID()}`, now = new Date().toISOString();
    const order: OrderRecord = {id, user_id:req.user!.id, public_reference:publicRef, customer_name:req.user!.name,
      customer_email:email, customer_phone:req.user!.phone || validateAndNormalizeGhanaPhone(payload.phone).normalized!,
      recipient_phone:validateAndNormalizeGhanaPhone(payload.phone).normalized!, network:'mtn', service_type:'afa', product_id:'afa-registration',
      product_name_snapshot:'AFA Registration',bundle_size_snapshot:'MTN AFA Registration',amount:quote.totalMinor,currency:'GHS',
      status:'pending_payment',payment_provider:'paystack',payment_reference:reference,payment_status:'pending',supplier_provider:'success_biz_hub',
      supplier_order_id:null,supplier_response:null,supplier_cost_minor:supplierCost,supplier_offer_ref:'afa',supplier_last_checked_at:null,failure_reason:null,
      created_at:now,updated_at:now,paid_at:null,submitted_at:null,delivered_at:null};
    const referral=await ReferralService.resolveReferralContextForOrder({userId:req.user!.id,visitorKey:req.body.visitorKey,explicitCode:req.body.referralCode});
    Object.assign(order,{referrer_user_id:referral.referrerUserId,referral_attribution_id:referral.attributionId,referral_code:referral.referralCode});
    order.commercial_context = {regularMinor:quote.totalMinor,discountMinor:0,paidMinor:quote.totalMinor,pricingRevision:quote.pricingRevision,
      promotionId:null,promotionRevision:null,buyerPhone:null,afaCostConfirmed:true,supplierCostMinor:supplierCost,reserveMinor:null,contributionMinor:null,
      ...(quote.campaign?{standardMinor:quote.standardMinor!,priceCampaignId:quote.campaign.id,priceCampaignRevision:quote.pricingRevision}:{})};
    await AfaStore.create(order, payload);
    createdOrderId=id;
    const payment = await PaystackServerService.initializeAfaTransaction(reference,req.user!.id,`${origin}/afa`);
    if (!payment.success) {
      // An ambiguous provider outcome keeps the same registration and reference for verification.
      if (payment.definitiveFailure) {
        await OrdersStore.cancelOrder(id,'afa_payment_initialization_failed');
        if (payment.errorCode === 'AFA_REVIEW_REQUIRED') {
          res.status(409).json(reviewBody(await CommercialService.afaCheckoutQuote().catch(()=>null)));return;
        }
      }
      res.status(503).json({error:'Unable to start AFA payment. Check My Orders before trying again.'}); return;
    }
    res.json({success:true,orderRef:publicRef,reference,authorizationUrl:payment.authorizationUrl,accessCode:payment.accessCode,amountPesewas:order.amount,amountGhc:order.amount/100,currency:'GHS',isSimulated:payment.isSimulated || false});
  } catch (err) {
    if (createdOrderId) await OrdersStore.expireOrder(createdOrderId,'afa_initialization_never_started').catch(()=>{});
    // If the initialization claim exists its original order and reference remain recoverable.
    if (err instanceof FinanceError) {res.status(err.status).json({error:err.message});return;}
    if (err instanceof AfaValidationError) { res.status(400).json({error:err.message,field:err.field}); return; }
    if (err instanceof AfaDuplicateError || (err as {code?:string}).code === '23505') { res.status(409).json({error:new AfaDuplicateError().message}); return; }
    // Neither request bodies nor supplier/crypto errors are logged or returned.
    res.status(503).json({error:'Unable to start AFA registration. Please try again later.'});
  }
});
