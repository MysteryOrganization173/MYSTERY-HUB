import {commerceTables,commerceSchema} from '../developer/schema.js';
// One atomic startup query. No changes to existing users, wallet or order data.
export const DEVELOPER_SCHEMA = `
DO $dev$
DECLARE t text; r text;
BEGIN
 PERFORM set_config('lock_timeout','4s',true);
 CREATE SCHEMA IF NOT EXISTS mysteryhub_developers;
 REVOKE ALL ON SCHEMA mysteryhub_developers FROM PUBLIC;
 CREATE TABLE IF NOT EXISTS mysteryhub_developers.profiles(
 user_id varchar(64) PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
 contact_digest text NOT NULL,
 challenge text UNIQUE, expires_at timestamptz, verified_at timestamptz,
 terms text, accepted_at timestamptz, suspended boolean NOT NULL DEFAULT false,
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((terms IS NULL)=(accepted_at IS NULL)),CHECK ((challenge IS NULL)=(expires_at IS NULL)));
 CREATE INDEX IF NOT EXISTS dev_recent ON mysteryhub_developers.profiles(updated_at DESC);
 CREATE TABLE IF NOT EXISTS mysteryhub_developers.credentials(
 id uuid PRIMARY KEY,user_id varchar(64) NOT NULL REFERENCES mysteryhub_developers.profiles ON DELETE CASCADE,
 label varchar(48) NOT NULL,prefix varchar(20) NOT NULL,digest text UNIQUE,
 created_at timestamptz NOT NULL DEFAULT now(),last_used_at timestamptz,revoked_at timestamptz,
 CHECK ((digest IS NULL)=(revoked_at IS NOT NULL)));
 CREATE INDEX IF NOT EXISTS dev_keys_by_owner ON mysteryhub_developers.credentials(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS mysteryhub_developers.events(
 id uuid PRIMARY KEY,user_id varchar(64) NOT NULL REFERENCES mysteryhub_developers.profiles ON DELETE CASCADE,
 action varchar(50) NOT NULL,credential uuid,created_at timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS dev_security ON mysteryhub_developers.events(user_id,created_at DESC);
 CREATE TABLE IF NOT EXISTS mysteryhub_developers.activity(
 id uuid PRIMARY KEY,user_id varchar(64) NOT NULL REFERENCES mysteryhub_developers.profiles ON DELETE CASCADE,
 operation varchar(24) NOT NULL,prefix varchar(20) NOT NULL,status smallint NOT NULL,created_at timestamptz NOT NULL DEFAULT now());
 CREATE INDEX IF NOT EXISTS dev_requests ON mysteryhub_developers.activity(user_id,created_at DESC);
 CREATE INDEX IF NOT EXISTS dev_expiry ON mysteryhub_developers.activity(created_at);
 CREATE TABLE IF NOT EXISTS mysteryhub_developers.otp_requests(
 id uuid PRIMARY KEY,
 user_id varchar(64) NOT NULL,
 contact_digest text NOT NULL,
 ip_digest text NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(),
 state text NOT NULL DEFAULT 'sending' CHECK(state IN ('sending','sent','failed','closed')),
 checking_until timestamptz,
 attempts smallint NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND 5)
 );
 CREATE INDEX IF NOT EXISTS dev_otp_recent ON mysteryhub_developers.otp_requests(created_at DESC);
 CREATE INDEX IF NOT EXISTS dev_otp_account ON mysteryhub_developers.otp_requests(user_id,created_at DESC);
 ${commerceSchema}
 FOREACH t IN ARRAY ARRAY['profiles','credentials','events','activity','otp_requests','${commerceTables.join("','")}'] LOOP
 IF NOT EXISTS(SELECT 1 FROM pg_class WHERE oid=format('mysteryhub_developers.%I',t)::regclass AND pg_has_role(current_user,relowner,'USAGE') AND NOT relforcerowsecurity) THEN RAISE EXCEPTION 'Developer schema owner mismatch'; END IF;
 EXECUTE format('ALTER TABLE mysteryhub_developers.%I ENABLE ROW LEVEL SECURITY',t);
 EXECUTE format('REVOKE ALL ON TABLE mysteryhub_developers.%I FROM PUBLIC',t);
 END LOOP;
 FOREACH r IN ARRAY ARRAY['anon','authenticated'] LOOP
 IF EXISTS(SELECT 1 FROM pg_roles WHERE rolname=r) THEN
 EXECUTE format('REVOKE ALL ON SCHEMA mysteryhub_developers FROM %I',r);
 EXECUTE format('REVOKE ALL ON ALL TABLES IN SCHEMA mysteryhub_developers FROM %I',r);
 END IF;
 END LOOP;
END $dev$;`;
