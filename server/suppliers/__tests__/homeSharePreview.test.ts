import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { APP_SHARE_IMAGE, HOME_SHARE_IMAGE, HOME_SHARE_IMAGE_ALT, dataOnlySocialHead, pageIndexingHead, publicPageHead } from '../../../src/utils/socialMetadata.js';
import { injectSocialHead } from '../../../src/utils/socialHtml.js';

const sourceHtml = readFileSync(new URL('../../../index.html', import.meta.url), 'utf8');
const expectedUrl = 'https://mysterybundlehub.com/og/mystery-hub-share-v1.jpg';

test('home and data share artwork is consistent in both operating modes and initial HTML', () => {
  assert.equal(HOME_SHARE_IMAGE.image, expectedUrl);
  for (const head of [publicPageHead('home'), publicPageHead('data'), dataOnlySocialHead('home'), dataOnlySocialHead('data'), pageIndexingHead('/'), pageIndexingHead('/data')]) {
    assert.equal(head.image, expectedUrl);
    assert.equal(head.imageWidth, 1200);
    assert.equal(head.imageHeight, 630);
    assert.equal(head.imageType, 'image/jpeg');
    assert.equal(head.imageAlt, HOME_SHARE_IMAGE_ALT);
    const html = injectSocialHead(sourceHtml, head);
    assert.equal(html.match(/property="og:image"/g)?.length, 1);
    assert.ok(html.includes(`property="og:image" content="${expectedUrl}"`));
    assert.ok(html.includes(`name="twitter:image" content="${expectedUrl}"`));
  }
  assert.ok(sourceHtml.includes(`property="og:image" content="${expectedUrl}"`));
  assert.ok(sourceHtml.includes(`name="twitter:image" content="${expectedUrl}"`));
  assert.ok(sourceHtml.includes('property="og:image:width" content="1200"'));
  assert.ok(sourceHtml.includes('property="og:image:height" content="630"'));
  assert.ok(sourceHtml.includes('property="og:image:type" content="image/jpeg"'));
  const asset = readFileSync(new URL('../../../public/og/mystery-hub-share-v1.jpg', import.meta.url));
  assert.equal(asset.readUInt16BE(0), 0xffd8);
  assert.ok(asset.length < 300_000);
});

test('dedicated app and restricted page previews retain existing behavior', () => {
  assert.equal(publicPageHead('app').image, APP_SHARE_IMAGE.image);
  assert.notEqual(dataOnlySocialHead('app').image, expectedUrl);
  assert.notEqual(dataOnlySocialHead('orders').image, expectedUrl);
  assert.equal(dataOnlySocialHead('orders').noindex, true);
  assert.equal(dataOnlySocialHead('admin').noindex, true);
  assert.notEqual(dataOnlySocialHead('admin').image, expectedUrl);
  assert.equal(pageIndexingHead('/admin').image, '');
  assert.equal(pageIndexingHead('/admin').noindex, true);
});
