# Mystery Hub Developers commercial activation guide

> Historical Phase 3.1 notes. For current gates, qualification and rollback use the [Phase 3.2 commercial runbook](developer-commercial-32.md).

**Release decision — Test only.** Keep the developer commercial gates closed. Working retail checkout does not establish permission to accept prefunding or resell bundles. Phase 3.1 grants no production access and changes no retail price, service restrictions, provider secrets or approvals. Treat the GH₵4.09 MTN standard 1 GB rate as a preview. Wallet-free checkout remains a proposal.

## Readiness register

“Tested” describes isolated fixtures and code checks. A closed feature has no authorization to run in this release. Check effective configuration in Developer Admin → Readiness before any pilot. The presence of a secret is never proof of provider readiness.

| Capability | Implemented | Tested | Enabled for commerce | Remaining requirement |
|---|---|---|---|---|
| Registration, phone verification and terms | Account identity, OTP and support fallback, versioned assent | Isolated activation and denial | Test only | Approve the commercial agreement and retention terms |
| Live credentials | Environment isolation, digest storage, issuance challenge, revoke and replace | Test creation, live denial | Closed | Restricted pilot access and approved terms |
| Purchasing balances | Integer pesewas, per-environment accounts, reservation, capture, credit and refund journal | Simulated holds, failures, repeat purchase and reset | Virtual only | Real settlement reconciliation and pilot limits |
| Manual Mobile Money | Receiver snapshot, reference, normalized payer, independent match, unique receipt | Review, rejection, mismatch and concurrent approval | Virtual only | Business receiving account, statement access, reconciliation owner |
| Paystack initialization | Currency, amount plus approved fee, channel, purpose, reference and redirect checks | Simulation, eligibility gates and matching rules | Closed | Written merchant permission for developer funding and controlled payment |
| Checkout verification and signed inbound webhook | Signature check and server verification of live domain, owner, purpose, amount, channel and reference before credit | Match and mismatch checks, no live callback | Closed for developer funds | Confirm callback, webhook delivery, duplicates, disputes, chargebacks and refunds |
| 2% Mobile Money fee | Separate quote, collection total and principal | Integer rounding and unchanged card fee | Off by default | Legal and merchant approval, pricing sign-off |
| TELCOGH credentials and package | Credential check, qualification code, **empty qualifiedTelcoghMappings** in server/suppliers/telcogh/client.ts | Fail closed | No qualified route | Verify credentials, auth scheme, product ID, cost, status parameter and outcomes. Add evidence-backed mapping in a reviewed code release |
| Resale | Dedicated permission gate | Closed paths | No approval assumed | Obtain written resale and recipient-data permissions |
| Supplier purchasing and status | Dispatch claim, product and cost checks, provider reference and status polling | Fixtures and code review | Closed | Supervised purchase and matched terminal status evidence |
| Supplier balance | Shared funding admission and exposure checks | Isolated financial regression | Cannot qualify a live sale | Fresh wallet observation and capacity threshold shared with retail |
| Recipient eligibility | Test eligibility, policy, preflight and limits | Synthetic outcomes | Commercial eligibility unqualified | Verify destination coverage and whether the independent eligibility signal is authoritative |
| Delayed orders | Confirmation expiry, opt-in and held funds in Test | Simulated delay and outage | No live qualification | Provider contract and end-to-end acceptance evidence, including cancellation and settlement |
| Unknown outcomes | Reserve retained without a second submission, status polling with reference | Timeout and hold fixtures | Test only | Build and approve an evidence-based manual resolution process for missing references. No live release button |
| Refunds and reversals | Reservation release and compensating ledger entries | Simulated failure and refund | No general live reversal tool | Approve post-settlement corrections and chargeback procedure. Do not edit balances directly |
| Outgoing webhooks | Local events, controlled HTTPS delivery, signing, replay, bounded retries | Local events and simulated retries | External delivery unverified | Verify destination security, duplicate handling, rotation and retry exhaustion |
| API admission | Credential and environment checks, 30 requests per account per environment per minute, separate Playground history | Contract, auth and activity checks | Test API | Confirm pilot traffic budget and error monitoring |
| Directory | Active admin plus explicit service grants, masked inspection, detailed history, audited CSV | Seven isolated checks including denial, normalization and export boundaries | No grants made by this release | Confirm founder ID and grant only the minimum operational roles |
| Operations and emergency stops | Admin metrics, controls, revision protection, pricing audit, account limits and suspension | Isolated UI, HTTP and database checks | Staff functionality only | Establish alert ownership, intervention times and routine reconciliation. No independent automated reconciliation sign-off |
| Wallet-free checkout | Product explanation | Copy only | Coming soon | Approved commercial model and implementation |

