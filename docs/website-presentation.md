# Website presentation and release

The site defaults to the full Mystery Hub presentation. The frontend renders public content while it checks the operating API. Without a valid answer and confirmed database readiness, it shows public information, withholds account and order data, and defers transactional and operational components. An older API without a readiness field is handled as unavailable. Payment and service permissions still come from the existing backend controls.

## Selecting a presentation

- The optional build setting `VITE_WEBSITE_PRESENTATION` accepts `FULL_WEBSITE` or `DATA_ONLY_WEBSITE`. Use the same value on both Render services for an explicit override across origins. Rebuild the static site after changing this value. Blank or unset follows the preference and default below. An invalid nonempty value selects the data-only website.
- With the setting unset, Service Control Center → Website presentation uses the saved Admin choice when the operating API can confirm database readiness. Saves require an authenticated Admin, exact confirmation and the revision last read. Settings and audit commit together. This setting uses the existing configuration table and never creates a wallet account. If either deployment has an override, remove it to use the Admin preference consistently on both origins.
- If the preference cannot be read, the site uses the full default. An explicit build setting still applies during an API outage. No browser-stored preference enables operational functionality. An unavailable Admin response is shown as an error, and a lost response asks the operator to refresh before retrying.
- `DATA_ONLY` and `FULL_PLATFORM` continue to control backend operations. The public presentation only adds an explicit list of informational GET and HEAD routes. Private applications, owner previews, account data, payment and supplier routes retain their existing gates. The separate Paystack setting still controls new Paystack collection.
- Database maintenance runs before application middleware. When the explicit provisional recovery frontend flag, server marker or API status is present, the recovery surface supersedes public presentation. During provisional recovery, follow the separate recovery PR's frontend flag and backend deployment sequencing. A dry merge of recovery PR #176 found overlaps in the entrypoint, readiness, HTML routing and startup hints. When that PR is rebased under its own release gate, retain its dedicated recovery shell and allowlist ahead of these presentation decisions and rerun the recovery tests on both origins.

## Current production rollout

Both Render services auto-deploy from main. The API's startup checks the expected production database before listening, then starts its existing workers. While that database returns 503 on readiness, use a merge commit with Render's documented `[skip render]` directive, then manually deploy the latest main commit to the **existing static site only**. This does not need a change to either service's auto-deploy configuration. Verify the deployed frontend's revision and the retained API revision separately. Deploy the matching API revision as part of a separately safe backend release. Until then, the static frontend uses its default or build override, and Admin preference persistence is available in isolated verification.

Verify desktop and mobile browsing, direct paths, restricted operations, and the absence of unexpected API requests. Production database readiness, payment activation and broader recovery have their own release requirements.

## Developer preview

The static SPA serves `/developers` and its guides, reference, planned API pages and local simulator in the full presentation. The existing operating-mode check still applies. Recovery takes precedence and the data-only presentation omits these pages. All examples use bundled fixtures. The simulator sends no HTTP requests.

The frontend matcher is deliberately separate from the shared server allowlist. Before advertising canonical-domain links, review the public HTML GET and HEAD routes in a separately authorized API release, retain recovery precedence and private route protections, and verify direct links on both hosts. No developer API routes or credentials are required for this preview.
