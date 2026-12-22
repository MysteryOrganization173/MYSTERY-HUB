import React, { useEffect, useRef, useState } from 'react';
import './christmasHome.css';
import '../kit/kit.css';
import './dataOnlyHome.css';
import { ArrowRight, Check, LayoutList, MessageCircle, MessageSquareText, PackageSearch, PauseCircle, ReceiptText, ShieldCheck, Zap, ArrowUpRight } from 'lucide-react';
import { useApp } from '../../../context/AppContext';
import { useDatabaseAvailable, useOperatingMode } from '../../../context/OperatingMode';
import { BUSINESS_CONFIG } from '../../../config/business';
import type { SeasonPhase, SeasonStatus } from '../../../../shared/seasonal';
import { isChristmasTime, seasonCountdown } from '../copy';
import { loadSeasonalSerif } from '../font';
import { DATA_ONLY_TOKENS, HeroScene } from './heroArt';
import { markSeen, prefersReducedMotion, seenThisVisit, useMedia, useReveal } from '../kit/motion';
import { WelcomeCard } from '../kit/WelcomeCard';
// Real business logic, shared with the ordinary homepage: catalogue, offers, service status, checkout review, FAQs.
import { useServiceStatus, serviceControl, useOpenNetworkChoice } from '../../../hooks/useServiceStatus';
import { usePurchasesOpen } from '../../../hooks/usePurchaseAvailability';
import { ServiceInlineNotice } from '../../../components/service/ServiceUpdate';
import { directCampaign, directCatalogConfirmed, useDirectCatalog } from '../../../hooks/useDirectCatalog';
import { useWelcomeOffer } from '../../../hooks/useWelcomeOffer';
import { CompactBundleRow } from '../../../components/data/CompactBundleRow';
import { GHANA_NETWORKS } from '../../../data/bundles';
import type { NetworkId } from '../../../types';
import { getInstantBundlesOnServer } from '../../../services/apiClient';
import { FaqAccordion } from '../../../components/common/FaqAccordion';
import { InstallAppPromo } from '../../../components/pwa/InstallAppPromo';
import { openTrackOrder } from '../../../utils/revealOnPage';
import { dataOnlyFaqs, dataOnlySteps, type StepIcon } from '../../../components/home/dataOnlyContent';

/**
 * The Christmas homepage for signed-out visitors while the public scope is Data only (emergency operating mode).
 *
 * The approved "Gift of Connection" composition (ChristmasHome), recomposed around what is really on offer: the hero
 * scene with Data, Instant Bundles, tracking and support rising from the gift; the December bundle tray with the
 * server's prices and the Welcome invitation; help with existing orders; the sign-off. Its own chunk, so the
 * full-platform homepage's Website, Marketplace, Creative Studio and Greetings code is never downloaded here, and it
 * reads nothing those sections read. Whether a new payment can start comes from the server's operating status only.
 */

const plain = (e: React.MouseEvent) => !(e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0);

/** Words that change with the calendar. Greetings only: no offers, prices or promises. */
function heroWords(phase: SeasonPhase): { kicker: string; greeting: string } {
  switch (phase) {
    case 'christmas-day': return { kicker: '25 December · Christmas Day', greeting: 'Merry Christmas, Ghana!' };
    case 'boxing-day': return { kicker: '26 December · Boxing Day', greeting: 'Happy Boxing Day, Ghana.' };
    case 'year-end': return { kicker: 'Season’s greetings', greeting: 'Season’s greetings, Ghana.' };
    case 'new-years-eve': return { kicker: '31 December · New Year’s Eve', greeting: 'Happy New Year’s Eve, Ghana.' };
    case 'new-years-day': return { kicker: '1 January · New Year’s Day', greeting: 'Happy New Year, Ghana!' };
    case 'new-year': return { kicker: 'Season’s greetings', greeting: 'Happy New Year, Ghana.' };
    default: return { kicker: 'Season’s greetings', greeting: 'Merry Christmas, Ghana.' };
  }
}

function useOnScreen(ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([entry]) => { if (entry.isIntersecting) { el.setAttribute('data-xh-visible', ''); io.disconnect(); } });
    io.observe(el);
    return () => io.disconnect();
  }, [ref]);
}

/* ───────────────────────── Hero ───────────────────────── */

