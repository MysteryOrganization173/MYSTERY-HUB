import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { serverSeasonStatus } from '../../../shared/seasonal';

const source = (path: string) => readFileSync(new URL('../../../' + path, import.meta.url), 'utf8');

test('app phone uses a bounded evergreen artwork panel, separate from the live miniature interface', () => {
  const preview = source('src/components/app/AppPhonePreview.tsx');
  const css = source('src/components/app/app-landing.css');
  assert.match(preview, /<SeasonalPhoneArtwork[^>]*fallback=\{<EvergreenArtwork \/>\}/);
  assert.ok(preview.includes('/assets/app-preview-accra-v1.webp'));
  assert.match(preview, /width=\{720\} height=\{540\}/);
  assert.match(css, /\.mh-applp-phone-art\s*\{[^}]*aspect-ratio:\s*4\s*\/\s*3/);
  assert.match(css, /\.mh-applp-phone-art\s*>\s*img\s*\{[^}]*object-fit:\s*contain/);
  assert.doesNotMatch(css, /\.mh-applp-phone-copy\s*\{[^}]*position:\s*absolute/);
  const art = readFileSync(new URL('../../../public/assets/app-preview-accra-v1.webp', import.meta.url));
  assert.equal(art.toString('ascii', 8, 12), 'WEBP');
  assert.ok(art.length < 100_000, 'keep the small preview asset lightweight');
});

test('data-only preview uses four navigation columns, and full preview uses five', () => {
  const preview = source('src/components/app/AppPhonePreview.tsx');
  const css = source('src/components/app/app-landing.css');
  assert.match(preview, /mh-applp-phone-tabs\$\{dataOnly \? ' is-data-only'/);
  assert.match(css, /\.mh-applp-phone-tabs\s*\{[^}]*repeat\(5,/);
  assert.match(css, /\.mh-applp-phone-tabs\.is-data-only\s*\{[^}]*repeat\(4,/);
});

test('phone artwork follows the shared seasonal shell and retains an evergreen fallback', () => {
  const seasonal = source('src/seasonal/Seasonal.tsx');
  const section = seasonal.slice(seasonal.indexOf('export function SeasonalPhoneArtwork'), seasonal.indexOf('export function SeasonalHome'));
  assert.match(section, /season\.shellActive/);
  assert.match(section, /SeasonalBoundary fallback=\{fallback\}/);
  assert.match(section, /Suspense fallback=\{fallback\}/);
  const artwork = source('src/seasonal/christmas/home/PhoneArtwork.tsx');
  assert.match(artwork, /<HeroScene[^>]*layout="compact"[^>]*tokens=\{dataOnly \? DATA_ONLY_TOKENS : undefined\}/);
  for (const [date, active] of [['2026-12-22', true], ['2027-01-01', true], ['2027-01-06', false]] as const) {
    assert.equal(serverSeasonStatus('christmas-2026', new Date(date + 'T12:00:00Z')).active, active);
  }
});
