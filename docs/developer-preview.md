# Developer preview operations

Use the existing customer session at /developers/console. A stored sign-in phone or email alone is unverified. No paid SMS, retail credit or payment configuration is involved.

## Verify a contact

1. Ask the customer to generate a reference themselves and send it from the account phone in a direct conversation with the existing WhatsApp support number. Never request passwords, test keys, receipts or screenshots. Never relay a reference to another person.
2. In Admin → Customers → Developer access, enter the sender number from WhatsApp itself and the reference. Confirm that the sender requested test access. Reject forwarded evidence. Another authorized administrator must verify an administrator. Each replacement cancels the previous reference. References expire in two hours.
3. Ask the customer to check verification and accept the preview terms. No separate approval follows. Phone changes clear verification and revoke credentials. Returning customers who already accepted this version retain that acceptance.
4. Inspect a customer ID for status, timestamps, key metadata and recent events. For suspected misuse suspend developer access and record a short non-sensitive reason. Restoration never recovers revoked keys. Retail access is independent.

Founder or legal review is recommended for the limited preview text in shared/developerPreview.ts. Increment the version for any substantive change. Existing keys will stop working until the current terms are accepted.

## Scope and retention

GET /api/developers/test/v1/{ping,networks,packages} requires a Bearer test key. All responses use fixtures. Keys have 256 random bits, with only a verification digest and display prefix stored. Keep secrets server-side. Replace on exposure. The console shows at most 50 accepted requests in 30 days. Each success enforces a rolling 30 per account per minute, caps history at 100 per account and prunes up to 100 expired rows globally. Physical deletion pauses when idle. Audit and revoked key metadata are separate. No external callback, order, supplier, funding or settlement path exists.

## Release and rollback

Rehearse on an empty loopback PostgreSQL 17 database with an unprivileged owner as in database-security.yml. Startup creates four private owner-only RLS tables atomically under mysteryhub_developers with a four-second lock timeout. Standby inventory accepts that schema only with the expected table set. No authority switch or historical backfill.

Deploy the canonical web service first. Require successful initialization, health, readiness, data-only mode, normal retail checkout availability and rejection of anonymous profile and test requests. Then release the static client. On failure keep or restore the previous compatible release on both services. Leave the additive schema in place. Before re-enabling after an older account service has handled phone changes, invalidate affected challenges, verifications and credentials under operator review.
