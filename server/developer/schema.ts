import { supplierSchema } from './supplierSchema.js';
import { experienceSchema } from './experienceSchema.js';
import { financeSchema } from './financeSchema.js';
// Included in the existing atomic, owner-only developer migration.
export const commerceTables = [
  'accounts',
  'entries',
  'purchases',
  'deposits',
  'deliveries',
  'controls',
  'access_history',
  'financial_cases',
  'incoming_claims',
  'daily_requests',
  'supplier_cases',
];
export const commerceSchema = `
ALTER TABLE mysteryhub_developers.credentials ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'test';
ALTER TABLE mysteryhub_developers.activity ADD COLUMN IF NOT EXISTS environment text NOT NULL DEFAULT 'test';
ALTER TABLE mysteryhub_developers.otp_requests ADD COLUMN IF NOT EXISTS failure text;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.controls(
 environment text PRIMARY KEY CHECK(environment IN ('test','live')), settings jsonb NOT NULL DEFAULT '{}',
 revision int NOT NULL DEFAULT 1, updated_at timestamptz NOT NULL DEFAULT now());
INSERT INTO mysteryhub_developers.controls(environment) VALUES('test'),('live') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.accounts(
 owner text REFERENCES mysteryhub_developers.profiles(user_id), environment text REFERENCES mysteryhub_developers.controls,
 available bigint NOT NULL DEFAULT 0 CHECK(available BETWEEN 0 AND 9007199254740991),
 reserved bigint NOT NULL DEFAULT 0 CHECK(reserved BETWEEN 0 AND 9007199254740991),
 epoch int NOT NULL DEFAULT 1, policy text NOT NULL DEFAULT 'confirm_unverified',
 terms text, accepted_at timestamptz, spend_limit int, hook jsonb, PRIMARY KEY(owner,environment));
CREATE TABLE IF NOT EXISTS mysteryhub_developers.entries(
 id uuid PRIMARY KEY, owner text NOT NULL, environment text NOT NULL, epoch int NOT NULL,
 reference text NOT NULL, kind text NOT NULL, amount bigint NOT NULL CHECK(amount>0),
 available_delta bigint NOT NULL, reserved_delta bigint NOT NULL,
 available bigint NOT NULL, reserved bigint NOT NULL, actor text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts,
 UNIQUE(owner,environment,reference,kind));
CREATE INDEX IF NOT EXISTS dev_statement ON mysteryhub_developers.entries(owner,environment,epoch,created_at DESC);
CREATE OR REPLACE FUNCTION mysteryhub_developers.immutable_entry() RETURNS trigger LANGUAGE plpgsql AS $entry$
BEGIN RAISE EXCEPTION 'Developer ledger entries are immutable'; END $entry$;
REVOKE ALL ON FUNCTION mysteryhub_developers.immutable_entry() FROM PUBLIC;
IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='mysteryhub_developers.entries'::regclass AND tgname='dev_immutable') THEN
 CREATE TRIGGER dev_immutable BEFORE UPDATE OR DELETE ON mysteryhub_developers.entries FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.immutable_entry();
END IF;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.purchases(
 id uuid PRIMARY KEY, owner text NOT NULL, environment text NOT NULL, epoch int NOT NULL,
 intent text NOT NULL, fingerprint text NOT NULL, recipient text NOT NULL, package text NOT NULL,
 amount int NOT NULL CHECK(amount>0), version int NOT NULL, cost int, scenario text NOT NULL, delayed boolean NOT NULL,
 policy text NOT NULL, status text NOT NULL, financial text NOT NULL, confirmed_at timestamptz,
 supplier_ref text UNIQUE, attempted_at timestamptz, next_check timestamptz, checks int NOT NULL DEFAULT 0,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts,
 UNIQUE(owner,environment,intent));
CREATE INDEX IF NOT EXISTS dev_history ON mysteryhub_developers.purchases(owner,environment,epoch,created_at DESC);
CREATE INDEX IF NOT EXISTS dev_directory ON mysteryhub_developers.purchases(environment,recipient,created_at DESC) WHERE financial <> 'not_charged';
ALTER TABLE mysteryhub_developers.activity ADD COLUMN IF NOT EXISTS duration_ms integer, ADD COLUMN IF NOT EXISTS code text, ADD COLUMN IF NOT EXISTS order_id uuid;
CREATE INDEX IF NOT EXISTS dev_request_order ON mysteryhub_developers.activity(user_id,environment,order_id) WHERE order_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS dev_dispatch ON mysteryhub_developers.purchases(environment,next_check) WHERE next_check IS NOT NULL;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.deposits(
 id text PRIMARY KEY,owner text NOT NULL,environment text NOT NULL,epoch int NOT NULL,
 method text NOT NULL,amount int NOT NULL CHECK(amount>0), fee int NOT NULL DEFAULT 0,
 instructions jsonb, evidence text, payer text, receipt text UNIQUE, reviewer text, reason text,
 status text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(), updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts);
CREATE INDEX IF NOT EXISTS dev_funds ON mysteryhub_developers.deposits(owner,environment,epoch,created_at DESC);
CREATE INDEX IF NOT EXISTS dev_queue ON mysteryhub_developers.deposits(environment,status,created_at DESC);
CREATE TABLE IF NOT EXISTS mysteryhub_developers.deliveries(
 id uuid PRIMARY KEY,owner text NOT NULL,environment text NOT NULL,epoch int NOT NULL,
 event text NOT NULL,reference text NOT NULL, payload jsonb NOT NULL, subscription uuid, state text NOT NULL,
 attempts int NOT NULL DEFAULT 0, next_try timestamptz, last_result text, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts);
CREATE INDEX IF NOT EXISTS dev_feed ON mysteryhub_developers.deliveries(owner,environment,epoch,created_at DESC);
CREATE INDEX IF NOT EXISTS dev_hook_due ON mysteryhub_developers.deliveries(next_try) WHERE next_try IS NOT NULL;

ALTER TABLE mysteryhub_developers.accounts
 ADD COLUMN IF NOT EXISTS membership text NOT NULL DEFAULT 'standard' CHECK(membership IN ('standard','approved','suspended','revoked')),
 ADD COLUMN IF NOT EXISTS limits jsonb NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS purchases_paused boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS funding_paused boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS blocked_products text[] NOT NULL DEFAULT '{}',
 ADD COLUMN IF NOT EXISTS access_revision integer NOT NULL DEFAULT 1;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.access_history(
 id uuid PRIMARY KEY,owner text NOT NULL,environment text NOT NULL,actor text NOT NULL,
 before_state jsonb NOT NULL,after_state jsonb NOT NULL,created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts);
CREATE INDEX IF NOT EXISTS dev_access_recent ON mysteryhub_developers.access_history(owner,environment,created_at DESC);
IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='mysteryhub_developers.access_history'::regclass AND tgname='access_immutable') THEN
 CREATE TRIGGER access_immutable BEFORE UPDATE OR DELETE ON mysteryhub_developers.access_history FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.immutable_entry();
END IF;
ALTER TABLE mysteryhub_developers.purchases
 ADD COLUMN IF NOT EXISTS product_snapshot jsonb,
 ADD COLUMN IF NOT EXISTS eligibility_state text,
 ADD COLUMN IF NOT EXISTS eligibility_at timestamptz,
 ADD COLUMN IF NOT EXISTS terms_version text,
 ADD COLUMN IF NOT EXISTS access_revision int;
ALTER TABLE mysteryhub_developers.deliveries
 ADD COLUMN IF NOT EXISTS attempt_history jsonb NOT NULL DEFAULT '[]';
CREATE INDEX IF NOT EXISTS dev_open_orders ON mysteryhub_developers.purchases(owner,environment,epoch,delayed) WHERE financial='reserved';
CREATE INDEX IF NOT EXISTS dev_rolling_spend ON mysteryhub_developers.entries(owner,environment,created_at) WHERE kind='reserve';
CREATE INDEX IF NOT EXISTS dev_api_quota ON mysteryhub_developers.activity(user_id,environment,created_at DESC) WHERE prefix<>'Playground';
${financeSchema}
${experienceSchema}
${supplierSchema}
`;
