/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useOperatingMode } from './context/OperatingMode';
import { DataOnlyNavigation, DataOnlyFooter, DataOnlyMobileNav } from './components/common/DataOnlyNavigation';
import { dataPublicPage, paymentPausedMessage } from '../shared/operatingMode';
import React, { useState } from 'react';
import { AppProvider, useApp } from './context/AppContext';
import { Navbar } from './components/common/Navbar';
import { MobileNav } from './components/common/MobileNav';
import { Footer } from './components/common/Footer';
import { ToastContainer } from './components/common/Toast';
import { SEOHead } from './components/common/SEOHead';
import { HomePage } from './components/home/HomePage';
import { CheckoutModal } from './components/checkout/CheckoutModal';
import { AnnouncementBar, AnnouncementModal } from './components/service/ServiceUpdate';
import { OrderStatusModal } from './components/checkout/OrderStatusModal';
import { WaitlistModal } from './components/common/WaitlistModal';
import { AccountControls } from './components/auth/AccountControls';
import { AuthModal } from './components/auth/AuthModal';
import { MarketplaceInquiryModal } from './components/marketplace/MarketplaceInquiryModal';
import { lazyPage } from './utils/lazyPage';
import { AppLaunchLayer } from './components/pwa/AppLaunchLayer';
import { InvitationLayer } from './components/pwa/InvitationLayer';
import { NotificationsEntryHost } from './components/pwa/NotificationsEntry';
import { NotificationCenterHost } from './components/notifications/NotificationCenter';
import {GrowthTracker} from './components/common/GrowthTracker';
import { SeasonProvider, seasonShellAttributes, useSeason } from './seasonal/SeasonProvider';
import { SeasonalDataOnlyFooter, SeasonalFooter, SeasonalShellLayer } from './seasonal/Seasonal';

// Home is the start URL and ships with the app. Every other page downloads when it is first opened (and is
// warmed during idle time, see utils/lazyPage), so a phone on a slow network starts with far less JavaScript.
const DataPage = lazyPage(() => import('./components/data/DataPage'), 'DataPage', { warm: true });
const WebsiteBuilderPage = lazyPage(() => import('./components/website/WebsiteBuilderPage'), 'WebsiteBuilderPage');
const BusinessWorkspacePage = lazyPage(() => import('./components/website/BusinessWorkspacePage'), 'BusinessWorkspacePage');
// Builder V6: the editor is its own download, opened only by owners editing a website.
const WebsiteEditorPage = lazyPage(() => import('./components/website/WebsiteEditorPage'), 'WebsiteEditorPage', { fallback: <div className="mh-editor-shell grid place-items-center text-sm text-slate-300" role="status">Opening the editor…</div> });
const MoreServicesPage = lazyPage(() => import('./components/services/MoreServicesPage'), 'MoreServicesPage');
const AfaRegistrationPage = lazyPage(() => import('./components/services/AfaRegistrationPage'), 'AfaRegistrationPage');
const MarketplacePage = lazyPage(() => import('./components/marketplace/MarketplacePage'), 'MarketplacePage');
const ResultsCheckersPage = lazyPage(() => import('./components/checkers/ResultsCheckersPage'), 'ResultsCheckersPage');
const CreativeStudioPage = lazyPage(() => import('./components/creative/CreativeStudioPage'), 'CreativeStudioPage');
const HelpPage = lazyPage(() => import('./components/help/HelpPage'), 'HelpPage');
const AboutPage = lazyPage(() => import('./components/about/AboutPage'), 'AboutPage');
const OrdersPage = lazyPage(() => import('./components/orders/OrdersPage'), 'OrdersPage', { warm: true });
const MysteryEarnPage = lazyPage(() => import('./components/earn/MysteryEarnPage'), 'MysteryEarnPage');
const WalletPage = lazyPage(() => import('./components/finance/FinancialPanel'), 'WalletPage');
const AppLandingPage = lazyPage(() => import('./components/app/AppLandingPage'), 'AppLandingPage');
const AdminPage = lazyPage(() => import('./components/admin/AdminPage'), 'AdminPage');
// Overlays carrying the website templates and the assistant load the first time they are needed, then stay mounted.
const TemplatePreviewModal = lazyPage(() => import('./components/website/TemplatePreviewModal'), 'TemplatePreviewModal', { fallback: null });
const MysteryAiAssistant = lazyPage(() => import('./components/ai/MysteryAiAssistant'), 'MysteryAiAssistant', { fallback: null });
// main.tsx serves these two surfaces before the app loads; the fallbacks below no longer pull them into it.
const IsolatedTemplatePreview = lazyPage(() => import('./components/website/IsolatedTemplatePreview'), 'IsolatedTemplatePreview', { fallback: null });
const PublicPublishedSite = lazyPage(() => import('./components/website/PublicPublishedSite'), 'PublicPublishedSite', { fallback: null });

