import { randomUUID } from 'node:crypto';
import {assistanceStatus,requestAssistance} from '../services/checkoutAssistance.js';
import {operatingStatus,newPaystackPaymentsAllowed} from '../services/operatingMode.js';
import {paymentPausedMessage,servicePausedMessage} from '../../shared/operatingMode.js';
import { createFundedTelecomCheckoutOnce } from '../services/directCheckoutRecovery.js';
import { supplierFundingEnabled, SupplierFundingStore, SupplierFundingUnavailable } from '../db/supplierFundingStore.js';
import {campaignOrderContext} from '../services/campaignContext.js';
import { PAYMENT_UNAVAILABLE, sharedMerchantCheckoutAvailable } from '../../shared/paymentAvailability.js';
import { commercialRouter } from './commercialApi.js';
import {observeSalesRequest,salesCheckoutKind,noteSalesFailure,completeSalesPreflight} from '../services/salesReliability.js';
import { CommercialService } from '../services/commercialService.js';
import {recoverDirectCheckout} from '../services/directCheckoutRecovery.js';
import {CheckoutFailure,checkoutFailureBody,rejectPreflight,requireCheckoutRecovery} from '../services/checkoutFailure.js';
import {isPreflightCode} from '../../shared/checkoutFailure.js';
import { WebsiteBusinessService } from '../services/websiteBusinessService.js';
import { purchasableOptions } from '../../shared/marketplaceVariants.js';
import { financeRouter } from './financeApi.js';
import { FinanceService } from '../services/financeService.js';
import { FinanceError, FinanceStore } from '../db/financeStore.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { MARKETPLACE_LIMITS, truncateMarketplaceText } from '../../shared/marketplaceLimits.js';
import { marketplaceFulfilment } from '../services/marketplaceCheckoutPolicy.js';
import { MarketplaceControlStore, MarketplaceInputError } from '../db/marketplaceControlStore.js';
/**
 * Production API Routes for Real Payments & Persistent Orders
 */

import { Router, Request, Response } from 'express';
import { getPublicReferralRules } from '../services/publicReferralPolicy.js';
import { validateAndNormalizeGhanaPhone } from '../utils/phone.js';
import { getDirectCanonicalProduct } from '../data/directSupplierCatalog.js';
import { calculateAirtimeOrder, validateAirtimeAmount, AIRTIME_SERVICE_FEE_PERCENT } from '../data/airtimePricing.js';
import {
  calculateFixedInstantBundlePrice,
  calculateFlexiInstantBundlePrice,
  toPublicInstantBundle,
  PublicInstantBundle,
} from '../data/instantBundlePricing.js';
import { SbhInstantBundlePackage } from '../suppliers/successBizHub/types.js';
import { OrdersStore } from '../db/ordersStore.js';
import { AuthStore } from '../db/authStore.js';
import { WaitlistStore } from '../db/waitlistStore.js';
import { MarketplaceStore } from '../db/marketplaceStore.js';
import { parseJsonVariants, parseJsonPickupLocations, hasConfiguredMarketplaceVariants } from '../types/marketplace.js';
import { ReferralStore } from '../db/referralStore.js';
import { ReferralService } from '../services/referralService.js';
import { OrderRecord, toSafePublicOrder, toAuthenticatedCustomerOrder } from '../types/orders.js';
import { toSafeUserProfile, WaitlistChannel } from '../types/auth.js';
import { hashPassword, generateSessionToken } from '../utils/crypto.js';
import { parseIdentifier, validatePassword, normalizeGhanaPhoneIdentifier, normalizeEmail } from '../utils/authValidation.js';
import { requireAuth, optionalAuth } from '../middleware/authMiddleware.js';
import { loginRateLimiter, signupRateLimiter, waitlistRateLimiter, referralCaptureRateLimiter } from '../middleware/rateLimiter.js';
import { PaystackServerService } from '../services/paystackService.js';
import { FulfilmentService } from '../services/fulfilmentService.js';
import { resolveReorder } from '../services/reorderService.js';
import { validateOrderPayment } from '../services/paymentValidation.js';
import { SuccessBizHubWebhookHandler } from '../suppliers/successBizHub/webhookHandler.js';
import { websiteRouter, handlePublicSiteBySlug } from './websiteApi.js';
import { activeMtnOrderConflict } from '../services/duplicateOrderProtection.js';

import { afaRouter } from './afaApi.js';
import { creativeStudioRouter } from './creativeStudioApi.js';
import { seasonalRouter } from './seasonalApi.js';
import { serviceStatusRouter } from './serviceControlApi.js';
import { ServiceControlService } from '../services/serviceControlService.js';
import { resultsCheckerRouter } from './resultsCheckerApi.js';
import { CREATIVE_INQUIRY_TYPE } from '../../shared/creativeStudio.js';
import { accountRouter } from './accountApi.js';
import { AccountError, identifierConflict, loginAccount } from '../services/accountSecurity.js';

export const apiRouter = Router();
// Set before authentication/rate limiting so errors and reference-only responses cannot be cached.
apiRouter.use(['/payments', '/orders', '/account/orders'], (_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});
apiRouter.use('/auth', accountRouter);
apiRouter.use('/finance', financeRouter);
apiRouter.use('/commercial',commercialRouter);
apiRouter.use('/afa', afaRouter);
apiRouter.use('/creative-studio', creativeStudioRouter);
apiRouter.use('/seasonal', seasonalRouter);
apiRouter.use('/service-status', serviceStatusRouter);
apiRouter.use('/results-checkers', resultsCheckerRouter);

// Mount Website Builder endpoints
apiRouter.use('/websites', websiteRouter);
apiRouter.get('/public/sites/:slug', handlePublicSiteBySlug);

/**
 * 0. GET /api/health
 * Lightweight health check endpoint for monitoring & Render deployment checks
 */
apiRouter.get('/checkout-assistance',async(_req,res)=>{
  res.set('Cache-Control','no-store');
  try {res.json(await assistanceStatus());}catch{res.status(503).json({error:'Assistance settings cannot be read.'});}
});
const assistanceLimit=createRateLimiter({windowMs:60_000,max:90});
const assistanceRecipientLimit=createRateLimiter({windowMs:10*60_000,max:10,key:req=>{
  const phone=typeof req.body?.recipient==='string'?normalizeGhanaPhoneIdentifier(req.body.recipient.slice(0,32)):null;
  return phone?'checkout-assistance:'+phone:'invalid-assistance';
}});
apiRouter.post('/checkout-assistance',assistanceLimit,assistanceRecipientLimit,optionalAuth,async(req,res)=>{
  res.set('Cache-Control','no-store');
  if(req.headers.authorization&&!req.user){res.status(401).json({error:'Sign in again or contact support directly.'});return;}
  try {res.status(201).json(await requestAssistance(req.body,req.user?.id??null));}
  catch(error){res.status(error instanceof FinanceError?error.status:503).json({error:error instanceof FinanceError?error.message:'Request storage unavailable. You can still contact support directly.'});}
});

apiRouter.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'mysteryhub-api',
  });
});

/**
 * 0a. GET /api/instant-bundles/:productKey/quote?amount=
 * Read-only price for a Flexi amount the customer typed, computed by the same
 * catalogue lookup and calculateFlexiInstantBundlePrice that payment initialization uses,
 * so checkout shows the real charge before Paystack opens. Creates nothing.
 */
apiRouter.get('/instant-bundles/:productKey/quote', async (req: Request, res: Response) => {
  try {
    const amount = Number(req.query.amount);
    if (!Number.isFinite(amount) || amount <= 0) {
      res.status(400).json({ success: false, error: 'Please enter a valid flexi amount.' });
      return;
    }
    const provider = FulfilmentService.getProvider();
    const serviceCheck = await provider.client.checkInstantBundlesService();
    if (!serviceCheck.permitted || !serviceCheck.available) {
      res.status(503).json({ success: false, error: serviceCheck.reason || 'Instant Bundles are temporarily unavailable.' });
      return;
    }
    const catalogRes = await provider.client.getInstantBundles();
    const data = catalogRes.data as SbhInstantBundlePackage[] | { packages?: SbhInstantBundlePackage[]; products?: SbhInstantBundlePackage[] } | undefined;
    const rawList: SbhInstantBundlePackage[] = Array.isArray(data) ? data : data?.packages || data?.products || [];
    const productKey = String(req.params.productKey || '');
    const target = productKey.startsWith('instant-') ? productKey.replace('instant-', '') : productKey;
    const pkg = rawList.find((p) => p.id === target || p.id === productKey || `instant-${p.id}` === productKey);
    if (!pkg || pkg.enabled === false || (supplierFundingEnabled() && pkg.available === false)) {
      res.status(404).json({ success: false, error: 'Selected Instant Bundle package is no longer available.' });
      return;
    }
    if (!(pkg.isFlexi || pkg.mode === 'flexi')) {
      res.status(400).json({ success: false, error: 'This package has a fixed price.' });
      return;
    }
    // 3.6.3: no price for a network whose Instant Bundles are paused (payment start refuses it too).
    const quoteNetwork = toPublicInstantBundle(pkg)?.network;
    if (quoteNetwork && await ServiceControlService.purchaseBlock('instant_bundle', quoteNetwork)) {
      res.status(503).json({ success: false, code: 'SERVICE_TEMPORARILY_UNAVAILABLE', error: 'New purchases of these Instant Bundles are paused for now. No payment has been taken.' });
      return;
    }
    // Same parsing as the initialize route, so the quote and the charge cannot drift apart.
    const minVal = typeof pkg.minAmountMajor === 'number' ? pkg.minAmountMajor : parseFloat(String(pkg.minAmountMajor || '1')) || 1;
    const maxVal = typeof pkg.maxAmountMajor === 'number' ? pkg.maxAmountMajor : parseFloat(String(pkg.maxAmountMajor || '500')) || 500;
    const ratio = typeof pkg.payableRatio === 'number' ? pkg.payableRatio : 1.0;
    let pricing;
    try {
      pricing = calculateFlexiInstantBundlePrice(pkg.id, amount, ratio, minVal, maxVal);
    } catch (err: unknown) {
      res.status(400).json({ success: false, error: err instanceof Error ? err.message : 'Invalid flexi package amount.' });
      return;
    }
    // Public totals only: no supplier cost, payable ratio or margins.
    res.json({
      success: true,
      productKey: `instant-${pkg.id}`,
      amountGhc: Number(amount.toFixed(2)),
      retailPriceGhc: pricing.productRetailPriceGhc,
      paymentProcessingFeeGhc: pricing.paymentProcessingFeeGhc,
      totalGhc: pricing.customerTotalGhc,
      totalPesewas: pricing.customerTotalPesewas,
    });
  } catch (err) {
    console.error('Error in GET /api/instant-bundles/:productKey/quote:', err);
    res.status(503).json({ success: false, error: 'We could not confirm the price right now. Please try again.' });
  }
});

