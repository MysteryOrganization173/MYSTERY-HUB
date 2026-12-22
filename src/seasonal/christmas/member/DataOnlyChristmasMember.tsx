import React, { useEffect, useRef } from 'react';
import './member.css';
import '../kit/kit.css';
import './dataOnlyMember.css';
import { AlertTriangle, ArrowRight, Check, MessageCircle, MessageSquareText, PackageSearch, RefreshCw, RotateCcw, Sparkles, Wifi } from 'lucide-react';
import type { AuthenticatedCustomerOrderDetails } from '../../../../server/types/orders';
import type { SeasonStatus } from '../../../../shared/seasonal';
import { formatGhs } from '../../../../shared/money';
import { BUSINESS_CONFIG } from '../../../config/business';
import { openNetworksLabel, pausedLabel, useServiceStatus } from '../../../hooks/useServiceStatus';
import { directCatalogConfirmed, useDirectCatalog } from '../../../hooks/useDirectCatalog';
import { useWelcomeOffer } from '../../../hooks/useWelcomeOffer';
import { memberOrderLabel, memberOrderNext, memberOrderSelection, memberOrderSteps, memberOrderTone, memberReorder } from '../../../utils/memberHomePresentation';
import { NETWORKS, orderTitle } from '../../../components/home/MemberHomeView';
import type { DataOnlyMemberProps } from '../../../components/home/dataOnlyContent';
import { isChristmasTime, seasonCountdown } from '../copy';
import { loadSeasonalSerif } from '../font';
import { press, pressEnd, useReveal } from '../kit/motion';
import { WelcomeCard } from '../kit/WelcomeCard';
import { InstallAppPromo } from '../../../components/pwa/InstallAppPromo';
import { MemberGift, MemberLights, type GiftLook } from './memberArt';
import { MEMBER_LINE, memberSignoff, orderWhen } from './memberCopy';

/**
 * The signed-in customer's Christmas homepage while the public scope is Data only (emergency operating mode).
 *
 * The approved member design (ChristmasMemberView): the customer's name and the season's greeting, the wrapped gift with
 * their name on its tag, their real latest order and recent activity, and the Welcome invitation for an account with
 * no orders. It receives only the account's recent orders (read once by DataOnlyHome); there is no Wallet, website,
 * Earn, Marketplace or Mystery AI here, and nothing can start a payment: "Buy again" (shown only while payments are
 * open) opens the checkout review, as everywhere else.
 */

const network = (id: string | null | undefined) => NETWORKS.find(n => n.id === id);
const giftLook = (status: SeasonStatus): GiftLook => status.phase === 'christmas-day' ? 'christmas-day' : isChristmasTime(status) ? 'christmas' : 'new-year';
const giftPress = (e: React.PointerEvent<HTMLElement>) => { if (!e.currentTarget.hasAttribute('data-press')) press(e); };

function MemberWelcomeOffer() {
  const bundles = useDirectCatalog();
  const offer = useWelcomeOffer(bundles);
  return <WelcomeCard offer={offer} bundles={bundles} catalogConfirmed={directCatalogConfirmed()} headingId="xm-welcome-offer" />;
}

function OrderSpotlight({ order, view }: { order: AuthenticatedCustomerOrderDetails; view: DataOnlyMemberProps }) {
  const tone = memberOrderTone(order), steps = memberOrderSteps(order), again = memberReorder(order), net = network(order.network), when = orderWhen(order.created_at);
  const canBuyAgain = Boolean(view.actions.buyAgain && again && again.mode === 'data');
  const checking = view.buyAgainPending === order.public_reference;
  const heading = tone === 'attention' ? 'Needs attention' : tone === 'active' ? 'Order to follow' : 'Latest order';
  return (
    <section aria-labelledby="xm-order-heading" className={`xm-order is-${tone}`}>
      <div className="xm-order-head">
        <h2 id="xm-order-heading">{tone === 'attention' && <AlertTriangle className="size-4" aria-hidden="true" />}{heading}</h2>
        <span className="xm-order-status">{tone === 'active' && <span className="xm-live-dot" aria-hidden="true" />}{tone === 'done' && <Check className="size-3.5" aria-hidden="true" />}{memberOrderLabel(order)}</span>
      </div>
      <div className="xm-order-body">
        <div className="min-w-0">
          <h3>{orderTitle(order)}</h3>
          <p className="xm-order-meta">{net && <i className="xm-net-dot" style={{ '--network': net.color } as React.CSSProperties} aria-hidden="true" />}{net && <span className="sr-only">{net.label} · </span>}{order.recipient_phone} · {order.public_reference}</p>
        </div>
        <p className="xm-order-amount">{formatGhs(order.amount)}{when && <time dateTime={order.created_at}>{when}</time>}</p>
      </div>
      {steps && <ol className="xm-steps" aria-label="Order progress">{steps.map(step => <li key={step.label} className={step.done ? 'is-done' : ''}><span aria-hidden="true" />{step.label}<span className="sr-only">{step.done ? ': complete' : ': not yet'}</span></li>)}</ol>}
      {tone !== 'done' && <p className="xm-order-next">{memberOrderNext(order)}</p>}
      <div className="xm-order-actions">
        {canBuyAgain && <button className="mh-button" onClick={() => view.actions.buyAgain!(order)} disabled={Boolean(view.buyAgainPending)} aria-busy={checking || undefined}><RotateCcw className={`size-4${checking ? ' animate-spin' : ''}`} aria-hidden="true" />{checking ? 'Checking…' : 'Buy again'}</button>}
        <button className={canBuyAgain || tone === 'attention' ? 'mh-button-secondary' : 'mh-button'} onClick={() => view.track(order)}>Track Order</button>
        {tone === 'attention' && <>
          <a className="xm-support" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" aria-hidden="true" />WhatsApp support</a>
          <a className="xm-support" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText className="size-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a>
        </>}
      </div>
    </section>
  );
}

