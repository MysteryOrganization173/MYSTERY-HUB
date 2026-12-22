/**
 * Emergency Data-only storefront, premium Christmas restoration (docs/data-only-christmas-restoration.md).
 * The presentation returns; the Data-only scope, the payment pause and the December prices stay exactly as they are.
 */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { OperatingModeContext } from '../../../src/context/OperatingMode.js';
import { usePurchasesOpen } from '../../../src/hooks/usePurchaseAvailability.js';
import { dataOnlyFaqs, dataOnlySteps, isDataOrder } from '../../../src/components/home/dataOnlyContent.js';
import { DECEMBER_EXPANDED_PLAN } from '../../../shared/decemberExpandedPlan.js';
import type { OperatingStatus } from '../../../shared/operatingMode.js';

const read = (file: string) => readFileSync(file, 'utf8');
/** Source without comments, so a sentence explaining what is left out never counts as including it. */
const code = (file: string) => read(file).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1').replace(/\{\/\*[\s\S]*?\*\/\}/g, '');

const DATA_ONLY_FILES = [
  'src/components/home/DataOnlyHome.tsx',
  'src/components/home/dataOnlyContent.ts',
  'src/components/common/DataOnlyNavigation.tsx',
  'src/seasonal/christmas/home/DataOnlyChristmasHome.tsx',
  'src/seasonal/christmas/member/DataOnlyChristmasMember.tsx',
];
const SUSPENDED = /wallet|\bearn\b|referral|marketplace|website|airtime|\bafa\b|creative|greetings|countdown|mysteryai|results-checkers|'services'/i;

