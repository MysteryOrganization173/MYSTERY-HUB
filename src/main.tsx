import { OperatingModeContext } from './context/OperatingMode';
import { dataPublicPage, provisionalStatus, restrictedStatus, servicePausedMessage, type OperatingStatus } from '../shared/operatingMode';
import { API_BASE_URL } from './services/apiClient';
import {captureCampaignToken} from './utils/campaignTracking';
import {createRoot} from 'react-dom/client';
import type {ReactElement} from 'react';
import './index.css';
import {captureInstallPrompt} from './pwa/installPrompt';
import {ProvisionalRecoveryPage} from './components/common/ProvisionalRecoveryPage';

/**
 * Each surface downloads only its own code: a customer opening a business website at /sites/:slug never
 * loads the Mystery Hub app, Admin or the website editor. App.tsx keeps the same routing for the main app.
 */
const params = new URLSearchParams(window.location.search);
const isolatedTemplateId = params.get('isolated_template_preview') || params.get('preview_template_id');
const siteSlug = window.location.pathname.match(/^\/sites\/([^/?#]+)/)?.[1];

// Before any surface downloads: Chromium may offer installation before the app code has arrived.
captureInstallPrompt();

async function readOperatingStatus(): Promise<OperatingStatus> {
  if (import.meta.env.VITE_DATABASE_PROVISIONAL_RECOVERY==='true' ||
      document.querySelector('meta[name="mysteryhub-provisional-recovery"][content="true"]')) return provisionalStatus;
  try {
    const response = await fetch(`${API_BASE_URL}/api/operating-mode`, { cache:'no-store', signal:AbortSignal.timeout(5000) });
    if (!response.ok) return restrictedStatus;
    const status = await response.json();
    if (status.provisionalRecovery===true) return provisionalStatus;
    if ((status.mode === 'DATA_ONLY' || status.mode === 'FULL_PLATFORM') &&
        typeof status.revision === 'string' && typeof status.newPaystackPayments === 'boolean') return status;
  } catch { /* Start with the minimum public surface when status cannot be verified. */ }
  return restrictedStatus;
}

async function boot() {
  const status = await readOperatingStatus();
  const root = createRoot(document.getElementById('root')!);
  let checkingStatus=false;
  const updateOnFocus = async () => {
    if (document.visibilityState !== 'visible'||checkingStatus) return;
    checkingStatus=true;
    try {
      const current = await readOperatingStatus();
      if (current.provisionalRecovery&&!status.provisionalRecovery) root.render(<ProvisionalRecoveryPage />);
      if (current.provisionalRecovery!==status.provisionalRecovery ||
          current.mode !== status.mode || current.newPaystackPayments !== status.newPaystackPayments) window.location.reload();
    } finally {
      checkingStatus=false;
    }
  };
  window.addEventListener('focus', updateOnFocus);
  document.addEventListener('visibilitychange',updateOnFocus);
  window.addEventListener('pageshow', event => { if (event.persisted) void updateOnFocus(); });
  if (status.provisionalRecovery) {
    root.render(<ProvisionalRecoveryPage />);
    return;
  }
  if (status.mode === 'DATA_ONLY' && !dataPublicPage(window.location.pathname,params)) {
    document.title = 'Service temporarily unavailable | Mystery Hub';
    const robots = document.createElement('meta'); robots.name = 'robots'; robots.content = 'noindex, nofollow'; document.head.append(robots);
    root.render(<main className="mx-auto max-w-lg space-y-5 px-5 py-16 text-slate-100">
      <h1 className="text-3xl font-bold">Service temporarily unavailable</h1><p>{servicePausedMessage}</p>
      <nav className="flex flex-wrap gap-4 text-emerald-300"><a href="/data">Data Bundles</a><a href="/orders">Track Order</a><a href="/help">Help</a></nav>
    </main>);
    return;
  }
  if (status.mode === 'FULL_PLATFORM') captureCampaignToken();
  const shortCode=!isolatedTemplateId && window.location.pathname.match(/^\/c\/([^/]+)\/?$/)?.[1];
  // Mystery Greetings: the recipient page (/g/…, the same paths the server answers with greeting metadata) and the creator.
  const greetingPath = /^\/g(?:\/|$)/i.test(window.location.pathname);
  const creatorPath = /^\/greetings\/?$/i.test(window.location.pathname);
  // Mystery Countdown (3.7.1): its own small surface, with the same path rule as the server's head for /countdown.
  const countdownPath = /^\/countdown\/?$/i.test(window.location.pathname);
  const surface: Promise<ReactElement> = shortCode ? import('./components/common/CampaignRedirect').then(({CampaignRedirect})=><CampaignRedirect code={shortCode}/>)
    : greetingPath ? Promise.all([import('./greetings/RecipientPage'), import('./greetings/greetings.css')]).then(([{RecipientPage}]) => <RecipientPage path={window.location.pathname} />)
    : creatorPath ? Promise.all([import('./greetings/CreatorPage'), import('./greetings/greetings.css')]).then(([{CreatorPage}]) => <CreatorPage search={window.location.search} />)
    : countdownPath ? Promise.all([import('./countdown/CountdownPage'), import('./countdown/countdown.css')]).then(([{CountdownPage}]) => <CountdownPage />)
    : isolatedTemplateId
    ? import('./components/website/IsolatedTemplatePreview').then(({IsolatedTemplatePreview}) => <IsolatedTemplatePreview templateId={isolatedTemplateId} />)
    : siteSlug
      ? import('./components/website/PublicPublishedSite').then(({PublicPublishedSite}) => <PublicPublishedSite slug={siteSlug} />)
      : import('./App.tsx').then(({default: App}) => <App />);

  root.render(<OperatingModeContext.Provider value={status}>{await surface}</OperatingModeContext.Provider>);
}

void boot();
