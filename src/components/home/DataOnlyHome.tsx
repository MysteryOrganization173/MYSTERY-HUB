import React, { useEffect, useState } from 'react';
import './member-home.css';
import { AlertTriangle, ArrowRight, Check, MessageCircle, MessageSquareText, PackageSearch, RotateCcw, Sparkles, Wifi } from 'lucide-react';
import { useDatabaseAvailable, useOperatingMode } from '../../context/OperatingMode';
import { useApp } from '../../context/AppContext';
import { getAccountOrdersOnServer } from '../../services/apiClient';
import type { AuthenticatedCustomerOrderDetails } from '../../../server/types/orders';
import { BUSINESS_CONFIG } from '../../config/business';
import { formatGhs } from '../../../shared/money';
import { memberGreeting, memberOrderLabel, memberOrderNext, memberOrderSelection, memberOrderSteps, memberOrderTone, memberReorder, memberTrackingOrder } from '../../utils/memberHomePresentation';
import { openNetworksLabel, pausedLabel, useServiceStatus } from '../../hooks/useServiceStatus';
import { usePurchasesOpen } from '../../hooks/usePurchaseAvailability';
import { useBuyAgain } from '../../hooks/useBuyAgain';
import { directCatalogConfirmed, useDirectCatalog } from '../../hooks/useDirectCatalog';
import { useWelcomeOffer } from '../../hooks/useWelcomeOffer';
import { useSeason } from '../../seasonal/SeasonProvider';
import { SeasonalDataOnlyHome, SeasonalDataOnlyMemberHome } from '../../seasonal/Seasonal';
import { FaqAccordion } from '../common/FaqAccordion';
import { WelcomeAdvert } from '../offers/WelcomeAdvert';
import { Hero } from './Hero';
import { InstallAppPromo } from '../pwa/InstallAppPromo';
import { HomeFeaturedData } from './HomeFeaturedData';
import { WhyMysteryHub } from './WhyMysteryHub';
import { NETWORKS, orderTitle } from './MemberHomeView';
import { dataOnlyFaqs, isDataOrder, type DataOnlyMemberProps } from './dataOnlyContent';
import { modified } from '../common/DataOnlyNavigation';

/**
 * The homepage while the public scope is Data only (emergency operating mode, see docs/emergency-data-only.md).
 *
 * - Signed-out visitors: the season's Data-only composition while a pack applies, otherwise (and if the seasonal chunk
 *   cannot load) the ordinary Data-only homepage below.
 * - Signed-in customers: their own name, Data orders and the permitted actions. The page reads their recent orders
 *   (GET /api/account/orders); "Buy again", offered only while payments are open, also asks for that order's reorder
 *   details (GET /api/account/orders/:reference/reorder, through useBuyAgain). Wallet, websites, referrals and every
 *   other suspended surface are never asked for. Orders of other kinds stay in My Orders, which the page points to.
 * - While the session is being checked, a quiet placeholder holds the page, so a returning customer never sees the guest
 *   homepage flash before their own.
 */
export function DataOnlyHome() {
  const {provisionalAccounts} = useOperatingMode();
  const databaseAvailable = useDatabaseAvailable();
  if (!databaseAvailable || provisionalAccounts) return <SeasonalDataOnlyHome publicOnly fallback={<DataOnlyGuestHome />} />;
  return <DataOnlyAccountHome />;
}

