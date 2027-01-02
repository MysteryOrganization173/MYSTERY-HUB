import {isMashup} from '../../../shared/mashup';
import {useWebsitePresentation} from '../../context/WebsitePresentation';
import {PaidDelayedOrder} from './PaidDelayedOrder';
import {RecipientWatchPanel} from './RecipientWatchPanel';
import {CheckoutAssistance} from './CheckoutAssistance';
import {hasConfirmedAlternativeBundle} from '../../hooks/useDirectCatalog';
import {useOperatingMode} from '../../context/OperatingMode';
import {paymentPausedMessage} from '../../../shared/operatingMode';
import { checkoutFailurePresentation, readCheckoutFailure } from '../../../shared/checkoutFailure';
import { restorationLine } from '../../../shared/serviceControls';
import { purchasePaused, refreshServiceStatus, serviceControl, useServiceStatus } from '../../hooks/useServiceStatus';
import { directAttemptKey, readDirectAttempt, saveDirectAttempt, clearDirectAttempt } from '../../utils/directCheckoutAttempt';
import {useDialogFocus} from '../../hooks/useDialogFocus';
import {useVisualViewport} from '../../hooks/useVisualViewport';
import {commercialRequest} from '../../services/commercialApi';
import { directQuoteView } from '../../utils/directQuotePresentation';
import { formatGhs } from '../../../shared/money';
import { WalletPaymentChoice } from '../finance/WalletPaymentChoice';
import { dataValidityLabel } from '../../utils/dataPurchasePresentation';
import { walletCheckout } from '../../services/financeApi';
import { getStoredReferralCode, getOrGenerateVisitorKey } from '../../utils/referralCapture';
import {
  formatGhanaPhone,
  ghanaPhoneDigits,
  isCompleteGhanaPhone,
  isConnectivityError,
  savePendingCheckout,
  clearPendingCheckout,
  orderRecordFromLookup,
} from '../../utils/checkoutRecovery';
import { dataOrderPresentation } from '../../utils/dataPurchasePresentation';
import React, { useState, useEffect, useRef } from 'react';
import { useApp } from '../../context/AppContext';
import { NetworkId } from '../../types';
import { GHANA_NETWORKS, detectGhanaNetwork } from '../../data/bundles';
import { usePaystack } from '../../hooks/usePaystack';
import { BUSINESS_CONFIG } from '../../config/business';
import { lookupOrderOnServer, cancelPaymentOnServer, getInstantBundlesOnServer, getInstantFlexiQuote, saveReceiptEmailOnServer, type InstantFlexiQuote } from '../../services/apiClient';
import { RECEIPT_EMAIL_PATTERN, canRememberReceiptEmail, defaultReceiptEmail } from '../../utils/receiptEmail';
import { smoothScrollToElement } from '../../utils/scroll';
import { getInstantBundlePresentation } from '../../utils/instantBundleUtils';
import { NetworkBrandBadge } from '../common/NetworkBrandBadge';
import {
  X,
  ShieldCheck,
  ShieldAlert,
  Smartphone,
  Check,
  ArrowRight,
  MessageSquare,
  AlertCircle,
  AlertTriangle,
  Info,
  Zap,
  RefreshCw,
  Phone as PhoneIcon,
} from 'lucide-react';

