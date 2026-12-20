import { dataPublicPage } from './operatingMode.js';

export const websitePresentations = ['DATA_ONLY_WEBSITE', 'FULL_WEBSITE'] as const;
export type WebsitePresentation = typeof websitePresentations[number];
export const defaultWebsitePresentation: WebsitePresentation = 'FULL_WEBSITE';

export function parseWebsitePresentation(value: unknown): WebsitePresentation | undefined {
  return value === 'DATA_ONLY_WEBSITE' || value === 'FULL_WEBSITE' ? value : undefined;
}

export function websitePresentationOverride(value: unknown): WebsitePresentation | undefined {
  // An invalid explicit override cannot accidentally expand what is shown.
  return value == null || value === '' ? undefined : parseWebsitePresentation(value) ?? 'DATA_ONLY_WEBSITE';
}

export function fullWebsiteInformationPath(path: string, query: URLSearchParams): boolean {
  if (['owner_preview', 'isolated_template_preview', 'preview_template_id', 'editor_channel', 'editor_site'].some(key => query.has(key))) return false;
  return /^\/(?:airtime|website(?:-builder(?:\/designs)?)?|marketplace|creative-studio|results-checkers|services|about|faq|afa(?:-registration)?|app|earn)(?:\/index\.html)?\/?$/i.test(path);
}

export function websiteInformationPath(presentation: WebsitePresentation, path: string, query: URLSearchParams): boolean {
  return dataPublicPage(path, query) || presentation === 'FULL_WEBSITE' && fullWebsiteInformationPath(path, query);
}