test('the Data-only pages name, link and import nothing suspended', () => {
  for (const file of DATA_ONLY_FILES) {
    const source = code(file);
    // Imports, hrefs and page names: only Data, Orders, Help, Home and (for staff) Admin.
    for (const line of source.split('\n').filter(l => /^import |href=|setActivePage\(|page: '/.test(l.trim()))) {
      // The season's own words (a time-of-day greeting, the days to Christmas) are not the suspended services.
      const cleaned = line.replace(/memberGreeting|seasonCountdown/g, '');
      assert.doesNotMatch(cleaned, SUSPENDED, `${file}: ${line.trim()}`);
    }
    assert.doesNotMatch(source, /countdownInvite|\/countdown|openCountdown|fireworks|audio|<video/i, file);
  }
  const footer = read('src/seasonal/christmas/shell/ChristmasShell.tsx');
  const dataFooter = footer.slice(footer.indexOf('export function DataOnlyChristmasFooter'));
  assert.doesNotMatch(dataFooter, /page: '(?:wallet|earn|marketplace|website|afa|creative|services|about)'|openDataPage\('airtime'\)/i);
  // The payment line follows the server's payment status: checkout is never advertised while payments are paused.
  assert.match(dataFooter, /newPaystackPayments\s*\?[\s\S]*Secure Mobile Money checkout[\s\S]*:\s*<p className="xs-footer-pay"><PauseCircle/);
});

test('App selects the header, tab bar and footer using presentation', () => {
  const app = read('src/App.tsx');
  // They receive the page App renders, so a suspended address (shown as Home) is marked as Home.
  assert.match(app, /\{dataOnly \? <DataOnlyNavigation page=\{navigationPage\} \/> : <Navbar \/>\}/);
  assert.match(app, /\{dataOnly \? <DataOnlyMobileNav page=\{navigationPage\} \/> : <MobileNav \/>\}/);
  assert.match(app, /\{dataOnly \? <SeasonalDataOnlyFooter page=\{navigationPage\} fallback=\{<DataOnlyFooter \/>\} \/> : <SeasonalFooter fallback=\{<Footer \/>\} \/>\}/);
  assert.match(app, /const dataOnly = presentation === 'DATA_ONLY_WEBSITE';/);
  assert.match(app, /const allowed = pageAllowed && \(!privatePage \|\| richFeatures\);/);
  assert.match(app, /\{!newPaystackPayments && \(activePage==='data' \|\| activePage==='home'\) &&/);
  assert.match(read('src/components/home/HomePage.tsx'), /if \(dataOnly\) return <DataOnlyHome \/>;/);
  const nav = code('src/components/common/DataOnlyNavigation.tsx');
  assert.match(nav, /\{isAdmin && <li>/, 'Admin is offered to staff accounts only');
  assert.match(nav, /aria-controls="mobile-menu"/);
  assert.match(nav, /useOverlayLock\(menuOpen, headerRef\)/);
});

test('in Data-only mode the season downloads only the Data-only homepages', () => {
  const seasonal = read('src/seasonal/Seasonal.tsx');
  assert.match(seasonal, /const loadDataOnlyHome = retryOnce\(\(\) => import\('\.\/christmas\/home\/DataOnlyChristmasHome'\)\);/);
  assert.match(seasonal, /const loadDataOnlyMember = retryOnce\(\(\) => import\('\.\/christmas\/member\/DataOnlyChristmasMember'\)\);/);
  assert.match(seasonal, /void \(dataOnly \? loadDataOnlyHome : loadChristmasHome\)\(\)/);
  assert.match(seasonal, /if \(dataOnly\) \{ if \(season\.heldForSignedIn && page === 'home'\) void loadDataOnlyMember\(\)[^;]*; return; \}/);
  assert.match(seasonal, /if \(dataOnly\) \{ if \(season\.active && isAuthModalOpen\) void loadDataOnlyMember\(\)[^;]*; return; \}/);
  // The Data-only homepages never import the full-platform compositions (and so none of their requests).
  for (const file of ['src/seasonal/christmas/home/DataOnlyChristmasHome.tsx', 'src/seasonal/christmas/member/DataOnlyChristmasMember.tsx', 'src/components/home/DataOnlyHome.tsx']) {
    assert.doesNotMatch(read(file), /from '\.\/ChristmasHome'|from '\.\/ChristmasMemberHome'|from '\.\/ChristmasMemberView'|from '\.\/MemberHome'|HomeWalletSummary|useOwnerWebsites/, file);
  }
});

test('the signed-in Data-only homepage reads the account’s recent orders and presents only Data orders', () => {
  const home = code('src/components/home/DataOnlyHome.tsx');
  const calls = home.match(/\b(get|post|fetch)\w*OnServer\(|\bfetch\(/g) || [];
  // The only read made here; Buy again's reorder lookup (useBuyAgain) runs only when payments are open.
  assert.deepEqual(calls, ['getAccountOrdersOnServer('], 'one account read on load');
  assert.match(home, /orders: orders\.filter\(isDataOrder\)/);
  const order = (service_type?: string) => ({ service_type } as Parameters<typeof isDataOrder>[0]);
  assert.deepEqual(['data', 'instant_bundle', undefined, 'airtime', 'marketplace', 'afa', 'website'].map(t => isDataOrder(order(t))), [true, true, true, false, false, false, false]);
  assert.match(home, /if \(isAuthChecking\)/, 'a placeholder holds the page while the session is checked');
  assert.match(home, /if \(user && sessionToken\) return <DataOnlyMemberDashboard key=\{sessionToken\} \/>;/);
  // Buy again is offered only while payments are open.
  assert.match(home, /buyAgain: purchasesOpen \? order =>/);
});

const probe = (status: OperatingStatus) => renderToStaticMarkup(React.createElement(OperatingModeContext.Provider, { value: status },
  React.createElement(() => React.createElement('i', null, `${usePurchasesOpen()}:${usePurchasesOpen('instant')}`))));

test('buying words follow the server’s payment status (presentation only: checkout and the server enforce the pause)', () => {
  assert.equal(probe({ mode: 'DATA_ONLY', revision: 'r', newPaystackPayments: false }), '<i>false:false</i>');
  assert.equal(probe({ mode: 'DATA_ONLY', revision: 'r', newPaystackPayments: true }), '<i>true:true</i>');
  // No signed-in customer here: Wallet checkout (FULL_PLATFORM only) needs an account.
  assert.equal(probe({ mode: 'FULL_PLATFORM', revision: 'r', newPaystackPayments: false }), '<i>false:false</i>');
  assert.equal(probe({ mode: 'FULL_PLATFORM', revision: 'r', newPaystackPayments: true }), '<i>true:true</i>');
  // Direct bundle components now also distinguish the read-only recovery state, which cannot be clicked.
  for (const file of ['src/components/data/CompactBundleRow.tsx', 'src/components/data/DataBundleTile.tsx']) {
    const source = read(file);
    assert.match(source, /const purchasesOpen = usePurchasesOpen\(\)/, file);
    assert.match(source, /readOnly \? 'Paused' : purchasesOpen \? 'Buy' : 'View'/, file);
    assert.match(source, /onClick=\{readOnly \? undefined : buy\}/, file);
  }
  assert.match(read('src/components/data/InstantBundleCard.tsx'), /usePurchasesOpen\('instant'\) \? 'Buy' : 'View'/);
  const paused = dataOnlySteps(false).map(step => step.title).join(' | ');
  assert.doesNotMatch(paused, /Pay with|MoMo/);
  assert.match(paused, /New payments are paused/);
  assert.match(dataOnlySteps(true).map(step => step.title).join(' | '), /Pay with MoMo through Paystack/);
  assert.equal(dataOnlyFaqs(false)[0].id, 'payments-paused');
  assert.ok(!dataOnlyFaqs(true).some(faq => faq.id === 'payments-paused'));
  assert.ok(dataOnlyFaqs(true).every(faq => !/wallet|earn|website|marketplace|mystery ai|airtime/i.test(faq.question + faq.answer)));
});

test('the 39 December promotional prices are unchanged (Admin preset; effective prices stay with the saved campaign)', () => {
  const prices = Object.fromEntries(Object.entries(DECEMBER_EXPANDED_PLAN.products).map(([id, product]) => [id, (product as { campaignMinor: number }).campaignMinor]));
  assert.deepEqual(prices, {
    'mtn-1gb': 499, 'mtn-2gb': 899, 'mtn-3gb': 1339, 'mtn-4gb': 1779, 'mtn-5gb': 2199,
    'mtn-6gb': 2629, 'mtn-8gb': 3499, 'mtn-10gb': 4369, 'mtn-15gb': 6539, 'mtn-20gb': 8699, 'mtn-25gb': 10849, 'mtn-30gb': 12999, 'mtn-40gb': 17299,
    'at-1gb': 479, 'at-2gb': 889, 'at-3gb': 1329, 'at-4gb': 1759, 'at-5gb': 2189, 'at-6gb': 2619, 'at-7gb': 3049, 'at-8gb': 3479, 'at-9gb': 3909,
    'at-10gb': 4339, 'at-12gb': 5199, 'at-15gb': 6489, 'at-20gb': 8649, 'at-25gb': 10799, 'at-30gb': 12949, 'at-40gb': 17249, 'at-50gb': 21549, 'at-100gb': 42999,
    'telecel-10gb': 4349, 'telecel-15gb': 6449, 'telecel-20gb': 8549, 'telecel-25gb': 10599, 'telecel-30gb': 12279, 'telecel-40gb': 16369, 'telecel-50gb': 20349, 'telecel-100gb': 39599,
  });
  assert.equal(Object.keys(prices).length, 39);
  // Every price on these pages comes from the server catalogue: no prices are written into the new files.
  for (const file of DATA_ONLY_FILES) assert.doesNotMatch(code(file), /GH₵\s?\d|campaignMinor|priceGhc\s*[:=]\s*\d/, file);
});


test('Data-only customer app promotions restore the existing install, follow and coordinated notification experience', () => {
  const app = read('src/App.tsx');
  assert.match(app, /const customerPromotions = richFeatures \|\| \(dataOnly && databaseAvailable && !provisionalAccounts\)/);
  assert.match(app, /customerPromotions && <AppLaunchLayer dataOnly=\{dataOnly\}/);
  assert.match(app, /customerPromotions && <InvitationLayer[^>]+allowNotifications=\{customerPromotions\}/);
  assert.match(app, /customerPromotions && <NotificationsEntryHost/);
  assert.match(app, /customerPromotions && <NotificationCenterHost/);
  const invitations = read('src/components/pwa/InvitationLayer.tsx');
  assert.match(invitations, /if \(!allowNotifications \|\| isAuthChecking \|\| !onCalmPage\) return/);
  assert.match(invitations, /notifications: allowNotifications && Boolean\(notifyInvite\)/);
  assert.match(invitations, /const assessed = !allowNotifications \|\| notifyAssessed === accountKey/);
  for (const file of [DATA_ONLY_FILES[0], DATA_ONLY_FILES[3], DATA_ONLY_FILES[4]]) assert.match(read(file), /<InstallAppPromo/);
  const nav = read(DATA_ONLY_FILES[2]);
  const shell = read('src/seasonal/christmas/shell/ChristmasShell.tsx').split('export function DataOnlyChristmasFooter')[1];
  for (const source of [nav, shell]) {
    assert.match(source, /ROUTE_PATH_MAP\.app/);
    assert.match(source, /contact\.whatsappChannelUrl/);
    assert.match(source, /contact\.telegramChannelUrl/);
    assert.match(source, /<ShareAppButton/);
    assert.match(source, /openNotificationSettings/);
  }
  const config = read('src/config/business.ts');
  assert.ok(config.includes('https://whatsapp.com/channel/0029VbEXo21LtOjGuEL4QR2P'));
  assert.ok(config.includes('https://t.me/mysteryhubapp'));
  assert.ok(!config.includes('0029Vb97gokADTOKgN8Nzr0s'));
  assert.match(read('src/pwa/invitations.ts'), /channel: 'mh_channel_invite_v2'/);
});
