import {useWebsitePresentation} from './WebsitePresentation';
import {useDatabaseAvailable, useOperatingMode} from './OperatingMode';
import React, { createContext, useContext, useState, useEffect, useCallback, useRef } from 'react';
import { MarketplaceOverlay, MarketplaceOverlayKind, transitionMarketplaceOverlay, closeMarketplaceOverlayState } from '../utils/marketplaceOverlay';
import {
  ActivePage,
  DataBundle,
  OrderRecord,
  PaymentMethod,
  WebsiteTemplate,
  MarketplaceProduct,
  NetworkId,
  WebsiteSiteRecord,
  SafeEditorAiContext,
  WebsiteEditorSection,
} from '../types';
import { DATA_BUNDLES } from '../data/bundles';
import { purchasePaused } from '../hooks/useServiceStatus';
import { SafeUserProfile } from '../../server/types/auth';
import { getMeOnServer, logoutOnServer } from '../services/apiClient';
import { appendFeedback, shouldNotifyAuthTransition } from '../utils/authFeedback';
import { readAuthBootstrap } from '../utils/authStorage';
import { initReferralCapture, observeReferralNavigation } from '../utils/referralCapture';
import {
  ROUTE_PATH_MAP,
  getPageFromPath,
  normalizePathname,
  websiteEditorPath,
  safeEditorReturnPath,
} from '../utils/routing';
import { clearWebsiteStartIntent } from '../utils/websiteStartIntent';

export { ROUTE_PATH_MAP, getPageFromPath, normalizePathname, safeEditorReturnPath };

export interface WebsiteEditorLaunch {
  siteId: string;
  /** The session the website record was loaded with; another session never reuses it. */
  token: string | null;
  publish: boolean;
  /** V3.8: open this All Settings area straight away (a Business Workspace shortcut). */
  section?: WebsiteEditorSection;
}

interface ToastMessage {
  id: string;
  message: string;
  type: 'success' | 'info' | 'warning';
  key?: string;
}

/** Sections My Account can open at. */
export type AccountSection = 'notifications';

/**
 * What a live status check learned about one order. Only server status fields: never recipient, amount or other
 * owner details, so a masked public lookup can update an account order without overwriting what the owner may see.
 */
export interface OrderStatusUpdate {
  delayedStatus?: OrderRecord['delayedStatus'];
  serverStatus?: string;
  statusMessage?: string;
  manualReview?: boolean;
  customerResolution?: import('../../server/types/orderResolution').CustomerResolution;
  paymentBasis?: 'complimentary' | 'operator_recorded';
  marketplaceStatus?: string | null;
}

