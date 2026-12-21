# Supabase provisional recovery

## Production evidence

Neon project `patient-term-85828320`, branch `br-wild-boat-bji8j9fu`, compute `ep-nameless-fire-bjc901fm` and database `mysteryhub_standby_cutover_20261123` held the current production history at the outage. The Free compute quota blocks reads until the provider resets it. Leave the project, branches and snapshots in place.

Supabase project `fcvydpuuwbciuulrvizk` is active. The original `postgres` database has 69 application tables across seven schemas, including 960 orders, 78 users and 121 ledger rows. All 69 application tables have RLS. The management audit found no unvalidated application constraints, invalid indexes or direct anon/authenticated data grants. Three historical Wallet balances total 476 minor units. Two historical sessions were still unexpired and eleven paid or recorded orders had a nonterminal state at inspection. These are historical states. The latest observed order update was 2026-11-23 21:24:35 UTC. The repository confirms Neon was authoritative by November 24. The exact authority-transfer boundary needs evidence from the original cutover or both source timelines.

## Mandatory backup

Use a trusted machine with a durable encrypted volume and PostgreSQL 17 client tools. Confirm that applications and scheduled jobs have no write connection to the historical database. A repeatable snapshot does not freeze sequences. Run the commands from this checkout with its Node dependencies installed. Get the connection from **Supabase → Connect** for the original `postgres` database. Use the direct port-5432 endpoint from an IPv6-capable host, or the exact port-5432 Session Pooler endpoint with the provider-issued CA. Verify TLS and use the existing authorized database credential. Keep terminal tracing disabled.

```bash
umask 077
export MYSTERY_STANDBY_ARCHIVE_DIR=/path/to/encrypted-volume/mysteryhub-backups
mkdir -p -m 700 "$MYSTERY_STANDBY_ARCHIVE_DIR"
read -rs -p 'Verified Supabase PostgreSQL URL: ' MYSTERY_SOURCE_DATABASE_URL
printf '\n'
export MYSTERY_SOURCE_DATABASE_URL
node scripts/db-standby-clone.mjs --archive-source
unset MYSTERY_SOURCE_DATABASE_URL
```

For the Session Pooler, also export `MYSTERY_SUPABASE_SESSION_HOST` as the exact hostname from **Connect → Session pooler** and `MYSTERY_SOURCE_CA_FILE` as the absolute provider CA path before running the script. Use the URL for port 5432 and database `postgres`. The helper verifies the pinned cluster for Session Pooler and the pinned project hostname for direct access. Use a fresh URL with verified TLS options and avoid placing it in a command, transcript, document or archive.

Enter the newly reported archive directory and run `sha256sum -c SHA256SUMS`. Retain the directory and its metadata on the encrypted volume. The helper uses a shared read-only snapshot, saves a PostgreSQL custom archive, lists its inventory, decodes the entire archive, and captures application namespace, role, grant, policy and extension metadata. It stops if database large objects require separate inventory. Review the inventory and restore that exact archive to an empty, isolated PostgreSQL 17 database on the encrypted machine before marking the backup verified.

With the isolated target selected through libpq connection settings and its identity confirmed, use the archive list below. The filter omits only creation of the already-present empty `public` schema.

```bash
pg_restore --list application.dump | sed -E '/^[0-9]+; [0-9]+ [0-9]+ SCHEMA - public([[:space:]]|$)/d' > isolated-restore.list
pg_restore --exit-on-error --single-transaction --no-owner --no-acl \
  --use-list=isolated-restore.list --dbname=your_verified_isolated_database application.dump
```

Verify table and row counts, foreign keys, indexes, sequences, RLS, grants, Wallet-ledger aggregates and application anchors against the source. Use a database owner for the rehearsal and a matching locale. Re-create reviewed application roles and required extensions on the isolated cluster. Do not replay provider-owned roles or give API roles access. Record only the capture timestamp, matching checksum, schema/table totals and restore result in the incident record. Keep the archive and detailed inventory out of GitHub and chat.

## Verified founder backup

