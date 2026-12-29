import { useToolsVisibility } from '../../tools/routes';
import React, { useEffect, useRef, useState } from 'react';
import { FileStack, CodeXml, ChevronDown, CircleHelp, Download, Home, LayoutDashboard, LogOut, Mail, Menu, MessageCircle, PackageSearch, ReceiptText, User as UserIcon, Wifi, X, type LucideIcon } from 'lucide-react';
import { BrandLogo } from './BrandLogo';
import { ShareAppButton } from '../app/ShareAppButton';
import { openNotificationSettings } from '../pwa/NotificationsEntry';
import { useApp, ROUTE_PATH_MAP } from '../../context/AppContext';
import { useDatabaseAvailable, useOperatingMode } from '../../context/OperatingMode';
import { Seasonal, SeasonalShell } from '../../seasonal/Seasonal';
import { BUSINESS_CONFIG } from '../../config/business';
import { useOverlayLock } from '../../utils/overlayStack';
import { formatGhanaPhone } from '../../utils/checkoutRecovery';
import type { ActivePage } from '../../types';
import { openTrackOrder, revealOnPage } from '../../utils/revealOnPage';

/**
 * Navigation while the public scope is Data only (emergency operating mode, docs/emergency-data-only.md).
 *
 * The approved header design (Navbar): sticky and blurred, the seasonal lights and logo hat while a season applies, an
 * underlined current page, the account menu from 1024px and one menu button below it, plus the phone tab bar. Every
 * destination here is open in Data-only mode (App.tsx sends anything else home); nothing suspended is named or linked.
 */

type Destination = { key: string; label: string; Icon: LucideIcon; page: ActivePage; href: string; track?: boolean };
const DESTINATIONS: Destination[] = [
  { key: 'home', label: 'Home', Icon: Home, page: 'home', href: ROUTE_PATH_MAP.home },
  { key: 'data', label: 'Data Bundles', Icon: Wifi, page: 'data', href: ROUTE_PATH_MAP.data },
  { key: 'orders', label: 'My Orders', Icon: ReceiptText, page: 'orders', href: ROUTE_PATH_MAP.orders },
  { key: 'track', label: 'Track Order', Icon: PackageSearch, page: 'orders', href: `${ROUTE_PATH_MAP.orders}#mh-track-order`, track: true },
  { key: 'help', label: 'Help & Support', Icon: CircleHelp, page: 'help', href: ROUTE_PATH_MAP.help },
  { key: 'app', label: 'Get the app', Icon: Download, page: 'app', href: ROUTE_PATH_MAP.app },
];

