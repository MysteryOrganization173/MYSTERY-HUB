# Data checkout assistance

A fallback is available for direct standard Data orders. The customer can open contextual help, prepare the message, then choose **Continue on WhatsApp** or **Copy message**. WhatsApp opens the official private support chat with editable text. A browser click does not send the message. The workflow is independent of Paystack availability and does not reveal payment instructions.

## Staff workflow

Open **Admin → Orders → Checkout assistance**. The form shows new, follow-up, resolved, closed and expired records. Uncertain and matched prior attempts stay in payment-status follow-up. Check the original under Orders before requesting money. A completed assistance action does not change the original payment or supplier evidence.

For a new recoverable purchase, use the populated assisted form. Check eligibility and the exact current quote before requesting external payment. Verify both the amount received and a real external reference through the authorized collection channel. Enter them in the form and explicitly authorize one supplier order. Authorization rechecks the price, SBH route, eligibility, payment conflicts and reference reuse. The assisted order remains an externally recorded collection. The Admin authorization and assistance resolution are committed together. An assisted price does not consume a Welcome Offer or award a referral. Any final discount must be confirmed before collecting payment.

## Runtime and install

The Admin fallback switch in the same sheet is versioned and audited. A new deployment defaults to available. Paystack, supplier funding and routing gates are unchanged. When record storage is unavailable, the customer still gets the WhatsApp or copy action, using the last displayed bundle price and explicit confirmation wording. It does not claim a record was saved.

The private `server/db/checkoutAssistance.sql` migration is separate from startup. Install only after a current verified production backup and restoration check, target and backend-role confirmation, and separate production DDL approval. Use the verified direct TLS operator connection and `psql -X -v ON_ERROR_STOP=1 -f server/db/checkoutAssistance.sql`. Confirm the backend role can read/write the table, that public API roles cannot, and that historical orders/ledgers are unchanged. Do not drop the optional table to disable the UI. Roll back by switching off fallback, preserving request and original order history.

No third-party tracking receives the request fields. Open cases become expired after seven days. Review records under the established private support retention policy. Do not export private request rows into customer marketing lists.

## Claude handoff

`CheckoutAssistance.tsx` is the functional surface inside `CheckoutModal.tsx`. Retain the payment-status branch, live/snapshot price distinction, copy fallback, explicit WhatsApp link, missing-record message and accessible keyboard controls. Style the section without calling a write on mount. The small service contract lives in `shared/checkoutAssistance.ts`.

- `GET /api/checkout-assistance` reports availability and revision.
- `POST /api/checkout-assistance` accepts a random stable request key, current bundle, recipient, safe reason and optional order association evidence. Signed-in ownership or the unguessable original guest attempt key is required to associate an order. The response contains the assistance reference, stored catalogue price, promotion, freshness and a public order reference only when matched. Public reads of private support cases are unavailable.
- `/api/admin/operations/assistance` and the existing assisted-order endpoints require Admin authorization. `POST /assisted/check` is a supplier eligibility and price check without an order write. It cannot authorize payment or dispatch.