## Before the first real transaction

1. Preserve DATA_ONLY and DATA_ONLY_WEBSITE and every service-specific maintenance restriction. Review the existing API service and database backup, restore and audit process. Never place secrets in Vite, documentation, chat or screenshots.
2. Obtain written provider approval, legal terms and privacy basis, an accountable reconciliation operator, supplier loss limits and a dispute policy. Confirm the receiving account holder and number privately. Agree on the permitted pilot users, maximum exposure, package and termination criteria.
3. **Before enabling global Live flags**, implement and test a server-enforced pilot allowlist or an equivalent genuinely isolated pilot deployment. The existing live gates operate service-wide. A UI invitation or account spend limit cannot isolate issuance. Resolve the missing package qualification and unresolved-reference workflow first. Rehearse payment success, duplicate, interruption and late settlement with synthetic fixtures.
4. Use the API service secret store. Configure DEVELOPER_TERMS_VERSION and an approved HTTPS DEVELOPER_TERMS_URL. DEVELOPER_LIVE=true opens the commercial path. Require individual assent. DEVELOPER_LIVE_KEYS=true permits live issuance with password confirmation. Set a conservative account cap in Admin. Keep new purchasing off until funding, monitoring and supplier checks have passed.
5. Approve only one funding method initially. For manual funding use DEVELOPER_MANUAL_AUTHORIZED=true, a verified receiver and the Admin manual control. Match account, timestamp, payer, amount and unique transaction ID against the incoming statement. Screenshots and chat are insufficient. Hold discrepancies. For Paystack require a production runtime, PAYSTACK_SECRET_KEY for the approved live merchant, existing payment permission, DEVELOPER_PAYSTACK_AUTHORIZED=true, and Admin automation. Do not change retail authorization to satisfy this check. Verify the MH-DEP reference in the provider ledger and the signed webhook. A browser redirect is insufficient. Leave DEVELOPER_MOMO_FEE_APPROVED off until separately authorized, including the Admin fee control.
6. Confirm TELCOGH_API_KEY, reviewed qualification, DEVELOPER_RESALE_APPROVED=true and SUPPLIER_FUNDING_ADMISSION_ENABLED=true. Validate current wallet capacity with retail exposure included. Confirm cost, margin, recipient service and versioned price in Live controls. Start with verified destinations only. Enable DEVELOPER_LIVE_ORDERS and the Admin purchase control last, with separate authorization for one low-value supervised purchase. Verify exactly one reservation, one purchase and one terminal settlement. Do not retry an unknown outcome with a new key.
7. For external events configure a private random DEVELOPER_HOOK_MASTER of at least 32 characters. Verify receiving endpoints and raw-body signature checks before DEVELOPER_WEBHOOKS=true. Store event IDs durably, deduplicate, acknowledge with 2xx and reconcile by order ID. Delivery can fail even after a successful purchase.

## Monitoring, shutdown and recovery

Monitor outstanding holds, attempted orders missing supplier references, pending funding, failed event deliveries, stale provider observations, margin and key usage. For each account, environment and current epoch, opening plus credits plus refunds less captures must equal available plus reserved. Compare each approved deposit with one corresponding credit. Match principal, fees and gateway clearing separately. Compare each supplier reference with the provider statement. Deposits are liabilities, not sales. Gross contribution excludes ancillary costs.

