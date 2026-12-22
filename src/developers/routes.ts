import type { WebsitePresentation } from '../../shared/websitePresentation';

export const base = '/developers';
export const guide = base + '/docs';
export const reference = base + '/reference';
export const sandbox = base + '/sandbox';
export const pricing = base + '/pricing';
export const product = base + '/apis/data-bundles';
export const workspace = base + '/console';
export const testGuide = guide + '/test-api';
export const start = guide + '/getting-started';

// Startup hints only. Authorization uses the exact page list below.
export const developerPathPattern = /^\/developers(?:\/[a-z0-9-]+){0,2}\/?$/;
export const pageNames: Record<string, string> = {
  [base]: 'Overview',
  [workspace]: 'Developer console',
  [testGuide]: 'Authenticated test API',
  [guide]: 'Documentation',
  [start]: 'Getting started',
  [reference]: 'API reference',
  [sandbox]: 'Sandbox',
  [pricing]: 'Pricing',
  [product]: 'Data Bundles API',
  [guide + '/data-bundles']: 'Packages and recipients',
  [guide + '/orders']: 'Order lifecycle',
  [guide + '/security']: 'Authentication and security',
  [guide + '/access']: 'Accounts and environments',
  [guide + '/webhooks']: 'Webhooks',
  [guide + '/balances']: 'Purchasing balance',
  [guide + '/errors']: 'Errors and retries',
  [guide + '/support']: 'Support and FAQs',
  [guide + '/conventions']: 'Request conventions',
  [reference + '/payments']: 'Purchasing balance',
};
const future = /^\/developers\/apis\/(airtime|utilities|education|entertainment)$/;
export function developerPath(presentation: WebsitePresentation, path: string, query: URLSearchParams) {
  const clean = path.replace(/\/$/, '');
  return (
    (Object.hasOwn(pageNames, clean) || (presentation === 'FULL_WEBSITE' && future.test(clean))) &&
    ![
      'owner_preview',
      'isolated_template_preview',
      'preview_template_id',
      'editor_channel',
      'editor_site',
    ].some((key) => query.has(key))
  );
}