export function DataOnlyChristmasMember({ view, status }: { view: DataOnlyMemberProps; status: SeasonStatus }) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(loadSeasonalSerif, []);
  useReveal(root, 'member-data-only');
  const { name, greeting, orders, loading, error, retry, actions, purchasesOpen } = view;
  const christmas = isChristmasTime(status);
  const { big, small } = seasonCountdown(status);
  const serviceStatus = useServiceStatus();
  const dataNetworks = openNetworksLabel('data', serviceStatus);
  const { latest, recent, prioritizesActive } = memberOrderSelection(orders);
  const tone = !loading && !error && latest ? memberOrderTone(latest) : null;
  const urgent = tone === 'attention' || tone === 'active';
  const firstPurchase = !loading && !error && !latest;
  const subline = tone === 'attention' ? 'One of your orders needs attention.' : tone === 'active' ? (prioritizesActive ? 'You have an order in progress.' : 'Your latest order is in progress.') : firstPurchase ? 'Welcome! Your orders will appear here.' : 'Your orders, in one place.';
  const spotlight = loading
    ? <section aria-label="Latest order" className="xm-order is-loading"><p role="status">Loading your orders…</p><span className="xm-skeleton" aria-hidden="true" /><span className="xm-skeleton is-short" aria-hidden="true" /></section>
    : error
      ? <section aria-label="Latest order" className="xm-order is-error"><p role="alert" className="xm-order-error"><RefreshCw className="size-4" aria-hidden="true" />Your orders are unavailable right now.</p><div className="xm-order-actions"><button className="mh-button-secondary" onClick={retry}>Try again</button><button className="xm-text-link" onClick={actions.orders}>Open My Orders<ArrowRight className="size-4" aria-hidden="true" /></button></div></section>
      : latest
        ? <OrderSpotlight order={latest} view={view} />
        : <section aria-labelledby="xm-order-heading" className="xm-order is-first">
            <div className="xm-order-head"><h2 id="xm-order-heading"><Sparkles className="size-4" aria-hidden="true" />Start here</h2></div>
            <p className="xm-first-title">{view.otherOrders === 'none' ? 'No orders on this account yet.' : 'No Data orders on this account yet.'}</p>
            <p className="xm-order-next">{purchasesOpen ? 'Choose a network to see its bundles. After you pay, you can follow the order right here.' : 'Choose a network to see its bundles and this month’s prices. New payments are temporarily unavailable.'}</p>
            <div className="xm-networks">{NETWORKS.map(n => <button key={n.id} onClick={() => actions.data(n.id)} style={{ '--network': n.color } as React.CSSProperties}><span aria-hidden="true" />{n.label}<span className="sr-only"> data bundles</span></button>)}</div>
          </section>;

  return (
    <div ref={root} className="xm-home xd-member" data-phase={status.phase}>
      <div className="xm-inner">
        <div className={`xm-dash${urgent ? ' is-urgent' : ''}`}>
          <header aria-label="Your account overview" className="xm-welcome" data-xh-reveal="welcome">
            <MemberLights newYear={!christmas} />
            <div className="xm-welcome-text">
              <p className="xm-welcome-kicker"><span lang="ak">Afehyia pa</span>{' '}<span>{greeting},</span></p>
              <h1 className="xm-welcome-name">{name}</h1>
              <p className="xm-welcome-sub">{subline}</p>
              {tone !== 'attention' && <p className="xm-welcome-season">{MEMBER_LINE[status.phase]}</p>}
            </div>
            <div className="xm-welcome-gift">
              <span className="xm-gift" onPointerDown={giftPress} onAnimationEnd={pressEnd} aria-hidden="true">
                <MemberGift look={giftLook(status)} />
                <span className="xm-gift-tag">For {name}</span>
              </span>
              <p className="xm-daycount"><b>{big}</b> {small}</p>
            </div>
          </header>

          {/* Data and the account's orders, as one deck. */}
          <div className="xm-deck">
            <section aria-label="Data and orders" className="xm-buy" data-xh-reveal="buy">
              <button className="xm-buy-tile is-data" onClick={() => actions.data()} onPointerDown={press} onAnimationEnd={pressEnd}>
                <span className="xm-buy-sheen" aria-hidden="true" />
                <span className="xm-buy-icon"><Wifi className="size-5" aria-hidden="true" /></span>
                <span className="xm-buy-text"><strong>{purchasesOpen ? 'Buy Data' : 'Data Bundles'}</strong><span>{purchasesOpen ? dataNetworks ?? pausedLabel('data', serviceStatus) : 'Browse bundles and prices'}</span></span>
                <ArrowRight className="xm-buy-arrow size-5" aria-hidden="true" />
              </button>
              <button className="xm-buy-tile is-airtime" onClick={actions.orders} onPointerDown={press} onAnimationEnd={pressEnd}>
                <span className="xm-buy-icon"><PackageSearch className="size-5" aria-hidden="true" /></span>
                <span className="xm-buy-text"><strong>My Orders</strong><span>Track and view receipts</span></span>
                <ArrowRight className="xm-buy-arrow size-5" aria-hidden="true" />
              </button>
            </section>
          </div>

          <div className="xm-spot">{spotlight}</div>

          <div className="xm-side">
            {firstPurchase
              ? <MemberWelcomeOffer />
              : <section aria-labelledby="xm-recent" className="xm-recent">
                  <div className="xm-receipt">
                    <div className="xm-section-head"><h2 id="xm-recent">Recent activity</h2><button onClick={actions.orders} className="xm-receipt-link">View all orders</button></div>
                    {loading ? <p role="status" className="xm-receipt-muted">Loading recent activity…</p>
                      : error ? <p className="xm-receipt-muted">Try again above, or <button className="xm-inline-link" onClick={actions.orders}>open My Orders</button>.</p>
                        : recent.length ? <ul>{recent.map(o => { const net = network(o.network), when = orderWhen(o.created_at); return (
                            <li key={o.public_reference}><button onClick={() => view.track(o)}>
                              <span className="xm-rc-dot" style={net ? { '--network': net.color } as React.CSSProperties : undefined} aria-hidden="true" />
                              <span className="xm-rc-main"><span className="xm-rc-title">{orderTitle(o)}</span><span className="xm-rc-ref">{o.public_reference}{when && <> · <time dateTime={o.created_at}>{when}</time></>}</span></span>
                              <span className="xm-rc-end"><span className="xm-rc-amount">{formatGhs(o.amount)}</span><span className={`xm-rc-status is-${memberOrderTone(o)}`}>{memberOrderLabel(o)}</span></span>
                            </button></li>); })}</ul>
                          : <p className="xm-receipt-muted">You’re all caught up. Other recent orders will appear here.</p>}
                  </div>
                </section>}
          </div>
        </div>

        <InstallAppPromo variant="compact" className="my-4" />
        <div className="xm-lower xd-member-lower">
          <section aria-labelledby="xm-help" className="xm-help">
            <div className="xm-help-text">
              <h2 id="xm-help">Need a hand?</h2>
              {view.otherOrders === 'open' && <p className="xd-member-other">Another order on your account is still being processed or needs a look. <button className="xm-inline-link" onClick={actions.orders}>Follow it in My Orders</button>.</p>}
              <p>For a question about an order, message support with its reference. We will never ask for your MoMo PIN.</p>
            </div>
            <div className="xm-help-actions">
              <a className="xm-help-wa" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer"><MessageCircle className="size-4" aria-hidden="true" />WhatsApp support</a>
              <a className="xm-help-wa" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText className="size-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a>
            </div>
          </section>
        </div>
      </div>

      <section className="xm-signoff" aria-label="Season’s greetings">
        <div className="xm-signoff-lights" aria-hidden="true">{Array.from({ length: 7 }, (_, i) => <i key={i} />)}</div>
        <p className="xm-signoff-line">{memberSignoff(status.phase, name)}</p>
        <p className="xm-signoff-from">With love from Mystery Hub, Ghana.</p>
      </section>
    </div>
  );
}

export default DataOnlyChristmasMember;
