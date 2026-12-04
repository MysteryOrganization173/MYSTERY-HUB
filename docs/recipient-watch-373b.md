# Recipient eligibility monitoring and TELCOGH discovery

## Release boundaries

The supplied December 4 authenticated fixture covers 15 MTN, 16 AirtelTigo and eight Telecel TELCOGH rows. There were 11 other records. Blank validity is unspecified. Availability is unspecified when no signal is provided. Product 8 is an exact Telecel alias with raw selector 5 and catalogue label 5GB. Discovery preserves both. Duplicate selectors and catalogue count mismatches fail closed. A qualified network-and-size route must remain unambiguous even when another row is unavailable or has unspecified validity.

The potential union is 42 sizes. The 39 active Data products and December campaign remain the retail catalogue. MTN 50 and 100 GB and Telecel 5 GB retain candidate status. AirtelTigo 9 and 12 GB and Telecel 100 GB remain SBH-exclusive in the supplied evidence. The campaign ends at 00:00 Africa/Accra on January 5.

## Free customer monitoring

Sign-in is required. A customer explicitly consents for the selected canonical bundle and number. The Data page shows their own masked entries and offers cancellation or a fresh checkout. Admin can filter and cancel monitored entries in Orders & delivery with an audit record. Beneficiary numbers are stored in the private scheduling table and excluded from marketing audiences and notification payloads.

Equivalent requests share a supplier check while keeping separate buyer consent and state. The initial provider check claims due work, followed by checks eight hours apart after determinate results and bounded backoff on supplier failures. The global supplier work slot is at most once per minute across instances, with a two-minute lease, at most ten admitted attempts including the initial check, and a 72-hour maximum. A watch may end earlier when its shared scope exhausts its attempts. The watchlist cannot collect payments or dispatch purchases. The bounded retention pass drops ended watches after 30 days and cleans up unreferenced scope rows while the worker is enabled.

## Manual rollout and recovery

1. Separately authorize an isolated backup and restore rehearsal and installation of `server/db/recipientWatchV1.sql` using the existing application owner. Verify the Notifications V2 dependency, RLS and owner-only access. Application startup does not install the migration.
2. Obtain SBH permission for unattended repeat beneficiary checks, exact offer semantics and the permitted rate. Set `SBH_REPEATED_ELIGIBILITY_CHECKS_APPROVED=true` after qualification. Set `RECIPIENT_WATCHLIST_ENABLED=true` separately for intake. Disabling intake preserves list and cancellation access. Disabling supplier checks stops background calls.
3. Readiness is visible on the authenticated Data page. The separately gated `RECIPIENT_READY_PUSH_ENABLED` cannot send eligibility-ready customer push in DATA_ONLY. Future push continues to honor the global pause, transactional consent, valid session and latest watch state. Staff push uses its existing policies. SMS is disabled.
4. Roll back intake and scheduling by disabling their flags. Preserve the migration and evidence. Historical orders, financial rows and supplier commitments are outside the rollback.

## Paid waiting, supplier operations and communications handoff

The paid-delay and portal workflows are not released in this slice. Admission needs an approved pre-collection reservation, explicit waiting and refund terms, and a qualified route with verified selector, eligibility, terminal delivery and debit evidence. Preserve normal checkout, assisted authorization, Paystack pause, supplier idempotency and manual review. Provider PAID means acceptance. The last observed TELCOGH wallet amount was GH₵12.50, below the least-cost candidate once the provisional GH₵10 reserve is held.

For communications, reuse the readiness event for eligible buyer updates. Validate SMS consent, sender authorization, HTTP 422 evidence and signed delivery reporting before enabling messages. Staff SMS, standalone threshold and prolonged worker-health alerts, broader reconciliation notices and Communications Centre changes remain in their own qualification scope.
