import type { WebsitePresentation } from '../../shared/websitePresentation';

export const base = '/developers';
export const guide = base + '/docs';
export const reference = base + '/reference';
export const sandbox = base + '/sandbox';

export const developerPathPattern = /^\/developers(?:\/[a-z0-9-]+){0,2}\/?$/;

export function developerPath(presentation: WebsitePresentation, path: string, query: URLSearchParams) {
  return (
    presentation === 'FULL_WEBSITE' &&
    developerPathPattern.test(path) &&
    ![
      'owner_preview',
      'isolated_template_preview',
      'preview_template_id',
      'editor_channel',
      'editor_site',
    ].some((key) => query.has(key))
  );
}
