-- Operator-installed after supplierFundingV1. Installation alone does not authorize intake or execution.
BEGIN;
SET LOCAL lock_timeout = '5s';
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS delayed_review_at timestamptz;
ALTER TABLE mysteryhub_operations.supplier_funding_commitments
 DROP CONSTRAINT IF EXISTS supplier_funding_commitments_release_evidence_check;
ALTER TABLE mysteryhub_operations.supplier_funding_commitments
 ADD CONSTRAINT supplier_funding_commitments_release_evidence_check CHECK (release_evidence IN
 ('paystack_failed','paystack_abandoned','initialization_never_started','delayed_collection_never_offered','delayed_external_refund_recorded'));
CREATE TABLE IF NOT EXISTS mysteryhub_operations.delayed_routes (
 product_id text PRIMARY KEY,
 provider text NOT NULL CHECK (provider='telcogh'),
 mode text NOT NULL CHECK (mode IN ('manual','automatic')),
 offer_ref text NOT NULL CHECK (offer_ref ~ '^[1-9][0-9]{0,9}$'),
 supplier_name text NOT NULL CHECK (length(supplier_name) BETWEEN 1 AND 100),
 supplier_size text NOT NULL CHECK (length(supplier_size) BETWEEN 1 AND 16),
 eligibility_offer text NOT NULL CHECK (length(eligibility_offer) BETWEEN 1 AND 200),
 review_hours smallint NOT NULL DEFAULT 72 CHECK (review_hours BETWEEN 1 AND 72),
 policy_version text NOT NULL CHECK (length(policy_version) BETWEEN 1 AND 80),
 qualification_reference text NOT NULL CHECK (length(qualification_reference) BETWEEN 1 AND 120),
 enabled boolean NOT NULL DEFAULT false,
 changed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 UNIQUE (provider, offer_ref)
);
CREATE TABLE IF NOT EXISTS mysteryhub_operations.delayed_orders (
 order_id text PRIMARY KEY REFERENCES public.orders(id) ON DELETE RESTRICT,
 request_id uuid UNIQUE NOT NULL,
 route jsonb NOT NULL,
 consent_version text NOT NULL,
 consent_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 collection_revision text NOT NULL,
 instructions_issued_at timestamptz,
 collected_at timestamptz,
 review_at timestamptz,
 reviewed_at timestamptz,
 eligibility text NOT NULL CHECK (eligibility IN ('eligible','ineligible','unknown')),
 eligibility_at timestamptz NOT NULL,
 next_check_at timestamptz,
 claim_actor text REFERENCES public.users(id),
 claim_until timestamptz,
 evidence jsonb NOT NULL DEFAULT '{}'::jsonb,
 CHECK ((claim_actor IS NULL)=(claim_until IS NULL)),
 CHECK ((collected_at IS NULL)=(review_at IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS paid_delayed_refund_receipt
 ON mysteryhub_operations.delayed_orders ((lower(evidence->>'refundReference')))
 WHERE evidence ? 'refundReference';
CREATE INDEX IF NOT EXISTS paid_delayed_checks_due ON mysteryhub_operations.delayed_orders(next_check_at,order_id) WHERE next_check_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS paid_delayed_review_due ON mysteryhub_operations.delayed_orders(review_at,order_id) WHERE review_at IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS telcogh_order_namespaced_reference
 ON public.orders((lower(supplier_order_id))) WHERE supplier_provider='telcogh' AND supplier_order_id IS NOT NULL;
CREATE TABLE IF NOT EXISTS mysteryhub_operations.delayed_audit (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 order_id text NOT NULL REFERENCES mysteryhub_operations.delayed_orders(order_id) ON DELETE RESTRICT,
 actor_id text REFERENCES public.users(id),
 action text NOT NULL,
 facts jsonb NOT NULL DEFAULT '{}'::jsonb,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS paid_delayed_audit_order ON mysteryhub_operations.delayed_audit(order_id,id);
CREATE TABLE IF NOT EXISTS mysteryhub_operations.telcogh_capacity_incidents (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 paused_at timestamptz NOT NULL,
 recovered_at timestamptz CHECK (recovered_at > paused_at)
);
CREATE UNIQUE INDEX IF NOT EXISTS telcogh_one_open_pause
 ON mysteryhub_operations.telcogh_capacity_incidents ((true)) WHERE recovered_at IS NULL;
DO $migration$
DECLARE t text; r text;
BEGIN
 FOREACH t IN ARRAY ARRAY['delayed_routes','delayed_orders','delayed_audit','telcogh_capacity_incidents'] LOOP
  EXECUTE format('ALTER TABLE mysteryhub_operations.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON mysteryhub_operations.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
    EXECUTE format('REVOKE ALL ON mysteryhub_operations.%I FROM %I',t,r);
   END IF;
  END LOOP;
 END LOOP;
END $migration$;
REVOKE ALL ON SEQUENCE mysteryhub_operations.delayed_audit_id_seq FROM PUBLIC;
-- Existing installations that recorded the legacy protective reserve can be updated explicitly
-- with the other rollout prerequisites. New observations pin the updated value.
COMMIT;
