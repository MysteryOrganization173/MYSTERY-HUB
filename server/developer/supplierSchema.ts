// Included in developer-only owner migration. A claim is a renewable read lease,
// while attempted_at is the durable write latch and must never be reset.
export const supplierSchema = `
ALTER TABLE mysteryhub_developers.controls ADD COLUMN IF NOT EXISTS supplier_retry_at timestamptz;
ALTER TABLE mysteryhub_developers.purchases
 ADD COLUMN IF NOT EXISTS supplier_lease uuid,
 ADD COLUMN IF NOT EXISTS supplier_last_result text,
 ADD COLUMN IF NOT EXISTS supplier_checked_at timestamptz,
 ADD COLUMN IF NOT EXISTS supplier_failures integer NOT NULL DEFAULT 0,
 ADD COLUMN IF NOT EXISTS escalated_at timestamptz;
CREATE INDEX IF NOT EXISTS dev_supplier_queue ON mysteryhub_developers.purchases(next_check,id)
 WHERE environment='live' AND financial='reserved';
CREATE INDEX IF NOT EXISTS dev_supplier_attention ON mysteryhub_developers.purchases(environment,created_at,id)
 WHERE financial='reserved';
CREATE INDEX IF NOT EXISTS dev_supplier_settled ON mysteryhub_developers.purchases(updated_at)
 WHERE environment='live' AND financial<>'reserved' AND attempted_at IS NOT NULL;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.supplier_cases(
 id uuid PRIMARY KEY, purchase uuid NOT NULL REFERENCES mysteryhub_developers.purchases(id),
 actor text NOT NULL, decision text NOT NULL, evidence text, source text, reference text, note text,
 created_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS dev_supplier_history ON mysteryhub_developers.supplier_cases(purchase,created_at DESC);
CREATE UNIQUE INDEX IF NOT EXISTS dev_supplier_evidence ON mysteryhub_developers.supplier_cases(lower(evidence)) WHERE evidence IS NOT NULL;
IF NOT EXISTS(SELECT 1 FROM pg_trigger WHERE tgrelid='mysteryhub_developers.supplier_cases'::regclass AND tgname='dev_case_immutable') THEN
 CREATE TRIGGER dev_case_immutable BEFORE UPDATE OR DELETE ON mysteryhub_developers.supplier_cases FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.immutable_entry();
END IF;
-- Revive previously exhausted read-only monitoring. Missing references remain manual cases.
UPDATE mysteryhub_developers.purchases SET next_check=now(),escalated_at=coalesce(escalated_at,now())
 WHERE environment='live' AND financial='reserved' AND attempted_at IS NOT NULL AND supplier_ref IS NOT NULL AND next_check IS NULL;
`;