interface AppContextType {
  activePage: ActivePage;
  /** pushHistory false: the caller already set the address (e.g. /website-builder/designs). */
  setActivePage: (page: ActivePage, pushHistory?: boolean) => void;
  dataProductMode: 'data' | 'instant' | 'airtime';
  setDataProductMode: (mode: 'data' | 'instant' | 'airtime') => void;
  dataNetwork: NetworkId | 'all';
  setDataNetwork: (net: NetworkId | 'all') => void;
  openDataPage: (mode?: 'data' | 'instant' | 'airtime', network?: NetworkId | 'all') => void;
  checkoutBundle: DataBundle | null;
  checkoutInitialPhone?: string;
  openCheckout: (bundle: DataBundle, options?: { recipientPhone?: string }) => void;
  closeCheckout: () => void;
  isCheckoutOpen: boolean;
  orders: OrderRecord[];
  activeOrder: OrderRecord | null;
  openOrderStatus: (order: OrderRecord) => void;
  closeOrderStatus: () => void;
  isStatusModalOpen: boolean;
  createOrder: (
    bundle: DataBundle,
    phone: string,
    method?: PaymentMethod,
    paymentReference?: string,
    publicReference?: string
  ) => OrderRecord;
  updateOrderStatus: (
    orderId: string,
    status: OrderRecord['status'],
    extra?: OrderStatusUpdate
  ) => void;
  isAuthModalOpen: boolean;
  authMode: 'login' | 'signup';
  switchAuthMode: (mode: 'login' | 'signup') => void;
  authContextMessage: string | null;
  openAuth: (
    mode?: 'login' | 'signup',
    contextMessage?: string,
    onSuccess?: () => void
  ) => void;
  closeAuth: () => void;
  user: SafeUserProfile | null;
  sessionToken: string | null;
  isAuthChecking: boolean;
  loginUser: (profile: SafeUserProfile, token: string, rememberMe?: boolean) => void;
  logoutUser: () => void;
  isAccountOpen: boolean;
  /** 3.4.1: optionally open My Account at one section (for example from the Notifications entry). */
  openAccount: (section?: AccountSection) => void;
  accountSection: AccountSection | null;
  closeAccount: () => void;
  updateUserProfile: (profile: SafeUserProfile) => void;
  replaceAuthSession: (profile: SafeUserProfile, token: string) => void;
  /** The website the dedicated editor shows (or is about to show). */
  activeEditorSite: WebsiteSiteRecord | null;
  /** How the editor was opened in this tab: which session loaded the website and whether to open the publish checklist. */
  editorLaunch: WebsiteEditorLaunch | null;
  /** Builder V6: go to the website's editor address (/website-builder/edit/:siteId). */
  /** created: a website made just now; leaving its editor opens My Business (V7.2.1). */
  openWebsiteEditor: (site: WebsiteSiteRecord, options?: { publish?: boolean; created?: boolean; section?: WebsiteEditorSection }) => void;
  /** Forget the editor's website (the editor page calls this when it closes). Never navigates. */
  closeWebsiteEditor: () => void;
  /** The editor page records the website it loaded from the server. */
  setEditorSite: (site: WebsiteSiteRecord | null) => void;
  /** Leave for another app address without adding a history entry (the editor's exit). */
  replacePath: (path: string) => void;
  selectedTemplatePreview: WebsiteTemplate | null;
  openTemplatePreview: (template: WebsiteTemplate) => void;
  closeTemplatePreview: () => void;
  marketplaceOverlay: MarketplaceOverlay;
  openMarketplaceOverlay: (kind: MarketplaceOverlayKind, product: MarketplaceProduct, variantId?: string) => void;
  closeMarketplaceOverlay: () => void;
  dismissMarketplaceOverlay: () => void;
  marketplaceInquiryProduct: MarketplaceProduct | null;
  openMarketplaceInquiry: (product: MarketplaceProduct) => void;
  closeMarketplaceInquiry: () => void;
  waitlistInfo: { isOpen: boolean; serviceTitle: string };
  openWaitlist: (title: string) => void;
  closeWaitlist: () => void;
  isMysteryAiOpen: boolean;
  mysteryAiInitialPrompt: string | null;
  openMysteryAi: (initialPrompt?: string) => void;
  closeMysteryAi: () => void;
  editorAiContext: SafeEditorAiContext | null;
  setEditorAiContext: (ctx: SafeEditorAiContext | null) => void;
  toasts: ToastMessage[];
  showToast: (message: string, type?: 'success' | 'info' | 'warning', key?: string) => void;
  removeToast: (id: string) => void;
}

const AppContext = createContext<AppContextType | undefined>(undefined);

