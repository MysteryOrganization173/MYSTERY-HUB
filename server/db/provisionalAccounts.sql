-- Run as the separate database owner on the empty operational database.
-- Provision mh_provisional_runtime separately. It must never inherit the owner.
BEGIN;
DO $$
BEGIN
  IF current_database() <> 'mysteryhub_provisional_data_v1'
    OR to_regrole('mh_provisional_runtime') IS NULL
    OR current_user = 'mh_provisional_runtime' THEN
    RAISE EXCEPTION 'Expected the isolated accounts database and a separate runtime role';
  END IF;
END $$;

REVOKE ALL ON DATABASE mysteryhub_provisional_data_v1 FROM PUBLIC;
GRANT CONNECT ON DATABASE mysteryhub_provisional_data_v1 TO mh_provisional_runtime;

CREATE TABLE public.users (
  id varchar(64) PRIMARY KEY CHECK (left(id,8) = 'usr_p01_'),
  name varchar(128) NOT NULL,
  email varchar(128),
  phone varchar(32) NOT NULL CHECK (phone ~ '^\+233[235][0-9]{8}$'),
  password_hash varchar(256) NOT NULL,
  role varchar(32) NOT NULL DEFAULT 'customer' CHECK (role = 'customer'),
  status varchar(32) NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  last_login_at timestamptz,
  must_change_password boolean NOT NULL DEFAULT false,
  password_changed_at timestamptz,
  receipt_email varchar(254)
);
CREATE UNIQUE INDEX idx_users_email_unique ON public.users (lower(email)) WHERE email IS NOT NULL AND email <> '';
CREATE UNIQUE INDEX idx_users_phone_unique ON public.users (phone);
CREATE TABLE public.sessions (
  id varchar(64) PRIMARY KEY,
  user_id varchar(64) NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  token_hash varchar(128) UNIQUE NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  last_seen_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX idx_provisional_sessions_user ON public.sessions (user_id);

-- Stored phones already have canonical form. Keep AuthStore's existing predicate usable.
CREATE FUNCTION public.mystery_canonical_phone(value text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT SET search_path = pg_catalog
AS $$ SELECT CASE WHEN value ~ '^\+233[235][0-9]{8}$' THEN value END $$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON TABLE public.users, public.sessions FROM PUBLIC;
REVOKE ALL ON FUNCTION public.mystery_canonical_phone(text) FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO mh_provisional_runtime;
GRANT EXECUTE ON FUNCTION public.mystery_canonical_phone(text) TO mh_provisional_runtime;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users FORCE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions FORCE ROW LEVEL SECURITY;
CREATE POLICY provisional_users ON public.users TO mh_provisional_runtime
  USING (role = 'customer') WITH CHECK (role = 'customer');
CREATE POLICY provisional_sessions ON public.sessions TO mh_provisional_runtime
  USING (true) WITH CHECK (true);
GRANT SELECT, INSERT ON public.users TO mh_provisional_runtime;
GRANT UPDATE (name, email, phone, password_hash, updated_at, last_login_at, must_change_password, password_changed_at, receipt_email)
  ON public.users TO mh_provisional_runtime;
GRANT SELECT, INSERT, DELETE ON public.sessions TO mh_provisional_runtime;
GRANT UPDATE (last_seen_at) ON public.sessions TO mh_provisional_runtime;
COMMIT;
