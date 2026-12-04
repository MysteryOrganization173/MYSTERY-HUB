-- Operator-installed after backup and restore rehearsal. Existing customer preferences are unchanged.
BEGIN;
SET LOCAL lock_timeout = '5s';
CREATE TABLE IF NOT EXISTS mysteryhub_notifications.staff_devices (
  device_id uuid PRIMARY KEY REFERENCES mysteryhub_notifications.devices(id) ON DELETE CASCADE,
  user_id varchar(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  binding_version integer NOT NULL CHECK (binding_version > 0),
  opted_in_at timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE mysteryhub_notifications.staff_devices ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON mysteryhub_notifications.staff_devices FROM PUBLIC;
DO $$ DECLARE role_name text; BEGIN
  FOREACH role_name IN ARRAY ARRAY['anon','authenticated','service_role'] LOOP
    IF EXISTS (SELECT FROM pg_roles WHERE rolname=role_name) THEN
      EXECUTE format('REVOKE ALL ON mysteryhub_notifications.staff_devices FROM %I',role_name);
    END IF;
  END LOOP;
END $$;
INSERT INTO mysteryhub_notifications.templates(id,title,body,category,locked)
VALUES ('staff-operational-v1','Mystery Hub Admin','An operational alert is available. Sign in to review it.','transactional',true)
ON CONFLICT DO NOTHING;
COMMIT;
