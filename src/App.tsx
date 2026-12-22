/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { useDatabaseAvailable, useFullOperations, useOperatingMode } from './context/OperatingMode';
import { DataOnlyNavigation, DataOnlyFooter, DataOnlyMobileNav } from './components/common/DataOnlyNavigation';
import { useWebsitePresentation } from './context/WebsitePresentation';
import { websiteInformationPath } from '../shared/websitePresentation';
import { PublicServiceInformation } from './components/service/PublicServiceInformation';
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
  const { activePage: requestedPage, selectedTemplatePreview, isMysteryAiOpen, isCheckoutOpen, isStatusModalOpen, isAuthModalOpen, dataProductMode } = useApp();
  const {newPaystackPayments,provisionalAccounts} = useOperatingMode();
  const databaseAvailable = useDatabaseAvailable();
  const presentation = useWebsitePresentation();
  const dataOnly = presentation === 'DATA_ONLY_WEBSITE';
  const fullOperations = useFullOperations();
  const richFeatures = fullOperations && !dataOnly;
  const customerPromotions = richFeatures || (dataOnly && databaseAvailable && !provisionalAccounts);
  const query = new URLSearchParams(window.location.search);
  const information = websiteInformationPath(presentation, window.location.pathname, query);
  const checkerReceipt = requestedPage === 'checkers' && dataPublicPage(window.location.pathname, query);
  const pageAllowed = information || richFeatures;
  // Even if an internal shortcut navigates here, these applications require full operations.
  const privatePage = ['business', 'editor', 'wallet'].includes(requestedPage);
  const allowed = pageAllowed && (!privatePage || richFeatures);
  const activePage = allowed ? requestedPage : undefined;
  const navigationPage = activePage ?? requestedPage;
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
  if (activePage === 'admin' && databaseAvailable && !provisionalAccounts) {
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
        {richFeatures && templatePreviewNeeded && <TemplatePreviewModal />}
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
      <SeasonalShellLayer page={navigationPage} />
      {/* 3-zone Header Contract */}
      {richFeatures && <GrowthTracker />}
      <a href="#main-content" className="fixed -top-20 left-4 focus:top-3 z-[120] mh-button">Skip to content</a>
      {dataOnly ? <DataOnlyNavigation page={navigationPage} /> : <Navbar />}
      {/* 3.6.3: announcements from the Service Control Center, under the header on the pages each one names. */}
      {richFeatures && <AnnouncementBar page={navigationPage} />}
      {!newPaystackPayments && (activePage==='data' || activePage==='home') &&
        <p role="status" className="border-b border-amber-500/20 bg-amber-400/10 px-4 py-3 text-center text-sm text-amber-100">{databaseAvailable && !provisionalAccounts ? paymentPausedMessage : 'New payments are temporarily unavailable. Contact support for help with an existing order.'}</p>}

      {/* Main Content Area */}
      <main id="main-content" tabIndex={-1} className="flex-1 min-w-0">
        {!allowed ? <section className="help-intro home-container">
          <h1>Service temporarily unavailable</h1>
          <p>Visit <a className="underline" href="/help">Help &amp; FAQs</a> for support.</p>
        </section> : <>
          {activePage === 'home' && <HomePage dataOnly={dataOnly} />}
          {activePage === 'data' && (!databaseAvailable || provisionalAccounts || dataProductMode === 'airtime' && !richFeatures
            ? <PublicServiceInformation service={dataProductMode === 'airtime' ? 'airtime' : 'data'} /> : <DataPage />)}
          {activePage === 'website' && (richFeatures ? <WebsiteBuilderPage /> : <PublicServiceInformation service="website" />)}
          {activePage === 'marketplace' && (richFeatures ? <MarketplacePage /> : <PublicServiceInformation service="marketplace" />)}
          {activePage === 'creative' && (richFeatures ? <CreativeStudioPage /> : <PublicServiceInformation service="creative" />)}
          {activePage === 'checkers' && (databaseAvailable && !provisionalAccounts && (richFeatures || checkerReceipt)
            ? <ResultsCheckersPage /> : <PublicServiceInformation service="checkers" />)}
          {activePage === 'services' && <MoreServicesPage />}
          {activePage === 'afa' && (richFeatures ? <AfaRegistrationPage /> : <PublicServiceInformation service="afa" />)}
          {activePage === 'about' && <AboutPage />}
          {activePage === 'help' && <HelpPage />}
          {activePage === 'orders' && (databaseAvailable && !provisionalAccounts ? <OrdersPage /> : <PublicServiceInformation service="orders" />)}
          {activePage === 'earn' && (richFeatures ? <MysteryEarnPage /> : <PublicServiceInformation service="earn" />)}
          {activePage === 'admin' && <PublicServiceInformation service="admin" />}
          {activePage === 'wallet' && <WalletPage />}
          {activePage === 'app' && <AppLandingPage />}
        </>}
      </main>

      {/* Footer (the season's own footer while a pack applies; the ordinary one otherwise) */}
      {dataOnly ? <SeasonalDataOnlyFooter page={navigationPage} fallback={<DataOnlyFooter />} /> : <SeasonalFooter fallback={<Footer />} />}

      {/* Mobile Sticky Bottom Nav (<15% viewport height cap) */}
      {dataOnly ? <DataOnlyMobileNav page={navigationPage} /> : <MobileNav />}

      {/* Global Interactive Overlays */}
      {databaseAvailable && !provisionalAccounts && <><CheckoutModal /><OrderStatusModal /></>}
      {richFeatures && <AnnouncementModal page={navigationPage} blocked={isCheckoutOpen || isStatusModalOpen || isAuthModalOpen} />}
      {richFeatures && templatePreviewNeeded && <TemplatePreviewModal />}
      {richFeatures && <WaitlistModal />}
      {databaseAvailable && <><AuthModal /><AccountControls /></>}
      {richFeatures && <MarketplaceInquiryModal />}
      <ToastContainer />
      {richFeatures && assistantNeeded && <MysteryAiAssistant />}
      {customerPromotions && <AppLaunchLayer dataOnly={dataOnly} />}
      {customerPromotions && <InvitationLayer key={String(richFeatures)} allowNotifications={customerPromotions} />}
      {customerPromotions && <NotificationsEntryHost />}
      {customerPromotions && <NotificationCenterHost />}
    </div>
  );
};

export default function App() {
  const fullOperations = useFullOperations();
  const {provisionalAccounts} = useOperatingMode();
  const presentation = useWebsitePresentation();
  const databaseAvailable = useDatabaseAvailable();
  // Check if running inside an isolated preview iframe
  const searchParams = new URLSearchParams(window.location.search);
  const isolatedTemplateId =
    searchParams.get('isolated_template_preview') ||
    searchParams.get('preview_template_id');

  if (fullOperations && presentation === 'FULL_WEBSITE' && isolatedTemplateId) {
    return <IsolatedTemplatePreview templateId={isolatedTemplateId} />;
  }

  // Check if viewing a public published website (/sites/:slug)
  const pathname = window.location.pathname;
  const siteSlugMatch = pathname.match(/^\/sites\/([^/?#]+)/);
  if (fullOperations && presentation === 'FULL_WEBSITE' && siteSlugMatch && siteSlugMatch[1]) {
    return <PublicPublishedSite slug={siteSlugMatch[1]} />;
  }

  return (
    <AppProvider>
      {(presentation === 'DATA_ONLY_WEBSITE' || (databaseAvailable && !provisionalAccounts && fullOperations)) ? <SeasonProvider><AppContent /></SeasonProvider> : <AppContent />}
    </AppProvider>
  );
}
