-- Optional operator migration. No provider calls or activation.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE SCHEMA IF NOT EXISTS mysteryhub_operations;
REVOKE ALL ON SCHEMA mysteryhub_operations FROM PUBLIC;
CREATE TABLE IF NOT EXISTS mysteryhub_operations.recipient_check_jobs (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 product_id text NOT NULL,
 recipient text NOT NULL CHECK(recipient ~ '^\+233[235][0-9]{8}$'),
 next_at timestamptz NOT NULL DEFAULT now(),
 lease_id uuid,
 lease_until timestamptz,
 attempts smallint NOT NULL DEFAULT 0,
 last_outcome text,
 last_checked_at timestamptz,
 last_success_at timestamptz,
 UNIQUE(product_id,recipient),
 CHECK((lease_id IS NULL)=(lease_until IS NULL))
);
CREATE TABLE IF NOT EXISTS mysteryhub_operations.recipient_watches (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 owner_id varchar(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
 check_id uuid NOT NULL REFERENCES mysteryhub_operations.recipient_check_jobs(id) ON DELETE CASCADE,
 state text NOT NULL DEFAULT 'active' CHECK(state IN ('active','eligible','expired','cancelled')),
 consent_version text NOT NULL CHECK(consent_version='eligibility-v1'),
 created_at timestamptz NOT NULL DEFAULT now(),
 expires_at timestamptz NOT NULL DEFAULT now()+interval '72 hours',
 ended_at timestamptz,
 last_outcome text,
 last_checked_at timestamptz,
 last_success_at timestamptz,
 attempts smallint NOT NULL DEFAULT 0,
 notice_id uuid REFERENCES mysteryhub_notifications.events(id),
 notice_status text NOT NULL DEFAULT 'waiting' CHECK(notice_status IN ('waiting','in_app','queued','suppressed','failed'))
);
CREATE UNIQUE INDEX IF NOT EXISTS recipient_watch_active_owner_scope
 ON mysteryhub_operations.recipient_watches(owner_id,check_id) WHERE state='active';
CREATE INDEX IF NOT EXISTS recipient_watch_active_checks ON mysteryhub_operations.recipient_watches(check_id,expires_at) WHERE state='active';
CREATE INDEX IF NOT EXISTS recipient_watch_owner_history ON mysteryhub_operations.recipient_watches(owner_id,created_at DESC,id);
CREATE INDEX IF NOT EXISTS recipient_watch_scope_history ON mysteryhub_operations.recipient_watches(check_id);
CREATE INDEX IF NOT EXISTS recipient_watch_expiry ON mysteryhub_operations.recipient_watches(expires_at,id) WHERE state='active';
CREATE INDEX IF NOT EXISTS recipient_watch_retention ON mysteryhub_operations.recipient_watches(ended_at,id) WHERE state<>'active';
CREATE INDEX IF NOT EXISTS recipient_watch_due ON mysteryhub_operations.recipient_check_jobs(next_at,id);
CREATE TABLE IF NOT EXISTS mysteryhub_operations.recipient_check_health (
 id boolean PRIMARY KEY DEFAULT true CHECK(id),
 next_provider_at timestamptz NOT NULL DEFAULT now(),
 last_completed_at timestamptz,
 last_success_at timestamptz
);
INSERT INTO mysteryhub_operations.recipient_check_health(id) VALUES(true) ON CONFLICT DO NOTHING;
DO $watch$
DECLARE t text; r text;
BEGIN
 FOREACH t IN ARRAY ARRAY['recipient_check_jobs','recipient_watches','recipient_check_health'] LOOP
  EXECUTE format('ALTER TABLE mysteryhub_operations.%I ENABLE ROW LEVEL SECURITY',t);
  EXECUTE format('REVOKE ALL ON mysteryhub_operations.%I FROM PUBLIC',t);
  FOREACH r IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
   IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname=r) THEN
    EXECUTE format('REVOKE ALL ON mysteryhub_operations.%I FROM %I',t,r);
   END IF;
  END LOOP;
 END LOOP;
END $watch$;
INSERT INTO mysteryhub_notifications.templates(id,title,body,category,locked)
 VALUES('recipient-ready-v1','Recipient eligibility confirmed','Open Mystery Hub to review your monitored bundle. Availability and price are checked again at checkout.','transactional',true)
 ON CONFLICT DO NOTHING;
COMMIT;