/**
 * 0b. GET /api/instant-bundles
 * Returns live Instant Bundle offers with server-calculated Mystery Hub retail pricing.
 * Wholesale supplier costs, API keys, and accounting internals are NEVER returned.
 */
apiRouter.get('/instant-bundles', async (_req: Request, res: Response) => {
  try {
    const provider = FulfilmentService.getProvider();
    const serviceCheck = await provider.client.checkInstantBundlesService();

    if (!serviceCheck.permitted || !serviceCheck.available) {
      res.json({
        success: true,
        available: false,
        reason: serviceCheck.reason || 'Instant Bundles service is currently unavailable.',
        products: [],
      });
      return;
    }

    const catalogRes = await provider.client.getInstantBundles();
    let rawList: SbhInstantBundlePackage[] = [];
    if (Array.isArray(catalogRes.data)) {
      rawList = catalogRes.data;
    } else if (catalogRes.data && Array.isArray((catalogRes.data as { packages?: SbhInstantBundlePackage[] }).packages)) {
      rawList = (catalogRes.data as { packages?: SbhInstantBundlePackage[] }).packages!;
    } else if (catalogRes.data && Array.isArray((catalogRes.data as { products?: SbhInstantBundlePackage[] }).products)) {
      rawList = (catalogRes.data as { products?: SbhInstantBundlePackage[] }).products!;
    }

    const publicProducts: PublicInstantBundle[] = [];
    const pausedInstantNetworks = await ServiceControlService.blockedNetworks('instant_bundle');
    for (const pkg of rawList) {
      if (pkg.enabled === false) continue;
      const mapped = toPublicInstantBundle(pkg);
      // 3.6.3: a network paused in the Service Control Center is not offered.
      if (mapped && pausedInstantNetworks.has(mapped.network)) continue;
      if (mapped) {
        mapped.recipientAlternative = (catalogRes as {success?:unknown}).success===true && pkg.available===true && ['mtn','telecel','airteltigo'].includes(String(pkg.network).toLowerCase());
        publicProducts.push(mapped);
      }
    }

    res.json({
      success: true,
      available: publicProducts.length > 0,
      reason: publicProducts.length === 0 ? 'No sellable instant bundle packages are currently available.' : undefined,
      products: publicProducts,
    });
  } catch (err) {
    console.error('Error in GET /api/instant-bundles:', err);
    res.json({
      success: true,
      available: false,
      reason: 'Instant Bundles are temporarily unavailable.',
      products: [],
    });
  }
});

/**
 * 1. POST /api/payments/initialize
 * Creates pending order and initializes Paystack from the SERVER.
 * Authoritative price is loaded from the catalog — browser input price is ignored.
 * If fulfillment is enabled, performs supplier preflight checks before taking customer payment.
 */
function restrictSharedMerchantCheckout(req: Request, res: Response, next: () => void) {
  const { productId, serviceType } = req.body || {};
  const productService = typeof productId !== 'string' ? undefined
    : productId.startsWith('mp_') ? 'marketplace'
    : productId === 'afa-registration' ? 'afa'
    : productId.startsWith('results-checker-') ? 'results_checker'
    : productId.startsWith('instant-') ? 'instant_bundle'
    : productId === 'airtime' || productId.startsWith('airtime-') ? 'airtime' : undefined;
  if (!sharedMerchantCheckoutAvailable(productService ?? serviceType ?? 'data') ||
      (serviceType !== undefined && !sharedMerchantCheckoutAvailable(serviceType)) ||
      (productService && serviceType !== undefined && productService !== serviceType) ||
      ['store', 'storeId', 'siteId', 'store_context'].some(key => req.body?.[key] != null)) {
    res.setHeader('Cache-Control', 'no-store').status(503).json(PAYMENT_UNAVAILABLE);
    return;
  }
  next();
}