/** `page` is the page App renders (a suspended address shows Home), so the current-page mark always matches it. */
export function DataOnlyNavigation({ page: activePage }: { page: ActivePage }) {
  const tools = useToolsVisibility();
  const { setActivePage, user, openAuth, openAccount, logoutUser } = useApp();
  const databaseAvailable = useDatabaseAvailable();
  const [menuOpen, setMenuOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const headerRef = useRef<HTMLElement>(null);
  const menuTrigger = useRef<HTMLButtonElement>(null);
  const accountTrigger = useRef<HTMLButtonElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);

  // The phone menu is a blocking overlay (as in Navbar): the page stays still, the rest is inert, and it closes on
  // Escape, Back, a tap on the scrim, any navigation, or when the window grows to the desktop header.
  useOverlayLock(menuOpen, headerRef);
  useEffect(() => {
    if (!menuOpen) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => setMenuOpen(false);
    const onWidth = () => { if (desktop.matches) close(); };
    const onBack = () => { close(); menuTrigger.current?.focus(); };
    desktop.addEventListener('change', onWidth);
    window.addEventListener('popstate', onBack);
    document.documentElement.classList.add('mh-menu-open');
    return () => { desktop.removeEventListener('change', onWidth); window.removeEventListener('popstate', onBack); document.documentElement.classList.remove('mh-menu-open'); };
  }, [menuOpen]);
  useEffect(() => {
    if (!accountOpen) return;
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => setAccountOpen(false);
    const onWidth = () => { if (!desktop.matches) close(); };
    const onDown = (event: MouseEvent) => { if (!accountRef.current?.contains(event.target as Node)) close(); };
    desktop.addEventListener('change', onWidth);
    window.addEventListener('popstate', close);
    document.addEventListener('mousedown', onDown);
    return () => { desktop.removeEventListener('change', onWidth); window.removeEventListener('popstate', close); document.removeEventListener('mousedown', onDown); };
  }, [accountOpen]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(open => { if (open) menuTrigger.current?.focus(); return false; });
      setAccountOpen(open => { if (open) accountTrigger.current?.focus(); return false; });
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);
  // Signing in or out changes what the menus hold; never leave one open across that change.
  useEffect(() => { setMenuOpen(false); setAccountOpen(false); }, [user?.id]);

  const closeMenus = () => { setMenuOpen(false); setAccountOpen(false); };
  const go = (destination: Destination) => {
    closeMenus();
    if (destination.track) openTrackOrder(setActivePage);
    else setActivePage(destination.page);
  };
  const follow = (event: React.MouseEvent<HTMLAnchorElement>, destination: Destination) => {
    if (modified(event)) return;
    event.preventDefault();
    go(destination);
  };
  // "Track Order" is an action on the Orders page, so the page link (My Orders) carries the current-page mark.
  const isCurrent = (destination: Destination) => !destination.track && activePage === destination.page;
  const isAdmin = user?.role === 'admin';
  const firstName = user?.name ? user.name.split(' ')[0] : 'Member';
  const initial = user?.name ? user.name.charAt(0).toUpperCase() : 'M';
  const subtext = user?.phone ? formatGhanaPhone(user.phone) : user?.email || '';
  const showAccount = (trigger: React.RefObject<HTMLButtonElement | null>) => { trigger.current?.focus(); closeMenus(); openAccount(); };
  const openAdmin = () => { closeMenus(); setActivePage('admin'); };
  const signOut = () => { closeMenus(); logoutUser(); };
  const menuItem = 'flex w-full min-h-11 items-center gap-3 px-4 text-left hover:bg-slate-800/80 hover:text-white';

  return (
    <header ref={headerRef} className="sticky top-0 z-40 border-b border-slate-800/80 bg-[#0a0e11]/90 backdrop-blur-md">
      <Seasonal slot="header" />
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6 lg:px-4 xl:px-8">
        <a href="/" onClick={event => follow(event, DESTINATIONS[0])} aria-label="Mystery Hub Homepage"
          className="relative inline-flex shrink-0 items-center rounded-lg transition-transform focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00c365] active:scale-95">
          <BrandLogo size="sm" priority="high" wordmarkClassName="max-sm:text-sm whitespace-nowrap sm:!text-lg" />
          <SeasonalShell slot="logo-hat" />
        </a>

        <nav aria-label="Main" className="hidden items-center gap-2 text-xs xl:text-sm xl:gap-5 font-medium text-slate-300 lg:flex">
          {DESTINATIONS.map(destination => {
            const current = isCurrent(destination);
            return (
              <a key={destination.key} href={destination.href} onClick={event => follow(event, destination)} aria-current={current ? 'page' : undefined}
                className={`relative flex min-h-11 items-center whitespace-nowrap transition-colors ${current ? 'font-semibold text-white' : 'text-slate-300 hover:text-white'}`}>
                {destination.label}
                {current && <span className="absolute bottom-0 left-0 right-0 h-0.5 rounded-full bg-[#00c365] shadow-[0_0_8px_rgba(0,195,101,0.6)]" aria-hidden="true" />}
              </a>
            );
          })}
          {tools && <a className="inline-flex items-center gap-1 whitespace-nowrap min-h-11 text-emerald-300" href="/tools"><FileStack aria-hidden="true" size={16}/>Free Tools</a>}
          <a className="inline-flex items-center gap-1 min-h-11 text-emerald-300" href="/developers"><CodeXml size={16}/>Developers</a>
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {user ? (
            <div className="relative hidden lg:block" ref={accountRef}>
              <button ref={accountTrigger} type="button" onClick={() => { setMenuOpen(false); setAccountOpen(open => !open); }}
                aria-label="Account navigation" aria-controls="data-account-navigation" aria-expanded={accountOpen}
                className="flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-xl border border-slate-800 bg-slate-900/90 px-3 py-1.5 text-xs text-slate-200 transition-all hover:border-slate-700 hover:bg-slate-800/90 focus:outline-none focus:ring-1 focus:ring-[#00c365]">
                <span className="flex h-5 w-5 items-center justify-center rounded-full bg-[#00c365]/20 text-[10px] font-bold text-[#00c365]" aria-hidden="true">{initial}</span>
                <span className="max-w-[110px] truncate font-medium">{firstName}</span>
                <ChevronDown className={`h-3.5 w-3.5 text-slate-400 transition-transform ${accountOpen ? 'rotate-180' : ''}`} aria-hidden="true" />
              </button>
              {accountOpen && (
                <div id="data-account-navigation" role="region" aria-label="Account shortcuts" className="absolute right-0 z-50 mt-2 max-h-[calc(100dvh-5rem)] w-64 overflow-auto rounded-2xl border border-slate-700/80 bg-[#0f151b] py-2 text-sm text-slate-200 shadow-2xl">
                  <div className="flex items-center gap-3 border-b border-slate-800 px-4 py-3">
                    <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#00c365]/20 text-sm font-bold text-[#00c365]" aria-hidden="true">{initial}</span>
                    <div className="min-w-0"><p className="truncate text-sm font-bold text-white">{user.name}</p>{subtext && <p className="truncate text-xs text-slate-400">{subtext}</p>}</div>
                  </div>
                  <ul className="py-1">
                    <li><button type="button" onClick={() => go(DESTINATIONS[2])} aria-current={activePage === 'orders' ? 'page' : undefined} className={`${menuItem} aria-[current=page]:text-[#00c365]`}><ReceiptText className="h-4 w-4 text-sky-400" aria-hidden="true" />My Orders</button></li>
                    <li><button type="button" onClick={() => showAccount(accountTrigger)} className={menuItem}><UserIcon className="h-4 w-4" aria-hidden="true" />My Account</button></li>
                    {isAdmin && <li><button type="button" onClick={openAdmin} className={menuItem}><LayoutDashboard className="h-4 w-4 text-emerald-300" aria-hidden="true" />Admin</button></li>}
                  </ul>
                  <div className="border-t border-slate-800 pt-1"><ShareAppButton onDone={closeMenus} className={menuItem} />
                    <button type="button" onClick={signOut} className="flex w-full min-h-11 items-center gap-3 px-4 text-left text-rose-400 transition-colors hover:bg-rose-500/10 hover:text-rose-300"><LogOut className="h-4 w-4" aria-hidden="true" />Sign Out</button>
                  </div>
                </div>
              )}
            </div>
          ) : databaseAvailable && (
            <>
              <button type="button" onClick={() => openAuth('login')} className="mh-login hidden whitespace-nowrap min-h-11 items-center px-3 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:text-white sm:inline-flex">Sign In</button>
              <button type="button" onClick={() => openAuth('signup')} className="mh-signup min-h-11 whitespace-nowrap rounded-xl bg-[#00c365] px-3 py-1.5 text-xs font-semibold text-black shadow-[0_0_15px_rgba(0,195,101,0.25)] transition-all hover:bg-[#00e575] active:scale-95 sm:px-4 sm:py-2">Create Account</button>
            </>
          )}

          <button ref={menuTrigger} type="button" onClick={() => { setAccountOpen(false); setMenuOpen(open => !open); }}
            aria-expanded={menuOpen} aria-controls="mobile-menu"
            aria-label={user ? (menuOpen ? 'Close account menu' : 'Open account menu') : (menuOpen ? 'Close menu' : 'Open menu')}
            className={`mh-menu-trigger flex min-h-11 min-w-11 items-center justify-center gap-1.5 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-[#00c365] lg:hidden ${user ? 'border border-slate-800 bg-slate-900/90 pl-1.5 pr-2 text-slate-200 hover:border-slate-700' : 'p-2 text-slate-400 hover:text-white'}`}>
            {user && <span className="flex h-6 w-6 items-center justify-center rounded-full bg-[#00c365]/20 text-[11px] font-bold text-[#00c365]" aria-hidden="true">{initial}</span>}
            {menuOpen ? <X className="h-5 w-5" aria-hidden="true" /> : <Menu className="h-5 w-5" aria-hidden="true" />}
          </button>
        </div>
      </div>

      {menuOpen && (
        <div className="mh-mobile-menu lg:hidden">
          <nav id="mobile-menu" aria-label={user ? 'Account and site menu' : 'Site menu'} className="mh-mobile-menu-panel border-b border-slate-800 bg-[#0c1116] px-4 pb-5 pt-3">
            <SeasonalShell slot="menu-header" />
            <div className="mx-auto max-w-2xl space-y-4">
              {user && (
                <div className="flex items-center gap-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3">
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#00c365]/20 text-sm font-bold text-[#00c365]" aria-hidden="true">{initial}</span>
                  <div className="min-w-0"><p className="truncate text-sm font-bold text-white">{user.name}</p>{subtext && <p className="truncate text-xs text-slate-400">{subtext}</p>}</div>
                </div>
              )}
              <div className="grid gap-4 md:grid-cols-2">
                <section aria-labelledby="data-menu-site">
                  <h2 id="data-menu-site" className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">Data and orders</h2>
                  <ul className="space-y-0.5">
                    {tools && <li><a href="/tools" className="mh-menu-link flex min-h-11 items-center gap-3 px-3 text-sm text-emerald-300"><FileStack aria-hidden="true" size={16}/>Free Tools</a></li>}
                    <li><a href="/developers" className="mh-menu-link flex min-h-11 items-center gap-3 px-3 text-sm text-emerald-300"><CodeXml size={16}/>Developers</a></li>
                    {DESTINATIONS.map(destination => {
                      const current = isCurrent(destination);
                      return <li key={destination.key}>
                        <a href={destination.href} onClick={event => follow(event, destination)} aria-current={current ? 'page' : undefined}
                          className={`mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium transition-colors ${current ? 'bg-[#00c365]/10 font-semibold text-[#00c365]' : 'text-slate-200 hover:bg-slate-900 hover:text-white'}`}>
                          <destination.Icon className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">{destination.label}</span>
                        </a>
                      </li>;
                    })}
                  </ul>
                </section>
                <section aria-labelledby="data-menu-help">
                  <h2 id="data-menu-help" className="px-3 pb-1 text-[11px] font-semibold uppercase tracking-wider text-slate-400">{user ? 'Account & support' : 'Support'}</h2>
                  <ul className="space-y-0.5">
                    {user && <li><button type="button" onClick={() => showAccount(menuTrigger)} className="mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-slate-200 hover:bg-slate-900"><UserIcon className="h-4 w-4 shrink-0" aria-hidden="true" />My Account</button></li>}
                    {isAdmin && <li><button type="button" onClick={openAdmin} className="mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-slate-200 hover:bg-slate-900"><LayoutDashboard className="h-4 w-4 shrink-0" aria-hidden="true" />Admin</button></li>}
                    <li><a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer" className="mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-200 hover:bg-slate-900"><MessageCircle className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">WhatsApp support</span><span className="sr-only"> (opens WhatsApp)</span></a></li>
                    <li><a href={BUSINESS_CONFIG.contact.emailLink} className="mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-200 hover:bg-slate-900"><Mail className="h-4 w-4 shrink-0" aria-hidden="true" /><span className="min-w-0 flex-1 truncate">Email support</span></a></li>
                    <li><ShareAppButton onDone={closeMenus} className="mh-menu-link flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-sm font-medium text-slate-200 hover:bg-slate-900" /></li>
                    {user && <li className="mt-1 border-t border-slate-800 pt-1"><button type="button" onClick={signOut} className="flex w-full min-h-11 items-center gap-3 rounded-xl px-3 text-left text-sm font-medium text-rose-300 hover:bg-rose-500/10"><LogOut className="h-4 w-4" aria-hidden="true" />Sign Out</button></li>}
                  </ul>
                </section>
              </div>
              {databaseAvailable && !user && (
                <div className="mh-menu-auth flex gap-2 border-t border-slate-800 pt-3">
                  <button type="button" onClick={() => { setMenuOpen(false); openAuth('login'); }} className="mh-login min-h-11 flex-1 rounded-xl bg-slate-900 text-center text-sm font-medium text-slate-200">Sign In</button>
                  <button type="button" onClick={() => { setMenuOpen(false); openAuth('signup'); }} className="mh-signup min-h-11 flex-1 rounded-xl bg-[#00c365] text-center text-sm font-semibold text-black">Create Account</button>
                </div>
              )}
            </div>
          </nav>
          <div className="mh-mobile-menu-scrim" aria-hidden="true" onClick={() => { setMenuOpen(false); menuTrigger.current?.focus(); }} />
        </div>
      )}
    </header>
  );
}

