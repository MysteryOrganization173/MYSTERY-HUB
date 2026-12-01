# Emergency Data-only operation

The production backend defaults to `DATA_ONLY` with new Paystack initialization paused. The safe defaults apply on deployment without a migration, payment credential change or manual database edit. Development keeps the full platform by default. `PLATFORM_OPERATING_MODE` supplies a fallback before an Admin choice is saved. An invalid setting or unreadable record limits the public site to Data. The status endpoint is `GET /api/operating-mode`.

## Operational checks

- Verify the canonical site's home, Data, My Orders and Help pages, both Render origins, and the two deployed revisions. The static origin serves a neutral SPA document. Its browser entry asks the backend before opening any surface. The backend returns 503 for suspended direct HTML and API requests.
- Verify the headline, December prices and Welcome contract with public catalogue and quote GETs. Existing order history, signed callbacks, provider verification, fulfilment, reconciliation, receipts and refunds keep their existing authorization and business logic.
- A cached frontend cannot create a disabled order through the API. Previously issued payment links are governed by Paystack. Existing obligations remain trackable.

## Restore

1. Once the public scope can expand again, open **Admin → Commercial Pricing → Service Control Center → Public operating mode**. Select **Restore full platform** and enter `FULL_PLATFORM`. The existing Admin audit records the previous and new revisions. Reload existing customer tabs. To suspend again, choose **Switch to Data only** and enter `DATA_ONLY`.
2. Keep this separate from payment restoration. After Paystack reinstates the merchant and confirms its current scope, an authorized operator may set `PAYSTACK_NEW_CHECKOUT_ENABLED=true` on the Render backend and verify the new deployment. A live credential must already be present. Individual merchant, service, supplier, AFA and reseller restrictions still apply. Remove the setting or set it to `false` to pause new attempts again.
3. The static-origin sitemap and raw fallback metadata remain conservative. Full-mode routing and browser metadata return when the Admin choice is restored. The backend provides route-specific metadata. Expand static search discovery only once the applicable public scope has been approved.

## Storefront presentation

The Data-only storefront keeps the approved premium and seasonal design (header, phone menu and tab bar, homepages for
guests and signed-in customers, footer). See `docs/data-only-christmas-restoration.md`. Buying words follow the
server's payment status; nothing suspended is named, linked or loaded.