const walletCheckoutLimiter=createRateLimiter({windowMs:60_000,max:10});
apiRouter.post('/payments/initialize', async (req,res,next) => {
  const {mode,revision} = res.locals.operatingStatus ?? await operatingStatus();
  const body = req.body;
  if (mode === 'DATA_ONLY' && (body?.paymentMethod === 'wallet' ||
      (body?.serviceType !== undefined && !['data','instant_bundle'].includes(body.serviceType)) ||
      typeof body?.productId === 'string' && /^(?:airtime(?:-|$)|mp_)/i.test(body.productId))) {
    res.status(503).json({code:'SERVICE_SUSPENDED',error:servicePausedMessage}); return;
  }
  if (body?.paymentMethod !== 'wallet' && (revision === 'unavailable' || !newPaystackPaymentsAllowed())) {
    res.status(503).json({code:'PAYMENTS_PAUSED',error:paymentPausedMessage}); return;
  }
  next();
}, restrictSharedMerchantCheckout, optionalAuth,campaignOrderContext, (req,res,next)=>req.body?.paymentMethod==='wallet'?walletCheckoutLimiter(req,res,next):next(), observeSalesRequest(salesCheckoutKind), async (req: Request, res: Response) => {
  const reqStart = performance.now();
  try {
    const { productId, recipientPhone, phone: bodyPhone, customerPhone, customerEmail: suppliedCustomerEmail, customerName, serviceType, network: reqNetwork, amount: reqAmount } = req.body || {};
    const isMarketplace = serviceType === 'marketplace' || (typeof productId === 'string' && productId.startsWith('mp_'));
    // Temporary compatibility for already-deployed Marketplace checkout clients.
    // Normalize the legacy email alias here; remove it after those clients retire.
    // The canonical customerEmail always wins; other services keep their existing contract.
    const customerEmail = suppliedCustomerEmail ?? (isMarketplace ? req.body?.email : undefined);

    if (!productId || typeof productId !== 'string') {
      res.status(400).json({ error: 'Missing or invalid productId parameter.' });
      return;
    }

    if (req.body.paymentMethod === 'wallet') {
      if (!req.user) {res.status(401).json({error:'Sign in to use Mystery Wallet.'});return;}
      if (isMarketplace || serviceType === 'instant_bundle' || productId.startsWith('instant-')) {res.status(400).json({error:'Wallet supports regular Data and Airtime purchases.'});return;}
      const old = await FinanceStore.transaction(req.user.id,tx=>tx.find('purchase:'+req.body.requestId));
      if (old) {
        const normalized=validateAndNormalizeGhanaPhone(recipientPhone || bodyPhone || customerPhone).normalized;
        if(old.payload.productId!==productId || old.payload.recipient!==normalized){res.status(409).json({error:'Checkout request details changed.'});return;}
        const existing=(await OrdersStore.findOrder(old.payload.orderId))!;
        if((serviceType&&serviceType!==existing.service_type)||(existing.service_type==='airtime'&&((reqNetwork&&String(reqNetwork).toLowerCase()!==existing.network)||(reqAmount!==undefined&&calculateAirtimeOrder(Number(reqAmount)).faceValuePesewas!==existing.face_value_minor)))) {res.status(409).json({error:'Checkout request details changed.'});return;}
        const paid=await FinanceService.recoverPurchase(req.user.id,old.payload.orderId);
        res.json({success:true,paymentMethod:'wallet',orderRef:paid!.public_reference,reference:paid!.payment_reference,status:paid!.status,amountPesewas:paid!.amount});return;
      }
    }
    const rawPhone = recipientPhone || bodyPhone || customerPhone;
    const phoneVal = validateAndNormalizeGhanaPhone(rawPhone);
    if (!phoneVal.isValid || !phoneVal.normalized) {
      res.status(400).json({ error: phoneVal.error || 'Invalid recipient phone number.' });
      return;
    }

    // 2. Validate customer email
    const emailStr = typeof customerEmail === 'string' ? customerEmail.trim() : '';
    const validEmail =
      emailStr.includes('@') && emailStr.includes('.')
        ? emailStr
        : `${phoneVal.formattedLocal}@customer.mysteryhub.site`;

    // 2b. Mystery Earn: Resolve authoritative referral context
    const visitorKey = (req.headers['x-visitor-key'] as string) || (req.body?.visitorKey as string) || null;
    const explicitReferralCode =
      (req.body?.referralCode as string) ||
      (req.body?.ref as string) ||
      (req.query?.ref as string) ||
      null;

    const referralSuspended = res.locals.operatingStatus?.mode === 'DATA_ONLY';
    const referralContext = referralSuspended
      ? {referrerUserId:null,attributionId:null,referralCode:null}
      : await ReferralService.resolveReferralContextForOrder({
      userId: req.user?.id || null,
      visitorKey,
      explicitCode: explicitReferralCode,
    });

    // ==========================================
    // M. MARKETPLACE COMMERCE FLOW
    // ==========================================
    if (isMarketplace) {
      let productRecord = await MarketplaceStore.getProductById(productId);
      if (!productRecord) {
        productRecord = await MarketplaceStore.getProductBySlug(productId);
      }

      if (!productRecord) {
        res.status(404).json({ error: 'Selected marketplace product was not found.' });
        return;
      }

      if (!productRecord.published) {
        res.status(400).json({ error: 'This product is no longer available for direct purchase.' });
        return;
      }

      if(productRecord.availability === 'coming_soon'){res.status(400).json({error:'This product is not yet available for purchase.'});return;}
      if (productRecord.archived) {
        res.status(400).json({ error: 'This product is archived and cannot be purchased.' });
        return;
      }

      if (productRecord.price_type === 'quote') {
        res.status(400).json({ error: 'This item requires a custom quote. Please click Inquire.' });
        return;
      }

      if (productRecord.purchase_enabled === false) {
        res.status(400).json({ error: 'This item is no longer available for direct purchase. You can still inquire with Mystery Hub.' });
        return;
      }

      let authorPriceMinor = productRecord.price_minor;
      let selectedVariantSnapshot: string | null = null;
      let selectedVariantId: string | null = null;

      const variants = parseJsonVariants(productRecord.variants);
      if (req.body?.variantId && typeof req.body.variantId === 'string') {
        const matchingVar = purchasableOptions(variants).find((v) => v.id === req.body.variantId);
        if (!matchingVar) {
          res.status(400).json({ error: 'Selected product variant is invalid or inactive.' });
          return;
        }
        authorPriceMinor = matchingVar.priceMinor;
        selectedVariantSnapshot = matchingVar.name;
        selectedVariantId = matchingVar.id;
      } else if (hasConfiguredMarketplaceVariants(productRecord.variants)) {
        const activeVariants = purchasableOptions(variants);
        if(!activeVariants.length){res.status(400).json({error:'No purchasable option is currently available. Please inquire.'});return;}
        if (activeVariants.length > 0 && !req.body?.variantId) {
          res.status(400).json({ error: 'Please select a valid product variant configuration before payment.' });
          return;
        }
      }

      if (authorPriceMinor === null || authorPriceMinor <= 0) {
        res.status(400).json({ error: 'This item does not have a fixed direct purchase price. Please click Inquire.' });
        return;
      }

      let fulfilment;
      try { fulfilment = marketplaceFulfilment(productRecord,req.body || {}); }
      catch (err) { if (err instanceof MarketplaceInputError) {res.status(err.status).json({error:err.message});return;} throw err; }
      const {method:reqFulfilmentMethod,selectedPickupId,selectedPickupSnapshot,deliveryCity,deliveryArea,deliveryLandmark,deliveryNote} = fulfilment;

      const timestamp = Date.now();
      const randomHex = Math.floor(100000 + Math.random() * 900000);
      const publicRef = `MH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomHex}`;
      const paymentRef = `MH_PAY_MKT_${timestamp}_${randomHex}`;
      const nowIso = new Date().toISOString();

      const newOrder: OrderRecord = {
        id: `ord_${timestamp}_${randomHex}`,
        user_id: req.user?.id || null,
        public_reference: publicRef,
        customer_name: typeof customerName === 'string' && customerName.trim() ? customerName.trim() : (req.user?.name || 'Customer'),
        customer_email: validEmail,
        customer_phone: phoneVal.normalized,
        recipient_phone: phoneVal.normalized,
        network: 'mtn',
        service_type: 'marketplace',
        product_id: productRecord.id,
        product_slug: productRecord.slug,
        product_name_snapshot: truncateMarketplaceText(productRecord.name, MARKETPLACE_LIMITS.orderProductName),
        bundle_size_snapshot: truncateMarketplaceText(selectedVariantSnapshot || productRecord.availability_label || 'Direct Purchase', MARKETPLACE_LIMITS.orderOptionLabel),
        variant_id: selectedVariantId,
        variant_snapshot: selectedVariantSnapshot,
        amount: authorPriceMinor,
        currency: 'GHS',
        status: 'pending_payment',
        payment_provider: 'paystack',
        payment_reference: paymentRef,
        payment_status: 'pending',
        supplier_provider: 'manual_supplier',
        supplier_order_id: null,
        supplier_response: null,
        supplier_cost_minor: null,
        supplier_offer_ref: null,
        supplier_last_checked_at: null,
        failure_reason: null,
        fulfilment_method: reqFulfilmentMethod,
        pickup_location_id: selectedPickupId,
        pickup_location_snapshot: selectedPickupSnapshot,
        delivery_city: deliveryCity,
        delivery_area: deliveryArea,
        delivery_landmark: deliveryLandmark,
        delivery_note: deliveryNote,
        marketplace_context: {...fulfilment.context,variantId:selectedVariantId,variantName:selectedVariantSnapshot,priceMinor:authorPriceMinor,customerContact:{name: typeof customerName === 'string' ? customerName.trim() : req.user?.name || 'Customer',phone:phoneVal.normalized,email:validEmail}},
        marketplace_status: 'pending_payment',
        created_at: nowIso,
        updated_at: nowIso,
        paid_at: null,
        submitted_at: null,
        delivered_at: null,
        referrer_user_id: referralContext.referrerUserId,
        referral_attribution_id: referralContext.attributionId,
        referral_code: referralContext.referralCode,
      };

      await OrdersStore.createOrder(newOrder);

      const paystackRes = await PaystackServerService.initializeTransaction({
        email: validEmail,
        amountPesewas: authorPriceMinor,
        reference: paymentRef,
        metadata: {
          public_reference: publicRef,
          recipient_phone: phoneVal.normalized,
          service_type: 'marketplace',
          product_id: productRecord.id,
          product_slug: productRecord.slug,
          product_name: productRecord.name,
          fulfilment_method: reqFulfilmentMethod,
        },
      });

      if (!paystackRes.success) {
        res.status(500).json({ error: paystackRes.error || 'Failed to initialize payment with Paystack.' });
        return;
      }

      res.json({
        success: true,
        orderRef: publicRef,
        reference: paymentRef,
        accessCode: paystackRes.accessCode,
        authorizationUrl: paystackRes.authorizationUrl,
        amountGhc: Number((authorPriceMinor / 100).toFixed(2)),
        amountPesewas: authorPriceMinor,
        currency: 'GHS',
        isSimulated: paystackRes.isSimulated || false,
      });
      return;
    }

    const isAirtime =
      serviceType === 'airtime' ||
      productId.startsWith('airtime-') ||
      productId === 'airtime';

    const isInstantBundle =
      serviceType === 'instant_bundle' ||
      productId.startsWith('instant-');

    // ==========================================
    // A. INSTANT BUNDLE FLOW
    // ==========================================
    if (isInstantBundle) {
      const provider = FulfilmentService.getProvider();

      // 1. Check service availability
      const serviceCheck = await provider.client.checkInstantBundlesService();
      if (!serviceCheck.permitted || !serviceCheck.available) {
        noteSalesFailure('services','service_unavailable',true);
        const message = 'Instant Bundles are temporarily unavailable. No payment has been taken. Please try again shortly.';
        res.status(503).json({
          code: 'SERVICE_TEMPORARILY_UNAVAILABLE',
          message,
          error: message,
        });
        return;
      }

      // 2. Resolve package from live catalogue
      const catalogRes = await provider.client.getInstantBundles();
      let rawList: SbhInstantBundlePackage[] = [];
      if (Array.isArray(catalogRes.data)) {
        rawList = catalogRes.data;
      } else if (catalogRes.data && Array.isArray((catalogRes.data as { packages?: SbhInstantBundlePackage[] }).packages)) {
        rawList = (catalogRes.data as { packages?: SbhInstantBundlePackage[] }).packages!;
      } else if (catalogRes.data && Array.isArray((catalogRes.data as { products?: SbhInstantBundlePackage[] }).products)) {
        rawList = (catalogRes.data as { products?: SbhInstantBundlePackage[] }).products!;
      }

      const targetPkgId = productId.startsWith('instant-') ? productId.replace('instant-', '') : productId;
      const pkg = rawList.find((p) => p.id === targetPkgId || p.id === productId || `instant-${p.id}` === productId);

      if (!pkg || pkg.enabled === false || (supplierFundingEnabled() && pkg.available === false)) {
        res.status(404).json({ error: 'Selected Instant Bundle package is no longer available.' });
        return;
      }

      const isFlexi = Boolean(pkg.isFlexi || pkg.mode === 'flexi');
      let pricing;
      let requestedMajorVal: number | string | undefined;

      if (isFlexi) {
        const reqVal = typeof reqAmount === 'number' ? reqAmount : parseFloat(String(reqAmount || '0'));
        const minVal = typeof pkg.minAmountMajor === 'number' ? pkg.minAmountMajor : parseFloat(String(pkg.minAmountMajor || '1')) || 1;
        const maxVal = typeof pkg.maxAmountMajor === 'number' ? pkg.maxAmountMajor : parseFloat(String(pkg.maxAmountMajor || '500')) || 500;
        const ratio = typeof pkg.payableRatio === 'number' ? pkg.payableRatio : 1.0;

        try {
          pricing = calculateFlexiInstantBundlePrice(pkg.id, reqVal, ratio, minVal, maxVal);
          requestedMajorVal = reqVal;
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Invalid flexi package amount.';
          res.status(400).json({ error: msg });
          return;
        }
      } else {
        try {
          pricing = calculateFixedInstantBundlePrice(pkg.id, pkg.priceMinor);
        } catch (err: unknown) {
          const msg = err instanceof Error ? err.message : 'Unable to calculate retail price for this package.';
          res.status(400).json({ error: msg });
          return;
        }
      }

      const rawNet = (pkg.network || reqNetwork || 'mtn').toLowerCase().trim();
      let network: 'mtn' | 'telecel' | 'airteltigo' = 'mtn';
      if (rawNet.includes('telecel') || rawNet === 't') network = 'telecel';
      else if (rawNet.includes('airtel') || rawNet.includes('tigo') || rawNet === 'at') network = 'airteltigo';

      // 3.6.3: a network whose Instant Bundles are paused in the Service Control Center refuses new purchases here,
      // before any order, supplier or payment step. Existing orders and their payments are not affected.
      const pausedInstant = await ServiceControlService.purchaseBlock('instant_bundle', network);
      if (pausedInstant) {
        const message = `${pausedInstant.title || 'Instant Bundles are paused'}. New purchases are paused for now. No payment has been taken.`;
        res.status(503).json({ code: 'SERVICE_TEMPORARILY_UNAVAILABLE', message, error: message });
        return;
      }

      const supplierRoute = FulfilmentService.resolveRoute({service:'instant_bundle',network,productId:`instant-${pkg.id}`});

      // 3. Fast MTN duplicate check
      if (network === 'mtn') {
        const activeMtnOrder = await OrdersStore.findActiveMtnOrder(phoneVal.normalized);
        if (activeMtnOrder) {
          res.status(409).json(activeMtnOrderConflict(activeMtnOrder, req.user?.id));
          return;
        }
      }

      // 4. Wallet check feasibility (if fulfillment enabled)
      if (provider.client.isFulfillmentEnabled() && provider.client.isConfigured()) {
        try {
          const wallet = await FulfilmentService.observeSbhWallet();
          if (wallet.balancePesewas < pricing.supplierCostPesewas) {
            noteSalesFailure('wallet','wallet_low',true);
            console.error(`[Instant Bundle Preflight] Insufficient wallet: Available ${wallet.balancePesewas}p < required ${pricing.supplierCostPesewas}p`);
            res.status(400).json({
              error: 'Instant Bundles are temporarily unavailable due to supplier limits. Please try standard Data Bundles.',
            });
            return;
          }
        } catch (walletErr) {
          if (supplierFundingEnabled()) throw new SupplierFundingUnavailable();
          console.warn('[Instant Bundle Preflight] Wallet check failed:', walletErr);
        }
      }

      completeSalesPreflight(true);
      // 5. Generate references
      const timestamp = Date.now();
      const randomHex = Math.floor(100000 + Math.random() * 900000);
      const publicRef = `MH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomHex}`;
      const paymentRef = `MH_PAY_INSTANT_${network.toUpperCase()}_${timestamp}_${randomHex}`;
      const nowIso = new Date().toISOString();

      // 6. Create pending order in DB
      const newOrder: OrderRecord = {
        id: `ord_${timestamp}_${randomHex}`,
        user_id: req.user?.id || null,
        public_reference: publicRef,
        customer_name: typeof customerName === 'string' ? customerName.trim() : (req.user?.name || null),
        customer_email: validEmail,
        customer_phone: phoneVal.normalized,
        recipient_phone: phoneVal.normalized,
        network,
        service_type: 'instant_bundle',
        ...(referralSuspended ? {commercial_context:{referralSuspended:true, regularMinor:pricing.customerTotalPesewas,
          discountMinor:0, paidMinor:pricing.customerTotalPesewas,promotionId:null,promotionRevision:null,
          pricingRevision:'instant',buyerPhone:null,supplierCostMinor:pricing.supplierCostPesewas,
          reserveMinor:null,normalReserveMinor:null,contributionMinor:null}} : {}),
        product_id: `instant-${pkg.id}`,
        product_name_snapshot: pkg.name || `${pkg.dataAmount || 'Instant'} Data`,
        bundle_size_snapshot: isFlexi ? `GH₵${requestedMajorVal} Flexi` : (pkg.dataAmount || pkg.name || 'Instant Data'),
        amount: pricing.customerTotalPesewas,
        face_value_minor: pricing.productRetailPricePesewas,
        service_fee_minor: pricing.paymentProcessingFeePesewas,
        currency: 'GHS',
        status: 'pending_payment',
        payment_provider: 'paystack',
        payment_reference: paymentRef,
        payment_status: 'pending',
        supplier_provider: supplierRoute.providerId,
        supplier_order_id: null,
        supplier_response: null,
        supplier_cost_minor: pricing.supplierCostPesewas,
        supplier_offer_ref: pkg.id,
        supplier_last_checked_at: null,
        failure_reason: null,
        created_at: nowIso,
        updated_at: nowIso,
        paid_at: null,
        submitted_at: null,
        delivered_at: null,
        referrer_user_id: referralContext.referrerUserId,
        referral_attribution_id: referralContext.attributionId,
        referral_code: referralContext.referralCode,
      };

      const createResult = await createFundedTelecomCheckoutOnce(newOrder, req.body.supplierFundingRequestId);
      if (!createResult.success) {
        res.status(409).json(activeMtnOrderConflict(createResult.existingOrder, req.user?.id));
        return;
      }

      // 7. Initialize Paystack
      const paystackRes = await PaystackServerService.initializeTransaction({
        email: validEmail,
        amountPesewas: pricing.customerTotalPesewas,
        reference: paymentRef,
        metadata: {
          public_reference: publicRef,
          recipient_phone: phoneVal.normalized,
          network,
          service_type: 'instant_bundle',
          package_id: pkg.id,
          product_name: newOrder.product_name_snapshot,
          amount_major: requestedMajorVal,
          product_retail_minor: pricing.productRetailPricePesewas,
          processing_fee_minor: pricing.paymentProcessingFeePesewas,
        },
      });

      if (supplierFundingEnabled() && (!paystackRes.success || !await SupplierFundingStore.canPresentPayment(createResult.order))) {
        throw requireCheckoutRecovery(publicRef);
      }
      if (!paystackRes.success) {
        res.status(500).json({ error: paystackRes.error || 'Failed to initialize payment with Paystack.' });
        return;
      }

      res.json({
        success: true,
        orderRef: publicRef,
        reference: paymentRef,
        accessCode: paystackRes.accessCode,
        authorizationUrl: paystackRes.authorizationUrl,
        amountGhc: pricing.customerTotalGhc,
        faceValueGhc: pricing.productRetailPriceGhc,
        serviceFeeGhc: pricing.paymentProcessingFeeGhc,
        amountPesewas: pricing.customerTotalPesewas,
        currency: 'GHS',
        isSimulated: paystackRes.isSimulated || false,
      });
      return;
    }

    // ==========================================
    // A. AIRTIME TOP-UP FLOW
    // ==========================================
    if (isAirtime) {
      // 1. Determine network
      let airtimeNet = typeof reqNetwork === 'string' ? reqNetwork.toLowerCase().trim() : '';
      if (!airtimeNet && productId.startsWith('airtime-')) {
        const parts = productId.split('-');
        if (parts[1]) airtimeNet = parts[1].toLowerCase().trim();
      }
      if (airtimeNet === 'at') airtimeNet = 'airteltigo';

      if (!['mtn', 'airteltigo', 'telecel'].includes(airtimeNet)) {
        res.status(400).json({ error: 'Please select a valid network (MTN, AirtelTigo, or Telecel).' });
        return;
      }
      // 3.6.3: a network whose Airtime is paused in the Service Control Center refuses new purchases here, before any
      // order, supplier or payment step. Existing orders and their payments are not affected.
      const pausedAirtime = await ServiceControlService.purchaseBlock('airtime', airtimeNet);
      if (pausedAirtime) {
        const message = `${pausedAirtime.title || 'Airtime is paused'}. New purchases are paused for now. No payment has been taken.`;
        res.status(503).json({ code: 'SERVICE_TEMPORARILY_UNAVAILABLE', message, error: message });
        return;
      }

      // 2. Determine requested face value amount in GHS
      let airtimeFaceValue = 0;
      if (typeof reqAmount === 'number' && !isNaN(reqAmount)) {
        airtimeFaceValue = reqAmount;
      } else if (typeof reqAmount === 'string') {
        airtimeFaceValue = parseFloat(reqAmount);
      } else if (productId.startsWith('airtime-')) {
        const parts = productId.split('-');
        if (parts[2]) airtimeFaceValue = parseFloat(parts[2]);
      }

      const amountValidation = validateAirtimeAmount(airtimeFaceValue);
      if (!amountValidation.isValid) {
        res.status(400).json({ error: amountValidation.error || 'Invalid airtime amount.' });
        return;
      }

      // 2b. Fast MTN duplicate check before preflight
      if (airtimeNet.toLowerCase() === 'mtn') {
        const dupStart = performance.now();
        const activeMtnOrder = await OrdersStore.findActiveMtnOrder(phoneVal.normalized);
        const dupMs = Math.round(performance.now() - dupStart);
        console.info(`[Checkout Timing] duplicateCheck=${dupMs}ms`);

        if (activeMtnOrder) {
          console.info(`[Checkout Timing] total=${Math.round(performance.now() - reqStart)}ms`);
          res.status(409).json(activeMtnOrderConflict(activeMtnOrder, req.user?.id));
          return;
        }
      }

      // 3. Server-authoritative fee and total calculation (2% service fee)
      const calculation = calculateAirtimeOrder(airtimeFaceValue);

      const supplierRoute = FulfilmentService.resolveRoute({service:'airtime',network:airtimeNet});

      // 4. Supplier Preflight Check for Airtime
      const preflight = await FulfilmentService.preflightCheckAirtime(
        airtimeNet,
        calculation.faceValuePesewas,
        phoneVal.normalized
      );
      if (preflight.timings) {
        console.info(`[Checkout Timing] preflight.services=${preflight.timings.servicesMs}ms`);
        console.info(`[Checkout Timing] preflight.wallet=${preflight.timings.walletMs}ms`);
      }
      if (!preflight.allowed) {
        console.info(`[Checkout Timing] total=${Math.round(performance.now() - reqStart)}ms`);
        const safeCode = preflight.code || 'SERVICE_TEMPORARILY_UNAVAILABLE';
        const safeMessage =
          preflight.customerMessage ||
          'Airtime Top-Up is temporarily unavailable. Please try again shortly.';
        res.status(safeCode === 'SERVICE_TEMPORARILY_UNAVAILABLE' || safeCode === 'SUPPLIER_WALLET_LOW' ? 503 : 400).json({
          code: safeCode,
          message: safeMessage,
          error: safeMessage,
        });
        return;
      }

      // 5. Generate safe unique references
      const timestamp = Date.now();
      const randomHex = Math.floor(100000 + Math.random() * 900000);
      const publicRef = `MH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomHex}`;
      const paymentRef = `MH_PAY_AIRTIME_${airtimeNet.toUpperCase()}_${timestamp}_${randomHex}`;
      const nowIso = new Date().toISOString();

      // 6. Create pending Airtime order
      const newOrder: OrderRecord = {
        id: `ord_${timestamp}_${randomHex}`,
        user_id: req.user?.id || null,
        public_reference: publicRef,
        customer_name: typeof customerName === 'string' ? customerName.trim() : (req.user?.name || null),
        customer_email: validEmail,
        customer_phone: phoneVal.normalized,
        recipient_phone: phoneVal.normalized,
        network: airtimeNet as 'mtn' | 'airteltigo' | 'telecel',
        service_type: 'airtime',
        product_id: `airtime-${airtimeNet}-${calculation.faceValueGhc}`,
        product_name_snapshot: `${airtimeNet.toUpperCase()} Airtime Top-Up`,
        bundle_size_snapshot: `GH₵${calculation.faceValueGhc.toFixed(2)} Airtime`,
        amount: calculation.totalPesewas, // Customer total with service fee
        face_value_minor: calculation.faceValuePesewas,
        service_fee_minor: calculation.serviceFeePesewas,
        currency: 'GHS',
        status: 'pending_payment',
        payment_provider: 'paystack',
        payment_reference: paymentRef,
        payment_status: 'pending',
        supplier_provider: supplierRoute.providerId,
        supplier_order_id: null,
        supplier_response: null,
        supplier_cost_minor: null,
        supplier_offer_ref: 'sbh_airtime',
        supplier_last_checked_at: null,
        failure_reason: null,
        created_at: nowIso,
        updated_at: nowIso,
        paid_at: null,
        submitted_at: null,
        delivered_at: null,
        referrer_user_id: referralContext.referrerUserId,
        referral_attribution_id: referralContext.attributionId,
        referral_code: referralContext.referralCode,
      };

      const dbStart = performance.now();
      if (req.body.paymentMethod === 'wallet') {
        const paid = await FinanceService.payOrder(newOrder, req.body.requestId);
        res.json({success:true,paymentMethod:'wallet',orderRef:paid.public_reference,reference:paid.payment_reference,status:paid.status,amountPesewas:paid.amount});return;
      }
      const createResult = await createFundedTelecomCheckoutOnce(newOrder, req.body.supplierFundingRequestId);
      const dbMs = Math.round(performance.now() - dbStart);
      console.info(`[Checkout Timing] databaseInsert=${dbMs}ms`);

      if (!createResult.success) {
        console.info(`[Checkout Timing] total=${Math.round(performance.now() - reqStart)}ms`);
        res.status(409).json(activeMtnOrderConflict(createResult.existingOrder, req.user?.id));
        return;
      }

      // 7. Initialize Paystack transaction with authoritative total
      const paystackStart = performance.now();
      const paystackRes = await PaystackServerService.initializeTransaction({
        email: validEmail,
        amountPesewas: calculation.totalPesewas,
        reference: paymentRef,
        metadata: {
          public_reference: publicRef,
          recipient_phone: phoneVal.normalized,
          network: airtimeNet,
          service_type: 'airtime',
          face_value_ghc: calculation.faceValueGhc,
          service_fee_ghc: calculation.serviceFeeGhc,
          product_name: `${airtimeNet.toUpperCase()} GH₵${calculation.faceValueGhc} Airtime`,
        },
      });
      const paystackMs = Math.round(performance.now() - paystackStart);
      console.info(`[Checkout Timing] paystackInit=${paystackMs}ms`);

      const totalMs = Math.round(performance.now() - reqStart);
      console.info(`[Checkout Timing] total=${totalMs}ms`);

      if (supplierFundingEnabled() && (!paystackRes.success || !await SupplierFundingStore.canPresentPayment(createResult.order))) {
        throw requireCheckoutRecovery(publicRef);
      }
      if (!paystackRes.success) {
        res.status(500).json({ error: paystackRes.error || 'Failed to initialize payment with Paystack.' });
        return;
      }

      res.json({
        success: true,
        orderRef: publicRef,
        reference: paymentRef,
        accessCode: paystackRes.accessCode,
        authorizationUrl: paystackRes.authorizationUrl,
        amountGhc: calculation.totalGhc,
        faceValueGhc: calculation.faceValueGhc,
        serviceFeeGhc: calculation.serviceFeeGhc,
        amountPesewas: calculation.totalPesewas,
        currency: 'GHS',
        isSimulated: paystackRes.isSimulated || false,
      });
      return;
    }

    // ==========================================
    // B. DATA BUNDLE FLOW
    // ==========================================
    const recoverData=()=>recoverDirectCheckout(req.user?.id,req.body,String(productId),phoneVal.normalized!,normalizeEmail(customerEmail||req.user?.email)||'');
    const existingCheckout=await recoverData();
    const sendDataCheckout=(result:OrderRecord&{checkout?:any})=>{
      const checkout=result.checkout;if(!checkout)throw requireCheckoutRecovery(result.public_reference);
      res.json({success:true,orderRef:result.public_reference,reference:result.payment_reference,accessCode:checkout.accessCode,authorizationUrl:checkout.authorizationUrl,amountGhc:result.amount/100,amountPesewas:result.amount,currency:'GHS',isSimulated:checkout.isSimulated||false});
    };
    const rejectData=async(code:import('../../shared/checkoutFailure.js').PreflightCode,ownedReference?:string)=>{
      const concurrent=await recoverData();
      if(concurrent||existingCheckout)throw requireCheckoutRecovery((concurrent||existingCheckout)!.public_reference);
      throw rejectPreflight(code,ownedReference);
    };
    // 3. Load authoritative product from server catalog
    const product = (await CommercialService.catalog()).products.find(p=>p.id===getDirectCanonicalProduct(productId)?.id);
    if (!product) {
      await rejectData('PACKAGE_UNAVAILABLE');return;
    }

    // 3a. MTN Duplicate Active Order Protection
    // MTN network does not allow another bundle order for the same recipient while a previous one is processing.
    // Rejects before preflight and before Paystack payment initialization.
    if (product.network.toLowerCase() === 'mtn') {
      const dupStart = performance.now();
      const activeMtnOrder = await OrdersStore.findActiveMtnOrder(phoneVal.normalized);
      const dupMs = Math.round(performance.now() - dupStart);
      console.info(`[Checkout Timing] duplicateCheck=${dupMs}ms`);

      if (activeMtnOrder) {
        console.info(`[Checkout Timing] total=${Math.round(performance.now() - reqStart)}ms`);
        await rejectData('ACTIVE_MTN_ORDER',req.user?.id&&activeMtnOrder.user_id===req.user.id?activeMtnOrder.public_reference:undefined);return;
      }
    }

    // 4. Supplier Preflight Check (when fulfillment enabled)
    // Never take customer money for an order we already know cannot be submitted
    const {preflight,offers} = await FulfilmentService.newDataPreflight(product,phoneVal.normalized);
    const supplierId = offers[0]?.provider ?? 'success_biz_hub';

    if (preflight.timings) {
      console.info(`[Checkout Timing] preflight.services=${preflight.timings.servicesMs}ms`);
      console.info(`[Checkout Timing] preflight.catalog=${preflight.timings.catalogMs}ms`);
      console.info(`[Checkout Timing] preflight.beneficiary=${preflight.timings.beneficiaryMs}ms`);
      console.info(`[Checkout Timing] preflight.wallet=${preflight.timings.walletMs}ms`);
    }

    if (!preflight.allowed) {
      console.info(`[Checkout Timing] total=${Math.round(performance.now() - reqStart)}ms`);
      await rejectData(isPreflightCode(preflight.code)?preflight.code:'SERVICE_TEMPORARILY_UNAVAILABLE');return;
    }
    if(existingCheckout){const current=await recoverData();if(!current)throw requireCheckoutRecovery(existingCheckout.public_reference);sendDataCheckout(current);return;}

    // 5. Generate safe unique references
    const timestamp = Date.now();
    const randomHex = Math.floor(100000 + Math.random() * 900000);
    const publicRef = `MH-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${randomHex}`;
    const paymentRef = `MH_PAY_${product.network.toUpperCase()}_${timestamp}_${randomHex}`;

    const receiptEmail=normalizeEmail(customerEmail||req.user?.email);
    if(!receiptEmail){res.status(400).json({error:'Enter a valid receipt email for this checkout. Account email remains optional.'});return;}
    const nowIso = new Date().toISOString();

    // 6. Create pending order in DB atomically with race-condition check
    const newOrder: OrderRecord = {
      id: `ord_${timestamp}_${randomHex}`,
      user_id: req.user?.id || null,
      public_reference: publicRef,
      customer_name: typeof customerName === 'string' ? customerName.trim() : (req.user?.name || null),
      customer_email: receiptEmail,
      customer_phone: phoneVal.normalized,
      recipient_phone: phoneVal.normalized,
      network: product.network,
      service_type: 'data',
      product_id: product.id,
      product_name_snapshot: `${product.network.toUpperCase()} ${product.dataAmount}`,
      bundle_size_snapshot: product.dataAmount,
      amount: product.amountPesewas, // Stored safely in pesewas
      currency: 'GHS',
      status: 'pending_payment',
      payment_provider: 'paystack',
      payment_reference: paymentRef,
      payment_status: 'pending',
      supplier_provider: supplierId,
      supplier_order_id: null,
      supplier_response: null,
      supplier_cost_minor: preflight.supplierCostMinor ?? null,
      supplier_offer_ref: preflight.supplierOfferRef ?? null,
      supplier_last_checked_at: null,
      failure_reason: null,
      created_at: nowIso,
      updated_at: nowIso,
      paid_at: null,
      submitted_at: null,
      delivered_at: null,
      referrer_user_id: referralContext.referrerUserId,
      referral_attribution_id: referralContext.attributionId,
      referral_code: referralContext.referralCode,
    };

    const result = await CommercialService.initialize(newOrder,req.body,offers,referralSuspended);
    if(result.payment_provider==='wallet') {res.json({success:true,paymentMethod:'wallet',orderRef:result.public_reference,reference:result.payment_reference,status:result.status,amountPesewas:result.amount});return;}
    sendDataCheckout(result);
  } catch (err) {
    if(err instanceof SupplierFundingUnavailable) {
      const failure = rejectPreflight('SERVICE_TEMPORARILY_UNAVAILABLE');
      res.status(failure.status).json(checkoutFailureBody(failure));return;
    }
    if(err instanceof CheckoutFailure){res.status(err.status).json(checkoutFailureBody(err));return;}
    if(err instanceof FinanceError){res.status(err.status).json({error:err.message});return;}
    console.error('Payment Initialize Controller Exception:', err);
    res.status(500).json({ error: 'An unexpected server error occurred initializing payment.' });
  }
});

