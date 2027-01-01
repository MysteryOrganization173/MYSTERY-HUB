# Buy Data and checkout reading sizes

This pilot covers the retail Data page and the shared checkout sheet. It does not change the root font size, the viewport settings or the global text adjustment policy. It adds no runtime script, tracking, dependencies, requests or account preferences.

## Baseline

The starting point was main at c19f573, also the revision reported by both Render services at inspection. The catalogue already used relative units, two to four columns and a narrow-width fallback. PR #206 kept each price intact and let Buy move below it. PR #208 requires confirmation on a detected network mismatch. Keep both behaviours. At 320 CSS pixels with a simulated 32px root, the old checkout title was truncated, the amount collided with the product name and the input reserved almost all its space for icons. The guest menu could also extend past the right edge.

## Applying the same pattern

- Opt in at a component boundary. The tokens in src/index.css are scoped to .mh-ds and .mh-checkout. Use --mh-caption for supporting detail, --mh-body for descriptions, --mh-input for mobile fields and --mh-control for a touch target minimum. Keep existing relative utilities where they already work. Changing a viewport width should never set the root font preference.
- Use a relative line height and let rows grow. Hold gutters, decorative sizes and corner radii near the original size. Let labels wrap, then reflow the controls, then reduce column count. Use the available component width in rem for that decision. An ordinary phone still gets two cards across where at least 17rem is available. The three- and four-column layouts also yield when the usable area is too narrow.
- Keep the intrinsic price width and let Buy move under it. Bound the price content by the tile so long promotion text can wrap. The existing full tile remains the purchase target. Do not introduce ellipsis on amounts, network names or purchase details.
- At a narrow review width, move the price and network indicator onto their own lines. Below 22rem of available height the sheet scrolls as a unit. At other heights the form scrolls between the header and the action. Keep the existing visualViewport handling, focus behaviour and safe-area insets. Long text in editable email and search fields can pan normally. A complete formatted phone number must fit.
- Keep the header and footer overrides conditional on the Data page. When the full links or account controls would collide, use the existing menu. The compact menu must retain account access and the correct guest or member orders link.
- CSS for checkout is imported through the main stylesheet. The component can still be imported by server tests without a CSS loader.

## Native preferences

Changing a browser default font affects relative units and can also move media-query breakpoints. Changing the root in a test only models part of that. Page zoom changes effective layout space and scales the whole page. Pinch zoom can change the visual viewport without reflow. Display size affects the space exposed to a browser. Automatic text inflation is a separate mobile heuristic controlled in part by text-size-adjust.

[Android 14](https://developer.android.com/about/versions/14/features#non-linear-font-scaling) introduced nonlinear font scaling up to 200%. A browser can map those settings differently. Test [Android Chrome zoom](https://support.google.com/chrome/answer/96810?co=GENIE.Platform%3DAndroid), [Galaxy display settings](https://www.samsung.com/us/support/troubleshoot/TSG10013258/), Samsung Internet's own controls, [Safari page settings](https://support.apple.com/en-asia/guide/iphone/iphb3100d149/ios) and [Firefox preferences](https://support.mozilla.org/en-US/kb/change-fonts-and-colors-websites-use) independently. Standalone installations need a separate check in their host engine. No browser or device is identified at runtime.

The [text-scale metadata](https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/meta/name/text-scale) can change the initial font size across a whole document. The app uses a shared entry document and client routing. A route-only insertion could carry the setting into untested pages. The pilot leaves the document alone. The Chromium test inserts the metadata before parsing only in a separate local Playwright context. With an emulated 2× OS setting the measured root was 16px without metadata and 32px with it. The 14px description became 28px once. Do not multiply rem values again with [preferred-text-scale](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Values/env) or add an independent manual multiplier. See [Chrome guidance](https://developer.chrome.com/docs/modern-web-guidance/guides/accessibility/respect-os-text-scale) and [text-size-adjust](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/text-size-adjust). Support varies. Leave document-wide activation for a separate review across all routes.

## Reproduce

Build first. Use Python Playwright with the corresponding browser binaries installed. All requests are intercepted locally. Service workers are blocked and the mock initialization endpoint cannot create a payment. No account or supplier credentials are required.

```sh
npm run build
python scripts/checkCatalogueBrowser.py
ENGINE=chromium SHOTS=/tmp/mh-chromium python scripts/checkAdaptiveTypography.py
ENGINE=firefox SHOTS=/tmp/mh-firefox python scripts/checkAdaptiveTypography.py
ENGINE=webkit SHOTS=/tmp/mh-webkit python scripts/checkAdaptiveTypography.py
```

Set CHROME_BIN to use a custom Chromium executable. Set TEST_OS_SCALE=1 on Chromium builds with the experimental Emulation.setEmulatedOSTextScale command for the separate OS test. Firefox also runs with its actual default font preference set to 32px. SHOTS is optional and selects a local output folder. The default fixtures include 1, 2, 5, 10, 25, 50 and 100GB across three networks. To compare real catalogue content use the same frozen public products JSON via CATALOGUE_JSON on both builds. FONT_DIR may point to a local @fontsource-variable directory with Outfit and Plus Jakarta Sans. BRAND_PNG may point to a local copy of the public brand mark. These assets are optional and stay outside the repository.

The matrix covers 320, 360, 390, 430, 768, 1024, 1280, 1440 and 1920 CSS pixels, each with 100%, 115%, 125%, 150%, 175% and 200% simulated root sizes. It inspects bounds and overflow, relative sizing, columns, amount and button positions, and whether controls can be scrolled into view and hit. Extra checks include mismatch confirmation and reset, invalid numbers, seasonal suspension, Flexi, empty search, long prices, text spacing, landscape and short heights. The 320 × 256 case models the available space of a 1280 × 1024 desktop at 400% zoom. It does not operate the browser zoom UI.

Review [resize text](https://www.w3.org/WAI/WCAG22/Understanding/resize-text.html), [reflow](https://www.w3.org/WAI/WCAG22/Understanding/reflow.html), [text spacing](https://www.w3.org/WAI/WCAG22/Understanding/text-spacing.html), [contrast](https://www.w3.org/WAI/WCAG22/Understanding/contrast-minimum.html), [focus visibility around sticky controls](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) and [target size](https://www.w3.org/WAI/WCAG22/Understanding/target-size-minimum.html) manually as well. These checks do not certify WCAG conformance.

## Before release

On a staging copy with payments disabled, use a Galaxy A07 in Chrome, Samsung Internet and the installed PWA, then Safari on an iPhone. Start with the normal font and zoom, increase the system font to its maximum, then reset it and try browser enlargement separately. Check the service status, guest and member menus, last card, network name and final price. Open checkout, type a test number from another network, verify the checkbox receives focus, change the number and check it resets. With the keyboard open, rotate, scroll to the amount and return to Close. Stop before payment. Check both orientations and the browser's real desktop zoom controls. Restore the original preferences afterwards.
