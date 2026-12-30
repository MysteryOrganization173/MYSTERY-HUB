import {toolsPath} from './tools/routes';
import { developerPath } from './developers/routes';
import { EARLY_OPERATING_KEY } from './utils/startupHints';
import { OperatingModeContext } from './context/OperatingMode';
import { WebsitePresentationContext } from './context/WebsitePresentation';
import { websiteInformationPath } from '../shared/websitePresentation';
import { resolveStorefrontStatus, type StorefrontStatus } from './utils/storefrontStatus';
import { BUSINESS_CONFIG } from './config/business';
import { API_BASE_URL } from './services/apiClient';
import {captureCampaignToken} from './utils/campaignTracking';
import {createRoot} from 'react-dom/client';
import type {ReactElement} from 'react';
import './index.css';
import {captureInstallPrompt} from './pwa/installPrompt';

/**
 * Each surface downloads only its own code: a customer opening a business website at /sites/:slug never
 * loads the Mystery Hub app, Admin or the website editor. App.tsx keeps the same routing for the main app.
 */
const params = new URLSearchParams(window.location.search);
const isolatedTemplateId = params.get('isolated_template_preview') || params.get('preview_template_id');
const siteSlug = window.location.pathname.match(/^\/sites\/([^/?#]+)/)?.[1];

// Before any surface downloads: Chromium may offer installation before the app code has arrived.
captureInstallPrompt();

const deployedPresentation = import.meta.env.VITE_WEBSITE_PRESENTATION;
const recoveryBuild = import.meta.env.VITE_DATABASE_PROVISIONAL_RECOVERY === 'true' ||
  Boolean(document.querySelector('meta[name="mysteryhub-provisional-recovery"][content="true"]'));
const fallback = resolveStorefrontStatus(undefined, deployedPresentation, recoveryBuild);

async function readOperatingStatus(initial = false): Promise<StorefrontStatus> {
  if (recoveryBuild) return fallback;
  try {
    const early = initial ? (window as Window & {[EARLY_OPERATING_KEY]?: Promise<unknown>})[EARLY_OPERATING_KEY] : undefined;
    if (early) return resolveStorefrontStatus(await early, deployedPresentation);
    const response = await fetch(`${API_BASE_URL}/api/operating-mode`, { cache:'no-store', signal:AbortSignal.timeout(5000) });
    if (response.ok) return resolveStorefrontStatus(await response.json(), deployedPresentation);
  } catch { /* The presentation fallback is safe even when the API cannot be reached. */ }
  return fallback;
}

const root = createRoot(document.getElementById('root')!);
let currentSurface = 0;


async function renderStorefront(status: StorefrontStatus) {
  const renderId = ++currentSurface;
  const operations = status.operating.revision !== 'unavailable';
  const fullOperations = operations && status.operating.mode === 'FULL_PLATFORM';
  const developers = developerPath(fullOperations ? status.presentation : 'DATA_ONLY_WEBSITE', window.location.pathname, params);
  const requested = toolsPath.test(location.pathname);
  const information = developers || websiteInformationPath(status.presentation, window.location.pathname, new URLSearchParams(window.location.search));
  if (!information && (requested || window.location.pathname.startsWith('/developers/') || !fullOperations || status.presentation === 'DATA_ONLY_WEBSITE')) {
    document.title = 'Service temporarily unavailable | Mystery Hub';
    let robots = document.querySelector<HTMLMetaElement>('meta[data-storefront-unavailable]');
    if (!robots) {
      robots = document.createElement('meta'); robots.name = 'robots'; robots.content = 'noindex, nofollow';
      robots.dataset.storefrontUnavailable = ''; document.head.append(robots);
    }
    root.render(<main className="mx-auto max-w-lg space-y-5 px-5 py-16 text-slate-100">
      <h1 className="text-3xl font-bold">Service temporarily unavailable</h1>
      <p>{status.provisionalRecovery ? 'Mystery Hub is in maintenance. Please contact support for help.' : 'You can still explore Mystery Hub and find help with an existing order.'}</p>
      <nav className="flex flex-wrap gap-4 text-emerald-300">
        <a href="/">Home</a><a href="/data">Data Bundles</a><a href="/help">Help</a>
        <a href={BUSINESS_CONFIG.contact.emailLink}>Contact support</a>
      </nav>
    </main>);
    return;
  }
  document.querySelector('meta[data-storefront-unavailable]')?.remove();
  if (fullOperations && status.presentation === 'FULL_WEBSITE') captureCampaignToken();
  const shortCode=!isolatedTemplateId && window.location.pathname.match(/^\/c\/([^/]+)\/?$/)?.[1];
  // Mystery Greetings: the recipient page (/g/…, the same paths the server answers with greeting metadata) and the creator.
  const greetingPath = /^\/g(?:\/|$)/i.test(window.location.pathname);
  const creatorPath = /^\/greetings\/?$/i.test(window.location.pathname);
  // Mystery Countdown (3.7.1): its own small surface, with the same path rule as the server's head for /countdown.
  const countdownPath = /^\/countdown\/?$/i.test(window.location.pathname);
  const surface: Promise<ReactElement> = developers ? import('./developers/Portal').then(({Portal}) => <Portal />)
    : shortCode ? import('./components/common/CampaignRedirect').then(({CampaignRedirect})=><CampaignRedirect code={shortCode}/>)
    : greetingPath ? Promise.all([import('./greetings/RecipientPage'), import('./greetings/greetings.css')]).then(([{RecipientPage}]) => <RecipientPage path={window.location.pathname} />)
    : creatorPath ? Promise.all([import('./greetings/CreatorPage'), import('./greetings/greetings.css')]).then(([{CreatorPage}]) => <CreatorPage search={window.location.search} />)
    : countdownPath ? Promise.all([import('./countdown/CountdownPage'), import('./countdown/countdown.css')]).then(([{CountdownPage}]) => <CountdownPage />)
    : isolatedTemplateId
    ? import('./components/website/IsolatedTemplatePreview').then(({IsolatedTemplatePreview}) => <IsolatedTemplatePreview templateId={isolatedTemplateId} />)
    : siteSlug
      ? import('./components/website/PublicPublishedSite').then(({PublicPublishedSite}) => <PublicPublishedSite slug={siteSlug} />)
      : import('./App.tsx').then(({default: App}) => <App />);

  const content = await surface;
  if (renderId !== currentSurface) return;
  root.render(<OperatingModeContext.Provider key={developers ? 'developers' : [operations, status.operating.mode, status.operating.provisionalAccounts, status.operating.newPaystackPayments, status.presentation].join(':')} value={status.operating}>
    <WebsitePresentationContext.Provider value={status.presentation}>
      {content}
    </WebsitePresentationContext.Provider>
  </OperatingModeContext.Provider>);
}

async function boot() {
  // Legacy Tools links must not load the app, PDF workers or customer API requests.
  if (toolsPath.test(location.pathname)) {
    document.title = 'Tools retired | Mystery Hub';
    const robots = document.createElement('meta');
    robots.name = 'robots';
    robots.content = 'noindex, nofollow';
    document.head.append(robots);
    root.render(<main className="mx-auto max-w-lg space-y-5 px-5 py-16 text-slate-100">
      <h1 className="text-2xl font-bold">Free Tools is no longer available.</h1>
      <a className="text-emerald-300" href="/">Go to Mystery Hub</a>
    </main>);
    return;
  }
  if (recoveryBuild) { await renderStorefront(fallback); return; }
  if (developerPath('DATA_ONLY_WEBSITE', window.location.pathname, params) || websiteInformationPath(fallback.presentation, window.location.pathname, params)) void renderStorefront(fallback);
  let status = await readOperatingStatus(true);
  await renderStorefront(status);
  let checkedAt = Date.now();
  let checking = false;
  const updateOnFocus = async (event: Event) => {
    const restored = event.type === 'pageshow' && (event as PageTransitionEvent).persisted;
    if (checking || document.visibilityState !== 'visible' || (!restored && Date.now() - checkedAt < 15_000)) return;
    checkedAt = Date.now();
    checking = true;
    try {
      if (restored) await renderStorefront(fallback);
      const next = await readOperatingStatus();
      if (restored || next.remotePresentation !== status.remotePresentation || next.presentation !== status.presentation || next.provisionalRecovery !== status.provisionalRecovery ||
        next.operating.mode !== status.operating.mode || next.operating.provisionalAccounts !== status.operating.provisionalAccounts || next.operating.newPaystackPayments !== status.operating.newPaystackPayments ||
          (next.operating.revision === 'unavailable') !== (status.operating.revision === 'unavailable')) await renderStorefront(next);
      status = next;
    } finally { checking = false; }
  };
  window.addEventListener('focus', updateOnFocus);
  window.addEventListener('pageshow', updateOnFocus);
  document.addEventListener('visibilitychange', updateOnFocus);
}

void boot();