/**
 * 2. GET /api/payments/verify/:reference
 * Server-side payment verification endpoint.
 * Dispatches to centralized fulfillment orchestration upon verified payment.
 */
apiRouter.get('/payments/verify/:reference', async (req: Request, res: Response) => {
  try {
    const ref = req.params.reference;
    if (!ref) {
      res.status(400).json({ error: 'Reference parameter is required.' });
      return;
    }

    const order = await OrdersStore.findOrder(ref);
    if (!order) {
      res.status(404).json({ error: 'Order reference not found.' });
      return;
    }

    // If already marked paid or beyond, return safe details immediately
    if (order.status !== 'pending_payment' && order.payment_status === 'success') {
      let confirmedOrder=order;
      if(order.commercial_context&&order.service_type!=='instant_bundle'){await CommercialService.sync(order);if(order.status==='paid'&&!order.manual_review){const recovered=await FulfilmentService.processPaidOrder(order.payment_reference,order.paid_at!,'Direct payment recovery');confirmedOrder=recovered.order||order;}}
      if(order.store_context){await WebsiteBusinessService.syncOrder(order);if(order.status==='paid')await FulfilmentService.processPaidOrder(order.payment_reference,order.paid_at!,'Managed store payment recovery');}
      res.json({
        verified: true,
        order: toSafePublicOrder(confirmedOrder),
        message: 'Payment verified.',
      });
      return;
    }

    // Verify with Paystack API
    const verifyResult = await PaystackServerService.verifyTransaction(order.payment_reference);

    if (verifyResult.isVerified) {
      const validationError = validateOrderPayment(order, verifyResult);
      if (validationError) {
        console.warn(`[Payment Verify] Rejected payment for ${order.public_reference}: ${validationError}`);
        res.status(400).json({ error: 'Payment verification did not match the saved order.' });
        return;
      }

      // 3. Centralized payment -> fulfillment dispatch
      const { order: dispatchedOrder } = await FulfilmentService.processPaidOrder(
        order.payment_reference,
        verifyResult.paidAt || new Date().toISOString(),
        'Paystack verify API'
      );

      res.json({
        verified: true,
        order: dispatchedOrder ? toSafePublicOrder(dispatchedOrder) : toSafePublicOrder(order),
        message: 'Payment verified successfully.',
      });
    } else {
      await CommercialService.paymentFailed(order,verifyResult);
      res.json({
        verified: false,
        order: toSafePublicOrder(order),
        message: 'Payment not yet confirmed by Paystack.',
      });
    }
  } catch (err) {
    console.error('Payment Verify Exception: verification unavailable');
    res.status(500).json({ error: 'Failed to verify payment.' });
  }
});

