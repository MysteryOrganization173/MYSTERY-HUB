import { useWebsitePresentation } from '../../context/WebsitePresentation';
import {RecipientWatchPanel} from '../checkout/RecipientWatchPanel';
import { useOperatingMode } from '../../context/OperatingMode';
import { DataNetworkSelector, DATA_NETWORK_CHOICES } from './DataNetworkSelector';
import { BUSINESS_CONFIG } from '../../config/business';
import { Money } from '../purchase/Money';
import { useTapFeedback } from '../../hooks/useTapFeedback';
import { formatGhanaPhone, isCompleteGhanaPhone } from '../../utils/checkoutRecovery';
import {directCatalogConfirmed,useDirectCatalog} from '../../hooks/useDirectCatalog';
import {WelcomeAdvert,welcomeAdvertShown} from '../offers/WelcomeAdvert';
import {useWelcomeOffer} from '../../hooks/useWelcomeOffer';
import React, { useState, useMemo, useRef, useEffect } from 'react';
import { useApp } from '../../context/AppContext';
import { DATA_BUNDLES, GHANA_NETWORKS, detectGhanaNetwork } from '../../data/bundles';
import { NetworkId, DataBundle } from '../../types';
import { DataBundleTile, TILE_NETWORK_COLOR } from './DataBundleTile';
import { DataStoreHero } from './DataStoreHero';
import './dataStore.css';
import '../offers/welcomeAdvert.css';
import { PendingPaymentBanner } from '../checkout/PendingPaymentBanner';
import { InstantBundlesCatalog } from './InstantBundlesCatalog';
import { smoothScrollToElement, revealPressedChip, revealFocusedChip } from '../../utils/scroll';
import { dataValidityLabel } from '../../utils/dataPurchasePresentation';
import { serviceNotices } from '../../config/serviceNotices';
import { useServiceStatus, serviceControl } from '../../hooks/useServiceStatus';
import { ServiceInlineNotice, ServiceMaintenanceState } from '../service/ServiceUpdate';
import {
  Smartphone,
  Search,
  Zap,
  ShieldCheck,
  Clock,
  ArrowRight,
  X,
  ChevronDown,
  MessageSquare,
  Phone,
  CheckCircle2,
  Check,
  AlertTriangle,
  Wifi,
  BadgeCheck,
  UserRound,
} from 'lucide-react';
import { useSeason } from '../../seasonal/SeasonProvider';
import { dataStoreSeasonAttributes } from '../../seasonal/Seasonal';

const shortNetworkName = (id: NetworkId) => DATA_NETWORK_CHOICES.find(choice => choice.id === id)?.name || id;

const NETWORK_ORDER: NetworkId[] = ['mtn', 'airteltigo', 'telecel'];
const MODE_INDEX = { data: 0, instant: 1, airtime: 2 } as const;
/** Catalogue views already shown in this visit: returning to the page does not replay their entrance. */
const seenCatalogViews = new Set<string>();

/** The tile under the pointer catches a soft light (mouse only; touch has no hover). At most once per frame. */
let pointerFrame = 0;
const followPointer = (e: React.PointerEvent<HTMLElement>) => {
  if (e.pointerType !== 'mouse' || pointerFrame) return;
  const tile = (e.target as HTMLElement).closest<HTMLElement>('.mh-ds-tile');
  if (!tile) return;
  const { clientX, clientY } = e;
  pointerFrame = requestAnimationFrame(() => {
    pointerFrame = 0;
    const box = tile.getBoundingClientRect();
    tile.style.setProperty('--mx', `${clientX - box.left}px`);
    tile.style.setProperty('--my', `${clientY - box.top}px`);
  });
};