The protected historical archive was captured on 2026-12-21 at 18:14:59.922 UTC. SHA-256 was `c835995ad947dd0a8b76056bcf3c105506dcd950d6d8d2a8e837fcbe2a837a6b`. The founder verified the three archive receipts, restored the exact archive to isolated PostgreSQL 17, and reported matching row counts and data fingerprints across all 69 application tables. Keep archives and detailed evidence on the encrypted host.

## Canonical storefront during maintenance

Deploy the canonical web service with `DATABASE_MAINTENANCE=true`, `DATABASE_OFFLINE_STOREFRONT=true`, `DATABASE_PROVISIONAL_RECOVERY=false`, and `PAYSTACK_NEW_CHECKOUT_ENABLED=false`. These flags stop before database initialization or probes. Keep the saved connection and expected-name configuration in place until verified replacement is ready. The old web process must drain before providing the new database credential. Confirm the new deployment ID, the full homepage and Developers routes, `/health` 200, `/ready` 503 with maintenance active and `databaseConnected:false`, and 503 for application APIs and writes.

The public storefront and browser-only Developers documentation use the independent presentation setting. Published sites, greetings, campaign redirects and private pages remain unavailable during recovery because they require authoritative data. Their URLs remain routed to the canonical service. Recovery HTML carries a temporary noindex directive. Public browsing and static assets make no database connections. The separate static frontend can also use `VITE_DATABASE_PROVISIONAL_RECOVERY=true` to hold this operating boundary independently of a network response.

## Connected provisional release

Maintenance must remain on while historical records are authoritative only as evidence. The recovery API uses `DATABASE_OFFLINE_STOREFRONT=false`, `DATABASE_MAINTENANCE=true`, `DATABASE_PROVISIONAL_RECOVERY=true`, the exact `DATABASE_EXPECTED_NAME` and verified TLS. Activate recovery against a separately verified Supabase connection using a probe role with database CONNECT and no access to application tables. For the Session Pooler, set `DATABASE_SUPABASE_SESSION_HOST` to the provider-issued hostname and use its CA with `DATABASE_SSL_CA_FILE`. Confirm connection identity, port 5432, pooler session semantics and the ability to operate with one bounded probe before changing Render. Keep write-capable database credentials out of the provisional service.

Before changing `DATABASE_URL` or merging a change that triggers a `main` deployment, enable `DATABASE_MAINTENANCE=true` on the existing backend revision. Verify that the old process has shut down and that callbacks and writes receive 503. The existing maintenance flag also protects a rollback to code predating the provisional flag. Set `VITE_DATABASE_PROVISIONAL_RECOVERY=true` on the separate static frontend build and verify the resulting deployment on both origins. Where the original configuration is restored before any destination writes, maintain the maintenance gate during verification. Regular startup and authorization stay closed until reconciled evidence supports reopening.

The full public presentation loads without cached account views. Use the existing support channels for assistance. The backend returns a retryable 503 for checkout assistance intake, sign-in, registration, order tracking, account and Admin data, financial operations, and provider callbacks. It does not start schema initialization, bootstrapping, payment or supplier reconciliations, notification or SMS jobs. Provisional `/ready` reports `database_reachable` when its bounded read-only probe succeeds. That result establishes connectivity only. Use a separate database compatibility review before broader release. Older browser bundles may retain data already stored on the device. The provisional backend supplies no historical account or order data to them.

Rehearse startup and canonical migration files against the protected historical restore before choosing production changes. Review the runtime initialization steps as migrations. Compare columns and type definitions, constraints, index validity, sequences, trigger definitions, function ownership, extensions, and RLS/ACL parity before and after. Quotas and eligibility flags need independent validation before using their values.

| Missing live storage | Current canonical migration |
| --- | --- |
| Checkout assistance | `server/db/checkoutAssistance.sql` |
| Staff operational device enrollment | `server/db/staffOperationalAlertsV1.sql` after the notification base schema |
| Supplier funding | `server/db/supplierFundingV1.sql` |
| Recipient watches | `server/db/recipientWatchV1.sql` after the notification base schema |
| Paid delayed orders | `server/db/paidDelayedOrdersV1.sql` after supplier funding |