/**
 * 2b. POST /api/payments/cancel
 * Handles customer-initiated transaction cancellations (e.g., closing checkout popup).
 * Transitions pending order to 'cancelled' status cleanly and records reason.
 */
apiRouter.post('/payments/cancel', async (req: Request, res: Response) => {
  try {
    const { orderRef } = req.body || {};
    if (!orderRef) {
      res.status(400).json({ error: 'Order reference is required.' });
      return;
    }

    const result = await OrdersStore.cancelOrder(orderRef, 'customer_closed_checkout');
    if (!result.order) {
      res.status(404).json({ error: 'Order reference not found.' });
      return;
    }

    res.json({
      success: true,
      cancelled: result.cancelled,
      alreadyPaid: result.alreadyPaid,
      order: toSafePublicOrder(result.order),
    });
  } catch (err) {
    console.error('Payment Cancel Exception: cancellation unavailable');
    res.status(500).json({ error: 'Failed to cancel payment.' });
  }
});

/**
 * 3. GET /api/orders/lookup/:reference
 * Returns safe public details of an order. No secrets or supplier credentials exposed.
 * If order is submitted or processing, best-effort throttled status refresh is performed.
 */
apiRouter.get('/orders/lookup/:reference', createRateLimiter({windowMs:60_000,max:60}), async (req: Request, res: Response) => {
  try {
    const ref = req.params.reference;
    if (!ref || !/^[a-zA-Z0-9_-]{1,128}$/.test(ref)) {
      res.status(400).json({ error: 'Order reference parameter is required.' });
      return;
    }

    const order = await OrdersStore.findOrder(ref);
    if (!order) {
      res.status(404).json({ error: 'Order not found.' });
      return;
    }

    // Refresh status from supplier if due (30-second throttle)
    const activeOrder = await FulfilmentService.refreshOrderStatusIfDue(order);

    res.json({
      success: true,
      order: toSafePublicOrder(activeOrder),
    });
  } catch (err) {
    console.error('Order Lookup Exception: order retrieval unavailable');
    res.status(500).json({ error: 'Unable to retrieve order details.' });
  }
});

