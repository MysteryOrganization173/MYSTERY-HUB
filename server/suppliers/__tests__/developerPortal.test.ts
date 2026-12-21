import assert from 'node:assert/strict';
import { test } from 'node:test';
import { articles, families } from '../../../src/developers/content.js';
import { base, developerPath } from '../../../src/developers/routes.js';
import { resolveStorefrontStatus } from '../../../src/utils/storefrontStatus.js';
import { websiteInformationPath } from '../../../shared/websitePresentation.js';

test('developer pages work offline only in full presentation without expanding shared API routes', () => {
  const offline = resolveStorefrontStatus(undefined, undefined);
  const paths = [base, ...articles.map(a => a.url), ...families.map(f => base + '/apis/' + f.slug)];
  assert.equal(new Set(paths).size, paths.length);
  assert.equal(offline.operating.newPaystackPayments, false);
  for (const path of paths) {
    const query = new URLSearchParams();
    assert.equal(developerPath(offline.presentation, path, query), true, path);
    assert.equal(developerPath('DATA_ONLY_WEBSITE', path, query), false, path);
    assert.equal(websiteInformationPath('FULL_WEBSITE', path, query), false, path);
    for (const key of ['owner_preview', 'isolated_template_preview', 'preview_template_id', 'editor_channel', 'editor_site']) {
      assert.equal(developerPath('FULL_WEBSITE', path, new URLSearchParams({[key]: 'test'})), false);
    }
  }
});