The live catalog compared with the 85-table rehearsal fixture had 16 fewer tables and one fewer sequence. The rehearsal includes optional Experiences and staff SMS storage. The comparison found 154 absent column entries, 109 absent constraints and 51 absent indexes across the wider fixture, with the existing 12 routines and 15 triggers matching. Two existing declarations differ. Historical `public.supplier_webhook_events.processed_at` is `varchar(64)`, and the fixture uses `timestamptz`. Preserve the historical values and qualify the timestamp conversion and consumers before any migration. Historical `mysteryhub_sms.messages` allows manual and automatic origins. The existing `staffOperationalSmsV1.sql` adds the staff origin and private consent storage when needed.

P0 adds no migration of its own. In particular, its runtime expects the existing assistance and staff enrollment tables for live operation. Install only the migrations verified necessary for the intended production capability. A dormant feature table does not require activation. No current authorization state or transaction state may be inferred from a successful schema migration. PR #175 must remain held while the provisional service cannot provide authorized, accurate assistance operations.

## January Neon reconciliation

1. Confirm the provider reset and connect to the exact Neon writer database under verified TLS with read-only credentials. Verify its project, endpoint, branch, database name and app inventory. Capture a protected, consistent PostgreSQL 17 archive plus timestamp, checksum and the same metadata as the historical backup. Rehearse restoration in isolation. The December 1 snapshot and archived rehearsal branches are historical artifacts.
2. Build three verified datasets on protected storage. Use the historical Supabase backup as the base, recovered Neon as one descendant, and a consistent archive of current Supabase as the other. Determine the writer-transfer boundary from cutover records and timestamps. Compare all application primary keys and canonical row fingerprints per table, including unchanged timestamps, missing rows and deletions. Capture Neon-only and Supabase-only inserts, updates and tombstones, plus mutual changes. Review key and foreign-key relationships and global external uniqueness, including payment and supplier references, identities, refunds and ledger idempotency keys. Use transaction provenance for any later authorized provisional intake and record logical mapping if identifiers collide.
3. Review financial conflicts by provider evidence and immutable operation references. Never reprocess an order solely because a historical row lacks a delivery or refund. Verify payment amount, currency, provider identity and final state, then match fulfillment, refund, payout and Wallet audit evidence. Derive Wallet balances from verified ledger changes rather than replacing a historical balance with an amount from another snapshot. Quarantine any unclear payment, fulfillment, reversal, commission or payout. Compare webhook receipts and retry states. Re-send nothing using a stale claim or queued attempt alone.
4. Resolve accounts and authorization with current evidence. Match verified identities and ownership, quarantine collisions or ambiguous accounts, and require controlled reauthentication where current credentials or restrictions are uncertain. Do not import historical sessions, Admin grants, or device subscriptions as evidence of present authorization. Reconcile website ownership, content revisions and publication state before serving it. Preserve notification receipts and SMS evidence without replaying historically pending notices.
5. Prepare an idempotent, auditable reconciliation batch with a dry-run plan and reviewed conflict dispositions. Record which immutable operations will be inserted, skipped or quarantined and why. Verify target preconditions while writes are frozen, keep one authoritative writer, and take a fresh Supabase archive before applying any approved batch. Use explicit transactions and compare financial anchors and provider evidence before resuming any worker. Stop on any unresolved collision or mismatch in the affected subsystem.
6. Recheck counts, fingerprints, sequence positions, constraints, RLS, TLS, Wallet parity, provider references and permissions. Verify representative account, order, staff alert and website workflows using isolated fixtures. Reopen capabilities incrementally after their evidence passes, refresh Admin and customer sessions, and re-enroll staff devices where needed. Preserve Neon and both archive sets until the retention decision is explicitly reviewed. Do not make a recovered Neon snapshot the new Supabase writer.

## Resource checks

Use Supabase provider usage and Render logs for daily measurement. Track cached and uncached egress separately, database size, actual RAM and swap, CPU, connections, worker health and endpoint readiness. Investigate the reported memory commitment against actual peaks and connection behavior before changing instance size. Use 70%, 85% and 95% thresholds for the applicable allowances and forecast independently of delayed dashboard reporting. Keep the process pool cap of five and validate capacity through a rolling deploy. Avoid tightening worker polling to get readings. Normal-runtime egress optimizations and reconciliation schedules should be evaluated on isolated fixtures before any tuning.