/**
 * 4. POST /api/webhooks/paystack
 * Idempotent, signature-verified Paystack Webhook Handler
 */
export async function handlePaystackWebhook(req: Request, res: Response): Promise<void> {
  try {
    const signature = (req.headers['x-paystack-signature'] as string) || '';
    const rawBody = (req as unknown as { rawBody?: Buffer | string }).rawBody || JSON.stringify(req.body);

    const isValidSignature = PaystackServerService.verifyWebhookSignature(rawBody, signature);

    if (!isValidSignature && process.env.NODE_ENV === 'production') {
      console.warn('Unauthorized Paystack Webhook Attempt — Invalid Signature.');
      res.status(401).json({ error: 'Invalid signature.' });
      return;
    }

    const eventData = req.body || {};
    const event = eventData.event;

    if (event === 'charge.dispute.create' && typeof eventData.data?.transaction?.reference === 'string' &&
        eventData.data.transaction.reference.startsWith('MH-DEP-')) {
      if (!isValidSignature) { res.sendStatus(401); return; }
      const { flagGatewayDispute } = await import('../developer/finance.js');
      await flagGatewayDispute(eventData.data);
      res.sendStatus(200);
      return;
    }

    if (event === 'charge.success') {
      const data = eventData.data || {};
      const paymentRef = data.reference;
      const amountPesewas = data.amount;
      const currency = data.currency;

      if (paymentRef) {
        if (typeof paymentRef==='string' && paymentRef.startsWith('MH-DEP-')) {
          if(!isValidSignature){res.sendStatus(401);return;}
          const {verifyDeposit}=await import('../developer/funding.js');
          await verifyDeposit(paymentRef);
          res.sendStatus(200);return;
        }
        if (typeof paymentRef === 'string' && paymentRef.startsWith('MH-WALLET-') && !paymentRef.startsWith('MH_WALLET_ORDER_')) {
          if (!isValidSignature) {res.status(401).json({error:'Invalid signature.'});return;}
          await FinanceService.verifyTopup(paymentRef);res.status(200).json({status:'success'});return;
        }
        const order = await OrdersStore.findOrder(paymentRef);
        if (order) {
          if((order.store_context || order.commercial_context?.afaCostConfirmed) && !isValidSignature){res.status(401).json({error:'Invalid signature.'});return;}
          // Idempotent update & centralized fulfillment
          const validationError = validateOrderPayment(order, {
            isVerified: data.status === 'success', status: data.status,
            reference: paymentRef, currency, amountPesewas, metadata:data.metadata,isTestMode:data.domain==='test',
          });
          if (!validationError) {
            await FulfilmentService.processPaidOrder(
              paymentRef,
              data.paid_at || new Date().toISOString(),
              'Paystack charge.success webhook'
            );
          } else {
            console.warn(`[Paystack Webhook] Rejected payment for ${order.public_reference}: ${validationError}`);
          }
        }
      }
    }

    // Webhooks must return 200 OK promptly
    res.status(200).json({ status: 'success' });
  } catch (err) {
    if ((req.body?.event==='charge.success' && String(req.body?.data?.reference||'').startsWith('MH-DEP-')) ||
        (req.body?.event==='charge.dispute.create' && String(req.body?.data?.transaction?.reference||'').startsWith('MH-DEP-'))) {
      // Do not acknowledge a developer callback until its verification or risk signal is durable.
      res.status(503).json({error:'Developer payment reconciliation pending.'});
      return;
    }
    console.error('Paystack Webhook Handler Exception:', err);
    res.status(200).json({ status: 'error_logged' });
  }
}

/**
 * 5. POST /api/webhooks/success-biz-hub
 * Success Biz Hub Webhook Handler
 */
export const handleSuccessBizHubWebhook = SuccessBizHubWebhookHandler.handle.bind(
  SuccessBizHubWebhookHandler
);

// ==========================================
// AUTHENTICATION & USER MANAGEMENT ENDPOINTS
// ==========================================