function Hero({ status, purchasesOpen, recovery }: { status: SeasonStatus; purchasesOpen: boolean; recovery: boolean }) {
  // Only networks the Service Control Center has not paused are listed as available.
  const serviceStatus = useServiceStatus();
  const available = recovery ? NETWORKS.map(n => n.label) : [...NETWORKS.filter(n => !serviceControl('data', n.id, serviceStatus)?.blocksPurchases).map(n => n.label), 'Order tracking'];
  const { setActivePage } = useApp();
  const ref = useRef<HTMLElement>(null);
  useOnScreen(ref);
  const compact = useMedia('(max-width: 599px)');
  const [settled] = useState(() => seenThisVisit('hero') || prefersReducedMotion());
  useEffect(() => {
    if (settled) return;
    const timer = window.setTimeout(() => markSeen('hero'), 2800);
    return () => window.clearTimeout(timer);
  }, [settled]);
  const words = heroWords(status.phase);
  // The calendar on the gift tag is decoration only: it links nowhere.
  const { big, small } = seasonCountdown(status);
  const go = (page: 'orders' | 'data') => (e: React.MouseEvent) => { if (!plain(e)) return; e.preventDefault(); setActivePage(page); };
  return (
    <section ref={ref} className="xh-hero xd-hero" data-phase={status.phase} data-xh-settled={settled ? '' : undefined} aria-labelledby="xd-hero-title">
      <div className="xh-hero-atmos" aria-hidden="true" />
      <div className="xh-wrap xh-hero-grid">
        <div className="xh-hero-greet">
          <p className="xh-hero-kicker"><span lang="ak">Afehyia pa</span><i aria-hidden="true" />{words.kicker}</p>
          <p className="xh-hero-greeting">{words.greeting}</p>
        </div>
        <div className="xh-hero-stage">
          <HeroScene phase={status.phase} countBig={big} countSmall={small} layout={compact ? 'compact' : 'wide'} tokens={DATA_ONLY_TOKENS} />
          <p className="sr-only">{big} {small}.</p>
        </div>
        <div className="xh-hero-main">
          <h1 id="xd-hero-title" className="xh-hero-title">Data bundles.<br /><span>Stay connected.</span></h1>
          <p className="xh-hero-lede">{purchasesOpen
            ? 'Bundles for MTN, AirtelTigo and Telecel. Check the total before you pay, then follow every order to delivery.'
            : recovery ? 'Browse MTN, AirtelTigo and Telecel bundles. Need help with an existing order? Contact our support team.' : 'Browse MTN, AirtelTigo and Telecel bundles and this month’s prices, and follow any order you have already placed.'}</p>
          <div className="xh-hero-actions">
            <a href="/data" onClick={go('data')} className="mh-button xh-btn-primary">{purchasesOpen ? 'Buy Data' : 'Browse Data Bundles'}<ArrowRight className="w-4 h-4" aria-hidden /></a>
            {recovery ? <a href="/help" className="mh-button-secondary xh-btn-quiet">Get Support</a> : <a href="/orders#mh-track-order" onClick={e => { if (!plain(e)) return; e.preventDefault(); openTrackOrder(setActivePage); }} className="mh-button-secondary xh-btn-quiet">Track an Order</a>}
          </div>
          {/* While payments are paused, the status line under the header says so (App.tsx), once for the whole page. */}
          <ul className="xh-hero-live" aria-label={recovery ? 'Supported networks' : 'Available now'}>{available.map(item => <li key={item}><Check className="w-3.5 h-3.5" aria-hidden="true" />{item}</li>)}</ul>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────── December bundles: the velvet tray, the welcome invitation and the receipt ───────────────────────── */

const NETWORKS: { id: NetworkId; label: string }[] = [{ id: 'mtn', label: 'MTN' }, { id: 'airteltigo', label: 'AirtelTigo' }, { id: 'telecel', label: 'Telecel' }];
const NETWORK_IDS = NETWORKS.map((n) => n.id);
const STEP_ICONS: Record<StepIcon, typeof ReceiptText> = { receipt: ReceiptText, shield: ShieldCheck, track: PackageSearch, browse: LayoutList, pause: PauseCircle };

function FeaturedData({ purchasesOpen, recovery }: { purchasesOpen: boolean; recovery: boolean }) {
  const bundles = useDirectCatalog();
  const welcomeOffer = useWelcomeOffer(bundles);
  const { openCheckout, openDataPage, setActivePage, openAuth } = useApp();
  const snapshot = useServiceStatus(!recovery);
  // During offline recovery the global purchase gate is authoritative; a shipped or cached network pause is not live evidence.
  const serviceStatus = recovery ? { ...snapshot, controls: [] } : snapshot;
  const [network, setNetwork] = useOpenNetworkChoice<NetworkId>('data', NETWORK_IDS, serviceStatus);
  const incident = serviceControl('data', network, serviceStatus);
  const [instantAvailable, setInstantAvailable] = useState(false);
  useEffect(() => {
    if (recovery) return;
    let on = true;
    getInstantBundlesOnServer().then(res => { if (on && res.success && res.available && res.products.length > 0) setInstantAvailable(true); }).catch(() => undefined);
    return () => { on = false; };
  }, [recovery]);
  const popular = bundles.filter(b => b.network === network && b.isPopular).slice(0, 4);
  const index = NETWORKS.findIndex(n => n.id === network);
  // Only while the server applies a campaign: its name and the largest Data saving it gives (never typed in).
  const campaign = recovery ? null : directCampaign();
  const steps = recovery ? [
    { icon: 'browse' as const, title: 'Explore data bundles', desc: 'Browse the reference packages while checkout is paused.' },
    { icon: 'pause' as const, title: 'Payments are temporarily paused', desc: 'No payment can be started right now.' },
    { icon: 'track' as const, title: 'Contact support', desc: 'Keep your existing order reference handy.' },
  ] : dataOnlySteps(purchasesOpen);
  return (
    <section className="xh-sec xh-data" aria-labelledby="xh-data-title">
      <div className="xh-wrap">
        <div className="xh-head">
          <div>
            <p className="xh-kicker">{campaign ? <>{campaign.title}{campaign.maxSavingPercent ? <> · Up to {campaign.maxSavingPercent}% off selected data bundles</> : null}</> : 'Data bundles'}</p>
            <h2 id="xh-data-title">Stay close <em>all season</em></h2>
            <p className="xh-head-lede">{purchasesOpen ? 'Pick a bundle. You confirm the recipient number and total before you pay.' : recovery ? 'Reference packages and prices only; current prices and availability will be confirmed when checkout reopens.' : 'Every price here is the current catalogue price. New payments are temporarily unavailable, so checkout will not start a payment.'}</p>
          </div>
        </div>
        <div className="xh-data-layout">
          <div className="xh-data-welcome">
            {!recovery && <WelcomeCard offer={welcomeOffer} bundles={bundles} catalogConfirmed={directCatalogConfirmed()} onCreateAccount={() => openAuth('signup')} headingId="xh-welcome-title" />}
          </div>
          <div className="xh-tray">
            <div className="xh-net" role="group" aria-label="Choose network" style={{ '--xh-i': index, '--net': GHANA_NETWORKS[network].brandColor } as React.CSSProperties}>
              <span className="xh-net-ribbon" aria-hidden="true" />
              {NETWORKS.map(({ id, label }) => (
                <button key={id} type="button" aria-pressed={network === id} onClick={() => setNetwork(id)} style={{ '--network-color': GHANA_NETWORKS[id].brandColor } as React.CSSProperties}>
                  <span className="xh-net-dot" style={{ backgroundColor: GHANA_NETWORKS[id].brandColor }} aria-hidden="true" />{label}
                  {serviceControl('data', id, serviceStatus)?.blocksPurchases && <span className="sr-only">, under maintenance</span>}
                </button>
              ))}
            </div>
            <div className="xh-bundles" key={network}>
              {popular.map(b => <CompactBundleRow key={b.id} bundle={b} directWelcomeOffer={recovery ? null : welcomeOffer} readOnly={recovery} onBuy={bundle => openCheckout(bundle)} />)}
              {incident?.blocksPurchases ? <ServiceInlineNotice control={incident}> Other networks are available.</ServiceInlineNotice>
                : popular.length === 0 && <p className="xh-empty" role="status">No popular bundles to show for this network. Browse all bundles to check availability.</p>}
            </div>
            <div className="xh-tray-foot">
              <button type="button" onClick={() => openDataPage('data', network)} className="xh-link">View all {GHANA_NETWORKS[network].name} bundles<ArrowRight className="w-4 h-4" aria-hidden /></button>
              {!recovery && instantAvailable && <button type="button" onClick={() => openDataPage('instant')} className="xh-instant"><Zap className="w-3.5 h-3.5" aria-hidden="true" />Browse Instant Bundles</button>}
            </div>
          </div>
          <aside className="xh-receipt" aria-labelledby="xh-receipt-title">
            <p className="xh-receipt-brand" aria-hidden="true">Mystery Hub · receipt</p>
            <h3 id="xh-receipt-title">{purchasesOpen ? 'How buying works' : 'How it works right now'}</h3>
            <ol>
              {steps.map(({ icon, title, desc }, i) => {
                const Icon = STEP_ICONS[icon];
                return <li key={title}><span className="xh-receipt-n" aria-hidden="true">{i + 1}</span><div><strong><Icon className="w-4 h-4" aria-hidden="true" />{title}</strong><p>{desc}</p></div></li>;
              })}
            </ol>
            {recovery ? <a href="/help" className="xh-receipt-link">Contact support<ArrowRight className="w-4 h-4" aria-hidden /></a> : <button type="button" onClick={() => openTrackOrder(setActivePage)} className="xh-receipt-link">Track an existing order<ArrowRight className="w-4 h-4" aria-hidden /></button>}
          </aside>
        </div>
      </div>
    </section>
  );
}

/* ───────────────────────── Help with orders, and the questions people ask now ───────────────────────── */

function Help({ purchasesOpen, recovery }: { purchasesOpen: boolean; recovery: boolean }) {
  const { setActivePage } = useApp();
  return (
    <section className="xh-sec xh-help" aria-labelledby="xh-help-title">
      <div className="xh-wrap xh-help-grid">
        <div className="xh-letter-card">
          <p className="xh-kicker xh-kicker-ink">Help when you need it</p>
          <h2 id="xh-help-title">Already placed an order?</h2>
          <p>{recovery ? 'Keep your order reference handy. Online order tracking is temporarily unavailable; contact our support team by WhatsApp or SMS.' : 'Keep your order reference handy. You can check its status and receipt any time, or contact our support team by WhatsApp or SMS.'}</p>
          <div className="xh-letter-actions">
            {!recovery && <button type="button" onClick={() => openTrackOrder(setActivePage)} className="mh-button xh-btn-primary">Track an Order<ArrowRight className="w-4 h-4" aria-hidden /></button>}
            <a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer" className="xh-btn-ink"><MessageCircle className="w-4 h-4" aria-hidden />WhatsApp Support<span className="sr-only"> (opens WhatsApp)</span></a>
            <a href={BUSINESS_CONFIG.contact.smsLink} className="xh-btn-ink"><MessageSquareText className="w-4 h-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}<span className="sr-only"> (opens your messages app)</span></a>
          </div>
          <p className="xh-letter-safety"><ShieldCheck className="w-4 h-4" aria-hidden="true" />Mystery Hub and its support team will never ask for your MoMo PIN.</p>
        </div>
        <div className="xh-faq">
          <div className="xh-head xh-head-tight">
            <div>
              <p className="xh-kicker">A little clarity goes a long way</p>
              <h2>Questions? <em>We’ve got answers.</em></h2>
            </div>
            <a href="/help" onClick={e => { if (!plain(e)) return; e.preventDefault(); setActivePage('help'); }} className="xh-link">View All FAQs<ArrowUpRight className="w-4 h-4" aria-hidden /></a>
          </div>
          <FaqAccordion questions={recovery ? [
            { id: 'payments-paused', question: 'Can I buy a bundle right now?', answer: 'New payments are temporarily unavailable. You can explore reference packages.' },
            { id: 'tracking', question: 'How can I track my order?', answer: 'Contact support with your order reference while online tracking is unavailable.' },
          ] : dataOnlyFaqs(purchasesOpen)} />
        </div>
      </div>
    </section>
  );
}

function SignOff({ christmas }: { christmas: boolean }) {
  return (
    <section className="xh-signoff" aria-label="Season’s greetings">
      <div className="xh-signoff-lights" aria-hidden="true">{Array.from({ length: 9 }, (_, i) => <i key={i} style={{ '--i': i } as React.CSSProperties} />)}</div>
      <p className="xh-signoff-line">{christmas ? 'Wishing you a wonderful Christmas.' : 'Wishing you a happy New Year.'}</p>
      <p className="xh-signoff-from">With love from Mystery Hub, Ghana. <span lang="ak">Afehyia pa!</span></p>
    </section>
  );
}

export function DataOnlyChristmasHome({ status }: { status: SeasonStatus }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(loadSeasonalSerif, []);
  useReveal(root, 'guest-data-only');
  const purchasesOpen = usePurchasesOpen();
  const databaseAvailable = useDatabaseAvailable();
  const { provisionalAccounts } = useOperatingMode();
  const recovery = !databaseAvailable || Boolean(provisionalAccounts);
  const christmas = isChristmasTime(status);
  return (
    <div ref={root} className="xh-home xd-home" data-phase={status.phase}>
      <Hero status={status} purchasesOpen={purchasesOpen && !recovery} recovery={recovery} />
      <FeaturedData purchasesOpen={purchasesOpen && !recovery} recovery={recovery} />
      {!recovery && <div className="xh-wrap my-8 empty:hidden"><InstallAppPromo /></div>}
      <Help purchasesOpen={purchasesOpen && !recovery} recovery={recovery} />
      <SignOff christmas={christmas} />
    </div>
  );
}

export default DataOnlyChristmasHome;
