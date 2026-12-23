# Developer preview operations

Developers sign in with their Mystery Hub account at /developers/console. They request a six-digit SMS code for the registered Ghana phone and have five minutes to enter it. Once the contact is verified, accepting the current terms activates test access. Existing verifications carry forward. Phone changes clear verification and revoke keys.

## Enable Arkesel OTP

The [official Arkesel specification](https://developers.arkesel.com/spec/api_spec.v2.4.0.yaml) documents POST /api/otp/generate and POST /api/otp/verify, template substitution with %otp_code%, the primary SMS API key requirement and charging from the Main Balance. The configured sender ID must be approved and eligible to deliver OTP to Ghana. The actual tariff is set by Arkesel. The application does not estimate a currency charge from SMS credits.

1. Confirm in Arkesel that the existing ARKESEL_API_KEY is the Main SMS API Key and that ARKESEL_SENDER_ID is approved for SMS OTP in Ghana. Make sure no other application or authentication flow uses OTP on the same Arkesel account. Arkesel checks codes by phone, with no per-purpose challenge ID.
2. Confirm ARKESEL_SENDER_APPROVED=true on the canonical Render web service. Choose a positive GHS Main Balance threshold in DEVELOPER_OTP_MIN_MAIN_GHS and set DEVELOPER_OTP_ENABLED=true when ready. An absent or invalid setting disables SMS OTP. This switch is independent of campaign scheduling, opt-ins and the campaign worker. Only enable it after confirming deliberate live transactional sending.
3. To check actual delivery, use one explicitly approved, consenting handset in an authorized test window. Verify that one send is received, accepted once and charged as expected. Do not buy credits automatically.

The service checks Main Balance before each submission, with a 30-request rolling 24-hour cap across replicas. It allows three sends per account and phone and ten per IP over the same window. Failures and ambiguous delivery outcomes consume a reservation. Concurrent sends may see the same balance, so the balance threshold is a pre-send check. Resends wait at least 60 seconds. At most five provider confirmations are reserved per challenge. Verification storage expires from the console after five minutes and send reservations are pruned after seven days during subsequent sends.

## Support fallback

Use the support option for unavailable SMS, delivery problems or a lost code. Ask the customer to generate a reference themselves and send it from their account phone in a direct WhatsApp conversation with the existing support number. Verify the actual sender and reference in Admin → Customers → Developer access. Reject forwarded evidence. Never request SMS codes, passwords, test keys or receipts. Another authorized administrator must verify an administrator through this manual channel. References expire in two hours. A new SMS reservation clears any pending manual reference. Successful confirmation clears competing verification state.

In Developer access, inspect the customer ID for status, timestamps, key metadata and recent events. Suspension applies to developer access and revokes test keys. Restoration requires creating new keys.

## Test API

GET /api/developers/test/v1/{ping,networks,packages} requires a Bearer test key and serves synthetic fixtures. Use a secret manager and replace exposed keys. The console shows up to 50 accepted requests in 30 days. Successful calls enforce a rolling cap of 30 per account per minute and retain up to 100 entries per account. No preview operation creates orders or moves money.

## Release and rollback

Startup installs the private developer schema under owner-only RLS with a four-second lock timeout. The additive OTP table carries the send and confirmation reservations. Database-security CI rehearses full standby parity and restore.

Deploy the canonical web service first. Verify initialization, readiness, the store's data-only mode and checkout availability, and rejection of anonymous requests for the test API and both OTP operations. Then deploy the static site. To pause OTP submissions, turn off DEVELOPER_OTP_ENABLED. Retain the additive schema on rollback. Before restoring a newer release after an older account service handled phone changes, review and invalidate any affected challenges, verifications and credentials.