export const CheckoutModal: React.FC = () => {
  const {
    isCheckoutOpen,
    closeCheckout,
    checkoutBundle,
    checkoutInitialPhone,
    createOrder,
    user,
    openOrderStatus,
    openDataPage,
    sessionToken,
    updateUserProfile,
    showToast,
  } = useApp();
  const {mode,newPaystackPayments} = useOperatingMode();
  const dataOnly = useWebsitePresentation() === 'DATA_ONLY_WEBSITE' || mode === 'DATA_ONLY';
  const serviceStatus = useServiceStatus();
  const { initializeServerPayment, isInitializing, loadingPhase } = usePaystack(`${sessionToken||'guest'}:${isCheckoutOpen}:${checkoutBundle?.id||''}`);

  const [phone, setPhone] = useState('');
  const [receiptEmail,setReceiptEmail]=useState('');
  const [editingReceipt,setEditingReceipt]=useState(false);
  // 3.4.1: remembering a receipt email is an explicit choice, saved to the account separately from sign-in details.
  const [rememberReceipt,setRememberReceipt]=useState(false);
  // The choice is taken when Pay is pressed and saved only once the server has created the order.
  const rememberOnOrder=useRef<{token:string;email:string}|null>(null);
  const currentToken=useRef(sessionToken);currentToken.current=sessionToken;
  const [commercial,setCommercial]=useState<any>(null);
  const [quoteError,setQuoteError]=useState('');
  const [quoteRefresh,setQuoteRefresh]=useState(0);
  // If a refreshed quote (after a price, campaign or eligibility change) differs from the total already shown, say so.
  const shownTotal=useRef<{id:string;total:number}|null>(null);
  const [priceChange,setPriceChange]=useState('');
  useEffect(()=>{
    if(!isCheckoutOpen||!checkoutBundle){shownTotal.current=null;setPriceChange('');return;}
    if(!commercial||!Number.isSafeInteger(commercial.totalMinor))return;
    const previous=shownTotal.current;
    if(previous&&previous.id===checkoutBundle.id&&previous.total!==commercial.totalMinor)setPriceChange(`The total changed from ${formatGhs(previous.total)} to ${formatGhs(commercial.totalMinor)}. Review it before paying.`);
    else if(!previous||previous.id!==checkoutBundle.id)setPriceChange('');
    shownTotal.current={id:checkoutBundle.id,total:commercial.totalMinor};
  },[commercial,isCheckoutOpen,checkoutBundle?.id]);
  const directRequest=useRef<string>(crypto.randomUUID());
  const directScope=directAttemptKey(user?.id);
  const attemptGeneration=useRef(0),knownReference=useRef<string|null>(null),recoveryLocked=useRef(false);
  const [recoveryOnly,setRecoveryOnly]=useState(false);
  useEffect(()=>{++attemptGeneration.current;return()=>{++attemptGeneration.current;};},[sessionToken,isCheckoutOpen,checkoutBundle?.id]);
  useEffect(()=>{if(!isCheckoutOpen||!checkoutBundle||isMashup(checkoutBundle.id)||checkoutBundle.serviceType&&checkoutBundle.serviceType!=='data'||checkoutBundle.id.startsWith('instant-')||checkoutBundle.id.startsWith('airtime-')||purchasePaused('data',checkoutBundle.network)){setCommercial(null);return;}let active=true;setCommercial(null);setQuoteError('');commercialRequest('commercial/quote/'+encodeURIComponent(checkoutBundle.id),sessionToken).then(r=>{if(active)setCommercial(r);}).catch(e=>{if(active)setQuoteError(e.message);});return()=>{active=false;};},[isCheckoutOpen,checkoutBundle?.id,sessionToken,quoteRefresh,user?.phone,serviceStatus.version]);
  // A typed Flexi amount has no catalogue price, so checkout asks the server before Pay is offered.
  const needsFlexiQuote = Boolean(isCheckoutOpen && checkoutBundle?.isFlexi && checkoutBundle.serviceFeeGhc === undefined
    && (checkoutBundle.serviceType === 'instant_bundle' || checkoutBundle.id.startsWith('instant-')));
  const [flexiQuote, setFlexiQuote] = useState<{ key: string; loading: boolean; quote?: InstantFlexiQuote }>({ key: '', loading: false });
  const [flexiRetry, setFlexiRetry] = useState(0);
  const flexiKey = needsFlexiQuote && checkoutBundle ? `${checkoutBundle.id}:${checkoutBundle.faceValueGhc ?? checkoutBundle.priceGhc}` : '';
  useEffect(() => {
    if (!flexiKey || !checkoutBundle) return;
    let active = true;
    setFlexiQuote({ key: flexiKey, loading: true });
    getInstantFlexiQuote(checkoutBundle.id, checkoutBundle.faceValueGhc ?? checkoutBundle.priceGhc).then(quote => { if (active) setFlexiQuote({ key: flexiKey, loading: false, quote }); });
    return () => { active = false; };
  }, [flexiKey, flexiRetry]);
  const submissionPending = useRef(false);
  const [paymentMethod,setPaymentMethod]=useState<'paystack'|'wallet'>('paystack');
  const paymentsPaused = !newPaystackPayments && (dataOnly || paymentMethod === 'paystack');
  const [walletBusy,setWalletBusy]=useState(false);
  const walletRequest=useRef<{fingerprint:string;id:string}|null>(null);
  const detectedNet = detectGhanaNetwork(phone);
  const [confirmedNetworkFor, setConfirmedNetworkFor] = useState('');
  const networkCheckRef = useRef<HTMLInputElement>(null);
  const [phoneError, setPhoneError] = useState('');
  // Where the prefilled recipient came from (presentation only): the account's own number, or a number the customer
  // chose before opening checkout. Cleared the moment the number is changed; never assumed when nothing was prefilled.
  const [recipientOrigin, setRecipientOrigin] = useState<'account' | 'chosen' | null>(null);
  const [serverError, setServerError] = useState('');
  const [isSlowPreparation, setIsSlowPreparation] = useState(false);
  // The order reference the server created for this attempt; recovery checks use it, never a guess.
  const [attemptRef, setAttemptRef] = useState<string | null>(null);
  const [paymentClosed, setPaymentClosed] = useState(false);
  const [recovery, setRecovery] = useState<{ checking: boolean; message: string }>({ checking: false, message: '' });
  const [activeMtnConflict, setActiveMtnConflict] = useState<{
    orderRef?: string;
    status?: string;
  } | null>(null);
  const [preflightIssue, setPreflightIssue] = useState<{
    code: string;
    title: string;
    message: string;
    conversionNote?: string;
    supportingNote?: string;
    networkName?: string;
  } | null>(null);

  const [instantAlternative, setInstantAlternative] = useState(false);
  useEffect(() => {
    let active=true;setInstantAlternative(false);
    if(!isCheckoutOpen||preflightIssue?.code!=='BENEFICIARY_NOT_ELIGIBLE'||!checkoutBundle)return;
    getInstantBundlesOnServer().then(c=>{if(active)setInstantAlternative(c.success&&c.available&&c.products.some(p=>p.network===checkoutBundle.network&&p.recipientAlternative===true));}).catch(()=>{});
    return()=>{active=false;};
  },[isCheckoutOpen,preflightIssue,checkoutBundle?.id,checkoutBundle?.network]);

  const conflictRef = useRef<HTMLDivElement>(null);
  const preflightRef = useRef<HTMLDivElement>(null);
  const serverErrorRef = useRef<HTMLDivElement>(null);
  const phoneInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isInitializing) {
      setIsSlowPreparation(false);
      return;
    }
    const timer = setTimeout(() => {
      setIsSlowPreparation(true);
    }, 3500);
    return () => clearTimeout(timer);
  }, [isInitializing]);

  useEffect(() => {
    let active=true;
    if (isCheckoutOpen && checkoutBundle) {
      setReceiptEmail(defaultReceiptEmail(user));
      setEditingReceipt(!RECEIPT_EMAIL_PATTERN.test(defaultReceiptEmail(user)));
      setRememberReceipt(false);rememberOnOrder.current=null;
      let saved=null;try{saved=readDirectAttempt(sessionStorage,directScope);}catch{}
      const regular=!isMashup(checkoutBundle.id)&&!(checkoutBundle.serviceType&&checkoutBundle.serviceType!=='data')&&!checkoutBundle.id.startsWith('instant-')&&!checkoutBundle.id.startsWith('airtime-');
      if(!regular)saved=null;
      directRequest.current=saved?.requestId||crypto.randomUUID();
      recoveryLocked.current=!!saved;knownReference.current=saved?.reference||null;setRecoveryOnly(!!saved);
      setPaymentMethod('paystack');
      submissionPending.current=false;setWalletBusy(false);
      walletRequest.current=null;
      const initial = checkoutInitialPhone !== undefined ? checkoutInitialPhone : (user?.phone || '');
      setPhone(formatGhanaPhone(initial));
      setConfirmedNetworkFor('');
      const accountNumber = user?.phone ? formatGhanaPhone(user.phone) : '';
      setRecipientOrigin(!initial ? null : accountNumber && formatGhanaPhone(initial) === accountNumber ? 'account' : checkoutInitialPhone !== undefined ? 'chosen' : null);
      setPhoneError('');
      setServerError('');
      setActiveMtnConflict(null);
      setPreflightIssue(null);
      setAttemptRef(saved?.reference||null);
      setPaymentClosed(false);
      setRecovery({ checking: false, message: '' });
      if(saved){
        setServerError('An earlier checkout attempt may already exist. Check its reference or contact support before paying again.');
        if(saved.reference)void lookupOrderOnServer(saved.reference).then(result=>{
          if(!active||!result.success||!dataOrderPresentation(result.order?.status,result.order?.manual_review,result.order?.customer_resolution).paymentConfirmed)return;
          clearDirectAttempt(sessionStorage,directScope,saved!.requestId);clearPendingCheckout(saved!.reference);
          recoveryLocked.current=false;knownReference.current=null;setRecoveryOnly(false);setAttemptRef(null);setServerError('');directRequest.current=crypto.randomUUID();
        }).catch(()=>{});
      }
    }
    return()=>{active=false;};
  }, [isCheckoutOpen,checkoutBundle, checkoutInitialPhone, user?.phone,sessionToken,directScope]);

  useEffect(() => {
    if (phone.replace(/\D/g, '').length >= 10) {
      setPhoneError('');
    }
  }, [phone]);

  // Smoothly scroll the MTN active conflict into view as soon as it appears
  useEffect(() => {
    if (activeMtnConflict && conflictRef.current) {
      smoothScrollToElement(conflictRef.current, { block: 'center' });
    }
  }, [activeMtnConflict]);

  // Smoothly scroll preflight issue into view
  useEffect(() => {
    if (preflightIssue && preflightRef.current) {
      smoothScrollToElement(preflightRef.current, { block: 'center' });
      preflightRef.current.focus();
    }
  }, [preflightIssue]);

  // Smoothly scroll server error message into view
  useEffect(() => {
    if (serverError && serverErrorRef.current) {
      smoothScrollToElement(serverErrorRef.current, { block: 'center' });
      serverErrorRef.current.focus();
    }
  }, [serverError]);

  const dialogRef = useDialogFocus(isCheckoutOpen, () => { if (!isInitializing && !walletBusy) closeCheckout(); });
  const viewport = useVisualViewport(isCheckoutOpen);
  if (!isCheckoutOpen || !checkoutBundle) return null;

  const currentNetwork = GHANA_NETWORKS[checkoutBundle.network];
  const isAirtime = checkoutBundle.serviceType === 'airtime' || checkoutBundle.id.startsWith('airtime-');
  const isInstantBundle =
    checkoutBundle.serviceType === 'instant_bundle' || checkoutBundle.id.startsWith('instant-');
  const instantInfo = isInstantBundle
    ? getInstantBundlePresentation({
        category: checkoutBundle.category,
        name: checkoutBundle.description || checkoutBundle.dataAmount,
        dataAmount: checkoutBundle.dataAmount,
        isFlexi: checkoutBundle.isFlexi,
      })
    : null;
  const mashup=isMashup(checkoutBundle.id);
  const isRegularData = !isAirtime && !isInstantBundle && !mashup;
  // Direct Data: every amount shown comes from the server quote. Until it is confirmed nothing is shown as a total.
  const quoteView = isRegularData ? directQuoteView(commercial) : null;
  const quotePending = isRegularData && !quoteView;
  const quoteForThis = needsFlexiQuote && flexiQuote.key === flexiKey ? flexiQuote : null;
  const confirmedFlexi = quoteForThis?.quote?.success ? quoteForThis.quote : null;
  const flexiPending = needsFlexiQuote && !confirmedFlexi; // loading, or failed: Pay stays unavailable
  const flexiError = needsFlexiQuote && quoteForThis && !quoteForThis.loading && !confirmedFlexi ? (quoteForThis.quote?.error || 'We could not confirm the price.') : '';
  // The amount the customer asked for; the server prices it, so this is what initialization receives.
  const requestedAmount = checkoutBundle.faceValueGhc ?? checkoutBundle.priceGhc;
  const faceValue = confirmedFlexi?.retailPriceGhc ?? requestedAmount;
  const serviceFee = confirmedFlexi?.paymentProcessingFeeGhc ?? checkoutBundle.serviceFeeGhc ?? 0;
  const totalAmount =
    confirmedFlexi?.totalGhc !== undefined
      ? confirmedFlexi.totalGhc
      : mashup || isAirtime || isInstantBundle
      ? Number((faceValue + serviceFee).toFixed(2))
      : commercial?.totalMinor/100 || checkoutBundle.priceGhc;

  const productLabel = mashup?'MTN Mashup':isInstantBundle && instantInfo
    ? `${instantInfo.formattedAmount} ${instantInfo.categoryLabel}`
    : isAirtime
    ? `GH₵${faceValue.toFixed(2)} Airtime Top-Up`
    : `${checkoutBundle.dataAmount} Data Bundle`;
  const validity = mashup?checkoutBundle.validity:isRegularData ? dataValidityLabel(checkoutBundle.validity) : '';
  const phoneComplete = isCompleteGhanaPhone(phone);
  const networkMismatch = Boolean(phoneComplete && detectedNet && detectedNet !== checkoutBundle.network);
  // Prefixes are hints. Customers who kept their number after switching can confirm the selected network.
  const networkCheckKey = JSON.stringify([checkoutBundle.id, checkoutBundle.network, ghanaPhoneDigits(phone)]);
  const needsNetworkCheck = !isAirtime && networkMismatch && confirmedNetworkFor !== networkCheckKey;
  const busy = walletBusy || isInitializing;
  // Paystack's window is open: the customer approves on their phone or in the window.
  const awaitingPayment = isInitializing && loadingPhase === 'opening';
  // 3.6.3: a service paused in the Service Control Center never starts a new payment here, whatever opened checkout
  // (a stale page, an old shortcut, the assistant). The server refuses it too. A payment window already opened, a
  // payment this checkout already knows about, or a saved attempt it must recover keeps its own recovery path below.
  const pausedControl = serviceControl(isAirtime ? 'airtime' : isInstantBundle ? 'instant_bundle' : mashup?'mashup':'data', checkoutBundle.network, serviceStatus);
  const pausedIncident = pausedControl?.blocksPurchases ? pausedControl : null;
  if (pausedIncident && !awaitingPayment && !busy && !paymentClosed && !knownReference.current && !recoveryLocked.current) {
    const restoration = restorationLine(pausedIncident.expectedRestoration, serviceStatus.serverDate);
    return (
      <div ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Purchases paused"
        style={{ top: viewport.top, height: viewport.height || undefined }}
        className="mh-sheet-backdrop fixed inset-x-0 top-0 h-dvh z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm">
        <div data-sheet-mood="serious" className="mh-sheet relative w-full max-w-[calc(100vw-1rem)] mx-auto sm:max-w-md bg-[#0f151b] border border-slate-700/70 border-b-0 sm:border-b rounded-t-[1.5rem] sm:rounded-[1.5rem] shadow-2xl overflow-hidden text-slate-100 max-h-[calc(100%-0.75rem)] sm:max-h-[92dvh] flex flex-col">
          <div className="relative flex items-center justify-between gap-3 px-4 sm:px-5 pt-3 pb-2 shrink-0">
            <span aria-hidden="true" className="sm:hidden absolute left-1/2 top-1.5 -translate-x-1/2 h-1 w-10 rounded-full bg-slate-700" />
            <h3 className="pt-1 font-semibold text-base text-white">{pausedIncident.title}</h3>
            <button type="button" onClick={closeCheckout} className="w-11 h-11 flex items-center justify-center rounded-full bg-slate-800/70 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0" aria-label="Close checkout">
              <X className="w-5 h-5" />
            </button>
          </div>
          <div className="overflow-y-auto px-4 sm:px-5 pb-[max(1rem,env(safe-area-inset-bottom))] space-y-3">
            <div className="p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center gap-3">
              <NetworkBrandBadge network={checkoutBundle.network} size="lg" />
              <div className="min-w-0">
                <p className="font-bold text-white leading-tight">{productLabel}</p>
                <p className="text-xs text-amber-200 mt-0.5">Not available for purchase right now</p>
              </div>
            </div>
            <div role="status" className="rounded-2xl border border-amber-400/30 bg-amber-400/[0.07] p-3.5 space-y-2 text-sm leading-relaxed text-slate-200">
              {pausedIncident.message && <p>{pausedIncident.message}</p>}
              {restoration && <p className="font-semibold text-amber-100">{restoration.label}</p>}
              <p>No payment was started. {pausedIncident.existingOrders}</p>
            </div>
            <div className="grid grid-cols-2 gap-2.5 pt-1">
              <button type="button" className="mh-button-secondary" onClick={() => { closeCheckout(); openDataPage('data', 'all'); }}>Other bundles</button>
              <button type="button" className="mh-button" onClick={closeCheckout}>Done</button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const handlePhoneChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    const clean = formatGhanaPhone(val.replace(/[^\d\s+]/g, ''));
    if(recoveryLocked.current||knownReference.current)return;
    const identity=(value:string)=>value.replace(/\D/g,'').replace(/^233/,'0');
    if(identity(clean)===identity(phone)){setPhone(clean);return;}
    ++attemptGeneration.current;
    setPhone(clean);
    setConfirmedNetworkFor('');
    setRecipientOrigin(null);
    directRequest.current=crypto.randomUUID();
    if (activeMtnConflict) setActiveMtnConflict(null);
    if (preflightIssue) setPreflightIssue(null);
    if (phoneError) setPhoneError('');
    if (serverError) setServerError('');
  };

  const handleTrackCurrentOrder = async (orderRef: string) => {
    closeCheckout();
    try {
      const res = await lookupOrderOnServer(orderRef);
      if (res.success && res.order) {
        openOrderStatus(orderRecordFromLookup(res.order));
        return;
      }
    } catch {
      // fallback
    }

    openOrderStatus({
      id: orderRef,
      publicReference: orderRef,
      serverReference: orderRef,
      bundle: {
        id: 'mtn-active',
        network: 'mtn',
        dataAmount: 'MTN Data',
        dataBytesValue: 1024,
        validity: 'Direct Credit',
        validityCategory: 'Monthly',
        priceGhc: 0,
      },
      recipientPhone: phone.trim(),
      network: 'mtn',
      paymentMethod: 'paystack',
      amountGhc: 0,
      status: 'processing',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    });
  };

  const orderToCreate = () => ({
    ...checkoutBundle,
    priceGhc: totalAmount,
    faceValueGhc: faceValue,
    serviceFeeGhc: serviceFee,
    serviceType: isInstantBundle
      ? ('instant_bundle' as const)
      : isAirtime
      ? ('airtime' as const)
      : ('data' as const),
  });

  const submitPayment = () => {
    const rawDigits = phone.replace(/\D/g, '');

    if (rawDigits.length < 10) {
      setPhoneError('Please enter a valid 10-digit Ghana phone number (e.g. 024 123 4567)');
      if (phoneInputRef.current) {
        smoothScrollToElement(phoneInputRef.current, { block: 'center' });
        phoneInputRef.current.focus();
      }
      return;
    }

    setActiveMtnConflict(null);
    setServerError('');
    setPaymentClosed(false);
    setRecovery({ checking: false, message: '' });

    if(isRegularData&&!commercial){setServerError('Refresh the current price before paying.');return;}
    if(flexiPending){setServerError('We are still confirming the price. Please wait a moment.');return;}
    const generation=++attemptGeneration.current,key=directScope,requestId=directRequest.current;
    const active=()=>generation===attemptGeneration.current;
    const checkpoint=(reference?:string)=>{if(!isRegularData)return;try{if(!active()&&readDirectAttempt(sessionStorage,key)?.requestId!==requestId)return;}catch{return;}saveDirectAttempt(sessionStorage,key,{requestId,productId:checkoutBundle.id,...(reference?{reference}:{})});};
    if(isRegularData){checkpoint(knownReference.current||undefined);recoveryLocked.current=true;setRecoveryOnly(true);}
    return initializeServerPayment({
      isActive:active,
      ...(mashup?{mashupTotalMinor:Math.round(totalAmount*100),mashupConfirmed:!needsNetworkCheck}:{}),
      supplierFundingRequestId: isRegularData ? undefined : requestId,
      commercial:isRegularData?{requestId:directRequest.current,expectedTotalMinor:commercial.totalMinor,expectedRegularMinor:commercial.regularMinor,expectedStandardMinor:commercial.standardMinor,pricingRevision:commercial.pricingRevision,promotionRevision:commercial.promotionRevision}:undefined,
      productId: checkoutBundle.id,
      recipientPhone: phone.trim(),
      customerEmail: receiptEmail || user?.email || undefined,
      customerName: user?.name || undefined,
      serviceType: isInstantBundle ? 'instant_bundle' : isAirtime ? 'airtime' : 'data',
      network: checkoutBundle.network,
      amount: requestedAmount,
      onOrderCreated: (orderRef) => {
        // Kept on this device so a customer who leaves for the MoMo prompt can check it later.
        checkpoint(orderRef);
        if(!active())return;
        commitRememberedReceipt();
        knownReference.current=orderRef;setAttemptRef(orderRef);
        savePendingCheckout({ orderRef, label: mashup ? `MTN ${checkoutBundle.dataAmount}` : `${currentNetwork.name} ${productLabel}`, network: checkoutBundle.network, startedAt: new Date().toISOString() });
      },
      onPaymentReceived: (orderRef, reference) => {
        if(!active())return;
        // Popup success is not payment confirmation. Retain recovery until a server lookup confirms it.
        if(!isRegularData)clearPendingCheckout(orderRef);
        const newOrder = createOrder(orderToCreate(), phone.trim(), 'paystack', reference, orderRef);
        closeCheckout();
        openOrderStatus(newOrder);
      },
      onCancel: (orderRef) => {
        if(!active())return;
        // A known reference can resume the same request; its recipient stays fixed.
        if(orderRef){recoveryLocked.current=false;setRecoveryOnly(false);}
        // No toast: the sheet itself explains what happened and how to check.
        setPaymentClosed(true);
        if (orderRef) {
          cancelPaymentOnServer(orderRef).catch((err) => {
            console.warn('Failed to cancel order on server:', err);
          });
        }
      },
      onError: (err) => {
        if(!active())return;
        const details=readCheckoutFailure(err.checkout);
        // 3.6.3: the server refused this service; fetch the current status so the page explains a new pause at once.
        if(['SERVICE_TEMPORARILY_UNAVAILABLE','PACKAGE_UNAVAILABLE'].includes(details?.code??(err as any)?.code))void refreshServiceStatus(true);
        if(details?.code==='ACTIVE_MTN_ORDER'&&details.paymentState==='not_started'&&!knownReference.current){recoveryLocked.current=false;setRecoveryOnly(false);clearDirectAttempt(sessionStorage,key,requestId);setActiveMtnConflict({orderRef:err.existingOrderReference,status:err.existingOrderStatus});return;}
        if(err.existingOrderReference){knownReference.current=err.existingOrderReference;setAttemptRef(err.existingOrderReference);checkpoint(err.existingOrderReference);}
        if(!isRegularData){
          if(err.code==='ACTIVE_MTN_ORDER'||err.code==='ACTIVE_MTN_ORDER_EXISTS'){setActiveMtnConflict({orderRef:err.existingOrderReference,status:err.existingOrderStatus});return;}
          if (err.existingOrderReference || details?.paymentState === 'unconfirmed') { recoveryLocked.current=true;setRecoveryOnly(true); }
          setServerError(err.message||'We could not confirm this payment. Check the existing order before trying again.');return;
        }
        if(details?.paymentState==='not_started'&&details.retryAllowed&&!knownReference.current){
          recoveryLocked.current=false;setRecoveryOnly(false);clearDirectAttempt(sessionStorage,key,requestId);
          const view=checkoutFailurePresentation(details.code);
          setPreflightIssue({code:details.code,title:view.title,message:view.message,supportingNote:'No payment was taken, and no data order was placed for this rejected attempt.',networkName:currentNetwork.name});
          return;
        }
        if(err.code==='ACTIVE_MTN_ORDER_EXISTS'||err.code==='ACTIVE_MTN_ORDER')setActiveMtnConflict({orderRef:err.existingOrderReference,status:err.existingOrderStatus});
        // No answer (including a timeout) is not proof that the server stopped.
        // Preserve the original request identity and never offer a fresh payment.
        recoveryLocked.current=true;setRecoveryOnly(true);
        setServerError('Payment is not confirmed. An order may already exist. Check its status or contact support before paying again.');
      },
    });
  };

  // Customer-initiated check after the payment window closed. Server status decides; nothing is retried.
  const checkPaymentStatus = async () => {
    if (!attemptRef || recovery.checking) return;
    const generation=attemptGeneration.current,reference=attemptRef,key=directScope,requestId=directRequest.current;
    const active=()=>generation===attemptGeneration.current;
    setRecovery({ checking: true, message: '' });
    try {
      const res = await lookupOrderOnServer(reference);
      if(!active())return;
      const view = dataOrderPresentation(res.order?.status, res.order?.manual_review, res.order?.customer_resolution);
      if (res.success && res.order && view.paymentConfirmed) {
        clearDirectAttempt(sessionStorage,key,requestId);
        recoveryLocked.current=false;setRecoveryOnly(false);
        clearPendingCheckout(attemptRef);
        closeCheckout();
        openOrderStatus({ ...orderRecordFromLookup(res.order), recipientPhone: phone.trim(), buyerRecipientVisible: true, journey: 'direct_checkout' });
        return;
      }
      setRecovery({ checking: false, message: 'No payment has been confirmed for this order yet. If you approved the prompt, it can take a minute to arrive. Check again before paying a second time.' });
    } catch {
      if(!active())return;
      setRecovery({ checking: false, message: 'We couldn’t reach Mystery Hub to check. Your reference is saved on this device; check again when you are back online.' });
    }
  };

  // Saved alongside the payment, never instead of it: only after the server created the order (a rejected or
  // unanswered attempt remembers nothing), and the order itself always uses the typed address.
  const rememberChoice=()=>(isRegularData||mashup)&&rememberReceipt&&sessionToken&&canRememberReceiptEmail(user,receiptEmail)?{token:sessionToken,email:receiptEmail.trim().toLowerCase()}:null;
  const commitRememberedReceipt=()=>{
    const chosen=rememberOnOrder.current;rememberOnOrder.current=null;
    if(!chosen||currentToken.current!==chosen.token)return;
    setRememberReceipt(false);
    saveReceiptEmailOnServer(chosen.token,chosen.email)
      .then(result=>{if(currentToken.current===chosen.token)updateUserProfile(result.user);})
      .catch(()=>{if(currentToken.current===chosen.token)showToast('We couldn’t remember this email for next time. Your payment isn’t affected.','info');});
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (paymentsPaused || submissionPending.current || isInitializing || walletBusy || recoveryLocked.current || preflightIssue) return;
    if (!isCompleteGhanaPhone(phone)) {
      setPhoneError(ghanaPhoneDigits(phone).length ? 'Enter all 10 digits of the Ghana number, like 024 123 4567.' : 'Enter the recipient’s Ghana phone number before paying.');
      phoneInputRef.current?.focus(); return;
    }
    if (needsNetworkCheck) {
      networkCheckRef.current?.focus({preventScroll:true});
      networkCheckRef.current?.scrollIntoView({block:'center'});
      return;
    }
    if((mashup||isRegularData)&&!RECEIPT_EMAIL_PATTERN.test(receiptEmail.trim())){setServerError('Enter a valid receipt email before paying.');return;}
    rememberOnOrder.current=rememberChoice();
    if(mashup||paymentMethod!=='wallet'){submissionPending.current=true;try{await submitPayment();}finally{submissionPending.current=false;}return;}
    if(walletBusy||!sessionToken)return;
    if(isRegularData&&!commercial){setServerError('Refresh the current price before paying.');return;}
    if(flexiPending){setServerError('We are still confirming the price. Please wait a moment.');return;}
    const generation=++attemptGeneration.current;
    submissionPending.current=true;setWalletBusy(true);setServerError('');
    try {
      const body={productId:checkoutBundle.id,recipientPhone:phone.trim(),customerEmail:receiptEmail||user?.email,customerName:user?.name,serviceType:isAirtime?'airtime':'data',network:checkoutBundle.network,amount:requestedAmount,referralCode:getStoredReferralCode(),visitorKey:getOrGenerateVisitorKey()};
      const fingerprint=JSON.stringify(body);if(walletRequest.current?.fingerprint!==fingerprint)walletRequest.current={fingerprint,id:crypto.randomUUID()};
      const result=await walletCheckout(sessionToken,'payments/initialize',{...body,requestId:walletRequest.current!.id,...(isRegularData&&commercial?{expectedTotalMinor:commercial.totalMinor,expectedRegularMinor:commercial.regularMinor,expectedStandardMinor:commercial.standardMinor,pricingRevision:commercial.pricingRevision,promotionRevision:commercial.promotionRevision}:{})});
      if(generation!==attemptGeneration.current)return;
      commitRememberedReceipt();
      const newOrder=createOrder({...checkoutBundle,priceGhc:result.amountPesewas/100},phone.trim(),'wallet',result.reference,result.orderRef);
      closeCheckout();openOrderStatus(newOrder);
    }catch(error){
      if(generation!==attemptGeneration.current)return;
      const details=readCheckoutFailure((error as any).checkout);
      if(['SERVICE_TEMPORARILY_UNAVAILABLE','PACKAGE_UNAVAILABLE'].includes(details?.code??(error as any)?.code))void refreshServiceStatus(true);
      if(isRegularData&&details?.paymentState==='not_started'&&!knownReference.current&&!recoveryLocked.current){
        const view=checkoutFailurePresentation(details.code);
        setPreflightIssue({code:details.code,title:view.title,message:view.message,supportingNote:'Check My Orders and your Wallet balance before you try again. An earlier request for this purchase may still appear there.'});return;
      }
      setServerError(isConnectivityError(error as Error)?'We couldn’t reach Mystery Hub to confirm this Wallet payment. Check Track Order before trying again; repeating with the same details reuses this request.':(error as Error).message);}finally{if(generation===attemptGeneration.current){submissionPending.current=false;setWalletBusy(false);}}
  };

  const handleViewInstantBundles = () => {
    const failedNet = checkoutBundle?.network || detectedNet || 'mtn';

    // 1. Cleanly close checkout and clear any pending preflight or error state
    setPreflightIssue(null);
    setServerError('');
    setActiveMtnConflict(null);
    closeCheckout();

    // Preserve the network whose separately available products were observed.
    const targetNetwork: NetworkId | 'all' = failedNet;

    // 3. Switch to instant mode & navigate to DataPage
    openDataPage('instant', targetNetwork);

    // 4. Scroll smoothly to Instant Bundles catalogue
    setTimeout(() => {
      const instantSection = document.getElementById('instant-bundles-section');
      if (instantSection) {
        smoothScrollToElement(instantSection, { block: 'start' });
      } else {
        window.scrollTo({ top: 350, behavior: 'smooth' });
      }
    }, 120);
  };

  const detectedName = detectedNet ? GHANA_NETWORKS[detectedNet as keyof typeof GHANA_NETWORKS]?.name || detectedNet.toUpperCase() : '';

  return (
    <div
      ref={dialogRef}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label="Review your purchase"
      style={{ top: viewport.top, height: viewport.height || undefined }}
      className="mh-sheet-backdrop fixed inset-x-0 top-0 h-dvh z-50 flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm"
    >
      <div data-mashup={mashup||undefined} data-sheet-mood={preflightIssue || serverError || paymentClosed || recoveryOnly || activeMtnConflict || quoteError || flexiError || mashup ? 'serious' : undefined} className="mh-sheet relative w-full max-w-[calc(100vw-1rem)] mx-auto sm:max-w-md bg-[#0f151b] border border-slate-700/70 border-b-0 sm:border-b rounded-t-[1.5rem] sm:rounded-[1.5rem] shadow-2xl overflow-hidden text-slate-100 max-h-[calc(100%-0.75rem)] sm:max-h-[92dvh] flex flex-col">
        {/* Header */}
        <div className="relative flex items-center justify-between gap-3 px-4 sm:px-5 pt-3 pb-2 shrink-0">
          <span aria-hidden="true" className="sm:hidden absolute left-1/2 top-1.5 -translate-x-1/2 h-1 w-10 rounded-full bg-slate-700" />
          <div className="min-w-0 pt-1">
            <h3 className="font-semibold text-base text-white truncate">
              {awaitingPayment ? 'Complete your payment' : paymentClosed ? 'Payment not completed' : 'Review your purchase'}
            </h3>
          </div>
          <button
            type="button"
            onClick={closeCheckout}
            disabled={walletBusy}
            className="w-11 h-11 flex items-center justify-center rounded-full bg-slate-800/70 hover:bg-slate-700 text-slate-300 hover:text-white transition-colors cursor-pointer shrink-0 disabled:opacity-40"
            aria-label="Close checkout"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable Body */}
        <form id="checkout-form" onSubmit={handleSubmit} noValidate className="overflow-y-auto px-4 sm:px-5 pb-4 space-y-4 flex-1 overscroll-contain">
          {walletBusy&&<p role="status" className="text-sm text-[#00c365]">Placing your order…</p>}
          {/* 1. Bundle / Airtime Summary Card */}
          <div className={`p-3.5 rounded-2xl bg-slate-900/90 border border-slate-800 flex items-center justify-between gap-3 ${mashup?"flex-wrap [overflow-wrap:anywhere]":""}`}>
            <div className={mashup ? "flex flex-[1_1_10rem] items-center gap-3 min-w-0" : "flex items-center gap-3 min-w-0"}>
              <NetworkBrandBadge network={checkoutBundle.network} size="lg" />
              <div className="min-w-0">
                <h4 className="font-bold text-white text-base leading-tight">
                  {isRegularData ? <>{checkoutBundle.dataAmount} Data Bundle</> : productLabel}
                  {isInstantBundle && <Zap aria-hidden="true" className="inline w-3.5 h-3.5 ml-1 text-amber-400 fill-amber-400 align-[-2px]" />}
                </h4>
                <p className={mashup?'text-sm text-slate-200 mt-1':'text-xs text-slate-400 mt-0.5 truncate'}>
                  {mashup?checkoutBundle.dataAmount.replace('Mashup · ','').replaceAll(' ', '\u00a0').replaceAll('\u00a0·\u00a0',' · '):currentNetwork.name}
                  {validity ? ` · ${validity}` : isInstantBundle && instantInfo?.restrictionNote ? ` · ${instantInfo.restrictionNote}` : isAirtime ? ' · Airtime credit' : ''}
                </p>
              </div>
            </div>
            <div className={mashup ? "ml-auto text-right" : "text-right shrink-0"}>
              {isRegularData ? (quoteView ? <div aria-label={`Total ${formatGhs(quoteView.totalMinor)}${quoteView.savingMinor>0?`, was ${formatGhs(quoteView.standardMinor)}`:''}`}>
                {quoteView.savingMinor>0&&<del className="block text-xs text-slate-400 tabular-nums">{formatGhs(quoteView.standardMinor)}</del>}
                <div className="text-lg font-bold text-white tabular-nums">{formatGhs(quoteView.totalMinor)}</div>
              </div> : <div className="text-sm font-semibold text-slate-400">{quoteError ? 'Not confirmed' : 'Checking…'}</div>)
              : <div className="text-lg font-bold text-white tabular-nums">GH₵{faceValue.toFixed(2)}</div>}
              {!awaitingPayment && !busy && !paymentClosed && (
                <button type="button" onClick={closeCheckout} className="mh-compact-control text-xs text-[#44df95] hover:text-white min-h-8 px-1 cursor-pointer">Change</button>
              )}
            </div>
          </div>

          {/* Payment window open: tell the customer exactly what to do and what not to do. */}
          {awaitingPayment && (
            <div role="status" className="rounded-2xl border border-[#00c365]/30 bg-[#00c365]/[0.07] p-4 space-y-3">
              <div className="flex items-start gap-3">
                <span className="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00c365]/15 text-[#44df95]">
                  <Smartphone className="w-5 h-5" />
                  <span aria-hidden="true" className="absolute inset-0 rounded-full border-2 border-[#00c365]/40 motion-safe:animate-ping" />
                </span>
                <div className="min-w-0 space-y-1">
                  <p className="font-semibold text-white">Finish in the Paystack window</p>
                  <p className="text-sm text-slate-300 leading-relaxed">For Mobile Money, approve the prompt on your phone with your PIN. Keep this page open until payment is confirmed.</p>
                </div>
              </div>
              <ul className="text-xs text-slate-400 space-y-1.5 pl-1">
                <li className="flex gap-2"><ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />Never share your MoMo PIN with anyone, including support.</li>
                {attemptRef && <li className="flex gap-2"><Info className="w-3.5 h-3.5 text-slate-500 shrink-0 mt-0.5" /><span>Order reference <span className="font-mono text-slate-200 break-all">{attemptRef}</span></span></li>}
              </ul>
            </div>
          )}

          {/* Payment window closed: the customer may still have approved MoMo, so offer a server check. */}
          {paymentClosed && !busy && (
            <div className="rounded-2xl border border-amber-500/30 bg-amber-500/[0.07] p-4 space-y-3" aria-live="polite">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1 min-w-0">
                  <p className="font-semibold text-white">The payment window was closed</p>
                  <p className="text-sm text-slate-300 leading-relaxed">If you already approved the prompt on your phone, check the status before paying again. Otherwise you can try again.</p>
                  {attemptRef && <p className="text-xs text-slate-400">Reference <span className="font-mono text-slate-200 break-all">{attemptRef}</span></p>}
                </div>
              </div>
              {recovery.message && <p role="status" className="text-xs text-amber-100/90 leading-relaxed border-t border-amber-500/20 pt-2.5">{recovery.message}</p>}
              <div className="grid grid-cols-1 min-[400px]:grid-cols-2 gap-2">
                {attemptRef && (
                  <button type="button" onClick={checkPaymentStatus} disabled={recovery.checking} aria-busy={recovery.checking} className="mh-button-secondary w-full text-sm">
                    <RefreshCw className={`w-4 h-4 ${recovery.checking ? 'animate-spin' : ''}`} />
                    {recovery.checking ? 'Checking…' : 'Check payment status'}
                  </button>
                )}
                <button type="button" onClick={() => setPaymentClosed(false)} className="mh-button-secondary w-full text-sm">Edit details</button>
              </div>
            </div>
          )}

          {/* Instant Bundle Safety & Restriction Notice */}
          {!awaitingPayment && isInstantBundle && instantInfo && instantInfo.restrictionNote && (
            <div
              className={`p-3 rounded-xl border text-xs flex items-start gap-2.5 ${
                instantInfo.isMidnight
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-200'
                  : instantInfo.isVideo
                  ? 'bg-indigo-500/15 border-indigo-500/40 text-indigo-200'
                  : instantInfo.isIdd
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
                  : 'bg-slate-800/80 border-slate-700 text-slate-300'
              }`}
            >
              {instantInfo.isMidnight ? (
                <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
              ) : instantInfo.isIdd ? (
                <PhoneIcon className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              ) : (
                <Info className="w-4 h-4 text-indigo-400 shrink-0 mt-0.5" />
              )}
              <div className="space-y-0.5 text-left">
                <div className="font-bold flex items-center gap-1">
                  {instantInfo.badgeEmoji && <span>{instantInfo.badgeEmoji}</span>}
                  <span>{instantInfo.categoryLabel} Notice</span>
                </div>
                <p className="text-[11px] leading-relaxed opacity-90">
                  {instantInfo.isMidnight
                    ? 'Midnight-only data. This bundle is valid exclusively during network midnight hours and is not intended for regular daytime browsing.'
                    : instantInfo.isVideo
                    ? 'Video bundle. Intended for supported video and media streaming usage.'
                    : instantInfo.isIdd
                    ? 'International calls package. Direct voice call minutes to supported overseas destinations.'
                    : instantInfo.restrictionNote}
                </p>
              </div>
            </div>
          )}

          {/* Active MTN Duplicate Order Conflict Banner */}
          {activeMtnConflict && (
            <div
              ref={conflictRef}
              role="alert"
              className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/35 text-left space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <h4 className="font-semibold text-sm text-amber-100">
                    An MTN bundle is already being processed for this number.
                  </h4>
                  <p className="text-xs text-amber-200/90 mt-1 leading-relaxed">
                    Please wait for your current order to be completed before buying another MTN bundle for this number. Check the existing order before paying again.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {activeMtnConflict.orderRef && (
                  <button
                    type="button"
                    onClick={() => handleTrackCurrentOrder(activeMtnConflict.orderRef!)}
                    className="min-h-11 px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-sm font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <span>Track current order</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveMtnConflict(null)}
                  className="min-h-11 px-3 rounded-xl text-slate-300 hover:text-white text-sm transition-colors cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Calm Preflight Issue Callout (Informational, No Payment Taken) */}
          {preflightIssue && (
            <div
              ref={preflightRef}
              tabIndex={-1}
              role="alert"
              className="p-4 rounded-2xl bg-slate-900/95 border border-slate-700/80 text-left space-y-3"
            >
              <div className="flex items-start gap-2.5">
                <Info className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-2 min-w-0 flex-1">
                  <h4 className="font-semibold text-sm text-white">
                    {preflightIssue.title}
                  </h4>
                  <div className="text-xs text-slate-300 leading-relaxed whitespace-pre-line">
                    {preflightIssue.message}
                  </div>

                  {instantAlternative && <p className="text-sm text-slate-300">Instant Bundles may use a different fulfillment process. Availability does not guarantee this recipient will qualify; their own checkout checks still apply.</p>}
                  {preflightIssue.supportingNote && (
                    <p className="text-[11px] text-slate-400 pt-1 leading-relaxed">
                      {preflightIssue.supportingNote}
                    </p>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {preflightIssue.code === 'BENEFICIARY_NOT_ELIGIBLE' && <button
                  type="button"
                  onClick={() => {
                    if (phoneInputRef.current) {
                      smoothScrollToElement(phoneInputRef.current, { block: 'center' });
                      phoneInputRef.current.focus();
                      phoneInputRef.current.select();
                    }
                  }}
                  className="min-h-11 px-3.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-sm font-semibold transition-colors cursor-pointer"
                >
                  Try Another Number
                </button>}

                {instantAlternative && (
                  <button
                    type="button"
                    onClick={handleViewInstantBundles}
                    className="min-h-11 px-3.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-black text-sm font-semibold transition-colors flex items-center gap-1.5 cursor-pointer"
                  >
                    <Zap className="w-4 h-4 fill-black text-black" />
                    <span>Explore Instant Bundles</span>
                  </button>
                )}

                {isRegularData&&!paymentsPaused&&['SUPPLIER_WALLET_LOW','PACKAGE_UNAVAILABLE'].includes(preflightIssue.code)&&
                  hasConfirmedAlternativeBundle(checkoutBundle.id)&&<button type="button" className="mh-button-secondary"
                    onClick={()=>{closeCheckout();openDataPage('data','all');}}>Explore other bundles</button>}
                {preflightIssue.code==='CHECKOUT_REVIEW_REQUIRED'&&<button type="button" onClick={()=>{setPreflightIssue(null);setQuoteRefresh(x=>x+1);}} className="mh-button-secondary">Refresh price</button>}
                {preflightIssue.code !== 'BENEFICIARY_NOT_ELIGIBLE' && (
                  <button
                    type="button"
                    onClick={() => setPreflightIssue(null)}
                    className="min-h-11 px-3.5 rounded-xl border border-amber-500/30 text-amber-200 text-sm font-semibold transition-colors cursor-pointer"
                  >
                    Review and retry
                  </button>
                )}
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2">
                {isRegularData?<CheckoutAssistance compact actionLabel="Contact Mystery Hub"
                  productId={checkoutBundle.id} network={currentNetwork.name} bundle={checkoutBundle.dataAmount} recipient={phone.trim()}
                  displayedMinor={commercial?.regularMinor??Math.round(checkoutBundle.priceGhc*100)} displayedPromotion={commercial?.campaign?.label}
                  attemptKey={directRequest.current} orderReference={attemptRef??knownReference.current}
                  token={sessionToken} accountId={user?.id}
                  reason={preflightIssue.code==='BENEFICIARY_NOT_ELIGIBLE'?'verification_required':
                    preflightIssue.code==='BENEFICIARY_CHECK_UNAVAILABLE'?'verification_unavailable':'checkout_failed'} />
                  :<a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} className="min-h-11 content-center text-emerald-300 underline">Contact Mystery Hub</a>}
                {preflightIssue.code!=='BENEFICIARY_NOT_ELIGIBLE'&&<button
                  type="button"
                  onClick={() => setPreflightIssue(null)}
                  className="min-h-11 px-2 text-slate-400 hover:text-white text-xs transition-colors cursor-pointer"
                >
                  Dismiss
                </button>}
              </div>
            </div>
          )}

          {/* Server Error Callout */}
          {serverError && (
            <div
              ref={serverErrorRef}
              tabIndex={-1}
              role="alert"
              className="p-3.5 rounded-2xl bg-rose-500/10 border border-rose-500/30 text-rose-100 text-sm flex items-start gap-2.5"
            >
              <AlertCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0 space-y-1">
                <p className="leading-relaxed">{serverError}</p>
                {attemptRef&&<button type="button" onClick={checkPaymentStatus} disabled={recovery.checking} className="mh-button-secondary w-full text-sm">Check existing order</button>}
                {recovery.message&&<p role="status">{recovery.message}</p>}
                <a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} className="text-emerald-300 underline">Contact support</a>
                {commercial&&(/price|pricing|quote|welcome offer|promotion/i.test(serverError)||preflightIssue?.code==='CHECKOUT_REVIEW_REQUIRED')&&<button type="button" disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef} onClick={()=>setQuoteRefresh(x=>x+1)} className="rounded-lg border border-slate-600 px-3 min-h-11 text-emerald-400">Refresh price</button>}
              </div>
              <button
                type="button"
                onClick={() => setServerError('')}
                aria-label="Dismiss payment error"
                className="min-w-11 min-h-11 -mt-2 -mr-2 flex items-center justify-center text-rose-200/70 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {!awaitingPayment && <>
          {/* 2. Recipient Phone Input */}
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 min-h-6">
              <label htmlFor="checkout-phone" className="block text-sm font-semibold text-slate-100">
                {mashup?'Send Mashup to':isAirtime ? 'Send airtime to' : 'Send data to'}
                {recipientOrigin && phoneComplete && <span className="ml-1.5 text-xs font-normal text-slate-400">· {recipientOrigin === 'account' ? 'your account number' : 'the number you chose'}</span>}
              </label>
              {/* A prefilled number is shown as chosen, with one obvious way to change it. It stays an ordinary field. */}
              {recipientOrigin && phoneComplete && !(walletBusy||isInitializing||recoveryOnly||!!attemptRef) && (
                <button type="button" onClick={() => { const input = phoneInputRef.current; if (input) { input.focus(); input.select(); } }}
                  className="shrink-0 min-h-9 px-2 -mr-2 rounded-lg text-xs font-semibold text-[#44df95] hover:text-white cursor-pointer">Change number</button>
              )}
            </div>
            <div className="relative">
              <PhoneIcon aria-hidden="true" className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                ref={phoneInputRef}
                id="checkout-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                enterKeyHint="go"
                disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef}
                aria-invalid={Boolean(phoneError)}
                aria-describedby="checkout-phone-help"
                value={phone}
                onChange={handlePhoneChange}
                placeholder="024 123 4567"
                required
                className={`w-full bg-[#0a0e12] border rounded-2xl pl-10 pr-24 min-h-14 text-white text-lg font-semibold tracking-wide tabular-nums placeholder:font-normal placeholder:text-slate-600 focus:outline-none focus:ring-2 transition-colors ${phoneError ? 'border-rose-500/70 focus:ring-rose-500/40' : networkMismatch ? 'border-amber-500/60 focus:ring-amber-500/30' : 'border-slate-700 focus:border-[#00c365] focus:ring-[#00c365]/30'}`}
              />
              {phoneComplete && detectedNet && (
                <span className={`absolute right-3 top-1/2 -translate-y-1/2 inline-flex items-center gap-1 text-xs font-semibold ${networkMismatch ? 'text-amber-300' : 'text-emerald-400'}`}>
                  {networkMismatch ? <AlertTriangle className="w-3.5 h-3.5" /> : <Check className="w-3.5 h-3.5" />}
                  {detectedNet === 'airteltigo' ? 'AT' : detectedName.replace(' Ghana', '')}
                </span>
              )}
            </div>

            {phoneError ? (
              <p id="checkout-phone-help" role="alert" className="text-xs text-rose-300 flex items-center gap-1.5">
                <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                <span>{phoneError}</span>
              </p>
            ) : networkMismatch && !isAirtime ? (
              <div className="text-sm leading-relaxed text-amber-200">
                <p id="checkout-phone-help">This number looks like <strong>{detectedName.replace(' Ghana', '')}</strong>. You selected <strong>{currentNetwork.name.replace(' Ghana', '')}</strong>.</p>
                <label className="flex min-h-11 cursor-pointer items-center gap-2 font-semibold">
                  <input ref={networkCheckRef} type="checkbox" className="size-5 shrink-0 accent-[#00c365]"
                    aria-describedby="checkout-phone-help" checked={!needsNetworkCheck}
                    disabled={busy || recoveryOnly || !!attemptRef}
                    onChange={event => setConfirmedNetworkFor(event.target.checked ? networkCheckKey : '')} />
                  This number uses {currentNetwork.name.replace(' Ghana', '')}
                </label>
              </div>
            ) : networkMismatch ? (
              <p id="checkout-phone-help" className="text-xs text-amber-200/90 leading-relaxed">
                This number usually belongs to <strong>{detectedName}</strong>, but this is a <strong>{currentNetwork.name}</strong> {isAirtime ? 'top-up' : 'bundle'}. Continue only if the number was moved to {currentNetwork.name}.
              </p>
            ) : recipientOrigin === 'account' && phoneComplete ? (
              <p id="checkout-phone-help" className="text-xs text-slate-400">
                This is the number on your account. To send to someone else, change it before paying.
              </p>
            ) : (
              <p id="checkout-phone-help" className="text-xs text-slate-400">
                {mashup?'Check the MTN number before paying.':'Check this number before paying. Data sent to a wrong number may not be recoverable.'}
              </p>
            )}
          </div>

          {!dataOnly&&!mashup&&!isInstantBundle&&<fieldset disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef}><WalletPaymentChoice amountMinor={Math.round(totalAmount*100)} value={paymentMethod} onChange={setPaymentMethod}/></fieldset>}

          {(isRegularData||mashup)&&<div className="text-xs text-slate-400">
            {editingReceipt ? <div>
              <label className="block text-sm font-semibold text-slate-100">Receipt email<span className="block text-xs font-normal text-slate-400 mt-0.5">Paystack sends your payment receipt here.</span><input type="email" inputMode="email" autoComplete="email" value={receiptEmail} onChange={e=>{if(recoveryLocked.current||knownReference.current)return;setReceiptEmail(e.target.value);if(!canRememberReceiptEmail(user,e.target.value))setRememberReceipt(false);directRequest.current=crypto.randomUUID();}} maxLength={128} placeholder="you@example.com" className="w-full mt-2 min-h-12 px-3.5 rounded-xl bg-[#0a0e12] border border-slate-700 text-base font-normal text-white placeholder:text-slate-600 focus:outline-none focus:border-[#00c365]" disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef} required/></label>
              {canRememberReceiptEmail(user,receiptEmail)&&<label className="mt-2 flex items-start gap-3 min-h-11 py-1 text-sm text-slate-200">
                <input type="checkbox" checked={rememberReceipt} onChange={e=>setRememberReceipt(e.target.checked)} disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef} className="mt-0.5 size-5 shrink-0 accent-[#00c365]"/>
                <span>Remember this email for future receipts<span className="block text-xs text-slate-400 mt-0.5">Saved to your account for receipts only. It doesn’t change how you sign in.</span></span>
              </label>}
            </div> : <div className="flex items-center justify-between gap-2 rounded-xl border border-slate-800 px-3"><span className="min-w-0 break-all">Receipt to <span className="text-slate-200">{receiptEmail}</span></span><button type="button" disabled={walletBusy||isInitializing||recoveryOnly||!!attemptRef} onClick={()=>setEditingReceipt(true)} className="shrink-0 min-h-11 px-1 text-emerald-400 font-semibold">Change</button></div>}
            {commercial?.offer?.state==='phone_required'&&<p className="mt-2">Add your phone in Account to check your Welcome Offer.</p>}
            {isRegularData&&!commercial&&<div role="status" className="mt-2 flex flex-wrap items-center gap-2">{quoteError?<span className="text-amber-300">{quoteError}</span>:<span className="inline-flex items-center gap-1.5"><RefreshCw className="w-3.5 h-3.5 animate-spin" />Loading current price…</span>}{quoteError&&<button type="button" onClick={()=>setQuoteRefresh(x=>x+1)} className="rounded-lg border border-slate-600 px-3 min-h-11 text-emerald-400">Retry</button>}</div>}
          </div>}

          {/* 3. Network Notice (if required) */}
          {!mashup && checkoutBundle.network === 'mtn' && !activeMtnConflict && (
            <p className="text-xs text-slate-400 flex items-start gap-2 leading-relaxed">
              <Info className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" />
              <span>MTN orders are queued and processed automatically. Please allow processing to complete before placing another order for this number.</span>
            </p>
          )}

          {/* 4. Price / Total Summary Breakdown */}
          <section aria-labelledby="checkout-confirm" className="rounded-2xl border border-slate-800 bg-[#0a0f14] p-4 space-y-2.5 text-sm">
            <h4 id="checkout-confirm" className="text-xs font-semibold uppercase tracking-wider text-slate-400">Confirm your order</h4>
            <dl className="space-y-2">
              <div className="flex justify-between gap-3"><dt className="text-slate-400">Recipient</dt><dd className="font-semibold text-white tabular-nums text-right min-w-0 break-all">{phoneComplete ? phone : <span className="font-normal text-slate-500">Not entered yet</span>}</dd></div>
              {mashup?<div className="text-sm text-slate-200"><dt className="sr-only">Package</dt><dd>MTN {checkoutBundle.dataAmount}</dd></div>:isInstantBundle || isAirtime ? <>
                <div className="flex justify-between gap-3"><dt className="text-slate-400">{isAirtime ? 'Airtime value' : confirmedFlexi && faceValue !== requestedAmount ? `Bundle price (GH₵${requestedAmount.toFixed(2)} value)` : 'Bundle Price'}</dt><dd className="text-white tabular-nums">GH₵{faceValue.toFixed(2)}</dd></div>
                <div className="flex justify-between gap-3"><dt className="text-slate-400">{isAirtime ? 'Service Fee (0%)' : 'Checkout fee'}</dt><dd className="text-slate-300 tabular-nums">{flexiPending ? <span className="text-slate-500">{flexiError ? 'Not confirmed' : 'Confirming…'}</span> : `GH₵${serviceFee.toFixed(2)}`}</dd></div>
              </> : <>
                {quoteView?.campaignLabel&&<><div className="flex justify-between gap-3"><dt className="text-slate-400">Regular price</dt><dd className="tabular-nums text-slate-400"><del aria-label={`Regular price ${formatGhs(quoteView.standardMinor)}, before the ${quoteView.campaignLabel}`}>{formatGhs(quoteView.standardMinor)}</del></dd></div><div className="flex justify-between gap-3"><dt className="text-amber-200">{quoteView.campaignLabel}</dt><dd className="tabular-nums text-white">{formatGhs(quoteView.sellingMinor)}</dd></div></>}
                {quoteView&&!quoteView.campaignLabel&&quoteView.discountMinor>0&&<div className="flex justify-between gap-3"><dt className="text-slate-400">Regular price</dt><dd className="tabular-nums text-slate-300">{formatGhs(quoteView.sellingMinor)}</dd></div>}
                {quoteView&&quoteView.discountMinor>0&&<div className="flex justify-between gap-3 text-emerald-400"><dt>First-order welcome benefit</dt><dd className="tabular-nums" aria-label={`minus ${formatGhs(quoteView.discountMinor)}`}>−{formatGhs(quoteView.discountMinor)}</dd></div>}
              </>}
              <div className="flex items-baseline justify-between gap-3 border-t border-slate-800 pt-2.5">
                <dt className="font-semibold text-white">Total</dt>
                <dd className="text-[#00c365] text-xl tabular-nums font-extrabold">{flexiPending ? <span className="text-base font-semibold text-slate-400">{flexiError ? 'Not confirmed' : 'Confirming price…'}</span> : quotePending ? <span className="text-base font-semibold text-slate-400">{quoteError ? 'Not confirmed' : 'Checking price…'}</span> : `GH₵${totalAmount.toFixed(2)}`}</dd>
              </div>
              {quoteView&&quoteView.savingMinor>0&&<div className="flex justify-end text-xs font-semibold text-emerald-300"><span>You save {formatGhs(quoteView.savingMinor)}</span></div>}
            </dl>
            {quoteView?.welcomeNote&&<p className="text-xs text-emerald-200">{quoteView.welcomeNote}</p>}
            {quoteView?.stateNote&&<p className="text-xs text-slate-400">{quoteView.stateNote}</p>}
            {priceChange&&quoteView&&<p role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-100">{priceChange}</p>}
            {flexiError && <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/[0.06] p-3 text-xs text-amber-100">
              <span className="min-w-0 flex-1">{flexiError}</span>
              <button type="button" onClick={() => setFlexiRetry(x => x + 1)} className="shrink-0 min-h-11 rounded-lg border border-amber-400/40 px-3 font-semibold text-amber-200">Try again</button>
            </div>}
            {isRegularData && <p className="text-xs text-slate-400">No hidden Mystery Hub checkout fee.</p>}
            <p className="text-xs text-slate-400 leading-relaxed">Delivered orders sent to the wrong number may not be reversible. Keep your reference to Track Order.</p>
          </section>
          </>}
          {isRegularData&&sessionToken&&user?.role==='customer'&&!attemptRef&&!recoveryOnly&&!knownReference.current&&
            (preflightIssue?.code==='BENEFICIARY_NOT_ELIGIBLE'||!preflightIssue&&paymentsPaused)&&isCompleteGhanaPhone(phone.trim())&&
            <PaidDelayedOrder key={'paid-waiting:'+JSON.stringify([sessionToken,checkoutBundle.id,phone])} token={sessionToken}
              productId={checkoutBundle.id} recipient={phone.trim()} track={reference=>{void lookupOrderOnServer(reference).then(result=>{
                if(currentToken.current!==sessionToken||!result.success)return;
                closeCheckout();openOrderStatus(orderRecordFromLookup(result.order));
              }).catch(()=>showToast('Open Orders and enter '+reference));}} />}
          {isRegularData&&sessionToken&&user?.role==='customer'&&
            (preflightIssue?.code==='BENEFICIARY_NOT_ELIGIBLE'||!preflightIssue&&paymentsPaused&&!attemptRef&&!recoveryOnly)&&
            isCompleteGhanaPhone(phone.trim())&&
            <RecipientWatchPanel key={JSON.stringify([sessionToken,checkoutBundle.id,phone])} token={sessionToken} productId={checkoutBundle.id} recipient={phone.trim()} />}
          {isRegularData && !preflightIssue && <CheckoutAssistance productId={checkoutBundle.id} network={currentNetwork.name}
            bundle={checkoutBundle.dataAmount} recipient={phone.trim()}
            displayedMinor={commercial?.regularMinor??Math.round(checkoutBundle.priceGhc*100)}
            displayedPromotion={commercial?.campaign?.label}
            attemptKey={directRequest.current} orderReference={attemptRef??knownReference.current}
            token={sessionToken} accountId={user?.id}
            reason={awaitingPayment||recoveryOnly||attemptRef||activeMtnConflict?'payment_status':paymentsPaused?'payment_unavailable':
              serverError?'checkout_failed':'requested'} />}
        </form>

        {/* 6. Proceed to Secure Payment CTA, pinned above the keyboard */}
        <div className="shrink-0 border-t border-slate-800 bg-[#0c1116] px-4 sm:px-5 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] space-y-2">
          {awaitingPayment ? (
            <div role="status" className="flex items-center justify-center gap-2 min-h-12 text-sm text-slate-300">
              <span className="w-4 h-4 border-2 border-[#00c365] border-t-transparent rounded-full animate-spin" />
              Waiting for payment confirmation…
            </div>
          ) : (
          <button
            type="submit"
            form="checkout-form"
            disabled={paymentsPaused || !!preflightIssue || recoveryOnly || walletBusy || isInitializing || quotePending || flexiPending}
            aria-busy={walletBusy||isInitializing}
            className="w-full min-h-12 px-4 rounded-2xl bg-[#00c365] hover:bg-[#16d577] text-[#03160c] font-bold text-base transition-colors active:translate-y-px flex items-center justify-center gap-2 disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer"
          >
            {walletBusy || isInitializing ? (
              <span className="flex items-center gap-2">
                <span className="w-4 h-4 border-2 border-black border-t-transparent rounded-full animate-spin" />
                {walletBusy ? 'Placing your order…' : isSlowPreparation
                  ? 'Still preparing your checkout...'
                  : 'Preparing checkout…'}
              </span>
            ) : (
              <span className="flex items-center gap-2">
                {paymentsPaused ? 'Payments temporarily unavailable' : flexiPending ? (flexiError ? 'Price not confirmed' : 'Confirming price…') : quotePending ? (quoteError ? 'Price not confirmed' : 'Checking price…') : needsNetworkCheck ? 'Check network' : `Pay GH₵${totalAmount.toFixed(2)}`}
                <ArrowRight className="w-4 h-4" />
              </span>
            )}
          </button>
          )}
          {isInitializing && !awaitingPayment && <p role="status" className="text-xs text-center text-slate-400">{isSlowPreparation ? 'Your connection seems slow. Please wait and avoid starting another payment.' : 'Your checkout is being prepared. Please wait and avoid starting another payment.'}</p>}
          <div className="flex items-center justify-between gap-3 text-[11px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <ShieldCheck className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
              {paymentsPaused ? paymentPausedMessage : paymentMethod==='wallet'?'Pay from your Mystery Wallet.':'Secure checkout powered by Paystack.'}
            </span>
            {/* 7. WhatsApp Help */}
            <a
              href={BUSINESS_CONFIG.getCheckoutSupportWhatsAppUrl(isAirtime ? `GH₵${faceValue.toFixed(2)} Airtime` : checkoutBundle.dataAmount, currentNetwork.name)}
              target="_blank"
              rel="noreferrer"
              aria-label="Need help? Contact us on WhatsApp"
              className="inline-flex items-center gap-1 min-h-8 text-slate-400 hover:text-white transition-colors"
            >
              <MessageSquare className="w-3.5 h-3.5 text-[#00c365]" />
              <span>Help</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
};
