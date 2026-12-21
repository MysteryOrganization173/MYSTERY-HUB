import type { Pool } from 'pg';
import type { RequestHandler } from 'express';
import type { OperatingStatus } from '../../shared/operatingMode.js';

export const provisionalAccountsDatabase = 'mysteryhub_provisional_data_v1';
export const provisionalAccountsRole = 'mh_provisional_runtime';
export const provisionalAccountsStatus: OperatingStatus = {
  mode: 'DATA_ONLY', revision: 'provisional-accounts-v1', newPaystackPayments: false, provisionalAccounts: true,
};

export async function verifyProvisionalAccounts(pool: Pick<Pool, 'query'>) {
  const query = {
    text: `SELECT current_database()=$1 AND current_user=$2
      AND NOT pg_is_in_recovery() AND NOT current_setting('transaction_read_only')::boolean
      AND pg_catalog.current_schemas(false)=ARRAY['public']::name[]
      AND EXISTS(SELECT FROM pg_roles WHERE rolname=current_user
        AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls))
      AND NOT EXISTS (SELECT FROM pg_auth_members WHERE member=(SELECT oid FROM pg_roles WHERE rolname=current_user))
      AND NOT pg_catalog.has_schema_privilege(current_user, 'public', 'CREATE')
      AND NOT pg_catalog.has_database_privilege(current_user,current_database(),'CREATE')
      AND NOT pg_catalog.has_database_privilege(current_user,current_database(),'TEMP')
      AND (SELECT count(*)=2 FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='r' AND c.relname IN ('users','sessions')
          AND c.relrowsecurity AND c.relforcerowsecurity
          AND NOT pg_has_role(current_user,c.relowner,'USAGE')
          AND has_table_privilege(current_user,c.oid,'SELECT') AND has_table_privilege(current_user,c.oid,'INSERT'))
      AND NOT has_column_privilege(current_user,'public.users','role','UPDATE')
      AND NOT has_table_privilege(current_user,'public.users','DELETE,TRUNCATE,TRIGGER')
      AND NOT EXISTS (SELECT FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='public' AND c.relkind='r' AND c.relname NOT IN ('users','sessions'))
      AS matches`,
    values: [provisionalAccountsDatabase, provisionalAccountsRole],
    query_timeout: 2500,
  };
  const { rows } = await pool.query<{ matches: boolean }>(query);
  return rows[0]?.matches === true;
}

const authMethods: Record<string, string> = {
  '/api/auth/register': 'POST', '/api/auth/login': 'POST', '/api/auth/me': 'GET',
  '/api/auth/logout': 'POST', '/api/auth/logout-all': 'POST',
  '/api/auth/change-password': 'POST', '/api/auth/profile': 'PATCH', '/api/auth/receipt-email': 'PUT',
};

export function provisionalAccountsGate(isReady: () => Promise<boolean>): RequestHandler {
  return async (req, res, next) => {
    res.locals.operatingStatus = provisionalAccountsStatus;
    res.locals.recoveryPresentation = 'DATA_ONLY_WEBSITE';
    if (!/^\/api(?:\/|$)/i.test(req.path) && (req.method === 'GET' || req.method === 'HEAD')) {
      next();
      return;
    }
    if (authMethods[req.path] === req.method && await isReady().catch(() => false)) {
      res.set('Cache-Control', 'no-store');
      next();
      return;
    }
    res.status(503).set({'Cache-Control':'no-store','Retry-After':'60'}).json({
      code:'PROVISIONAL_ACCOUNTS_ONLY', error:'This service is temporarily unavailable.',
    });
  };
}
