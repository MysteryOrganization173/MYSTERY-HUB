# Mystery Tools · Sprint 1 release

Mystery Tools (MTools) is a separate customer surface by Mystery Hub. The main site links to Tools in the full desktop menu, mobile menu and standard footer. The M mark is the existing BrandLogo Cloudinary original scaled for local delivery. The product links back to Mystery Hub for the usual account controls. No sign-in is needed to work with files.

## Release boundary

VITE_TOOLS_ENABLED=true enables the feature on the full website. Express rechecks the approved presentation for each route and sitemap request. The static build emits indexable pages only with explicit FULL_WEBSITE. VITE_WEBSITE_PRESENTATION is a platform-wide override. Never change a restricted deployment's presentation or commercial mode just to preview Tools. Tools is independent of commercial operating mode. An approved full presentation permits local work during payment outages. An open workspace survives transient readiness loss. Explicit data-only presentation or maintenance closes it. Without a build override, new access requires confirmed runtime presentation.

For a review using synthetic readiness only, build as below and run the browser check. Do not deploy the fixture response.

```sh
npm ci
VITE_TOOLS_ENABLED=true VITE_WEBSITE_PRESENTATION=FULL_WEBSITE npm run build
node --import tsx scripts/checkToolsBuild.ts
npm test -- server/suppliers/__tests__/tools.test.ts
npm run lint
python -m http.server 4173 --bind 127.0.0.1 --directory dist
# In a second shell with Chromium, Playwright for Python, Pillow and PyMuPDF
python scripts/checkToolsBrowser.py
```

The optional browser check writes screenshots under dist/review. Rebuild from clean source before any release. Use Node 24 or compatible Node 22.13+. This repository tracks an absolute node_modules symlink. Keep local dependency-directory changes out of commits.

Express checks runtime availability for the generated Tools surface and sitemap. A separate static host cannot observe runtime restrictions before sending HTML. Build and publish only for the intended mode, rebuild when changing visibility and purge cached HTML and sitemap. Check direct and trailing-slash routes, worker MIME types, same-origin module workers, blob downloads and PDF.js WASM on the actual host. The built-in push worker does not cache files. The static deployment rules require an explicit Render rewrite for a new tool. The build check guards against missing rules.

## Endpoints and capabilities

The canonical origin is https://mysterybundlehub.com. Routes are conditional on presentation.

| Path | Workflow |
|---|---|
| /tools | Local alias search, category filters, grid/list, recent tools, favourites and remembered light, dark or system mode |
| /tools/images-to-pdf | JPG, PNG, WebP, capture where available, order, rotate, margins, fit/fill preview, A3/A4/Letter/original, quality presets |
| /tools/pdf-to-images | Render selected pages, ranges or all pages at 72, 144 or 216 DPI, JPG/PNG and ZIP |
| /tools/merge-pdf | Order documents by cover, file size and page count, then copy pages |
| /tools/split-pdf | Individual pages, custom ranges or intervals, download individually or as ZIP |
| /tools/organize-pdf | Move, duplicate, rotate, reverse, remove, restore, undo, redo and extract |
| /tools/rotate-pdf | Turn one, selected or all pages by 90, 180 or 270 degrees |
| /tools/extract-pdf-pages | Export selected pages in document order |
| /tools/delete-pdf-pages | Remove selected pages with undo and protection against empty output |

Tool IDs and theme are the only persisted Tools preferences. A single generated PDF or image can pass directly to another compatible workspace in memory. Browser back, refresh or departure can discard edits. The native share sheet can transmit a file to a destination the user chooses. No document upload, remote processor, paid API, tracking write or new infrastructure is involved. Startup uses the existing operating endpoint and font links. Worker code, maps, standard fonts and decoding assets load from the deployment. If aggregate analytics are approved later, count visits at route activation and measure elapsed time and outcome around processFiles. Exclude inputs, identifiers, output names, file metadata and error strings.

## Reliability and compatibility

PDF.js 6.5.438 (Apache 2.0, legacy browser build and local worker) parses, previews and rasterizes PDFs. pdf-lib 1.17.1 (MIT) writes image PDFs and copies pages in a dedicated worker for document edits. This latest stable pdf-lib release has a slow release cadence. Keep the dependency behind the processor and monitor upstream fixes. fflate 0.8.4 (MIT) stores already-compressed outputs in a ZIP. Native canvas and createImageBitmap handle photos. The initial retail entry excludes these engines.

Use flattened input. Exports omit annotations and can lose forms, signatures, bookmarks and document-level behaviour. Not a redaction tool. Preserve originals. Password-protected files are rejected. Unsupported codecs, complex colour profiles, extremely large decoded streams and device-specific canvas limits may still fail. Photo exports flatten transparency onto white and re-encode, with High capped at 16 MP and 6000 pixels per side. Preview thumbnails decode serially near the viewport. Safety limits include 40 MP source pictures, 64 MiB of selected inputs, 16 open merge PDFs, 200 image inputs, 1500 pages, 16 MP per raster export and roughly 80–100 MiB of accumulated outputs. Undo retains source material until the project is cleared or old history is discarded. Canvas encoding and final serialization can delay cancellation. A browser download click does not confirm a successful disk write.

## Search and discovery audit

