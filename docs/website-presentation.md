# Website presentation and release

The site defaults to the full Mystery Hub presentation. The frontend renders public content while it checks the operating API. Without a valid answer and confirmed database readiness, it shows public information, withholds account and order data, and defers transactional and operational components. An older API without a readiness field is handled as unavailable. Payment and service permissions still come from the existing backend controls.

## Selecting a presentation

- The optional build setting `VITE_WEBSITE_PRESENTATION` accepts `FULL_WEBSITE` or `DATA_ONLY_WEBSITE`. Use the same value on both Render services for an explicit override across origins. Rebuild the static site after changing this value. Blank or unset follows the preference and default below. An invalid nonempty value selects the data-only website.
- With the setting unset, Service Control Center → Website presentation uses the saved Admin choice when the operating API can confirm database readiness. Saves require an authenticated Admin, exact confirmation and the revision last read. Settings and audit commit together. This setting uses the existing configuration table and never creates a wallet account. If either deployment has an override, remove it to use the Admin preference consistently on both origins.
- If the preference cannot be read, the site uses the full default. An explicit build setting still applies during an API outage. No browser-stored preference enables operational functionality. An unavailable Admin response is shown as an error, and a lost response asks the operator to refresh before retrying.
- `DATA_ONLY` and `FULL_PLATFORM` continue to control backend operations. The public presentation only adds an explicit list of informational GET and HEAD routes. Private applications, owner previews, account data, payment and supplier routes retain their existing gates. The separate Paystack setting still controls new Paystack collection.
- Database maintenance runs before application middleware. The provisional frontend flag, server marker, and API status keep operations and stored account views closed while the selected website presentation stays browsable.

## Production rollout

The canonical domain is attached to the Render API web service. A static-site deployment alone does not update it. For a coordinated release, verify the active revisions, health, readiness, and operating mode first. Use a merge commit with `[skip render]`, check that automatic deployment was skipped, then manually deploy the reviewed main revision to each existing service once. Verify the canonical web service and its routes before updating the static site. Preserve the current production settings. Offline flags in the [recovery runbook](supabase-provisional-recovery.md#canonical-storefront-during-maintenance) apply only during an authorized recovery, never to a healthy rollout.

## Developer preview

Both presentations serve the explicit public data pages in `src/developers/routes.ts`. The web service accepts GET and HEAD for those HTML routes. Other API family overviews need both full presentation and full operations. The static client starts with the data subset until operating status confirms full access. Owner/editor previews are excluded. The legacy reference/payments path opens the simulated balance reference.

The sandbox uses in-memory examples with fictional credits. It never submits requests. The normal storefront availability check still runs. The [developer console](developer-preview.md) uses shared sessions and issues credentials for synthetic reads only. Funding and production ordering remain closed. Test both origins directly, including the data-only family exclusions and the existing customer navigation.