/** A click that asks the browser for a new tab or window (modifier key or middle button), which SPA links leave alone. */
export const modified = (event: React.MouseEvent) => event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0;

const TABS: { key: string; label: string; Icon: LucideIcon; page: ActivePage }[] = [
  { key: 'home', label: 'Home', Icon: Home, page: 'home' },
  { key: 'data', label: 'Data', Icon: Wifi, page: 'data' },
  { key: 'orders', label: 'Orders', Icon: ReceiptText, page: 'orders' },
  { key: 'help', label: 'Help', Icon: CircleHelp, page: 'help' },
];

/** The phone tab bar (<768px) in Data-only mode: the approved bar's design with the four open destinations. */
export function DataOnlyMobileNav({ page: activePage }: { page: ActivePage }) {
  const { setActivePage, isCheckoutOpen, isStatusModalOpen, isAuthModalOpen, isAccountOpen } = useApp();
  // Never cover a payment review, receipt, sign-in or account sheet: those surfaces own the bottom of the screen.
  if (isCheckoutOpen || isStatusModalOpen || isAuthModalOpen || isAccountOpen) return null;
  return (
    <nav aria-label="Mobile Navigation" className="mh-bottom-nav fixed bottom-0 left-0 right-0 z-40 max-w-full overflow-hidden pb-[env(safe-area-inset-bottom,0px)] md:hidden">
      <div className="mh-bottom-nav-row mx-auto grid w-full max-w-md grid-cols-4">
        {TABS.map(tab => {
          const current = activePage === tab.page;
          return (
            <a key={tab.key} href={ROUTE_PATH_MAP[tab.page]} aria-current={current ? 'page' : undefined} className="mh-bottom-nav-item"
              onClick={event => { if (modified(event)) return; event.preventDefault(); setActivePage(tab.page); }}>
              <span className="mh-bottom-nav-indicator" aria-hidden="true"><tab.Icon className="mh-bottom-nav-icon" strokeWidth={current ? 2.25 : 1.85} aria-hidden /></span>
              <span className="mh-bottom-nav-label">{tab.label}</span>
            </a>
          );
        })}
      </div>
    </nav>
  );
}