function DataOnlyAccountHome() {
  const { user, sessionToken, isAuthChecking } = useApp();
  const season = useSeason();
  if (isAuthChecking) {
    return season.shellActive
      ? <div className="mh-season-home-wait is-member" aria-busy="true"><p className="sr-only" role="status">Loading Mystery Hub…</p></div>
      : <div className="home-page"><div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-8"><div className="h-[320px] rounded-3xl bg-[#090d11] border border-slate-800/80 animate-pulse" aria-busy="true"><p className="sr-only" role="status">Loading Mystery Hub…</p></div></div></div>;
  }
  if (user && sessionToken) return <DataOnlyMemberDashboard key={sessionToken} />;
  return season.active ? <SeasonalDataOnlyHome fallback={<DataOnlyGuestHome />} /> : <DataOnlyGuestHome />;
}

/** The ordinary signed-out Data-only homepage, and the fallback for its seasonal version. */
export function DataOnlyGuestHome() {
  const databaseAvailable = useDatabaseAvailable();
  const { provisionalAccounts } = useOperatingMode();
  const purchasesOpen = usePurchasesOpen();
  const { setActivePage } = useApp();
  return (
    <div className="home-page space-y-0">
      <Hero dataOnly />
      {databaseAvailable && !provisionalAccounts && <><HomeFeaturedData /><div className="home-container home-install-band empty:hidden"><InstallAppPromo /></div></>}
      <div className="home-container home-help">
        <WhyMysteryHub />
        <section className="home-faq-preview" aria-labelledby="home-faq-heading">
          <div className="home-section-heading">
            <div>
              <p className="home-eyebrow">A little clarity goes a long way</p>
              <h2 id="home-faq-heading">Questions? We’ve got answers.</h2>
            </div>
            <a href="/help" onClick={event => { if (modified(event)) return; event.preventDefault(); setActivePage('help'); }} className="home-text-action">View All FAQs<ArrowRight size={17} aria-hidden="true" /></a>
          </div>
          <FaqAccordion questions={dataOnlyFaqs(purchasesOpen)} />
        </section>
      </div>
    </div>
  );
}

/** The year-round Welcome Offer for an account with no orders yet, from the same server eligibility as checkout. */
function MemberWelcomeChip() {
  const bundles = useDirectCatalog();
  const offer = useWelcomeOffer(bundles);
  return <WelcomeAdvert variant="chip" offer={offer} bundles={bundles} catalogConfirmed={directCatalogConfirmed()} />;
}

/** Reads this account's recent orders and hands the same props to either presentation. */
function DataOnlyMemberDashboard() {
  const { user, sessionToken, openDataPage, setActivePage, openOrderStatus } = useApp();
  const purchasesOpen = usePurchasesOpen();
  const [orders, setOrders] = useState<AuthenticatedCustomerOrderDetails[]>([]);
  const [loading, setLoading] = useState(true), [error, setError] = useState(false), [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true; setLoading(true); setError(false);
    getAccountOrdersOnServer(sessionToken!, 5).then(result => {
      if (!result.success || !Array.isArray(result.orders)) throw Error('Orders unavailable');
      if (active) setOrders(result.orders);
    }).catch(() => { if (active) setError(true); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [sessionToken, retry]);
  const { buyAgain, pending } = useBuyAgain();
  const firstPurchase = !loading && !error && orders.length === 0;
  const others = orders.filter(order => !isDataOrder(order));
  const view: DataOnlyMemberProps = {
    name: user?.name.trim().split(/\s+/)[0] || 'Member',
    greeting: memberGreeting(new Date().getHours()),
    orders: orders.filter(isDataOrder), loading, error, retry: () => setRetry(x => x + 1),
    otherOrders: !others.length ? 'none' : others.some(order => memberOrderTone(order) !== 'done') ? 'open' : 'settled',
    track: order => openOrderStatus(memberTrackingOrder(order)),
    purchasesOpen,
    actions: {
      data: network => openDataPage('data', network),
      orders: () => setActivePage('orders'),
      // Buy again opens the checkout review of today's version of a Data order (never a payment), only while payments are open.
      buyAgain: purchasesOpen ? order => { void buyAgain(order.public_reference); } : undefined,
    },
    buyAgainPending: pending,
    welcome: firstPurchase ? <MemberWelcomeChip /> : undefined,
  };
  return <SeasonalDataOnlyMemberHome view={view} fallback={<DataOnlyMemberView {...view} />} />;
}

function OrderCard({ order, view }: { order: AuthenticatedCustomerOrderDetails; view: DataOnlyMemberProps }) {
  const tone = memberOrderTone(order), steps = memberOrderSteps(order), again = memberReorder(order);
  const canBuyAgain = Boolean(view.actions.buyAgain && again && again.mode === 'data');
  const checking = view.buyAgainPending === order.public_reference;
  const heading = tone === 'attention' ? 'Needs attention' : tone === 'active' ? 'Order to follow' : 'Latest order';
  return <section aria-labelledby="member-order-heading" className={`member-order member-order-${tone}`}>
    <div className="member-order-head">
      <h2 id="member-order-heading">{tone === 'attention' && <AlertTriangle className="size-4" aria-hidden="true" />}{heading}</h2>
      <span className="member-order-status">{tone === 'active' && <span className="member-live-dot" aria-hidden="true" />}{tone === 'done' && <Check className="size-3.5" aria-hidden="true" />}{memberOrderLabel(order)}</span>
    </div>
    <div className="member-order-body">
      <div className="min-w-0"><h3>{orderTitle(order)}</h3><p className="member-order-meta">{order.recipient_phone} · {order.public_reference}</p></div>
      <p className="member-order-amount">{formatGhs(order.amount)}</p>
    </div>
    {steps && <ol className="member-steps" aria-label="Order progress">{steps.map(step => <li key={step.label} className={step.done ? 'is-done' : ''}><span aria-hidden="true" />{step.label}<span className="sr-only">{step.done ? ': complete' : ': not yet'}</span></li>)}</ol>}
    {tone !== 'done' && <p className="member-order-next">{memberOrderNext(order)}</p>}
    <div className="member-order-actions">
      {canBuyAgain && <button className="mh-button" onClick={() => view.actions.buyAgain!(order)} disabled={Boolean(view.buyAgainPending)} aria-busy={checking || undefined}><RotateCcw className={`size-4${checking ? ' animate-spin' : ''}`} aria-hidden="true" />{checking ? 'Checking…' : 'Buy again'}</button>}
      <button className={canBuyAgain || tone === 'attention' ? 'mh-button-secondary' : 'mh-button'} onClick={() => view.track(order)}>Track Order</button>
      {tone === 'attention' && <><a className="member-text-link" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" aria-hidden="true" />WhatsApp support</a><a className="member-text-link" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText className="size-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a></>}
    </div>
  </section>;
}

/** The ordinary signed-in Data-only homepage (the member homepage's layout and styles, with only Data and orders). */
export function DataOnlyMemberView(view: DataOnlyMemberProps) {
  const { name, greeting, orders, loading, error, retry, actions, purchasesOpen, welcome } = view;
  const { latest, recent, prioritizesActive } = memberOrderSelection(orders);
  const tone = !loading && !error && latest ? memberOrderTone(latest) : null;
  const serviceStatus = useServiceStatus();
  const dataNetworks = openNetworksLabel('data', serviceStatus);
  const urgent = tone === 'attention' || tone === 'active';
  const subline = tone === 'attention' ? 'One of your orders needs attention.' : tone === 'active' ? (prioritizesActive ? 'You have an order in progress.' : 'Your latest order is in progress.') : !loading && !error && !latest ? 'Welcome! Your orders will appear here.' : 'Your orders, in one place.';
  const spotlight = loading ? <section aria-label="Latest order" className="member-order member-order-loading"><p role="status">Loading your orders…</p><span className="member-skeleton" aria-hidden="true" /><span className="member-skeleton is-short" aria-hidden="true" /></section>
    : error ? <section aria-label="Latest order" className="member-order"><p role="alert" className="member-order-error">Your orders are unavailable right now.</p><div className="member-order-actions"><button className="mh-button-secondary" onClick={retry}>Try again</button><button className="member-text-link" onClick={actions.orders}>Open My Orders<ArrowRight className="size-4" aria-hidden="true" /></button></div></section>
    : latest ? <OrderCard order={latest} view={view} />
    : <section aria-labelledby="member-order-heading" className="member-order member-first">
        <div className="member-order-head"><h2 id="member-order-heading"><Sparkles className="size-4" aria-hidden="true" />Start here</h2>{welcome}</div>
        <p className="member-first-title">{view.otherOrders === 'none' ? 'No orders on this account yet.' : 'No Data orders on this account yet.'}</p>
        <p className="member-order-next">{purchasesOpen ? 'Choose a network to see its bundles. After you pay, you can follow the order right here.' : 'Choose a network to see its bundles and current prices. New payments are temporarily unavailable.'}</p>
        <div className="member-network-picks">{NETWORKS.map(n => <button key={n.id} onClick={() => actions.data(n.id)} style={{ '--network': n.color } as React.CSSProperties}><span aria-hidden="true" />{n.label}<span className="sr-only"> data bundles</span></button>)}</div>
      </section>;
  return <div className="member-home">
    <div className="member-home-inner">
      <header aria-label="Your account overview" className="member-home-top">
        <div className="member-greeting"><p>{greeting},</p><h1>{name}</h1><p className="member-sub">{subline}</p></div>
      </header>
      <div className={`member-home-primary${urgent ? ' is-urgent' : ''}`}>
        <section aria-label="Data and orders" className="member-buy">
          <button className="member-buy-tile member-buy-data" onClick={() => actions.data()}>
            <span className="member-buy-icon"><Wifi className="size-5" aria-hidden="true" /></span>
            <span className="member-buy-text"><strong>{purchasesOpen ? 'Buy Data' : 'Data Bundles'}</strong><span>{purchasesOpen ? dataNetworks ?? pausedLabel('data', serviceStatus) : 'Browse bundles and prices'}</span></span>
            <ArrowRight className="member-buy-arrow size-5" aria-hidden="true" />
          </button>
          <button className="member-buy-tile member-buy-airtime" onClick={actions.orders}>
            <span className="member-buy-icon"><PackageSearch className="size-5" aria-hidden="true" /></span>
            <span className="member-buy-text"><strong>My Orders</strong><span>Track and view receipts</span></span>
            <ArrowRight className="member-buy-arrow size-5" aria-hidden="true" />
          </button>
        </section>
        {spotlight}
      </div>
      <InstallAppPromo variant="compact" />
      <div className="member-lower">
        <section aria-labelledby="member-recent" className="member-recent"><div className="member-section-head"><h2 id="member-recent">Recent activity</h2><button onClick={actions.orders} className="member-text-link">View all orders</button></div>
          {loading ? <p role="status" className="member-muted">Loading recent activity…</p>
            : error ? <p className="member-muted">Try again above, or <button className="member-inline-link" onClick={actions.orders}>open My Orders</button>.</p>
            : recent.length ? <ul>{recent.map(o => <li key={o.public_reference}><button onClick={() => view.track(o)}><span className="min-w-0"><span className="member-recent-title">{orderTitle(o)}</span><span className="member-recent-ref">{o.public_reference}</span></span><span className="member-recent-end"><span className="tabular-nums">{formatGhs(o.amount)}</span><span className={`member-recent-status is-${memberOrderTone(o)}`}>{memberOrderLabel(o)}</span></span></button></li>)}</ul>
            : <p className="member-muted">You’re all caught up. Other recent orders will appear here.</p>}
        </section>
        <section aria-labelledby="member-help" className="member-help"><h2 id="member-help">Need a hand?</h2>{view.otherOrders === 'open' && <p className="member-order-next">Another order on your account is still being processed or needs a look. <button className="member-inline-link" onClick={actions.orders}>Follow it in My Orders</button>.</p>}<p>For a question about an order, message support with its reference. We will never ask for your MoMo PIN.</p>
          <div className="member-help-actions"><a className="member-text-link" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" aria-hidden="true" />WhatsApp support</a><a className="member-text-link" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText className="size-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a></div>
        </section>
      </div>
    </div>
  </div>;
}