On a mismatch, stop new purchases and funding via Admin immediately. Pause live issuance separately. Disable new dispatch with DEVELOPER_LIVE_ORDERS=false and inspect unattempted holds. Leave provider credentials, status checks, verification callbacks and shared capacity protection intact while any exposure remains. Stop webhooks separately only if needed. Suspend a compromised account and rotate applicable credentials. DEVELOPER_REGISTRATION=false and DEVELOPER_TEST_API=false are separate Test access controls.

Preserve the ledger, audit records and masked references. Never release, resubmit or refund solely because a request timed out. Escalate a missing reference to the provider and record independent evidence before reviewed remediation. Reconcile again before resuming. Roll back the static client first and then the canonical service to the last compatible release. Keep additive columns and indexes. Never remove tables or interrupt settlement workers while funded obligations remain. Verify health, readiness, data-only mode, payment eligibility, guest denials and staff access after recovery.
## API recipient operations and privacy review

In Developer Admin, choose Test or Live, then API recipients. Set comma-separated, exact internal user IDs on the API service only. All grants default to empty and require a current, active administrator session with no pending password change. A role change overrides any configured grant. No accounts have been granted access by this change.

| API service configuration | Access |
| --- | --- |
| `DEVELOPER_RECIPIENT_OWNER_IDS` | Owner access including Show numbers, exact search and export |
| `DEVELOPER_RECIPIENT_VIEW_IDS` | Masked list, last-four search, masked history and aggregate CSV |
| `DEVELOPER_RECIPIENT_REVEAL_IDS` | View plus exact search, one-click reveal and individual copy |
| `DEVELOPER_RECIPIENT_EXPORT_IDS` | Adds selected copy and identified CSV only alongside reveal |

To grant founder access, place the verified founder account ID in the owner list and reload the API service configuration. To revoke access, remove the ID from all four lists, reload the service and revoke active sessions if appropriate. Never use a phone number, email address, frontend variable or wildcard. No separate OTP or written reason is needed for this operational lookup.

### Scope and handling

Use for fulfillment, support, fraud review, reconciliation and aggregate reporting. Reviewed existing public masking commitments in `docs/privacy-only-production-release-v1.md` and the Ghana consent discussion in `docs/customer-connection-3.4.md`. The directory never joins or updates promotional subscriptions or retail customer lists. A purchase does not authorize solicitation. Keep any independently recorded marketing permission and opt-out separate. Before live use, review the actual processing purpose, developer agreements, notice, access, storage and deletion schedule with the privacy lead against current Ghana Data Protection Commission guidance. This review makes no legal compliance determination.

The read-only query derives records from active account epochs and orders with a financial commitment. It excludes checks, unconfirmed attempts and archived sandbox activity. Refunds count as failed deliveries and contribute zero to net charges. New recipients first appeared in the current environment within 30 days. Repeat counts use matching orders. Amounts are developer charges in pesewas in CSV and GHS in the console. No end-customer price is inferred. Network and volume reflect known packages. Add mappings when enabling new packages. Unknown volume is excluded. Verification is an observation at order time.

No new recipient store, signed URL or retention extension is introduced. Normal purchase and audit retention applies. A successful directory request writes its action, actor, environment, identification flag, request ID, row count and, for detail, order reference to the existing audit trail in the same transaction. Search contents, raw numbers, exported files and webhook payloads stay out of audit records. Clipboard use after reveal is local. Masking resets when the page is hidden or closed. Downloads and clipboard contents remain outside application control. Store exports on restricted devices, clear the clipboard and delete files when their operational purpose ends. Use the aggregate report where possible. The explicit CSV export covers the entire applied filter up to 5,000 recipients and rejects larger selections. Narrow the filter to proceed. New orders may change results between separate requests.

### Findings and evidence

Masked access could expose formatted digits through free-text developer names. The query now screens contact-like names before filtering and display. Delivery timelines project only the event name and time. Financial history selects only the matching account, epoch, environment and order. Public order data and developer account visibility are unchanged. Role, environment and export gates, masking, duplicate normalization, charge totals, refunds, timeline isolation, complete filtered exports, oversized export refusal, audit redaction and CSV formula protection passed the isolated PostgreSQL suite (7/7). No live data or providers were used. Large production cohorts still need performance measurement because aggregate filters scan the current order population.