/**
 * 6. POST /api/auth/register
 * Real server-side account registration with scrypt password hashing & session generation
 */
apiRouter.post('/auth/register', signupRateLimiter, async (req: Request, res: Response) => {
  try {
    const { name, identifier, phone, email, password, rememberMe } = req.body || {};

    if (!name || typeof name !== 'string' || name.trim().length < 2) {
      res.status(400).json({ error: 'Please enter a valid full name or business name (at least 2 characters).' });
      return;
    }

    if (name.trim().length > 128) {
      res.status(400).json({ error: 'Name must not exceed 128 characters.' });
      return;
    }

    const accountPhone=normalizeGhanaPhoneIdentifier(phone ?? identifier);
    const accountEmail=email?normalizeEmail(email):typeof identifier==='string'&&identifier.includes('@')?normalizeEmail(identifier):null;
    const parsedId=accountPhone?{type:'phone',normalized:accountPhone}:null;
    if (!parsedId || email&&!accountEmail) {
      res.status(400).json({
        error: 'A valid Ghana phone number is required. Email is optional.',
      });
      return;
    }

    const passValidation = validatePassword(password);
    if (!passValidation.isValid) {
      res.status(400).json({ error: passValidation.error || 'Password must be at least 8 characters.' });
      return;
    }

    // Check if account with this identifier already exists
    const existing = await AuthStore.findUserByIdentifier(parsedId.normalized) || (accountEmail?await AuthStore.findUserByIdentifier(accountEmail):null);
    if (existing) {
      res.status(409).json({
        error: 'An account with this email or phone number already exists. Please log in.',
      });
      return;
    }

    // Hash password securely with unique random salt using crypto.scrypt
    const passwordHash = await hashPassword(password);
    const userId = res.locals.operatingStatus?.provisionalAccounts
      ? 'usr_p01_' + randomUUID() : `usr_${Date.now()}_${Math.floor(100000 + Math.random() * 900000)}`;

    const user = await AuthStore.createUser({
      id: userId,
      name: name.trim(),
      email: accountEmail,
      phone: accountPhone,
      passwordHash,
      role: 'customer',
      status: 'active',
    });

    // Create session
    const rawToken = generateSessionToken();
    const session = await AuthStore.withLockedUser(user.id, async (current, client) => {
      if (!current || current.password_hash !== passwordHash || current.status !== 'active') throw new AccountError(401, 'Please log in again to continue.');
      return AuthStore.createSession(user.id, rawToken, Boolean(rememberMe), client);
    });

    if ((res.locals.operatingStatus ?? await operatingStatus()).mode !== 'DATA_ONLY') {
      // Mystery Earn: Ensure permanent referral profile is generated
      try {
        await ReferralStore.getOrCreateProfile(user.id);
      } catch (refErr) {
        console.warn('[Auth] Failed to initialize referral profile:', refErr);
      }

      // Mystery Earn: Bind first-touch referral attribution if supplied
      const refCode = (req.body?.referralCode || req.body?.ref || req.query?.ref) as string | undefined;
      const visitorKey = (req.body?.visitorKey || req.headers['x-visitor-key']) as string | undefined;
      if (refCode) {
        try {
          await ReferralService.captureVisitorReferral({
            code: refCode,
            visitorKey: visitorKey || null,
            landingPath: req.body?.landingPath || null,
            userAgent: (req.headers['user-agent'] as string) || null,
            currentUserId: user.id,
          });
        } catch (bindErr) {
          console.warn('[Auth] Failed to bind referral code on signup:', bindErr);
        }
      } else if (visitorKey) {
        try {
          const guestAttr = await ReferralStore.findAttributionByVisitorKey(visitorKey);
          if (guestAttr && guestAttr.referrer_user_id !== user.id) {
            await ReferralStore.bindAttributionToUser({
              referredUserId: user.id,
              referrerUserId: guestAttr.referrer_user_id,
              sourceCode: guestAttr.source_code,
              visitorKey,
            });
          }
        } catch (bindErr) {
          console.warn('[Auth] Failed to bind visitor key referral on signup:', bindErr);
        }
      }

    }

    res.status(201).json({
      success: true,
      user: toSafeUserProfile(user),
      token: rawToken,
      expiresAt: session.expires_at,
    });
  } catch (err) {
    const conflict = identifierConflict(err);
    if (err instanceof AccountError) { res.status(err.status).json({ error: err.message }); return; }
    if (conflict) { res.status(409).json({ error: conflict.message, code: conflict.code }); return; }
    res.status(500).json({ error: 'An unexpected server error occurred creating your account.' });
  }
});

/**
 * 7. POST /api/auth/login
 * Real server-side authentication verifying scrypt password hash & returning session token
 */
apiRouter.post('/auth/login', loginRateLimiter, async (req: Request, res: Response) => {
  try {
    const { identifier, password, rememberMe, browserId } = req.body || {};

    if (!identifier || typeof identifier !== 'string' || identifier.length > 128 || !password || typeof password !== 'string' || password.length > 128) {
      res.status(400).json({ error: 'Please provide both your phone/email and password.' });
      return;
    }

    res.setHeader('Cache-Control', 'no-store');
    res.json(await loginAccount(identifier.trim(), password, Boolean(rememberMe), browserId));
  } catch (err) {
    if (err instanceof AccountError) { res.status(err.status).json({ error: err.message }); return; }
    res.status(500).json({ error: 'An unexpected server error occurred during login.' });
  }
});

/**
 * 8. GET /api/auth/me
 * Returns authenticated user profile using Bearer session token
 */
apiRouter.get('/auth/me', requireAuth, (req: Request, res: Response) => {
  res.json({
    success: true,
    user: toSafeUserProfile(req.user!),
  });
});

/**
 * 9. POST /api/auth/logout
 * Securely revokes active session token
 */
apiRouter.post('/auth/logout', async (req: Request, res: Response) => {
  try {
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const rawToken = authHeader.substring(7).trim();
      if (rawToken) {
        await AuthStore.revokeSession(rawToken);
      }
    }
    res.json({ success: true, message: 'Successfully logged out.' });
  } catch (err) {
    console.error('Logout Controller Exception:', err);
    res.status(500).json({ error: 'Failed to process logout.' });
  }
});

// ==========================================
// WAITLIST & EARLY ACCESS ENDPOINTS
// ==========================================

/**
 * 10. POST /api/waitlist/join
 * Persists waitlist submission in PostgreSQL with intelligent deduplication
 */
apiRouter.post('/waitlist/join', waitlistRateLimiter, optionalAuth, async (req: Request, res: Response) => {
  try {
    const { serviceKey, serviceTitle, channel, contact, sourcePage } = req.body || {};

    if (!serviceKey || typeof serviceKey !== 'string') {
      res.status(400).json({ error: 'Missing service key.' });
      return;
    }

    if (!serviceTitle || typeof serviceTitle !== 'string') {
      res.status(400).json({ error: 'Missing service title.' });
      return;
    }

    if (!channel || !['whatsapp', 'sms', 'email'].includes(channel)) {
      res.status(400).json({ error: 'Please choose a valid alert channel (WhatsApp, SMS, or Email).' });
      return;
    }

    if (!contact || typeof contact !== 'string' || !contact.trim()) {
      res.status(400).json({ error: 'Please enter your contact information.' });
      return;
    }

    const normalized = WaitlistStore.normalizeContact(channel as WaitlistChannel, contact);
    if (!normalized) {
      if (channel === 'email') {
        res.status(400).json({ error: 'Please provide a valid email address.' });
      } else {
        res.status(400).json({ error: 'Please provide a valid Ghana phone number.' });
      }
      return;
    }

    const result = await WaitlistStore.addToWaitlist({
      serviceKey,
      serviceTitle,
      channel: channel as WaitlistChannel,
      contact,
      sourcePage: typeof sourcePage === 'string' ? sourcePage : null,
      userId: req.user?.id || null,
    });

    res.json({
      success: true,
      alreadyJoined: result.alreadyJoined,
      message: result.alreadyJoined
        ? "You're already on the VIP launch list for this service!"
        : `Successfully registered for ${serviceTitle} launch updates!`,
      record: {
        id: result.record.id,
        serviceKey: result.record.service_key,
        serviceTitle: result.record.service_title,
        channel: result.record.channel,
        status: result.record.status,
        createdAt: result.record.created_at,
      },
    });
  } catch (err: unknown) {
    console.error('Waitlist Controller Exception:', err);
    res.status(500).json({
      error: err instanceof Error ? err.message : 'Failed to join waitlist. Please try again.',
    });
  }
});

/**
 * 11. GET /api/waitlist/my-entries
 * Returns waitlist entries for the authenticated user
 */
apiRouter.get('/waitlist/my-entries', requireAuth, async (req: Request, res: Response) => {
  try {
    const entries = await WaitlistStore.findUserWaitlists(req.user!.id);
    res.json({
      success: true,
      entries,
    });
  } catch (err) {
    console.error('My Waitlist Controller Exception:', err);
    res.status(500).json({ error: 'Failed to retrieve waitlist registrations.' });
  }
});

// ==========================================
// CUSTOMER AUTHENTICATED ORDERS ENDPOINT
// ==========================================

/**
 * 12. GET /api/orders/my-orders
 * Returns only orders linked to the authenticated customer's user_id.
 */
apiRouter.get('/orders/my-orders', requireAuth, async (req: Request, res: Response) => {
  try {
    const user = req.user!;
    const rawLimit = req.query.limit;
    let limit = 20;
    if (typeof rawLimit === 'string') {
      const parsed = parseInt(rawLimit, 10);
      if (!isNaN(parsed) && parsed > 0) {
        limit = Math.min(parsed, 50);
      }
    }
    const orders = await OrdersStore.findOrdersByUserId(user.id, limit);
    const safeOrders = orders.filter(order => order.user_id === user.id).map(toAuthenticatedCustomerOrder);

    res.json({
      success: true,
      orders: safeOrders,
    });
  } catch (err) {
    console.error('My Orders Controller Exception: order retrieval unavailable');
    res.status(500).json({ error: 'Failed to retrieve orders.' });
  }
});

