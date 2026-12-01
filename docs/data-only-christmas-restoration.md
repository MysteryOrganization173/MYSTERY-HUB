# Data-only storefront: premium Christmas restoration

Emergency frontend release on top of PR 165 (`DATA_ONLY` operating mode, Paystack new-payment pause). It brings back
the approved premium and Christmas presentation for the Data-only storefront without restoring any suspended service.
`DATA_ONLY`, the payment pause, routing, APIs, prices and checkout are unchanged: this is presentation only.

## What changed

| Surface | Data-only behaviour now |
| --- | --- |
| Guest homepage | In season, `DataOnlyChristmasHome`: the approved hero (gift scene with Data, Instant, tracking and support tokens, Ghanaian greeting, decorative day count with no Countdown link), the December tray from the server catalogue, the Welcome Offer card, a receipt explaining what works right now, order tracking and support, and the sign-off. Out of season, `DataOnlyGuestHome`: the ordinary hero, featured bundles, Why Mystery Hub and Data-only FAQs. |
| Signed-in homepage | `DataOnlyHome` reads only `GET /api/account/orders` (limit 5). In season, `DataOnlyChristmasMember` (the approved member design: name, greeting, gift tag, Data and My Orders deck, latest order, recent activity or the Welcome Offer, support, sign-off); otherwise `DataOnlyMemberView` in the ordinary member design. While the session is checked a placeholder holds the page, so no guest homepage flashes. |
| Header | `DataOnlyNavigation` follows the approved Navbar: sticky blurred header, seasonal lights and logo hat, underlined current page, account menu from 1024px (name, phone, My Orders, My Account, Admin for staff, Sign Out), one menu button below 1024px opening the overlay menu (overlay lock, Escape, Back, scrim and focus return). |
| Phone tab bar | `DataOnlyMobileNav`: Home, Data, Orders, Help, in the approved `.mh-bottom-nav` design; hidden over checkout, receipts, sign-in and My Account. |
| Footer | In season `DataOnlyChristmasFooter` (the approved seasonal footer with Data, orders, help and privacy, all support contacts and the Staff Portal); otherwise the rebuilt `DataOnlyFooter`. The "Secure Mobile Money checkout" line appears only while new payments are open; while paused it states the pause. |
| Buying words | `usePurchasesOpen()` turns "Buy" into "View" on bundle rows, tiles and Instant cards and swaps the "how it works" steps and FAQs, while new payments are paused. Checkout and the server still enforce the pause whatever the page says, and the words return when the server reports payments open. |
| December rows | The campaign price block wraps its label at narrow widths, so rows no longer spill out of their panel at 360px (also present on main before this release). |

Nothing here links to or imports Airtime, AFA, Marketplace, Website Builder, reseller storefronts, Creative Studio,
Wallet, Earn or referrals, Greetings, Gifts, the standalone Countdown or Mystery AI. No music, fireworks, footage or
Countdown resources are loaded.

## Loading

- `SeasonalShellLayer` warms the Data-only homepage chunks in `DATA_ONLY` (and the full-platform ones only in
  `FULL_PLATFORM`).
- Gzip sizes (production build): `DataOnlyChristmasHome` 3.7 KB, `DataOnlyChristmasMember` 3.4 KB, the shared hero
  artwork chunk 5.3 KB. The App chunk grows by 5.6 KB (the Data-only homepage, header, tab bar and footer, which
  must be ready at first paint in the current production mode). Previously a Data-only visit in season still
  downloaded the unused 12.8 KB full-platform Christmas homepage.
- Known limitation: the 3.7.3 head script (`startupHints`) runs before the operating mode is known and, in season,
  still preloads the full-platform Christmas homepage chunk on `/` (download only, never executed; about 8 KB now that
  the hero artwork is shared). Making it mode-aware means asking `/api/operating-mode` from the head script; left for
  a later performance pass.

## Verification

- `server/suppliers/__tests__/dataOnlyChristmasStorefront.test.ts`: no suspended links or imports in the Data-only
  files, App and HomePage wiring, Data-only chunk loading, one account read, buying words by payment status, and the
  39 December preset prices pinned exactly.
- `scripts/reviewDataOnlyChristmas.cjs` (local only, synthetic accounts and orders, in-memory APIs): 32 checks at
  360, 390, 430, 768, 1280 and 1440px across seasonal and ordinary, guest, signed-in, new account and auth loading,
  paused and open payments, `DATA_ONLY` and `FULL_PLATFORM`. Browser emulation, not physical-device testing.

## Restore

No change to the restore steps in `docs/emergency-data-only.md`. Choosing `FULL_PLATFORM` in Admin brings back the
full Navbar, tab bar, footer and homepages (verified locally); setting new payments open brings back "Buy" and the
checkout line automatically.