export const AppProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const databaseAvailable = useDatabaseAvailable();
  const presentation = useWebsitePresentation();
  const provisionalAccounts = useOperatingMode().provisionalAccounts === true;
  const tokenKey = provisionalAccounts ? 'mystery_hub_p01_session_token' : 'mystery_hub_session_token';
  const profileKey = provisionalAccounts ? 'mystery_hub_p01_user' : 'mystery_hub_user';
  // Initialize route from current browser URL
  const [activePage, setActivePageState] = useState<ActivePage>(() => {
    if (typeof window !== 'undefined') {
      return getPageFromPath(window.location.pathname);
    }
    return 'home';
  });

  const [dataProductMode, setDataProductMode] = useState<'data' | 'instant' | 'airtime'>(() => typeof window !== 'undefined' && /^\/airtime(?:\/|$)/i.test(window.location.pathname) ? 'airtime' : 'data');
  // 3.6.3: while MTN Data is paused the Data page opens on every network (MTN still explains itself when chosen).
  const [dataNetwork, setDataNetwork] = useState<NetworkId | 'all'>(() => (purchasePaused('data', 'mtn') ? 'all' : 'mtn'));

  const openDataPage = (
    mode: 'data' | 'instant' | 'airtime' = 'data',
    network?: NetworkId | 'all'
  ) => {
    if (mode === 'airtime' && (!databaseAvailable || operatingMode !== 'FULL_PLATFORM')) {
      window.history.pushState({ page: 'data' }, '', '/airtime');
      setDataProductMode('airtime');
      setActivePage('data', false);
      return;
    }
    if (network) {
      setDataNetwork(network);
    }
    setActivePage('data');
    setDataProductMode(mode);
  };

  const [checkoutBundle, setCheckoutBundle] = useState<DataBundle | null>(null);
  const [checkoutInitialPhone, setCheckoutInitialPhone] = useState<string | undefined>(undefined);
  const [isCheckoutOpen, setIsCheckoutOpen] = useState(false);

  // Production customer orders (starts empty - no fake demo orders)
  const [orders, setOrders] = useState<OrderRecord[]>(() => {
    if (!databaseAvailable || provisionalAccounts) return [];
    try {
      const saved = localStorage.getItem('mystery_hub_orders');
      if (saved) return JSON.parse(saved);
    } catch {
      // fallback
    }
    return [];
  });

  const [activeOrder, setActiveOrder] = useState<OrderRecord | null>(null);
  const [isStatusModalOpen, setIsStatusModalOpen] = useState(false);

  const [isAuthModalOpen, setIsAuthModalOpen] = useState(false);
  const [isAccountOpen, setAccountOpen] = useState(false);
  const [accountSection, setAccountSection] = useState<AccountSection | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup'>('login');
  const [authBootstrap] = useState(() => databaseAvailable ? readAuthBootstrap(tokenKey, profileKey, !provisionalAccounts) : { token: null, user: null });
  const [sessionToken, setSessionToken] = useState<string | null>(authBootstrap.token);
  const [user, setUser] = useState<SafeUserProfile | null>(authBootstrap.user);
  // A known cached identity renders immediately while /me validates in the background.
  const [isAuthChecking, setIsAuthChecking] = useState(Boolean(authBootstrap.token && !authBootstrap.user));

  // Recheck on refresh, focus and periodically so remote resets/revocations clear stale profiles.
  useEffect(() => {
    if (!sessionToken) { setIsAuthChecking(false); return; }
    let active = true;
    const refresh = async (trigger?: Event | 'now') => {
      // A hidden tab or minimised app skips the 30-second timer; coming back to it checks straight away (below).
      if (!trigger && document.visibilityState === 'hidden') return;
      try {
        const result = await getMeOnServer(sessionToken);
        if (active) updateUserProfile(result.user);
      } catch (error) {
        if (active && [401, 403].includes((error as { status?: number }).status ?? 0)) clearLocalAuth();
      } finally { if (active) setIsAuthChecking(false); }
    };
    const invalid = (event: Event) => { if ((event as CustomEvent).detail?.token === sessionToken) clearLocalAuth(); };
    void refresh('now');
    const timer = window.setInterval(refresh, 30_000);
    const visible = () => { if (document.visibilityState === 'visible') void refresh('now'); };
    document.addEventListener('visibilitychange', visible);
    window.addEventListener('focus', refresh);
    window.addEventListener('mystery-auth-refresh', refresh);
    window.addEventListener('mystery-auth-invalid', invalid);
    const storageChanged = (event: StorageEvent) => { if (event.key === tokenKey) { clearLocalAuth(); } };
    window.addEventListener('storage', storageChanged);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', visible); window.removeEventListener('focus', refresh); window.removeEventListener('mystery-auth-refresh', refresh); window.removeEventListener('mystery-auth-invalid', invalid); window.removeEventListener('storage', storageChanged); };
  }, [sessionToken]);

  const {mode: operatingMode} = useOperatingMode();
  // Initialize and capture referral URL context across any landing route
  useEffect(() => {
    if (operatingMode === 'DATA_ONLY' || presentation === 'DATA_ONLY_WEBSITE') return;
    return observeReferralNavigation(() => { void initReferralCapture(sessionToken); });
  }, [sessionToken, operatingMode, presentation]);

  const [selectedTemplatePreview, setSelectedTemplatePreview] = useState<WebsiteTemplate | null>(null);
  const [marketplaceOverlay, setMarketplaceOverlay] = useState<MarketplaceOverlay>({kind:'none'});
  const marketplaceInquiryProduct = marketplaceOverlay.kind === 'inquiry' ? marketplaceOverlay.product : null;
  const openMarketplaceOverlay = useCallback((kind:MarketplaceOverlayKind, product:MarketplaceProduct, variantId?:string) => setMarketplaceOverlay(previous => transitionMarketplaceOverlay(previous,kind,product,variantId)),[]);
  const closeMarketplaceOverlay = useCallback(() => setMarketplaceOverlay(closeMarketplaceOverlayState),[]);
  const dismissMarketplaceOverlay = useCallback(() => setMarketplaceOverlay({kind:'none'}),[]);
  const [waitlistInfo, setWaitlistInfo] = useState<{ isOpen: boolean; serviceTitle: string }>({
    isOpen: false,
    serviceTitle: '',
  });

  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const feedbackToken = useRef<string | null>(null);

  // Browser History and Popstate synchronization for back/forward buttons
  useEffect(() => {
    // If the browser visibly landed on /index.html (e.g. from an old server redirect or direct link),
    // normalize the address bar to '/' cleanly without a full page reload
    if (typeof window !== 'undefined' && normalizePathname(window.location.pathname) === '/index.html') {
      window.history.replaceState({ page: 'home' }, '', '/');
    }

    const handlePopState = () => {
      const page = getPageFromPath(window.location.pathname);
      setActivePageState(page);
      if (page === 'data') setDataProductMode(/^\/airtime(?:\/|$)/i.test(window.location.pathname) ? 'airtime' : 'data');
    };

    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!databaseAvailable || provisionalAccounts) return;
    try {
      localStorage.setItem('mystery_hub_orders', JSON.stringify(orders));
    } catch {
      // ignore
    }
  }, [databaseAvailable, orders, provisionalAccounts]);

  const setActivePage = (page: ActivePage, pushHistory = true) => {
    setActivePageState(page);

    if (pushHistory && typeof window !== 'undefined') {
      if (page === 'data' && /^\/airtime(?:\/|$)/i.test(window.location.pathname)) setDataProductMode('data');
      const targetPath = ROUTE_PATH_MAP[page] || '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({ page }, '', targetPath);
      }
    }
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const showToast = (message: string, type: 'success' | 'info' | 'warning' = 'success', key?: string) => {
    const id = Math.random().toString(36).substring(2, 9);
    setToasts((prev) => appendFeedback(prev, { id, message, type, key }));
    setTimeout(() => {
      removeToast(id);
    }, key === 'auth' ? 2200 : 4000);
  };

  const removeToast = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  const openCheckout = (bundle: DataBundle, options?: { recipientPhone?: string }) => {
    setCheckoutBundle(bundle);
    setCheckoutInitialPhone(options?.recipientPhone);
    setIsCheckoutOpen(true);
  };

  const closeCheckout = () => {
    setIsCheckoutOpen(false);
    setCheckoutInitialPhone(undefined);
  };

  const openOrderStatus = (order: OrderRecord) => {
    setActiveOrder(order);
    setIsStatusModalOpen(true);
  };

  const closeOrderStatus = () => {
    setIsStatusModalOpen(false);
  };

  const createOrder = (
    bundle: DataBundle,
    phone: string,
    method: PaymentMethod = 'paystack',
    paymentReference?: string,
    publicReference?: string
  ): OrderRecord => {
    const randomId = 'MH' + Math.floor(100000 + Math.random() * 900000);
    // Real backend public order reference (e.g. MH-20260930-592025)
    const realPublicRef =
      publicReference ||
      (paymentReference && paymentReference.startsWith('MH-') ? paymentReference : undefined);

    const newOrder: OrderRecord = {
      id: randomId,
      publicReference: realPublicRef,
      serverReference: realPublicRef,
      serviceType:
        bundle.serviceType ||
        (bundle.id.startsWith('instant-') ? 'instant_bundle' : bundle.id.startsWith('airtime-') ? 'airtime' : 'data'),
      bundle,
      recipientPhone: phone,
      buyerRecipientVisible: true,
      journey: 'direct_checkout',
      network: bundle.network,
      paymentMethod: method,
      amountGhc: bundle.priceGhc,
      faceValueGhc: bundle.faceValueGhc,
      serviceFeeGhc: bundle.serviceFeeGhc,
      status: paymentReference ? 'verifying' : 'placed',
      paymentReference,
      // Device records remember which signed-in account made them, so another person signing in here never sees them.
      ownerUserId: user?.id,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setOrders((prev) => [newOrder, ...prev]);
    setActiveOrder(newOrder);
    setIsCheckoutOpen(false);
    setIsStatusModalOpen(true);

    return newOrder;
  };

  const updateOrderStatus = (
    orderId: string,
    status: OrderRecord['status'],
    extra?: OrderStatusUpdate
  ) => {
    const matches = (order: OrderRecord) => order.id === orderId || Boolean(order.publicReference && order.publicReference === orderId);
    // Status fields only; `undefined` in a live answer means the server no longer reports it (a resolution can clear).
    const apply = (order: OrderRecord): OrderRecord => ({
      ...order,
      status,
      serverStatus: extra?.serverStatus || order.serverStatus,
      statusMessage: extra && 'statusMessage' in extra ? extra.statusMessage : order.statusMessage,
      manualReview: extra?.manualReview ?? order.manualReview,
      customerResolution: extra && 'customerResolution' in extra ? extra.customerResolution : order.customerResolution,
      delayedStatus: extra && 'delayedStatus' in extra ? extra.delayedStatus : order.delayedStatus,
      paymentBasis: extra && 'paymentBasis' in extra ? extra.paymentBasis : order.paymentBasis,
      marketplaceStatus: extra && 'marketplaceStatus' in extra ? extra.marketplaceStatus : order.marketplaceStatus,
      updatedAt: new Date().toISOString(),
    });
    // The receipt shows any order (account, device or tracked by reference), so it updates whatever is open, of any
    // service, and only if that is still the same order: an answer for another order never replaces it.
    setActiveOrder((current) => (current && matches(current) ? apply(current) : current));
    setOrders((prev) => (prev.some(matches) ? prev.map((order) => (matches(order) ? apply(order) : order)) : prev));
  };

  const [authContextMessage, setAuthContextMessage] = useState<string | null>(null);
  const [pendingAuthAction, setPendingAuthAction] = useState<(() => void) | null>(null);
  const [activeEditorSite, setActiveEditorSite] = useState<WebsiteSiteRecord | null>(null);
  const [editorLaunch, setEditorLaunch] = useState<WebsiteEditorLaunch | null>(null);
  // Read when a sign-in callback created before this render opens the editor.
  const tokenRef = useRef(sessionToken);
  tokenRef.current = sessionToken;
  const [editorAiContext, setEditorAiContext] = useState<SafeEditorAiContext | null>(null);

  const [isMysteryAiOpen, setIsMysteryAiOpen] = useState(false);
  const [mysteryAiInitialPrompt, setMysteryAiInitialPrompt] = useState<string | null>(null);

  const openMysteryAi = (initialPrompt?: string) => {
    if (initialPrompt) {
      setMysteryAiInitialPrompt(initialPrompt);
    }
    setIsMysteryAiOpen(true);
  };

  const closeMysteryAi = () => {
    setIsMysteryAiOpen(false);
    setMysteryAiInitialPrompt(null);
  };

  // Builder V6: the editor is a page with its own address, so refresh, Back and a reopened tab find it again.
  // The record passed here only paints the editor at once; the editor page reloads it from the server whenever
  // it was not loaded with the current session.
  const openWebsiteEditor = (site: WebsiteSiteRecord, options: { publish?: boolean; created?: boolean; section?: WebsiteEditorSection } = {}) => {
    setActiveEditorSite(site);
    setEditorLaunch({ siteId: site.id, token: tokenRef.current, publish: Boolean(options.publish), ...(options.section && !options.publish ? { section: options.section } : {}) });
    setSelectedTemplatePreview(null);
    const path = websiteEditorPath(site.id);
    if (typeof window !== 'undefined' && window.history?.pushState) {
      // Chosen in a design preview: the editor takes the preview's history entry, so Back returns to the gallery.
      const fromPreview = Boolean(window.history.state?.mhPreview);
      const current = safeEditorReturnPath(window.location.pathname + window.location.search);
      const onEditor = getPageFromPath(window.location.pathname) === 'editor';
      const from = fromPreview ? safeEditorReturnPath(window.history.state?.mhPreviewFrom) || '/website-builder' : onEditor ? safeEditorReturnPath(window.history.state?.mhEditorFrom) : current;
      // V7.2.1: a website made just now returns to My Business (Create → Editor → My Business), not to the design
      // link or gallery it was started from.
      const state = options.created ? { page: 'editor', mhEditorFrom: '/my-business', mhEditorCreated: true } : { page: 'editor', mhEditorFrom: from };
      if (fromPreview || window.location.pathname === path) window.history.replaceState(state, '', path);
      else window.history.pushState(state, '', path);
    }
    setActivePageState('editor');
    if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };

  const closeWebsiteEditor = useCallback(() => {
    setActiveEditorSite(null);
    setEditorLaunch(null);
    setEditorAiContext(null);
  }, []);

  const replacePath = useCallback((path: string) => {
    const page = getPageFromPath(path);
    window.history.replaceState({ page }, '', path);
    setActivePageState(page);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  }, []);

  const openAuth = (
    mode: 'login' | 'signup' = 'login',
    contextMessage?: string,
    onSuccess?: () => void
  ) => {
    setAuthMode(mode);
    setAuthContextMessage(contextMessage || null);
    setPendingAuthAction(onSuccess ? () => onSuccess : null);
    setIsAuthModalOpen(true);
  };

  const switchAuthMode = (mode: 'login' | 'signup') => setAuthMode(mode);

  const closeAuth = () => {
    // A visitor who closes sign-in without an account gives up the website they were starting.
    clearWebsiteStartIntent();
    setIsAuthModalOpen(false);
    setAuthContextMessage(null);
    setPendingAuthAction(null);
  };

  const loginUser = (profile: SafeUserProfile, token: string, rememberMe = false, notify = true) => {
    setUser(profile);
    setSessionToken(token);
    try {
      if (rememberMe) {
        localStorage.setItem(profileKey, JSON.stringify(profile));
        localStorage.setItem(tokenKey, token);
        sessionStorage.removeItem(profileKey);
        sessionStorage.removeItem(tokenKey);
      } else {
        sessionStorage.setItem(profileKey, JSON.stringify(profile));
        sessionStorage.setItem(tokenKey, token);
        localStorage.removeItem(profileKey);
        localStorage.removeItem(tokenKey);
      }
    } catch {
      // ignore
    }
    setIsAuthModalOpen(false);
    setAuthContextMessage(null);
    if (shouldNotifyAuthTransition(feedbackToken.current, token, notify)) showToast('Signed in.', 'success', 'auth');
    feedbackToken.current = token;

    if (pendingAuthAction && !profile.mustChangePassword) {
      const action = pendingAuthAction;
      setPendingAuthAction(null);
      setTimeout(() => {
        action();
      }, 100);
    }
  };

  const updateUserProfile = (profile: SafeUserProfile) => {
    setUser(profile);
    try {
      const storage = localStorage.getItem(tokenKey) ? localStorage : sessionStorage;
      storage.setItem(profileKey, JSON.stringify(profile));
    } catch { /* Browser storage may be unavailable. */ }
  };
  const replaceAuthSession = (profile: SafeUserProfile, token: string) => {
    const rememberMe = Boolean(localStorage.getItem(tokenKey));
    setPendingAuthAction(null);
    loginUser(profile, token, rememberMe, false);
  };
  const clearLocalAuth = () => {
    feedbackToken.current = null;
    setUser(null); setSessionToken(null); setAccountOpen(false); setPendingAuthAction(null); setIsCheckoutOpen(false);
    // An open receipt may show the previous account's order details: close it and forget it.
    setIsStatusModalOpen(false); setActiveOrder(null);
    // A signed-out device never keeps the previous owner's website open in the editor.
    setActiveEditorSite(null); setEditorAiContext(null); setEditorLaunch(null);
    try { for (const storage of [localStorage, sessionStorage]) { storage.removeItem(profileKey); storage.removeItem(tokenKey); } } catch { /* Ignore unavailable storage. */ }
  };
  const logoutUser = () => {
    void logoutOnServer(sessionToken);
    clearLocalAuth();
    showToast('Signed out.', 'info', 'auth');
  };
  const openAccount = (section?: AccountSection) => { if (user) { setAccountSection(section ?? null); setAccountOpen(true); } else openAuth('login'); };
  const closeAccount = () => { setAccountOpen(false); setAccountSection(null); };

  const openTemplatePreview = useCallback((template: WebsiteTemplate) => {
    setSelectedTemplatePreview(template);
  }, []);

  const closeTemplatePreview = () => {
    setSelectedTemplatePreview(null);
  };

  const openMarketplaceInquiry = (product: MarketplaceProduct) => {
    openMarketplaceOverlay('inquiry',product);
  };

  const closeMarketplaceInquiry = () => {
    closeMarketplaceOverlay();
  };

  const openWaitlist = (title: string) => {
    setWaitlistInfo({ isOpen: true, serviceTitle: title });
  };

  const closeWaitlist = () => {
    setWaitlistInfo({ isOpen: false, serviceTitle: '' });
  };

  return (
    <AppContext.Provider
      value={{
        activePage,
        setActivePage,
        dataProductMode,
        setDataProductMode,
        dataNetwork,
        setDataNetwork,
        openDataPage,
        checkoutBundle,
        checkoutInitialPhone,
        openCheckout,
        closeCheckout,
        isCheckoutOpen,
        orders,
        activeOrder,
        openOrderStatus,
        closeOrderStatus,
        isStatusModalOpen,
        createOrder,
        updateOrderStatus,
        isAuthModalOpen,
        authMode,
        switchAuthMode,
        authContextMessage,
        openAuth,
        closeAuth,
        user,
        sessionToken,
        isAuthChecking,
        loginUser,
        logoutUser,
        isAccountOpen, openAccount, accountSection, closeAccount, updateUserProfile, replaceAuthSession,
        activeEditorSite,
        editorLaunch,
        openWebsiteEditor,
        closeWebsiteEditor,
        setEditorSite: setActiveEditorSite,
        replacePath,
        selectedTemplatePreview,
        openTemplatePreview,
        closeTemplatePreview,
        marketplaceOverlay, openMarketplaceOverlay, closeMarketplaceOverlay, dismissMarketplaceOverlay,
        marketplaceInquiryProduct,
        openMarketplaceInquiry,
        closeMarketplaceInquiry,
        waitlistInfo,
        openWaitlist,
        closeWaitlist,
        isMysteryAiOpen,
        mysteryAiInitialPrompt,
        openMysteryAi,
        closeMysteryAi,
        editorAiContext,
        setEditorAiContext,
        toasts,
        showToast,
        removeToast,
      }}
    >
      {children}
    </AppContext.Provider>
  );
};

/** The signed-in customer, or null; unlike useApp it also works outside the provider (shared rows rendered on their own). */
export const useSignedInUser = () => useContext(AppContext)?.user ?? null;

export const useApp = () => {
  const context = useContext(AppContext);
  if (!context) {
    throw new Error('useApp must be used within an AppProvider');
  }
  return context;
};