export const DataPage: React.FC = () => {
  const DATA_BUNDLES=useDirectCatalog();
  const serviceStatus = useServiceStatus();
  const welcomeOffer=useWelcomeOffer(DATA_BUNDLES);
  const {
    openCheckout, sessionToken,
    dataProductMode: requestedMode,
    setDataProductMode,
    dataNetwork: activeNetwork,
    setDataNetwork,
    setActivePage,
    user,
    openAuth,
  } = useApp();
  const season = useSeason();
  const {mode} = useOperatingMode();
  const dataOnly = useWebsitePresentation() === "DATA_ONLY_WEBSITE" || mode === "DATA_ONLY";
  const dataProductMode = dataOnly && requestedMode === "airtime" ? "data" : requestedMode;

  const [sizeFilter, setSizeFilter] = useState<'all' | 'small' | 'medium' | 'large'>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);

  // Scroll target refs
  const chooser = useRef<HTMLDivElement>(null);
  const airtimeSectionRef = useRef<HTMLFormElement>(null);
  const frame = useRef(0);
  // Only intentional taps move the page. Align the controls below the sticky header
  // after React has switched catalogues, even when the same tab is pressed again.
  const revealCatalogue = () => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => smoothScrollToElement(chooser.current));
  };
  useEffect(() => () => cancelAnimationFrame(frame.current), []);
  const setActiveNetwork = (network: NetworkId | 'all') => {
    if (network !== activeNetwork) {
      setSizeFilter('all');
      setSearchQuery('');
      setSearchOpen(false);
    }
    setDataNetwork(network);
    revealCatalogue();
  };
  const selectCatalogue = (next: 'instant' | 'data') => {
    setDataProductMode(next);
    revealCatalogue();
  };

  // Airtime top-up state
  const [airtimeNet, setAirtimeNet] = useState<NetworkId>('mtn');
  const [airtimePhone, setAirtimePhone] = useState('');
  const [airtimeAmount, setAirtimeAmount] = useState('10');
  const [customAmount, setCustomAmount] = useState('');
  const [isCustomAirtime, setIsCustomAirtime] = useState(false);
  const [airtimeErrors, setAirtimeErrors] = useState<{ phone?: string; amount?: string }>({});
  const airtimeTap = useTapFeedback();
  // A number typed for one account never carries over to the next: signing out or switching account clears it.
  // (Finishing the sign-in check, or a guest signing in, is the same person, so their typing is kept.)
  const accountId = user?.id || null;
  const previousAccount = useRef(accountId);
  useEffect(() => {
    if (previousAccount.current && previousAccount.current !== accountId) { setAirtimePhone(''); setAirtimeErrors({}); }
    previousAccount.current = accountId;
  }, [accountId]);
  const accountPhone = user?.phone && isCompleteGhanaPhone(user.phone) ? formatGhanaPhone(user.phone) : '';

  // Auto-detect network from phone
  const detectedAirtimeNet = useMemo(() => {
    return detectGhanaNetwork(airtimePhone);
  }, [airtimePhone]);

  // Current numeric airtime face value
  const airtimeFaceValueNum = useMemo(() => {
    if (isCustomAirtime) {
      const parsed = parseFloat(customAmount);
      return !isNaN(parsed) && parsed > 0 ? Number(parsed.toFixed(2)) : 0;
    }
    const parsed = parseFloat(airtimeAmount);
    return !isNaN(parsed) && parsed > 0 ? parsed : 10;
  }, [isCustomAirtime, customAmount, airtimeAmount]);

  // Display the existing zero-fee Airtime quote; the server remains authoritative.
  const airtimeCalculation = useMemo(() => {
    const faceValue = airtimeFaceValueNum;
    const serviceFee = 0;
    const total = Number((Math.round((faceValue + serviceFee) * 100) / 100).toFixed(2));
    return {
      faceValue,
      serviceFee,
      total,
      feePercent: 0,
    };
  }, [airtimeFaceValueNum]);

  // Network mismatch check, once the number is complete (number portability means it is only a hint).
  const isNetworkMismatch = Boolean(
    isCompleteGhanaPhone(airtimePhone) && detectedAirtimeNet && detectedAirtimeNet !== airtimeNet
  );

  const faqs = useMemo(
    () => [
      {
        id: 'faq-validity',
        question: 'Do Mystery Hub data bundles expire?',
        answer: (
          <div className="space-y-2 text-slate-300 text-sm leading-relaxed">
            <p>It depends on the package. The validity period tells you how long you have to use the data. Look for “No expiry” if you want a bundle without a time limit.</p>
            {dataProductMode === 'instant' ? (
              <p>“Instant” refers to delivery speed. A midnight bundle, for example, can only be used during its stated hours.</p>
            ) : (
              <ul className="space-y-1.5">
                {NETWORK_ORDER.map(network => {
                  const plans = DATA_BUNDLES.filter(bundle => bundle.network === network);
                  const terms = new Set(plans.map(bundle => dataValidityLabel(bundle.validity)));
                  const [term] = terms;
                  if (!directCatalogConfirmed() || terms.size !== 1 || !term) return null;
                  return (
                    <li key={network} className="flex items-start gap-2">
                      <strong className={network === 'mtn' ? 'text-amber-300' : network === 'airteltigo' ? 'text-blue-300' : 'text-red-400'}>{shortNetworkName(network)}</strong>
                      <span>{term}</span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        ),
      },
      {
        id: 'faq-delivery',
        question: 'How long does delivery take?',
        answer: (
          <div className="space-y-2 text-slate-300 text-sm leading-relaxed">
            <p>
              Delivery starts once we confirm your payment. Some bundles arrive within minutes. If yours takes longer, use the reference on your receipt to track it in Orders.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-blue-300 font-bold flex items-center gap-1 text-sm mb-1">
                  <span>AirtelTigo (AT)</span>
                </div>
                <p className="text-sm text-slate-400">
                  Delivery is usually automatic. If the network is busy, your order may take longer.
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-amber-400 font-bold flex items-center gap-1 text-sm mb-1">
                  <Clock className="w-3 h-3" />
                  <span>MTN Ghana</span>
                </div>
                <p className="text-sm text-slate-400">
                  Let the first order finish before buying another bundle for the same number.
                </p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-red-400 font-bold flex items-center gap-1 text-sm mb-1">
                  <Zap className="w-3 h-3" />
                  <span>Telecel Ghana</span>
                </div>
                <p className="text-sm text-slate-400">
                  Check the data balance on the receiving SIM once your order shows Delivered.
                </p>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'faq-balance',
        question: 'How do I check my remaining data balance on my phone?',
        answer: (
          <div className="space-y-2 text-slate-300 text-sm leading-relaxed">
            <p>
              Use the SIM that received the bundle. If you bought it for someone else, ask them to check on their phone.
            </p>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 pt-1">
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-amber-400 font-bold text-sm mb-0.5">MTN Ghana</div>
                <div className="font-mono text-white text-sm font-semibold">Dial *138#</div>
                <p className="text-sm text-slate-400 mt-1">Choose Check Bundle Balance or open Data in the MyMTN app.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-blue-300 font-bold text-sm mb-0.5">AirtelTigo (AT)</div>
                <div className="font-mono text-white text-sm font-semibold">Dial *504#</div>
                <p className="text-sm text-slate-400 mt-1">You can also check in the AT Mobile app.</p>
              </div>
              <div className="p-2.5 rounded-xl bg-[#090d10] border border-slate-800">
                <div className="text-red-400 font-bold text-sm mb-0.5">Telecel Ghana</div>
                <div className="font-mono text-white text-sm font-semibold">Dial *126#</div>
                <p className="text-sm text-slate-400 mt-1">You can also check in Telecel Play.</p>
              </div>
            </div>
          </div>
        ),
      },
      {
        id: 'faq-support',
        question: 'What if I enter the wrong phone number or my order is delayed?',
        answer: (
          <div className="space-y-2 text-slate-300 text-sm leading-relaxed">
            <p>
              If the number is wrong, contact WhatsApp support immediately with your order reference. {dataProductMode === 'airtime' ? 'We may be unable to reverse a completed top-up.' : 'Delivered bundles may not be recoverable.'}
            </p>
            <ul className="space-y-1.5 pl-1">
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#00c365] shrink-0 mt-0.5" />
                <span>Open <strong>Orders</strong> and enter the reference on your receipt.</span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#00c365] shrink-0 mt-0.5" />
                <span>If you’ve paid and the order is still pending, <strong>don’t pay again.</strong></span>
              </li>
              <li className="flex items-start gap-2">
                <CheckCircle2 className="w-3.5 h-3.5 text-[#00c365] shrink-0 mt-0.5" />
                <span>If the delay continues, share your reference with <strong>WhatsApp support</strong> so we can check the order.</span>
              </li>
            </ul>
          </div>
        ),
      },
      {
        id: 'faq-security',
        question: 'Is paying with Mobile Money safe on Mystery Hub?',
        answer: (
          <p className="text-slate-300 text-sm leading-relaxed">
            Paystack processes Mobile Money payments. Check that the amount on your phone matches your checkout total before you approve it. Enter your PIN only in the official MoMo prompt. Mystery Hub support will never ask for it.
          </p>
        ),
      },
    ].filter(faq => dataProductMode !== 'airtime' || faq.id === 'faq-support' || faq.id === 'faq-security'),
    [DATA_BUNDLES, dataProductMode]
  );

  // Airtime selection with smooth scroll to airtime widget
  const handleSelectAirtime = () => {
    setDataProductMode('airtime');
    setTimeout(() => {
      smoothScrollToElement(airtimeSectionRef.current);
    }, 50);
  };

  // Filtered bundles
  const filteredBundles = useMemo(() => {
    return DATA_BUNDLES.filter((bundle) => {
      // Network match
      if (activeNetwork !== 'all' && bundle.network !== activeNetwork) return false;

      // Size tier match
      if (sizeFilter !== 'all') {
        const mb = bundle.dataBytesValue;
        if (sizeFilter === 'small' && mb > 5120) return false; // up to 5GB
        if (sizeFilter === 'medium' && (mb <= 5120 || mb > 20480)) return false; // 6GB - 20GB
        if (sizeFilter === 'large' && mb <= 20480) return false; // 25GB+
      }

      // Search match
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchAmount = bundle.dataAmount.toLowerCase().includes(q);
        const matchPrice = bundle.priceGhc.toString().includes(q);
        const matchNet = bundle.network.toLowerCase().includes(q);
        if (!matchAmount && !matchPrice && !matchNet) return false;
      }
      return true;
    });
  }, [activeNetwork, sizeFilter, searchQuery, DATA_BUNDLES]);

  // How many bundles each network holds (the whole catalogue on the page), shown on the network selector.
  const networkCounts = useMemo(() => {
    const counts: Partial<Record<NetworkId | 'all', number>> = { all: DATA_BUNDLES.length };
    for (const bundle of DATA_BUNDLES) counts[bundle.network] = (counts[bundle.network] || 0) + 1;
    return counts;
  }, [DATA_BUNDLES]);

  // All networks: one titled group per network, so a long mixed list stays easy to scan. One network: one grid.
  const bundleGroups = useMemo(() => activeNetwork === 'all'
    ? NETWORK_ORDER.map(network => ({ network, bundles: filteredBundles.filter(bundle => bundle.network === network) })).filter(group => group.bundles.length)
    : [{ network: activeNetwork, bundles: filteredBundles }], [activeNetwork, filteredBundles]);

  const catalogView = `${activeNetwork}|${sizeFilter}`;
  const [settledViews] = useState(() => new Set(seenCatalogViews));
  useEffect(() => { seenCatalogViews.add(catalogView); }, [catalogView]);

  const handleAirtimeSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // 3.6.3: a network whose Airtime is paused in the Service Control Center never opens checkout.
    if (serviceControl('airtime', airtimeNet, serviceStatus)?.blocksPurchases) return;
    const faceValue = airtimeFaceValueNum;
    const errors: { phone?: string; amount?: string } = {};
    if (isNaN(faceValue) || faceValue < 1) errors.amount = 'Minimum airtime is GH₵1.00.';
    else if (faceValue > 1000) errors.amount = 'Maximum airtime in one purchase is GH₵1,000.00.';
    if (!isCompleteGhanaPhone(airtimePhone)) errors.phone = 'Enter a 10-digit Ghana number, e.g. 024 123 4567.';
    setAirtimeErrors(errors);
    if (errors.phone || errors.amount) {
      document.getElementById(errors.phone ? 'airtime-phone' : isCustomAirtime ? 'airtime-custom' : 'airtime-amounts')?.focus();
      return;
    }

    const { total, serviceFee } = airtimeCalculation;

    const syntheticBundle: DataBundle = {
      id: `airtime-${airtimeNet}-${faceValue}`,
      network: airtimeNet,
      serviceType: 'airtime',
      dataAmount: `GH₵${faceValue.toFixed(2)} Airtime`,
      dataBytesValue: 0,
      validity: 'Direct Credit',
      validityCategory: 'Daily',
      priceGhc: total,
      faceValueGhc: faceValue,
      serviceFeeGhc: serviceFee,
      description: `Direct airtime recharge on ${GHANA_NETWORKS[airtimeNet].name}`,
    };

    airtimeTap[1]();
    openCheckout(syntheticBundle, { recipientPhone: formatGhanaPhone(airtimePhone) });
  };

  const mtnNotice = serviceNotices.mtn;
  // 3.6.3: a network whose Data purchases are paused in the Service Control Center shows a maintenance state, not bundles.
  const dataControls = serviceStatus.controls.filter(c => c.service === 'data');
  const pausedDataNetworks = Object.fromEntries(dataControls.filter(c => c.blocksPurchases).map(c => [c.network, true])) as Partial<Record<NetworkId, boolean>>;
  const delayedDataNetworks = Object.fromEntries(dataControls.filter(c => !c.blocksPurchases).map(c => [c.network, true])) as Partial<Record<NetworkId, boolean>>;
  const activeControl = activeNetwork === 'all' ? null : serviceControl('data', activeNetwork, serviceStatus);
  const activeIncident = activeControl?.blocksPurchases ? activeControl : null;
  const mtnControl = activeNetwork === 'all' ? serviceControl('data', 'mtn', serviceStatus) : null;
  const pausedMtn = mtnControl?.blocksPurchases ? mtnControl : null;
  const listNotices = activeNetwork === 'all' ? dataControls.filter(c => !pausedMtn || c.network !== 'mtn') : activeControl && !activeControl.blocksPurchases ? [activeControl] : [];
  const atNotice = serviceNotices.airteltigo;
  const modeButton = 'mh-ds-mode';

  return (
    <div className="mh-ds py-4 sm:py-8 text-slate-100" {...dataStoreSeasonAttributes(season)}>
      <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4 sm:space-y-6">
        <PendingPaymentBanner />
        {sessionToken&&user?.role==='customer'&&<RecipientWatchPanel token={sessionToken} key={sessionToken}
          listedProducts={DATA_BUNDLES.map(item=>item.id)} purchase={id=>{
            const bundle=DATA_BUNDLES.find(item=>item.id===id);
            if(bundle)openCheckout(bundle);
          }}/>}
        {/* 3.7 closeout: the Welcome Offer sits in the title panel's own line under the store title (a slot that keeps
            its height whatever it holds), after payment recovery, so its server answer never moves the page. */}
        <DataStoreHero mode={dataProductMode} offer={dataProductMode==='data'&&welcomeAdvertShown(welcomeOffer,directCatalogConfirmed())
          ?<WelcomeAdvert variant="line" offer={welcomeOffer} bundles={DATA_BUNDLES} catalogConfirmed onCreateAccount={()=>openAuth('signup')}/>:null} />

        <div ref={chooser} className="space-y-2.5 sm:space-y-3 scroll-mt-4 md:scroll-mt-24">
          {/* 4 Product Mode Navigation Tabs / Discovery Shortcuts: one sliding indicator carries the active service. */}
          <div onFocus={revealFocusedChip} className="mh-chip-scroll items-center gap-2 -mx-4 px-4 sm:mx-0 sm:px-0">
            <div role="group" aria-label="Choose a service" className="mh-ds-modes" style={{ '--mode': MODE_INDEX[dataProductMode], '--modes': dataOnly ? 2 : 3 } as React.CSSProperties}>
              <span className="mh-ds-modes-thumb" aria-hidden="true" />
              <button
                type="button"
                aria-label="Data Bundles"
                aria-pressed={dataProductMode === 'data'}
                onClick={() => selectCatalogue('data')}
                className={modeButton}
              >
                <span><Wifi aria-hidden="true" />Data</span>
                <small>Bundles</small>
              </button>
              <button
                type="button"
                aria-label="Instant Bundles"
                aria-pressed={dataProductMode === 'instant'}
                onClick={() => selectCatalogue('instant')}
                className={modeButton}
              >
                <span><Zap aria-hidden="true" className={dataProductMode === 'instant' ? 'fill-current' : 'text-amber-300'} />Instant</span>
                <small>Network packages</small>
              </button>
              {!dataOnly && <button
                type="button"
                aria-label="Airtime"
                aria-pressed={dataProductMode === 'airtime'}
                onClick={handleSelectAirtime}
                className={modeButton}
              >
                <span><Smartphone aria-hidden="true" />Airtime</span>
                <small>MTN, AT and Telecel</small>
              </button>}
            </div>
            {!dataOnly && <button
              type="button"
              aria-label="AFA Registration"
              onClick={() => setActivePage('afa')}
              className="mh-ds-afa"
              title="Register your MTN number for eligible AFA offers"
            >
              <BadgeCheck aria-hidden="true" />
              <span>AFA<span className="hidden sm:inline"> Registration</span></span>
            </button>}
          </div>

          {/* One network selector, backed by the existing AppContext state. */}
          {dataProductMode === 'data' && <DataNetworkSelector value={activeNetwork} onChange={setActiveNetwork} counts={networkCounts} paused={pausedDataNetworks} delayed={delayedDataNetworks} />}
        </div>

        {/* Dynamic Mode: Instant Bundles vs Airtime vs Standard Data */}
        {dataProductMode === 'instant' ? (
          <div id="instant-bundles-section" className="scroll-mt-24">
            <div className="mh-ds-swap">
              <InstantBundlesCatalog
                onSwitchToData={() => selectCatalogue('data')}
                activeNetwork={activeNetwork}
                onSelectNetwork={(net) => setActiveNetwork(net)}
              />
            </div>
          </div>
        ) : dataProductMode === 'airtime' ? (
          /* Airtime: number first, then network and amount, with the total always visible. */
          <form
            ref={airtimeSectionRef}
            onSubmit={handleAirtimeSubmit}
            noValidate
            aria-labelledby="airtime-title"
            className="mh-ds-panel mh-ds-swap max-w-xl p-4 sm:p-6 space-y-5 scroll-mt-24"
          >
            <div>
              <h2 id="airtime-title" className="text-lg sm:text-xl font-bold text-white tracking-tight">Airtime top-up</h2>
              <p className="text-sm text-slate-400 mt-1">Airtime goes straight to the number. No service fee.</p>
            </div>

            {/* Recipient */}
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label htmlFor="airtime-phone" className="text-sm font-semibold text-slate-200 block">Recipient number</label>
                {/* Signed in: one tap fills the account's own number. Never filled without asking. */}
                {accountPhone && formatGhanaPhone(airtimePhone) !== accountPhone && (
                  <button type="button" className="mh-ds-use-mine" onClick={() => { setAirtimePhone(accountPhone); setAirtimeErrors(prev => ({ ...prev, phone: undefined })); document.getElementById('airtime-phone')?.focus(); }}>
                    <UserRound className="w-3.5 h-3.5" aria-hidden="true" />Use my number
                  </button>
                )}
              </div>
              <input
                id="airtime-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel-national"
                value={airtimePhone}
                aria-invalid={Boolean(airtimeErrors.phone)}
                aria-describedby="airtime-phone-note"
                onChange={(e) => { setAirtimePhone(formatGhanaPhone(e.target.value.replace(/[^\d\s+]/g, ''))); setAirtimeErrors(prev => ({ ...prev, phone: undefined })); }}
                placeholder="024 123 4567"
                className={`w-full min-h-12 bg-[#090d11] border rounded-xl px-4 text-lg text-white tabular-nums tracking-wide placeholder-slate-600 focus:outline-none ${airtimeErrors.phone ? 'border-rose-500/80' : 'border-slate-700 focus:border-[#00c365]'}`}
              />
              <div id="airtime-phone-note" className="min-h-5 text-xs" aria-live="polite">
                {airtimeErrors.phone ? <p className="text-rose-300">{airtimeErrors.phone}</p>
                  : isNetworkMismatch && detectedAirtimeNet ? (
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl bg-amber-500/10 border border-amber-500/30 px-3 py-2 text-amber-200">
                      <AlertTriangle className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                      <span>This looks like a {shortNetworkName(detectedAirtimeNet)} number.</span>
                      <button type="button" onClick={() => setAirtimeNet(detectedAirtimeNet)} className="font-semibold underline underline-offset-2 cursor-pointer min-h-8">
                        Switch to {shortNetworkName(detectedAirtimeNet)}
                      </button>
                    </div>
                  ) : detectedAirtimeNet && isCompleteGhanaPhone(airtimePhone) ? (
                    <p className="text-slate-400 flex items-center gap-1"><Check className="w-3.5 h-3.5 text-[#44df95]" />{shortNetworkName(detectedAirtimeNet)} number</p>
                  ) : <p className="text-slate-400">Check the number carefully. Airtime cannot be moved once sent.</p>}
              </div>
            </div>

            {/* Network */}
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-semibold text-slate-200 mb-1.5">Network</legend>
              <div className="grid grid-cols-3 gap-2">
                {DATA_NETWORK_CHOICES.filter(choice => choice.id !== 'all').map(choice => {
                  const selected = airtimeNet === choice.id;
                  return (
                    <button key={choice.id} type="button" aria-pressed={selected} aria-label={choice.name}
                      onClick={() => setAirtimeNet(choice.id as NetworkId)}
                      className="mh-press min-h-12 rounded-xl border text-sm font-bold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
                      style={selected ? { backgroundColor: choice.color, color: choice.ink, borderColor: choice.color, boxShadow: `0 10px 22px -14px ${choice.color}` } : { backgroundColor: '#0c1318', color: '#dce4ee', borderColor: '#2b3a46' }}>
                      {choice.name}
                    </button>
                  );
                })}
              </div>
            </fieldset>

            {(() => { const control = serviceControl('airtime', airtimeNet, serviceStatus); return control ? <ServiceInlineNotice control={control}>{control.blocksPurchases ? ' Choose another network, or check back later.' : ''}</ServiceInlineNotice> : null; })()}

            {/* Amount */}
            <fieldset className="space-y-2">
              <legend className="text-sm font-semibold text-slate-200 mb-1.5">Amount</legend>
              <div id="airtime-amounts" tabIndex={-1} role="group" aria-label="Airtime amounts" className="grid grid-cols-3 gap-2 focus:outline-none">
                {['5', '10', '20', '50', '100'].map((amt) => {
                  const isSelected = !isCustomAirtime && airtimeAmount === amt;
                  return (
                    <button key={amt} type="button" aria-pressed={isSelected}
                      onClick={() => { setIsCustomAirtime(false); setAirtimeAmount(amt); setAirtimeErrors(prev => ({ ...prev, amount: undefined })); }}
                      className="mh-ds-amount">
                      <span className="text-xs font-semibold opacity-70 mr-0.5">GH₵</span>{amt}
                    </button>
                  );
                })}
                <button type="button" aria-pressed={isCustomAirtime} onClick={() => { setIsCustomAirtime(true); setAirtimeErrors(prev => ({ ...prev, amount: undefined })); }}
                  className="mh-ds-amount text-sm">
                  Other amount
                </button>
              </div>
              {isCustomAirtime && (
                <div className="relative mh-ds-swap">
                  <span aria-hidden="true" className="absolute left-4 top-1/2 -translate-y-1/2 text-sm font-semibold text-slate-400">GH₵</span>
                  <input id="airtime-custom" type="text" inputMode="decimal" autoComplete="off" autoFocus
                    aria-label="Airtime amount in cedis" aria-invalid={Boolean(airtimeErrors.amount)}
                    value={customAmount}
                    onChange={(e) => { setCustomAmount(e.target.value.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1').slice(0, 7)); setAirtimeErrors(prev => ({ ...prev, amount: undefined })); }}
                    placeholder="1 – 1,000"
                    className={`w-full min-h-12 bg-[#090d11] border rounded-xl pl-14 pr-4 text-lg font-bold text-white tabular-nums placeholder-slate-600 focus:outline-none ${airtimeErrors.amount ? 'border-rose-500/80' : 'border-slate-700 focus:border-[#00c365]'}`} />
                </div>
              )}
              {airtimeErrors.amount && <p role="alert" className="text-xs text-rose-300">{airtimeErrors.amount}</p>}
            </fieldset>

            {/* Total (the server confirms it when payment starts) */}
            <div className="mh-ds-total p-3.5 flex items-end justify-between gap-3">
              <div className="text-xs text-slate-400 space-y-0.5">
                <p>{shortNetworkName(airtimeNet)} airtime <span className="text-slate-200 tabular-nums">GH₵{airtimeCalculation.faceValue.toFixed(2)}</span></p>
                <p>Service fee ({airtimeCalculation.feePercent}%) <span className="text-slate-200 tabular-nums">GH₵{airtimeCalculation.serviceFee.toFixed(2)}</span></p>
              </div>
              <div className="text-right">
                <p className="text-[11px] text-slate-400 mb-1">You pay</p>
                <Money ghc={airtimeCalculation.total} size="lg" className="text-[#44df95]" />
              </div>
            </div>

            <button type="submit" data-tapped={airtimeTap[0]} disabled={Boolean(serviceControl('airtime', airtimeNet, serviceStatus)?.blocksPurchases)}
              className="mh-buy w-full min-h-12 px-4 rounded-xl bg-[#00c365] hover:bg-[#00e070] text-[#03160c] font-bold text-base flex items-center justify-center gap-2 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white">
              Continue · GH₵{airtimeCalculation.total.toFixed(2)}
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
            <p className="flex items-center justify-center gap-2 text-xs text-slate-400 text-center">
              <ShieldCheck className="w-3.5 h-3.5 text-[#44df95]" />
              <span>You review the number and total before paying. Track delivery in Orders.</span>
            </p>
          </form>
        ) : (
          /* Data Bundles View */
          <div className="space-y-3 sm:space-y-4 scroll-mt-24" id="data-bundles-section">
            {/* Filter Bar: size chips, with search one tap away */}
            <div className="flex items-center gap-2">
              {searchOpen ? (
                <div className="mh-ds-search relative flex-1 min-w-0">
                  <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="search"
                    value={searchQuery}
                    autoFocus
                    onChange={(e) => setSearchQuery(e.target.value)}
                    aria-label="Search data bundles by size, price or network"
                    placeholder="Search size or price, e.g. 10GB"
                  />
                </div>
              ) : (
                <div ref={revealPressedChip} onFocus={revealFocusedChip} role="group" aria-label="Filter by bundle size" className="mh-chip-scroll items-center gap-1.5 min-w-0 flex-1 -ml-4 pl-4 sm:ml-0 sm:pl-0">
                  {([
                    ['all', 'All', 'All sizes'],
                    ['small', '1–5GB', '1GB to 5GB'],
                    ['medium', '6–20GB', '6GB to 20GB'],
                    ['large', '25GB+', '25GB and more'],
                  ] as const).map(([id, label, name]) => (
                    <button
                      key={id}
                      type="button"
                      aria-label={name}
                      aria-pressed={sizeFilter === id}
                      onClick={() => setSizeFilter(id)}
                      className="mh-ds-chip"
                    >
                      {label}
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => {
                  if (searchOpen) setSearchQuery('');
                  setSearchOpen(!searchOpen);
                }}
                aria-label={searchOpen ? 'Close search' : 'Search bundles'}
                aria-expanded={searchOpen}
                className="mh-ds-icon-btn"
              >
                {searchOpen ? <X className="w-4 h-4" /> : <Search className="w-4 h-4" />}
              </button>
            </div>

            {/* MTN Network Service Notice (Tasteful, Customer-Friendly, Config-Driven) */}
            {mtnNotice.enabled && !serviceControl('data', 'mtn', serviceStatus) && (activeNetwork === 'mtn' || activeNetwork === 'all') && (
              <div className="mh-ds-notice rounded-xl border border-amber-500/20 bg-amber-500/[0.06] px-3.5 text-xs text-slate-300">
                <details>
                  <summary className="cursor-pointer min-h-11 flex flex-wrap items-center gap-x-2 py-2 list-none [&::-webkit-details-marker]:hidden">
                    <Clock className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                    <strong className="text-amber-100 font-semibold">MTN delivery</strong>
                    <span>{mtnNotice.summary}</span>
                    <span className="text-amber-300 underline underline-offset-2">Details</span>
                  </summary>
                  <div className="space-y-2 pb-3 text-slate-300 leading-relaxed"><p>{mtnNotice.message}</p><p>{mtnNotice.duplicatePolicyNote}</p><p>{mtnNotice.trackingNote}</p></div>
                </details>
              </div>
            )}

            {/* AirtelTigo Instant Delivery Highlight Notice */}
            {atNotice.enabled && !activeControl && activeNetwork === 'airteltigo' && (
              <p className="mh-ds-notice rounded-xl border border-sky-500/20 bg-sky-500/[0.06] px-3.5 py-2.5 text-xs text-sky-100/90 leading-relaxed">
                <strong className="text-white font-semibold">{atNotice.title}</strong> · {atNotice.message}
              </p>
            )}

            {/* Keep MTN first in All even when the catalogue omits paused offers. */}
            {pausedMtn && <ServiceMaintenanceState control={pausedMtn} onNetwork={setActiveNetwork} onInstant={() => selectCatalogue('instant')} />}
            {listNotices.map(control => <ServiceInlineNotice key={control.scope} control={control}>{control.blocksPurchases ? ' Other networks are available below.' : ''}</ServiceInlineNotice>)}

            {/* Bundles: tiles grouped by network; the whole tile opens checkout */}
            {activeIncident ? (
              <ServiceMaintenanceState control={activeIncident} onNetwork={setActiveNetwork} onInstant={() => selectCatalogue('instant')} />
            ) : filteredBundles.length > 0 ? (
              <>
                <p className="mh-ds-count-line" aria-live="polite">
                  <span><strong>{filteredBundles.length} {filteredBundles.length === 1 ? 'bundle' : 'bundles'}</strong>
                  {activeNetwork !== 'all' ? ` · ${GHANA_NETWORKS[activeNetwork].name}` : ' · all networks'}</span>
                </p>
                <div key={catalogView} onPointerMove={followPointer} className={settledViews.has(catalogView) ? 'mh-ds-catalog is-settled' : 'mh-ds-catalog'}>
                  {bundleGroups.map(group => (
                    <section key={group.network} className="mh-ds-group" aria-label={activeNetwork === 'all' ? `${GHANA_NETWORKS[group.network].name} bundles` : undefined}>
                      {activeNetwork === 'all' && (
                        <h2 className="mh-ds-group-head" style={{ '--net': TILE_NETWORK_COLOR[group.network] } as React.CSSProperties}>
                          <span className="mh-ds-group-mark" aria-hidden="true" />{GHANA_NETWORKS[group.network].name}<span>{group.bundles.length}</span>
                        </h2>
                      )}
                      <div className="mh-ds-grid">
                        {group.bundles.map((bundle, index) => (
                          <DataBundleTile
                            key={bundle.id}
                            bundle={bundle}
                            index={index}
                            directWelcomeOffer={welcomeOffer}
                            onBuy={(b) => openCheckout(b)}
                          />
                        ))}
                      </div>
                    </section>
                  ))}
                </div>

                {/* Elevated Section-Level Trust Signal (replaces repeated copy inside every card) */}
                <div className="flex items-center justify-center gap-2 pt-2 pb-1 text-xs text-slate-400 text-center">
                  <ShieldCheck className="w-4 h-4 text-[#00c365] shrink-0" />
                  <span>
                    Track delivery in Orders · Payments handled by Paystack
                  </span>
                </div>
              </>
            ) : (
              <div className="mh-ds-empty space-y-3">
                <Search className="w-8 h-8 text-slate-500 mx-auto" />
                <h3 className="font-bold text-white text-base">No bundles match</h3>
                <p className="text-sm text-slate-400 max-w-sm mx-auto">
                  Try another size or clear your search to see every bundle.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setActiveNetwork('all');
                    setSizeFilter('all');
                    setSearchQuery('');
                    setSearchOpen(false);
                  }}
                  className="mh-button"
                >
                  Show all bundles
                </button>
              </div>
            )}
          </div>
        )}

        {/* Questions: plain disclosures, one open at a time is up to the customer. */}
        <section aria-labelledby="data-faq" className="mh-ds-faq pt-8 border-t border-slate-800/80 space-y-4">
          <div>
            <h2 id="data-faq" className="text-lg sm:text-xl font-bold text-white tracking-tight">Questions before you buy</h2>
            <p className="text-sm text-slate-400 mt-1">{dataProductMode === 'airtime' ? 'Check the recipient and pay safely.' : 'Validity, delivery, balance codes and what to do if something goes wrong.'}</p>
          </div>
          <div className="mh-ds-panel divide-y divide-slate-800/80">
            {faqs.map((faq) => (
              <details key={faq.id} className="group/faq">
                <summary className="list-none [&::-webkit-details-marker]:hidden cursor-pointer min-h-12 px-4 sm:px-5 py-3.5 flex items-center justify-between gap-4 text-sm sm:text-base font-semibold text-white hover:text-[#bff5da]">
                  {faq.question}
                  <ChevronDown className="w-4 h-4 text-slate-400 shrink-0 transition-transform group-open/faq:rotate-180 motion-reduce:transition-none" />
                </summary>
                <div className="px-4 sm:px-5 pb-4">{faq.answer}</div>
              </details>
            ))}
          </div>

          {/* Customer Support Banner */}
          <div className="mh-ds-panel p-4 sm:p-5 flex flex-col sm:flex-row items-center justify-between gap-4">
            <div className="flex items-center gap-3 text-left w-full sm:w-auto">
              <div className="w-10 h-10 rounded-xl bg-[#00c365]/10 border border-[#00c365]/30 flex items-center justify-center text-[#00c365] shrink-0">
                <MessageSquare className="w-5 h-5" />
              </div>
              <div>
                <h3 className="font-bold text-sm text-white">Still have questions about an order?</h3>
                <p className="text-xs text-slate-400">
                  Track your purchase in Orders, or contact our WhatsApp support team.{!dataOnly && ' Mystery AI can help with general service questions.'}
                </p>
              </div>
            </div>

            <a
              href={BUSINESS_CONFIG.getGeneralWhatsAppUrl(dataProductMode === 'airtime' ? 'Hello Mystery Hub, I have a question about airtime' : 'Hello Mystery Hub, I have a question about a data bundle')}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full sm:w-auto inline-flex items-center justify-center gap-2 px-4 min-h-11 rounded-xl bg-[#00c365] text-black font-bold text-xs hover:bg-[#00b05b] transition-colors cursor-pointer shrink-0"
            >
              <Phone className="w-3.5 h-3.5" />
              <span>WhatsApp Customer Support</span>
            </a>
          </div>
        </section>
      </div>
    </div>
  );
};