/** The ordinary footer in Data-only mode (the seasonal one replaces it while a season applies). */
export function DataOnlyFooter() {
  const tools = useToolsVisibility();
  const { setActivePage } = useApp();
  const { newPaystackPayments, provisionalAccounts } = useOperatingMode();
  const notificationAccess = useDatabaseAvailable() && !provisionalAccounts;
  const { contact } = BUSINESS_CONFIG;
  const year = new Date().getFullYear();
  const link = (event: React.MouseEvent<HTMLAnchorElement>, destination: Destination) => {
    if (modified(event)) return;
    event.preventDefault();
    if (destination.track) openTrackOrder(setActivePage); else setActivePage(destination.page);
  };
  return (
    <footer className="mt-12 border-t border-slate-800/80 bg-[#070b0e] pb-[calc(5rem+env(safe-area-inset-bottom,0px))] text-sm text-slate-300 md:pb-0">
      <div className="mx-auto grid max-w-7xl gap-8 px-4 py-10 sm:px-6 md:grid-cols-[1.3fr_1fr_1fr] lg:px-8">
        <div className="space-y-3">
          <BrandLogo size="sm" />
          <p className="max-w-sm text-slate-400">Mobile data bundles for MTN, AirtelTigo and Telecel, with every order tracked from payment to delivery.</p>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <a href={contact.whatsappChannelUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center hover:text-emerald-300">WhatsApp Channel</a>
            <a href={contact.telegramChannelUrl} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center hover:text-emerald-300">Telegram</a>
            <ShareAppButton className="inline-flex min-h-11 items-center gap-2 hover:text-emerald-300" />
            {notificationAccess && <button type="button" className="inline-flex min-h-11 items-center hover:text-emerald-300" onClick={openNotificationSettings}>Notifications</button>}
          </div>
          <p className="text-xs text-slate-500">{newPaystackPayments ? 'Payments are handled by Paystack. Never share your MoMo PIN.' : 'New payments are temporarily unavailable. Order tracking and support remain open.'}</p>
        </div>
        <nav aria-label="Footer">
          <h2 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Data and orders</h2>
          <ul className="space-y-0.5">
            {tools && <li><a href="/tools" className="inline-flex min-h-11 items-center hover:text-emerald-300">Free Tools</a></li>}
            <li><a href="/developers" className="inline-flex min-h-11 items-center hover:text-emerald-300">Developers</a></li>
            {DESTINATIONS.slice(1).map(destination => <li key={destination.key}><a href={destination.href} onClick={event => link(event, destination)} className="inline-flex min-h-11 items-center hover:text-emerald-300">{destination.label}</a></li>)}
          </ul>
        </nav>
        <section aria-labelledby="data-footer-support">
          <h2 id="data-footer-support" className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Support</h2>
          <ul className="space-y-0.5">
            <li><a className="inline-flex min-h-11 items-center hover:text-emerald-300" href={contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer">WhatsApp {contact.supportWhatsAppDisplay}<span className="sr-only"> (opens WhatsApp)</span></a></li>
            <li><a className="inline-flex min-h-11 items-center hover:text-emerald-300" href={contact.smsLink}>SMS {contact.supportSmsDisplay}</a></li>
            <li><a className="inline-flex min-h-11 items-center hover:text-emerald-300" href={contact.emailLink}>{contact.supportEmail}</a></li>
          </ul>
        </section>
      </div>
      <div className="border-t border-slate-800/80">
        <p className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-4 gap-y-1 px-4 py-4 text-xs text-slate-500 sm:px-6 lg:px-4 xl:px-8">
          <span>© {year} Mystery Hub · {contact.supportLocation}</span>
          <a className="inline-flex min-h-11 items-center hover:text-emerald-300" href="/help#privacy" onClick={event => { if (modified(event)) return; event.preventDefault(); revealOnPage(setActivePage, 'help', 'privacy'); }}>Privacy</a>
          <a className="inline-flex min-h-11 items-center hover:text-emerald-300" href="/admin" onClick={event => { if (modified(event)) return; event.preventDefault(); setActivePage('admin'); }}>Staff Portal</a>
        </p>
      </div>
    </footer>
  );
}
