-- Optional, operator-installed migration. No triggers, startup DDL or activation.
BEGIN;
CREATE SCHEMA IF NOT EXISTS mysteryhub_operations;
REVOKE ALL ON SCHEMA mysteryhub_operations FROM PUBLIC;

CREATE TABLE IF NOT EXISTS mysteryhub_operations.supplier_funding_wallets (
  provider text NOT NULL,
  currency text NOT NULL CHECK (currency = 'GHS'),
  reserve_minor bigint NOT NULL CHECK (reserve_minor >= 0),
  opening_exposure_minor bigint CHECK (opening_exposure_minor >= 0),
  qualification_reference text CHECK (length(qualification_reference) BETWEEN 1 AND 120),
  observed_minor bigint CHECK (observed_minor >= 0),
  observed_at timestamptz,
  PRIMARY KEY (provider, currency),
  CHECK ((opening_exposure_minor IS NULL) = (qualification_reference IS NULL)),
  CHECK ((observed_at IS NULL) = (observed_minor IS NULL))
);

CREATE TABLE IF NOT EXISTS mysteryhub_operations.supplier_funding_commitments (
  order_id text PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
  provider text NOT NULL,
  currency text NOT NULL,
  cost_minor bigint NOT NULL CHECK (cost_minor > 0),
  offer_ref text NOT NULL CHECK (length(offer_ref) BETWEEN 1 AND 200),
  reserved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  reservation_balance_minor bigint NOT NULL CHECK (reservation_balance_minor >= 0),
  reservation_observed_at timestamptz NOT NULL,
  payment_review_after timestamptz NOT NULL DEFAULT (clock_timestamp() + interval '30 minutes'),
  payment_init_at timestamptz,
  released_at timestamptz,
  release_evidence text CHECK (release_evidence IN ('paystack_failed', 'paystack_abandoned', 'initialization_never_started')),
  reacquired_at timestamptz,
  attempted_at timestamptz,
  attempt_balance_minor bigint CHECK (attempt_balance_minor >= 0),
  attempt_observed_at timestamptz,
  deduction_confirmed_at timestamptz,
  deduction_evidence text CHECK (length(deduction_evidence) BETWEEN 1 AND 200),
  deduction_minor bigint CHECK (deduction_minor = cost_minor),
  settled_observed_at timestamptz,
  FOREIGN KEY (provider, currency) REFERENCES mysteryhub_operations.supplier_funding_wallets(provider, currency),
  CHECK ((released_at IS NULL) = (release_evidence IS NULL)),
  CHECK (reacquired_at IS NULL OR (released_at IS NOT NULL AND reacquired_at >= released_at)),
  CHECK ((attempted_at IS NULL) = (attempt_balance_minor IS NULL) AND (attempted_at IS NULL) = (attempt_observed_at IS NULL)),
  CHECK (attempted_at IS NULL OR released_at IS NULL OR reacquired_at IS NOT NULL),
  CHECK ((deduction_confirmed_at IS NULL) = (deduction_evidence IS NULL) AND (deduction_confirmed_at IS NULL) = (deduction_minor IS NULL)),
  CHECK (settled_observed_at IS NULL OR (deduction_confirmed_at IS NOT NULL AND settled_observed_at > deduction_confirmed_at)),
  CHECK (deduction_confirmed_at IS NULL OR (attempted_at IS NOT NULL AND deduction_confirmed_at >= attempted_at))
);

CREATE INDEX IF NOT EXISTS supplier_funding_open_wallet
  ON mysteryhub_operations.supplier_funding_commitments(provider, currency)
  INCLUDE (cost_minor, deduction_confirmed_at)
  WHERE settled_observed_at IS NULL AND (released_at IS NULL OR reacquired_at IS NOT NULL);
CREATE INDEX IF NOT EXISTS supplier_funding_pending_settlement
  ON mysteryhub_operations.supplier_funding_commitments(provider,currency,deduction_confirmed_at)
  WHERE settled_observed_at IS NULL AND deduction_confirmed_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS supplier_funding_pending_payment
  ON mysteryhub_operations.supplier_funding_commitments(payment_review_after, order_id)
  WHERE attempted_at IS NULL AND released_at IS NULL;

ALTER TABLE mysteryhub_operations.supplier_funding_wallets ENABLE ROW LEVEL SECURITY;
ALTER TABLE mysteryhub_operations.supplier_funding_commitments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE mysteryhub_operations.supplier_funding_wallets,
  mysteryhub_operations.supplier_funding_commitments FROM PUBLIC;
DO $$
DECLARE api_role text;
BEGIN
  FOREACH api_role IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname = api_role) THEN
      EXECUTE format('REVOKE ALL ON TABLE mysteryhub_operations.supplier_funding_wallets, mysteryhub_operations.supplier_funding_commitments FROM %I', api_role);
    END IF;
  END LOOP;
END $$;
COMMIT;
