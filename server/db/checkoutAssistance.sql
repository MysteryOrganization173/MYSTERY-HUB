-- Apply separately as the verified backend owner with a current recoverable backup.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS mysteryhub_operations;
REVOKE ALL ON SCHEMA mysteryhub_operations FROM PUBLIC;
CREATE TABLE IF NOT EXISTS mysteryhub_operations.checkout_assistance (
  id uuid PRIMARY KEY,
  reference text NOT NULL UNIQUE CHECK (reference ~ '^MH-HELP-[A-Z0-9]{16}$'),
  request_key uuid NOT NULL UNIQUE,
  product_id varchar(64) NOT NULL,
  network text NOT NULL CHECK (network IN ('mtn','telecel','airteltigo')),
  bundle varchar(32) NOT NULL,
  recipient varchar(14) NOT NULL CHECK (recipient ~ '^\+233[0-9]{9}$'),
  customer_id varchar(64) REFERENCES public.users(id) ON DELETE SET NULL,
  minor integer NOT NULL CHECK (minor > 0),
  revision varchar(200) NOT NULL,
  promotion varchar(96),
  reason text NOT NULL CHECK (reason IN ('payment_unavailable','payment_status','verification_required','verification_unavailable','checkout_failed','requested')),
  state text NOT NULL DEFAULT 'new' CHECK (state IN ('new','follow_up','resolved','closed')),
  attempt_id varchar(64) REFERENCES public.orders(id),
  order_id varchar(64) UNIQUE REFERENCES public.orders(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS checkout_assistance_recent ON mysteryhub_operations.checkout_assistance (created_at DESC, id DESC);
ALTER TABLE mysteryhub_operations.checkout_assistance ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mysteryhub_operations.checkout_assistance FROM PUBLIC;
DO $$ DECLARE r text; BEGIN
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=r) THEN
      EXECUTE format('REVOKE ALL ON mysteryhub_operations.checkout_assistance FROM %I',r);
    END IF;
  END LOOP;
END $$;
COMMIT;
