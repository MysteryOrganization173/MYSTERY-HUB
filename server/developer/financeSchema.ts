// Included in the atomic owner-only developer migration. The primary key is a
// conservative provider-wide claim: changing the configured receiver cannot
// make yesterday's receipt reusable. A separate namespace protects Test.
export const financeSchema = `
ALTER TABLE mysteryhub_developers.accounts ADD COLUMN IF NOT EXISTS financial_hold boolean NOT NULL DEFAULT false;
ALTER TABLE mysteryhub_developers.deposits ADD COLUMN IF NOT EXISTS pending_dispute jsonb;
CREATE TABLE IF NOT EXISTS mysteryhub_developers.financial_cases(
 id uuid PRIMARY KEY, environment text NOT NULL, owner text NOT NULL, epoch int NOT NULL,
 reference text NOT NULL, original_entry uuid REFERENCES mysteryhub_developers.entries(id),
 adjustment uuid UNIQUE REFERENCES mysteryhub_developers.entries(id),
 event text NOT NULL, amount int NOT NULL CHECK(amount > 0), currency text NOT NULL DEFAULT 'GHS' CHECK(currency='GHS'),
 actor text NOT NULL, evidence text NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 FOREIGN KEY(owner,environment) REFERENCES mysteryhub_developers.accounts,
 UNIQUE(environment,reference,event,evidence));
CREATE INDEX IF NOT EXISTS dev_finance_timeline ON mysteryhub_developers.financial_cases(owner,environment,epoch,created_at DESC);
CREATE INDEX IF NOT EXISTS dev_frozen ON mysteryhub_developers.deposits(owner,environment,epoch) WHERE status='disputed';
CREATE TABLE IF NOT EXISTS mysteryhub_developers.incoming_claims(
 environment text NOT NULL CHECK(environment IN ('test','live')), provider text NOT NULL,
 receipt text NOT NULL, receiver text, source text NOT NULL, reference text NOT NULL,
 amount bigint, actor text NOT NULL, created_at timestamptz NOT NULL,
 outcome text NOT NULL CHECK(outcome IN ('recorded','credited','quarantined')), conflicts text[],
 PRIMARY KEY(environment,provider,receipt), UNIQUE(environment,source,reference));
CREATE INDEX IF NOT EXISTS dev_incoming_quarantine ON mysteryhub_developers.incoming_claims(environment,created_at DESC) WHERE outcome='quarantined';
CREATE OR REPLACE FUNCTION mysteryhub_developers.momo_key(raw text) RETURNS text
 LANGUAGE sql IMMUTABLE STRICT AS $key$
 SELECT upper(regexp_replace(normalize(raw,NFKC),'[[:space:]‐‑‒–—−-]','','g'))
$key$;
REVOKE ALL ON FUNCTION mysteryhub_developers.momo_key(text) FROM PUBLIC;
CREATE OR REPLACE FUNCTION mysteryhub_developers.claim_manual() RETURNS trigger LANGUAGE plpgsql AS $claim$
DECLARE key text; acct text;
BEGIN
 IF TG_TABLE_NAME='admin_assisted_orders' THEN
   IF NEW.source <> 'admin_external' THEN RETURN NEW; END IF;
   key:=mysteryhub_developers.momo_key(NEW.snapshot->>'externalReference');
   SELECT right(regexp_replace(value->>'phone','[^0-9]','','g'),9) INTO acct
     FROM public.finance_config WHERE id='assisted-momo-collection';
   INSERT INTO mysteryhub_developers.incoming_claims(environment,provider,receipt,receiver,source,reference,amount,actor,created_at,outcome)
    VALUES ('live','momo',key,acct,'assisted',NEW.order_id,(NEW.snapshot->>'externalReceivedMinor')::bigint,NEW.actor_id,NEW.created_at,'recorded');
 ELSE
   IF NEW.method <> 'manual' OR NEW.status<>'approved' OR OLD.receipt IS NOT NULL THEN RETURN NEW; END IF;
   key:=mysteryhub_developers.momo_key(NEW.evidence);
   INSERT INTO mysteryhub_developers.incoming_claims(environment,provider,receipt,receiver,source,reference,amount,actor,created_at,outcome)
    VALUES (NEW.environment,'momo',key,right(regexp_replace(NEW.instructions->>'number','[^0-9]','','g'),9),'deposit',NEW.id,NEW.amount,NEW.reviewer,NEW.updated_at,'credited');
 END IF;
 IF length(key)=0 THEN RAISE EXCEPTION 'Empty payment reference'; END IF;
 RETURN NEW;
END $claim$;
REVOKE ALL ON FUNCTION mysteryhub_developers.claim_manual() FROM PUBLIC;
IF NOT EXISTS(SELECT FROM pg_trigger WHERE tgrelid='mysteryhub_developers.incoming_claims'::regclass AND tgname='dev_claims_immutable') THEN
 CREATE TRIGGER dev_claims_immutable BEFORE UPDATE OR DELETE ON mysteryhub_developers.incoming_claims FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.immutable_entry();
 CREATE TRIGGER dev_cases_immutable BEFORE UPDATE OR DELETE ON mysteryhub_developers.financial_cases FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.immutable_entry();
 CREATE TRIGGER dev_claim_assisted BEFORE INSERT ON public.admin_assisted_orders FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.claim_manual();
 CREATE TRIGGER dev_claim_deposit BEFORE UPDATE ON mysteryhub_developers.deposits FOR EACH ROW EXECUTE FUNCTION mysteryhub_developers.claim_manual();
 -- Preserve both histories. Never assign an ambiguous old receipt to a winner.
 WITH originals AS (
   SELECT 'live'::text AS environment,mysteryhub_developers.momo_key(snapshot->>'externalReference') AS key,
    'assisted' AS src,order_id::text AS ref,NULL::text AS receiver, actor_id::text AS actor, created_at AS ts,
    CASE WHEN snapshot->>'externalReceivedMinor' ~ '^[0-9]{1,12}$' THEN (snapshot->>'externalReceivedMinor')::bigint END AS amount
    FROM public.admin_assisted_orders WHERE source='admin_external'
   UNION ALL
   SELECT environment,mysteryhub_developers.momo_key(evidence),'deposit',id,
    right(regexp_replace(instructions->>'number','[^0-9]','','g'),9),coalesce(reviewer,'unknown'),updated_at,amount
    FROM mysteryhub_developers.deposits WHERE method='manual' AND receipt IS NOT NULL
 ), grouped AS (
   SELECT environment,coalesce(key,'') AS receipt, count(*) AS n,min(src) AS src,min(ref) AS ref,min(receiver) AS receiver,
    min(actor) AS actor,min(ts) AS ts,min(amount) AS amount,array_agg(ref ORDER BY ts) AS refs
    FROM originals GROUP BY environment,coalesce(key,'')
 )
 INSERT INTO mysteryhub_developers.incoming_claims(environment,provider,receipt,receiver,source,reference,amount,actor,created_at,outcome,conflicts)
 SELECT environment,'momo',receipt,receiver,CASE WHEN n=1 THEN src ELSE 'multiple' END,ref,
  CASE WHEN n=1 THEN amount END,CASE WHEN n=1 THEN actor ELSE 'migration' END,ts,
  CASE WHEN n>1 OR receipt='' OR amount IS NULL OR (environment='live' AND coalesce(length(receiver),0)<>9) THEN 'quarantined'
   WHEN src='assisted' THEN 'recorded' ELSE 'credited' END,refs FROM grouped;
END IF;
`;