/** True from the first time `condition` holds. */
function useOnceTrue(condition: boolean) {
  const [reached, setReached] = useState(condition);
  if (condition && !reached) setReached(true);
  return reached || condition;
}

const AppContent: React.FC = () => {
  const { activePage: requestedPage, selectedTemplatePreview, isMysteryAiOpen, isCheckoutOpen, isStatusModalOpen, isAuthModalOpen } = useApp();
  const {mode,newPaystackPayments} = useOperatingMode();
  const dataOnly = mode === 'DATA_ONLY';
  const checkerReceipt = dataOnly && requestedPage==='checkers' &&
    dataPublicPage(window.location.pathname,new URLSearchParams(window.location.search));
  const activePage = dataOnly && !checkerReceipt && !['home','data','orders','help','admin'].includes(requestedPage) ? 'home' : requestedPage;
  const templatePreviewNeeded = useOnceTrue(Boolean(selectedTemplatePreview));
  const assistantNeeded = useOnceTrue(isMysteryAiOpen);
  // Seasonal Experience: only the customer shell below carries the season. The editor, Admin and My Business
  // return earlier and never receive it; published customer sites never reach AppContent at all.
  const season = useSeason();

  // Builder V6: the website editor is an application of its own. No Mystery Hub header, footer, bottom bar or
  // assistant launcher competes with the editor's toolbar and dock; sign-in, account prompts and toasts stay.
  if (activePage === 'editor') {
    return (
      <div className="mh-editor-shell font-sans">
        <SEOHead />
        <WebsiteEditorPage />
        <AuthModal />
        <AccountControls />
        {/* 3.4.1: My Account links to the Notification Center, so it opens wherever My Account does. Without the
            order sheet here, an order update opens My Orders with that order. */}
        <NotificationCenterHost ordersOnPage />
        <ToastContainer />
      </div>
    );
  }

  // Isolated Admin Experience
  if (activePage === 'admin') {
    return (
      <>
        <SEOHead />
        <AdminPage />
        <AccountControls />
        {/* 3.4.1: My Account links to the Notification Center, so it opens wherever My Account does. Without the
            order sheet here, an order update opens My Orders with that order. */}
        <NotificationCenterHost ordersOnPage />
        <ToastContainer />
      </>
    );
  }

  // V7.2.1: My Business is the owner's own application. Its business bar (Mystery Hub / My Business, account) and
  // business dock replace the consumer header, footer and tab bar, so one navigation system is on screen at a time.
  // Like the editor, no assistant launcher floats over the dock; design previews, sign-in, account and toasts stay.
  if (activePage === 'business') {
    return (
      <div className="mh-business-shell min-h-screen bg-[#0b0f12] text-slate-100 font-sans selection:bg-[#00c365] selection:text-black">
        <SEOHead />
        <GrowthTracker />
        <a href="#main-content" className="fixed -top-20 left-4 focus:top-3 z-[120] mh-button">Skip to content</a>
        <main id="main-content" tabIndex={-1} className="min-w-0 outline-none">
          <BusinessWorkspacePage />
        </main>
        {!dataOnly && templatePreviewNeeded && <TemplatePreviewModal />}
        <AuthModal />
        <AccountControls />
        {/* 3.4.1: My Account links to the Notification Center, so it opens wherever My Account does. Without the
            order sheet here, an order update opens My Orders with that order. */}
        <NotificationCenterHost ordersOnPage />
        <ToastContainer />
      </div>
    );
  }

  return (
    <div className="mh-app min-h-screen bg-[#0b0f12] text-slate-100 flex flex-col font-sans selection:bg-[#00c365] selection:text-black" {...seasonShellAttributes(season, activePage)}>
      <SEOHead />
      <SeasonalShellLayer page={activePage} />
      {/* 3-zone Header Contract */}
      {!dataOnly && <GrowthTracker />}
      <a href="#main-content" className="fixed -top-20 left-4 focus:top-3 z-[120] mh-button">Skip to content</a>
      {dataOnly ? <DataOnlyNavigation page={activePage} /> : <Navbar />}
      {/* 3.6.3: announcements from the Service Control Center, under the header on the pages each one names. */}
      {!dataOnly && <AnnouncementBar page={activePage} />}
      {!newPaystackPayments && (activePage==='data' || activePage==='home') &&
        <p role="status" className="border-b border-amber-500/20 bg-amber-400/10 px-4 py-3 text-center text-sm text-amber-100">{paymentPausedMessage}</p>}

      {/* Main Content Area */}
      <main id="main-content" tabIndex={-1} className="flex-1 min-w-0">
        {activePage === 'home' && <HomePage dataOnly={dataOnly} />}
        {activePage === 'data' && <DataPage />}
        {activePage === 'website' && <WebsiteBuilderPage />}
        {activePage === 'marketplace' && <MarketplacePage />}
        {activePage === 'creative' && <CreativeStudioPage />}
        {activePage === 'checkers' && <ResultsCheckersPage />}
        {activePage === 'services' && <MoreServicesPage />}
        {activePage === 'afa' && <AfaRegistrationPage />}
        {activePage === 'about' && <AboutPage />}
        {activePage === 'help' && <HelpPage />}
        {activePage === 'orders' && <OrdersPage />}
        {activePage === 'earn' && <MysteryEarnPage />}
        {activePage === 'wallet' && <WalletPage />}
        {activePage === 'app' && <AppLandingPage />}
      </main>

      {/* Footer (the season's own footer while a pack applies; the ordinary one otherwise) */}
      {dataOnly ? <SeasonalDataOnlyFooter page={activePage} fallback={<DataOnlyFooter />} /> : <SeasonalFooter fallback={<Footer />} />}

      {/* Mobile Sticky Bottom Nav (<15% viewport height cap) */}
      {dataOnly ? <DataOnlyMobileNav page={activePage} /> : <MobileNav />}

      {/* Global Interactive Overlays */}
      <CheckoutModal />
      <OrderStatusModal />
      {!dataOnly && <AnnouncementModal page={activePage} blocked={isCheckoutOpen || isStatusModalOpen || isAuthModalOpen} />}
      {!dataOnly && templatePreviewNeeded && <TemplatePreviewModal />}
      {!dataOnly && <WaitlistModal />}
      <AuthModal />
      <AccountControls />
      {!dataOnly && <MarketplaceInquiryModal />}
      <ToastContainer />
      {!dataOnly && assistantNeeded && <MysteryAiAssistant />}
      {!dataOnly && <AppLaunchLayer />}
      {!dataOnly && <InvitationLayer />}
      {!dataOnly && <NotificationsEntryHost />}
      {!dataOnly && <NotificationCenterHost />}
    </div>
  );
};

export default function App() {
  const {mode} = useOperatingMode();
  // Check if running inside an isolated preview iframe
  const searchParams = new URLSearchParams(window.location.search);
  const isolatedTemplateId =
    searchParams.get('isolated_template_preview') ||
    searchParams.get('preview_template_id');

  if (mode === 'FULL_PLATFORM' && isolatedTemplateId) {
    return <IsolatedTemplatePreview templateId={isolatedTemplateId} />;
  }

  // Check if viewing a public published website (/sites/:slug)
  const pathname = window.location.pathname;
  const siteSlugMatch = pathname.match(/^\/sites\/([^/?#]+)/);
  if (mode === 'FULL_PLATFORM' && siteSlugMatch && siteSlugMatch[1]) {
    return <PublicPublishedSite slug={siteSlugMatch[1]} />;
  }

  return (
    <AppProvider>
      <SeasonProvider>
        <AppContent />
      </SeasonProvider>
    </AppProvider>
  );
}
