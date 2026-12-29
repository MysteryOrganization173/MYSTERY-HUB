// Included in the atomic developer schema migration. No backfill of missing traffic.
export const experienceSchema = `
ALTER TABLE mysteryhub_developers.accounts
 ADD COLUMN IF NOT EXISTS ledger_visited boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS webhooks_visited boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS checklist_hidden boolean NOT NULL DEFAULT false,
 ADD COLUMN IF NOT EXISTS api_succeeded boolean NOT NULL DEFAULT false;
ALTER TABLE mysteryhub_developers.controls ADD COLUMN IF NOT EXISTS reporting_since timestamptz NOT NULL DEFAULT now();
CREATE TABLE IF NOT EXISTS mysteryhub_developers.daily_requests (
 owner text NOT NULL REFERENCES mysteryhub_developers.profiles(user_id) ON DELETE CASCADE,
 environment text NOT NULL REFERENCES mysteryhub_developers.controls,
 day date NOT NULL, playground boolean NOT NULL,
 requests int NOT NULL DEFAULT 0 CHECK(requests>=0), successful int NOT NULL DEFAULT 0 CHECK(successful>=0),
 failures int NOT NULL DEFAULT 0 CHECK(failures>=0), limited int NOT NULL DEFAULT 0 CHECK(limited>=0),
 PRIMARY KEY (owner,environment,day,playground)
);
CREATE INDEX IF NOT EXISTS developer_daily_expiry ON mysteryhub_developers.daily_requests(day);
CREATE INDEX IF NOT EXISTS developer_request_prune ON mysteryhub_developers.activity(user_id,environment,(prefix='Playground'),created_at DESC);
CREATE INDEX IF NOT EXISTS developer_directory_identity ON mysteryhub_developers.purchases
 (environment, ('+233'||right(regexp_replace(recipient,'[[:space:]()-]','','g'),9)), created_at DESC)
 WHERE financial <> 'not_charged' AND status <> 'confirmation_required';
CREATE INDEX IF NOT EXISTS developer_directory_entries ON mysteryhub_developers.entries(owner,environment,epoch,reference,created_at);
CREATE INDEX IF NOT EXISTS developer_directory_events ON mysteryhub_developers.deliveries(owner,environment,epoch,reference,created_at);

-- API admission inserts provisional 503, finalization updates the same diagnostic.
-- The daily counter changes once at admission. Only outcome buckets change on completion.
-- Retention deletes diagnostic rows but never subtracts past requests.
CREATE OR REPLACE FUNCTION mysteryhub_developers.tally_activity() RETURNS trigger LANGUAGE plpgsql
 SET search_path = pg_catalog AS $tally$
DECLARE
  utc_day date := (NEW.created_at AT TIME ZONE 'UTC')::date;
  in_lab boolean := NEW.prefix='Playground';
  admitted int := (TG_OP='INSERT')::int;
  ok int := (NEW.status BETWEEN 200 AND 299)::int;
  rate_count int := (NEW.status=429)::int;
  failed int := (NEW.status>=400 AND NEW.status<>429 AND (in_lab OR NEW.duration_ms IS NOT NULL OR NEW.status<>503))::int;
  total int; successes int;
BEGIN
  IF TG_OP='UPDATE' THEN
    IF NEW.created_at < (SELECT reporting_since FROM mysteryhub_developers.controls WHERE environment=NEW.environment) THEN RETURN NEW; END IF;
    ok := ok-(OLD.status BETWEEN 200 AND 299)::int;
    rate_count := rate_count-(OLD.status=429)::int;
    failed := failed-(OLD.status>=400 AND OLD.status<>429 AND (in_lab OR OLD.duration_ms IS NOT NULL OR OLD.status<>503))::int;
    IF ok=0 AND failed=0 AND rate_count=0 THEN RETURN NEW; END IF;
    UPDATE mysteryhub_developers.daily_requests d SET successful=d.successful+ok,failures=d.failures+failed,limited=d.limited+rate_count
     WHERE d.owner=NEW.user_id AND d.environment=NEW.environment AND d.day=utc_day AND d.playground=in_lab RETURNING successful INTO successes;
  ELSE
    INSERT INTO mysteryhub_developers.daily_requests AS d(owner,environment,day,playground,requests,successful,failures,limited)
     VALUES(NEW.user_id,NEW.environment,utc_day,in_lab,admitted,ok,failed,rate_count)
    ON CONFLICT (owner,environment,day,playground) DO UPDATE SET
     requests=d.requests+1,successful=d.successful+excluded.successful,
     failures=d.failures+excluded.failures,limited=d.limited+excluded.limited
    RETURNING d.requests,d.successful INTO total,successes;
    IF total=1 THEN
      DELETE FROM mysteryhub_developers.daily_requests WHERE ctid IN (
       SELECT ctid FROM mysteryhub_developers.daily_requests WHERE day<utc_day-31 ORDER BY day LIMIT 16 FOR UPDATE SKIP LOCKED);
    END IF;
  END IF;
  IF NOT in_lab AND ok>0 AND successes=1 THEN
    UPDATE mysteryhub_developers.accounts SET api_succeeded=true WHERE owner=NEW.user_id AND environment=NEW.environment AND NOT api_succeeded;
  END IF;
  RETURN NEW;
END $tally$;
REVOKE ALL ON FUNCTION mysteryhub_developers.tally_activity() FROM PUBLIC;
CREATE OR REPLACE TRIGGER developer_activity_summary AFTER INSERT OR UPDATE OF status,duration_ms
 ON mysteryhub_developers.activity FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.tally_activity();
`;
