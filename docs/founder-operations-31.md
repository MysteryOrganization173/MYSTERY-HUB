# Assisted checkout review

**An authorized administrator can place an assisted Data order without writing a reason.** Select the package and recipient, choose the source, review the price and supplier cost, then authorize once. An existing support request carries its original package, recipient, account and reference. Check the original order first for payment-status cases.

## What failed

In an isolated PostgreSQL reproduction, two newly cancelled MTN checkout attempts for the same normalized recipient both passed simulated provider verification as unpaid. A separate five-minute duplicate guard still rejected the replacement as active or recent. The original fixture used old dates, so it missed this path. This explains one intermittent failure mode. Production logs and transactions were not examined, so other reported incidents remain unattributed.

Before the changes, guest and short-reference tests also reproduced rejection without a separate contact or written explanation. The form required a recent preliminary price check and discarded its result after two minutes, disabling review. Authorization rejected expired quotes. Frontend checks and the server now agree on essential inputs. Independent review also found that the external receipt lookup only searched in-memory decisions outside a transaction. It now queries PostgreSQL and directs staff to the original order before quoting, even if the supplier has since gone offline.

## Restriction audit

| Workflow | Previous restriction | New behaviour | Reason for retained protection |
|---|---|---|---|
| Assisted authorization | Mandatory ten-character reason and extra checkbox | Source supplies the audit description. Notes are optional and a single explicit action authorizes one order. | A real supplier wallet charge requires informed approval. |
| Guest checkout | Separate contact required | Contact defaults to the normalized recipient. Name and alternate contact are optional. | Recipients must be valid Ghana numbers. A linked account must remain active. |
| External collection | Three-character reference minimum and mandatory prose | Enter one receipt reference and the independently verified exact amount. A previously used reference points to its original order. | A reference alone cannot establish receipt. Reuse is blocked again under the shared authorization lock. |
| Price and eligibility | Preliminary check expired and prevented review | Optional pre-collection check. Review validates current terms. Confirmation renews unchanged terms under the original request ID. Changed terms require fresh review, with form values retained. | Money, discounts, route, stock, supplier cost and eligibility must match. |
| Duplicate screening | Recently cancelled checkouts could block verified replacements | Only independently reconciled closed unpaid attempts clear the recent-order check, with evidence revalidated under lock. | Pending, active, uncertain and flagged cases require review. |
| Complimentary order | Extra customer details and prose | Existing complimentary classification records zero payment and tracks supplier cost. | Existing administrator permission and one supplier authorization remain. |
| Supplier uncertainty | Risk of repeating a submission after timeout | Retry the same authorization to inspect a committed order. Uncertain supplier submissions are held for reconciliation. | Never create a replacement while acceptance is unknown. |
| Transactional SMS | Separate evidence length floor | Same reference length rules as checkout. Buyer permission and rollout controls still apply. | Order creation does not require an SMS delivery. |

## Financial and operational limits

For external collection, independently verify the incoming transfer and its exact amount in the collection account. No standalone verified external receipt pool exists here. A recorded payment belongs to its original order. Repeated confirmations return that order and existing online payments stay in their original payment workflow. A support request, WhatsApp conversation or copied instruction is never proof of receipt. External collections remain operator-recorded with no Paystack verification claim, retail wallet debit or invented paid timestamp. No new funding path, role, supplier route, migration or production setting was introduced.

Authorization history retains actor, source, time, request, order, quote, payment status, cost and discount snapshots, optional note and reconciliation linkage. Receipt evidence stays in private authorization records. Admin-only endpoints and a server-side administrator status check protect execution.

## Verification

Isolated tests passed with no skips across 28 unit and HTTP cases, 9 PostgreSQL checkout assistance tests and 9 PostgreSQL admin operations tests, including concurrent confirmation, reused receipts, recent cancellations, late payment, stale terms, unavailable suppliers, uncertain acceptance, SMS disabled, Welcome eligibility, role restrictions and audit rollback. Provider responses and dispatches were fixtures. No real payment, supplier purchase, SMS or production adjustment was performed. Live supplier availability, carrier eligibility and collection account verification remain operational checks.
# SMS and notifications review

## Restriction audit

| Workflow | Previous restriction | New behaviour | Reason for retained protection |
| --- | --- | --- | --- |
| Save a prepared SMS | Drafts required the sending acknowledgement. | Saving needs no sending confirmation. Draft recipient records remain outside the delivery queue. | Sending still needs explicit approval, a valid session, an unexpired audience review and a fresh eligibility check. |
| Credit check | The refresh label suggested a provider query but only fetched cached status. Checking credits closed the review. | Separate controls fetch status or request fresh credits. An in-review check refreshes audience evidence and resets approval. | Sending checks the current configuration, balance age and minimum reserve again on the server. |
| Cost and capacity | Main Balance, SMS credits and daily usage were spread over several views. | The studio distinguishes Arkesel Main Balance from SMS credits and shows daily capacity, automatic capacity, reserve, delivery issues, segments, exclusions and total estimated credit cost. | Main Balance is not counted toward SMS credit estimates. No currency tariff is assumed. Limits remain server-managed. |
| Manual and automatic sends | A zero automatic allowance or an unaffordable first message could stall unrelated eligible manual work. | The worker selects an affordable message within each route's allowance under the existing budget lock. | Shared daily cap, automatic cap, unresolved reservations, rate limit, sender verification and opt-outs still apply. |
| Automatic policy | Saving and activation were easy to confuse. Pausing automatic messages could require unrelated live signing checks. | Inactive policies can be saved without enabling delivery. Activation explains when manual SMS also resumes. Turning automatic updates off stays available. | Active sending still requires the approved mode and sender. Automatic order, wallet and sign-in alerts retain their distinct event evidence, cutoff and duplicate checks. |
| Transactional order review | The form accepted longer IDs than the server. A suppressed recipient could appear as zero matches and zero exclusions. | The form matches the ID limit. Server trims surrounding spaces and reports matched and suppressed counts without listing blocked phones. | Locked order copy and recipient identity come from genuine order evidence. |
| Campaign claims and templates | A 12-character minimum applied to delivery-speed evidence. Editing a claim template could hide a required field. | A concise reference is enough. The composer and API share the same rule. Disabled templates explain how to enable them. | Current performance claims still need actual evidence and confirmation. Marketing still requires purpose-specific consent. |
| Channel notices and permission records | Opening the channel template depended on the optional permission registration migration. Evidence length was hidden. | The template can be prepared separately. The evidence form explains the existing database constraint and collection date. | Sending still verifies the official URL, purpose, affirmative grant and opt-outs. Existing evidence registration remains a separate audited action. |
| Push pause, resume and cancellation | Operators had to write a reason for routine changes. | An optional note or an action-specific default is audited with the operator. Pause changes include the previous setting. | Confirmation, note safety validation and a recent opened operator phone test before resuming remain mandatory. |

## Verification

Isolated PostgreSQL tests passed for native SMS (29), automatic and account messaging (19), SMS permissions (12), campaign studio (10) and notification administration (13). The notification fixture used a temporary loopback database connection override. Unit and loopback HTTP tests passed across 11 suites (136 tests), covering provider failures, access control, readiness calculations, claim rules, consent and delivery reporting.

No provider credentials, production settings, spending limits or commercial switches changed. Tests used synthetic local data and simulated provider responses. No SMS, push broadcast or paid transaction occurred. Live balance, sender approval and delivery were not verified. Buying-pattern scheduling remains planning only. OTP verification remains separate. Browser evidence is tracked in the release review.
