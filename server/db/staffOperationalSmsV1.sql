-- Apply only after the Notifications staff migration and the existing SMS schema are installed.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS mysteryhub_notifications.staff_sms_consents (
  user_id varchar(64) PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  recipient_fingerprint text NOT NULL CHECK (recipient_fingerprint ~ '^[a-f0-9]{64}$'),
  granted boolean NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mysteryhub_notifications.staff_sms_consents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mysteryhub_notifications.staff_sms_consents FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON mysteryhub_notifications.staff_sms_consents FROM %I',role_name);
    END IF;
  END LOOP;
END $$;
ALTER TABLE mysteryhub_sms.messages DROP CONSTRAINT IF EXISTS messages_origin_check;
ALTER TABLE mysteryhub_sms.messages ADD CONSTRAINT messages_origin_check CHECK (origin IN ('manual','automatic','staff'));
COMMIT;