/**
 * 12b. GET /api/account/orders
 * Dedicated customer account orders endpoint.
 * Protected with requireAuth middleware. Supports ?limit= parameter (default 20, max 50).
 */
apiRouter.get('/account/orders', requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const rawLimit = req.query.limit;
    let limit = 20;
    if (typeof rawLimit === 'string') {
      const parsed = parseInt(rawLimit, 10);
      if (!isNaN(parsed) && parsed > 0) {
        limit = Math.min(parsed, 50);
      }
    }

    const orders = await OrdersStore.findOrdersByUserId(userId, limit);
    const safeOrders = orders.filter(order => order.user_id === userId).map(toAuthenticatedCustomerOrder);

    res.json({
      success: true,
      orders: safeOrders,
    });
  } catch (err) {
    console.error('Account Orders API Exception: order retrieval unavailable');
    res.status(500).json({ error: 'Failed to retrieve account orders.' });
  }
});

/**
 * 12c. GET /api/account/orders/:reference/reorder (3.4.1 Smart Buy Again)
 * For the signed-in customer's own delivered order: the product it was for, if it is still sold. Read-only; it never
 * creates an order or a payment, and returns only public catalogue facts. Another customer's order reads as not found.
 */
const reorderLimit = createRateLimiter({ windowMs: 60_000, max: 20, key: req => `reorder:${req.user!.id}` });
apiRouter.get('/account/orders/:reference/reorder', requireAuth, reorderLimit, async (req: Request, res: Response) => {
  const notFound = () => res.status(404).json({ error: 'We couldn’t find that order in your account.', code: 'ORDER_NOT_FOUND' });
  try {
    const reference = String(req.params.reference || '');
    if (!/^[A-Za-z0-9_-]{4,64}$/.test(reference)) { notFound(); return; }
    // Only the public reference names an order here (never a payment reference or internal id), and only its owner may ask.
    const order = await OrdersStore.findAccountOrderByReference(req.user!.id, reference);
    if (!order || order.public_reference !== reference || order.user_id !== req.user!.id) { notFound(); return; }
    if (res.locals.operatingStatus?.mode === 'DATA_ONLY' && (order.store_context || order.marketplace_context ||
        ![null,undefined,'data','instant_bundle'].includes(order.service_type))) {
      res.status(503).json({code:'SERVICE_SUSPENDED',error:servicePausedMessage}); return;
    }
    res.json({ success: true, reorder: await resolveReorder(order) });
  } catch {
    console.error('Reorder lookup unavailable');
    res.status(500).json({ error: 'We couldn’t check this order right now. Please try again.' });
  }
});

// ==========================================
// PUBLIC MARKETPLACE SOURCING CATALOG ROUTES
// ==========================================

/**
 * 13. GET /api/marketplace/products
 * Returns live published marketplace products (only published = true, archived = false)
 * Wholesale costs, internal audit IDs, and admin fields are NEVER exposed.
 */
apiRouter.get('/marketplace/products', async (req: Request, res: Response) => {
  try {
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const featured =
      req.query.featured === 'true'
        ? true
        : req.query.featured === 'false'
        ? false
        : undefined;

    const products = await MarketplaceStore.getPublicProducts({ category, search, featured });

    res.json({
      success: true,
      products: products.map(product => ({...product, purchaseEnabled: sharedMerchantCheckoutAvailable('marketplace') && product.purchaseEnabled})),
    });
  } catch (err) {
    console.error('Public Marketplace Products API error:', err);
    res.status(500).json({
      success: false,
      error: 'Failed to retrieve marketplace products.',
      products: [],
    });
  }
});

/**
 * 14. GET /api/marketplace/products/:slug
 * Returns single published marketplace product by unique slug
 */
apiRouter.get('/marketplace/products/:slug', async (req: Request, res: Response) => {
  try {
    const slug = req.params.slug;
    if (!slug) {
      res.status(400).json({ error: 'Product slug is required.' });
      return;
    }

    const product = await MarketplaceStore.getPublicProductBySlug(slug);
    if (!product) {
      res.status(404).json({ error: 'Marketplace product not found or not published.' });
      return;
    }

    res.json({
      success: true,
      product: {...product, purchaseEnabled: sharedMerchantCheckoutAvailable('marketplace') && product.purchaseEnabled},
    });
  } catch (err) {
    console.error('Public Marketplace Product Slug API error:', err);
    res.status(500).json({ error: 'Failed to retrieve marketplace product.' });
  }
});

// ==========================================
// MYSTERY EARN: REFERRAL & REWARD ENDPOINTS
// ==========================================

/**
 * 15. POST /api/referrals/capture
 * Captures visitor referral clicks, records non-invasive click analytics,
 * and binds lifetime attribution to active user or guest session.
 */
apiRouter.post('/referrals/capture', referralCaptureRateLimiter, optionalAuth, async (req: Request, res: Response) => {
  try {
    const { code, visitorKey, landingPath, captureId } = req.body || {};
    if (!code || typeof code !== 'string') {
      res.status(400).json({ success: false, valid: false, clickRecorded: false, attributionRecorded: false,
        reason: 'invalid_code', error: 'Referral code parameter is required.' });
      return;
    }

    const key = visitorKey || req.headers['x-visitor-key'] || null;
    if (code.length > 32 || (key !== null && (typeof key !== 'string' || key.length > 128))
      || (captureId !== undefined && (typeof captureId !== 'string' || !/^[a-zA-Z0-9_-]{8,100}$/.test(captureId)))
      || (landingPath !== undefined && landingPath !== null && typeof landingPath !== 'string')) {
      res.status(400).json({ success: false, valid: false, clickRecorded: false, attributionRecorded: false, reason: 'invalid_capture' });
      return;
    }
    const result = await ReferralService.captureVisitorReferral({
      code,
      captureId,
      visitorKey: key,
      landingPath: landingPath || null,
      userAgent: (req.headers['user-agent'] as string) || null,
      currentUserId: req.user?.id || null,
    });

    res.json({
      success: true,
      ...result,
    });
  } catch {
    console.error('Referral capture could not be processed.');
    res.status(503).json({ success: false, valid: false, clickRecorded: false, attributionRecorded: false, error: 'Referral capture temporarily unavailable.' });
  }
});

/**
 * 16. GET /api/referrals/summary (or /api/referrals/me)
 * Returns authenticated user's lifetime referral statistics, share link, and rewards.
 */
apiRouter.get(['/referrals/summary', '/referrals/me'], requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const summary = await ReferralStore.getReferralSummary(userId);

    res.json({
      success: true,
      summary,
    });
  } catch (err) {
    console.error('Referral Summary API Exception:', err);
    res.status(500).json({ error: 'Failed to load referral summary.' });
  }
});

/**
 * 17. GET /api/referrals/ledger
 * Returns authenticated user's immutable reward ledger entries (pesewas & formatted GHS).
 */
apiRouter.get('/referrals/ledger', requireAuth, async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;
    const limit = typeof req.query.limit === 'string' ? parseInt(req.query.limit, 10) : 50;
    const ledger = await ReferralStore.getLedgerForUser(userId, isNaN(limit) ? 50 : limit);

    res.json({
      success: true,
      ledger,
    });
  } catch (err) {
    console.error('Referral Ledger API Exception:', err);
    res.status(500).json({ error: 'Failed to load referral reward ledger.' });
  }
});

/**
 * 18. GET /api/referrals/rules
 * Returns active reward rules for public disclosure & transparency.
 */
apiRouter.get('/referrals/rules', async (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  try {
    res.json(await getPublicReferralRules());
  } catch (err) {
    console.error('Referral Rules API Exception:', err);
    res.status(500).json({ error: 'Failed to retrieve referral rules.' });
  }
});

/**
 * 19. POST /api/marketplace/inquiries
 * Records customer product sourcing & availability inquiries.
 */
apiRouter.get('/marketplace/categories', async (_req,res) => {
  try { res.json({success:true,categories:await MarketplaceControlStore.getCategories(true)}); }
  catch { res.status(500).json({error:'Unable to load categories.'}); }
});

apiRouter.post('/marketplace/inquiries', async (req: Request, res: Response) => {
  try {
    const { productId, productName, customerName, customerPhone, customerEmail, inquiryType, message, budget } = req.body || {};

    // Creative Studio briefs only come through /api/creative-studio/enquiries, with its own checks and rate limit.
    if (typeof inquiryType === 'string' && inquiryType.trim().toLowerCase() === CREATIVE_INQUIRY_TYPE) {
      res.status(400).json({ error: 'Send design requests through the Creative Studio form.' });
      return;
    }
    if (!productName || typeof productName !== 'string' || !productName.trim()) {
      res.status(400).json({ error: 'Product name is required for inquiries.' });
      return;
    }

    const created = await MarketplaceStore.createInquiry({
      productId: typeof productId === 'string' ? productId.trim() : undefined,
      productName: productName.trim(),
      customerName: typeof customerName === 'string' ? customerName.trim() : undefined,
      customerPhone: typeof customerPhone === 'string' ? customerPhone.trim() : undefined,
      customerEmail: typeof customerEmail === 'string' ? customerEmail.trim() : undefined,
      inquiryType: typeof inquiryType === 'string' ? inquiryType.trim() : 'general',
      message: typeof message === 'string' ? message.trim() : undefined,
      budget: typeof budget === 'string' ? budget.trim() : undefined,
    });

    res.json({
      success: true,
      inquiryId: created.id,
      message: 'Product inquiry recorded successfully.',
    });
  } catch (err) {
    if (err instanceof MarketplaceInputError) {res.status(err.status).json({error:err.message});return;}
    console.error('Marketplace Inquiry API Exception:', err);
    res.status(500).json({ error: 'Failed to record product inquiry.' });
  }
});