The existing index carries Organization and WebSite identity. Preserve Mystery Hub as site name. The registry supplies per-page social tags, canonical URLs, instructions, FAQs, links, breadcrumbs, WebPage and WebApplication or ItemList markup. The directory uses the MTools alternate name. Google requires extra evidence such as reviews or ratings for software rich results. None are asserted. Local checks parse the JSON and verify route consistency. Use the [Google breadcrumb guide](https://developers.google.com/search/docs/appearance/structured-data/breadcrumb), [software app guide](https://developers.google.com/search/docs/appearance/structured-data/software-app) and [Schema.org WebApplication](https://schema.org/WebApplication) for release review.

A read-only sample of the existing live site found the following.

- Home, /data and /help returned 200 with distinct titles and canonicals, with no H1 before JavaScript. /developers and /developers/docs had distinct titles and canonicals and the same limitation. The Express developer head reuses broad integration copy and retail art. The existing sitemap listed only home, data and help.
- /airtime, /website-builder, /results-checkers and /about returned 503 with noindex. Respect that restricted state. MTN, Telecel and AT are choices within /data. There are no distinct canonical network pages in the route map.
- The static SPA fallback risked reusing retail metadata on direct links. The build now writes data/help heads and, in explicit full builds, homepage, Builder, About, Services and public developer page metadata. Only Tools pages gain pre-JavaScript body content here. Interactivity requires JavaScript. No new robots.txt rule was needed. The existing file advertises https://mysterybundlehub.com/sitemap.xml. The enabled full sitemap has 33 URLs and the restricted map retains three. No fabricated modification dates. Private, console, transaction and future routes stay out.
- Prioritize deployment verification and resolving shared developer copy first. Next add useful readable HTML for the core services and public guides. Then evaluate distinct carrier pages if they provide real network-specific information. Revisit Builder, Education and Airtime only as operational availability permits. Replace the approved brand-mark fallback with one 1200 × 630 Tools share card and optional per-tool variants.

## Founder Search Console checklist

1. Verification is unknown. No verification meta tag appeared in the sampled HTML. Check existing property access before making changes. Prefer the mysterybundlehub.com Domain property. If outstanding, have an authorized owner add Google's DNS TXT record and verify. No DNS edits were made.
2. After approval and release, submit https://mysterybundlehub.com/sitemap.xml. Inspect /, /data, /help, /developers/docs, /tools, /tools/images-to-pdf, /tools/merge-pdf and /tools/pdf-to-images first. Check canonical selection, redirects, raw and rendered headings, noindex, soft 404s, resources and mobile usability. Run Rich Results Test and Schema Markup Validator on published URLs.
3. Compare weekly impressions, organic clicks, CTR, average position, indexed public URLs, branded and non-branded queries and Ghana versus other countries. Review field LCP, INP and CLS when available. Measure organic tool use and incremental retail conversion only with approved aggregate instrumentation. No Google verification, indexing, traffic or ranking result is implied.

## Review evidence

- The main baseline was 67a65188bc7c12d4c604a187f056244a6785c39f. TypeScript and both default and opted-in production builds succeeded. The final focused run passed 40/40 across Tools, startup hints, app sharing and speech. The broader suite during development passed 3,854 tests with 68 skipped and six failures. Five reproduced on unchanged main (InvitationLayer expectation, two official communications link expectations, member homepage composition and missing PHP/Python raw loaders in the dormant gift reachability test). Speech recognition timeout failed under load and passed on focused rerun. The full run predates the new Tools tests and final refinements. No paid transaction tests were performed.
- All eight workflows passed on local production assets in desktop Chromium with synthetic full-mode readiness. PyMuPDF reopened multi-format A4 pages, verified margins and colour, reversed merge order, split groups, copied text, extraction, deletion, rotation and duplication. Pillow checked rendered dimensions, image formats and visible marks. ZIP files were read independently. Empty, malformed and password-protected inputs failed visibly. A cancelled three-photo export retried successfully. All recorded requests were GETs. The final automated run saw certificate errors on external font loading and worked with fallback fonts. Visual review also covered the branded fonts.
- The directory and result layout checks used 320, 360, 390, 430, 768, 1024, 1280 and 1440 CSS pixels. Representative directory, editor, result, tablet, phone and theme screenshots were visually inspected. No physical phone, Safari, system share target, real camera, production rollout or real-user Web Vitals verification.
- Both the built HTML and local Express responses passed title, description, canonical, social, heading, link and JSON parsing checks for all nine Tools URLs. The build check also exercised an unknown route, a restricted explicit HTML path and both sitemap modes.
- Vite reports the entry chunk at 275.04 → 275.33 kB (86.22 → 86.32 kB gzip) and main App chunk at 418.51 → 412.44 kB (116.10 → 113.89 gzip). Shared chunk boundaries changed. These figures are individual chunks, not total page transfer. Tools JS is 18.18 kB, CSS 10.96 kB and the editor 23.77 kB. PDF.js is 500.14 kB plus a 1,327.59 kB worker. pdf-lib is 428.10 kB for images and the page-copy worker is 423.44 kB. Those processing chunks load only when needed. Build warnings include chunk size and future native Vite config compatibility.
- The dependency audit identified existing Vite and ws advisories, including a critical development-server issue and a high-severity resource issue. No finding named the added processors. Keep development servers private and upgrade in a dedicated maintenance change.

Next, test memory and cancellation on the Galaxy A07, validate the actual deployment headers and crawler responses in staging, review dedicated social artwork and resolve the existing test and dependency issues before launch.
