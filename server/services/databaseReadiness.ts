import { provisionalAccountsDatabase, provisionalAccountsRole } from './provisionalAccounts.js';
import type { Express } from 'express';
import { getPool } from '../db/connection.js';
import { postgresTlsConfig } from '../db/postgresTls.js';
import { defaultWebsitePresentation, websitePresentationOverride } from '../../shared/websitePresentation.js';
import { provisionalStatus } from '../../shared/operatingMode.js';

type Config = { maintenance: boolean; expectedName: string | undefined; provisionalRecovery?: true; offlineStorefront?: true; provisionalAccounts?: true };

export function databaseMode(env: NodeJS.ProcessEnv): Config {
  const mode = env.DATABASE_MAINTENANCE;
  const recovery = env.DATABASE_PROVISIONAL_RECOVERY;
  const offline = env.DATABASE_OFFLINE_STOREFRONT;
  const accounts = env.DATABASE_PROVISIONAL_ACCOUNTS;
  const expectedName = env.DATABASE_EXPECTED_NAME;
  if (mode !== undefined && mode !== 'true' && mode !== 'false') throw new Error('Invalid database maintenance configuration.');
  if (recovery !== undefined && recovery !== 'true' && recovery !== 'false') throw new Error('Invalid provisional recovery configuration.');
  if (offline !== undefined && offline !== 'true' && offline !== 'false') throw new Error('Invalid offline storefront configuration.');
  if (accounts !== undefined && accounts !== 'true' && accounts !== 'false') throw new Error('Invalid provisional accounts configuration.');
  if (accounts === 'true') {
    if (mode !== 'false' || offline === 'true' || recovery === 'true' ||
        expectedName !== provisionalAccountsDatabase || env.PLATFORM_OPERATING_MODE !== 'DATA_ONLY' ||
        env.VITE_WEBSITE_PRESENTATION !== 'DATA_ONLY_WEBSITE' || env.PAYSTACK_NEW_CHECKOUT_ENABLED !== 'false') {
      throw new Error('Provisional accounts require the isolated database, data-only operation and disabled new payments.');
    }
    const tls = postgresTlsConfig(env);
    if (tls.policy !== 'verified' || tls.options.database !== provisionalAccountsDatabase ||
        tls.options.host !== 'aws-1-eu-west-1.pooler.supabase.com' || tls.options.port !== 5432 ||
        tls.options.user !== provisionalAccountsRole + '.fcvydpuuwbciuulrvizk' || !env.DATABASE_SSL_CA_FILE) {
      throw new Error('Provisional accounts require the pinned Supabase Session Pooler and runtime credential.');
    }
    return { maintenance:false, expectedName, provisionalAccounts:true };
  }
  // This path cannot open a pool, so it can serve public content while the connection is being corrected.
  if (offline === 'true') {
    if (mode !== 'true' || recovery === 'true') throw new Error('Offline storefront requires maintenance and no connected recovery.');
    return { maintenance: true, expectedName: undefined, offlineStorefront: true };
  }
  if (expectedName === provisionalAccountsDatabase) throw new Error('The provisional database requires provisional accounts mode.');
  if (recovery==='true' && mode!=='true') throw new Error('Provisional recovery requires database maintenance.');
  if ((mode==='true' || expectedName!==undefined) && !/^[a-z0-9_]{1,63}$/.test(expectedName||'')) {
    throw new Error('A verified database name is required for the database switch.');
  }
  if (env.NODE_ENV==='production') {
    let uri: URL | undefined;
    try { uri = new URL(env.DATABASE_URL||''); } catch { /* Existing startup handles invalid URLs outside the switch. */ }
    if (uri && decodeURIComponent(uri.pathname) === '/' + provisionalAccountsDatabase) {
      throw new Error('The provisional database requires provisional accounts mode.');
    }
    const standby = uri?.hostname.toLowerCase().endsWith('.neon.tech') || /^\/mysteryhub_(staging$|standby_|return_)/.test(uri?.pathname||'');
    if (standby && !expectedName) throw new Error('A verified database name is required for the database switch.');
    if (expectedName && (!uri || !['postgres:','postgresql:'].includes(uri.protocol) || uri.pathname!=='/'+expectedName ||
      uri.searchParams.getAll('sslmode').length!==1 || uri.searchParams.get('sslmode')!=='verify-full' ||
      [...uri.searchParams.keys()].some(key=>!['sslmode','channel_binding','sslrootcert'].includes(key)) ||
      env.DATABASE_SSL==='false')) {
      throw new Error('The verified database switch requires a matching database and verify-full TLS.');
    }
    if (expectedName) postgresTlsConfig(env);
    if (recovery==='true' && uri) {
      const project='fcvydpuuwbciuulrvizk';
      const host=uri.hostname.toLowerCase();
      const matchedPooler=/^[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) &&
        host===env.DATABASE_SUPABASE_SESSION_HOST && uri.username.endsWith('.'+project);
      if (uri.port!==''&&uri.port!=='5432' || !(host==='db.'+project+'.supabase.co'||matchedPooler)) {
        throw new Error('Provisional recovery requires the verified Mystery Hub Supabase direct or session endpoint.');
      }
    }
  }
  return { maintenance: mode==='true', expectedName, ...(recovery==='true'?{provisionalRecovery:true as const}:{}) };
}

async function provisionalDatabase(expectedName: string): Promise<boolean> {
  const db=getPool();
  if (!db) return false;
  const query={
    text: 'SELECT current_database()=$1 AND NOT pg_is_in_recovery() AS reachable',
    values:[expectedName],query_timeout:2500,
  };
  const {rows}=await db.query(query);
  return rows[0]?.reachable===true;
}

async function restoredDatabase(expectedName: string): Promise<boolean> {
  const db = getPool();
  if (!db) return false;
  try {
    const query = {
      text: `SELECT current_database()=$1 AND NOT pg_is_in_recovery()
        AND NOT current_setting('transaction_read_only')::boolean
        AND EXISTS(SELECT FROM public.users WHERE role='admin' AND status='active')
        AND EXISTS(SELECT FROM public.orders WHERE payment_status='success' AND paid_at IS NOT NULL)
        AND (
          SELECT count(*)=8
          FROM (VALUES ('public.users'),('public.orders'),('public.sessions'),('public.finance_accounts'),
            ('public.finance_ledger'),('public.finance_operations'),('mysteryhub_sms.messages'),
            ('mysteryhub_notifications.deliveries')) AS expected(name)
          JOIN pg_class c ON c.oid=to_regclass(expected.name)
          WHERE c.relrowsecurity AND NOT c.relforcerowsecurity AND pg_has_role(current_user,c.relowner,'USAGE')
        ) AS ready`,
      values: [expectedName],
      query_timeout: 2500,
    };
    const {rows} = await db.query<{ready: boolean}>(query);
    return rows[0]?.ready===true;
  } catch { return false; }
}

export async function requireRestoredDatabase(expectedName: string | undefined) {
  if (expectedName && !await restoredDatabase(expectedName)) throw new Error('Restored database readiness checks failed. The server has not started.');
}

/** Register before application routes so maintenance cannot acknowledge callbacks or start writes. */
export function mountDatabaseMode(app: Express, mode: Config,
  probe = mode.provisionalRecovery?provisionalDatabase:restoredDatabase) {
  let checkReady = async () => !mode.maintenance;
  if (mode.expectedName) {
    const expectedName = mode.expectedName;
    let snapshot = { ready:false, expires:0 };
    let inFlight: Promise<boolean> | undefined;
    checkReady = async () => {
      if (snapshot.expires<=Date.now()) {
        inFlight ??= Promise.resolve().then(()=>probe(expectedName)).catch(()=>false).then(ready=>{
          snapshot={ready,expires:Date.now()+(mode.provisionalRecovery?30_000:2_000)};
          inFlight=undefined;
          return ready;
        });
        await inFlight;
      }
      return snapshot.ready;
    };
    app.get('/ready', async (_request, response) => {
      const ready = await checkReady();
      response.set('Cache-Control','no-store').status(ready?200:503).json({
        status:ready?(mode.provisionalRecovery?'database_reachable':'ready'):'unavailable',
        maintenance:mode.maintenance,
        ...(mode.provisionalRecovery?{provisionalRecovery:true}:{}),
      });
    });
  }
  if (mode.provisionalRecovery || mode.offlineStorefront) {
    const noStore={'Cache-Control':'no-store'};
    app.get('/api/health',(_req,res)=>res.set(noStore).json({status:'ok',service:'mysteryhub-api',provisionalRecovery:true}));
    const presentation = websitePresentationOverride(process.env.VITE_WEBSITE_PRESENTATION) ?? defaultWebsitePresentation;
    if (mode.offlineStorefront) app.get('/ready', (_req, res) => res.set(noStore).status(503).json({
      status: 'unavailable', maintenance: true, provisionalRecovery: true, databaseConnected: false,
    }));
    app.get('/api/operating-mode',(_req,res)=>res.set(noStore).json({
      ...provisionalStatus, presentation, databaseAvailable: false,
    }));
    app.use((req,res,next)=>{
      if ((req.method==='GET'||req.method==='HEAD')&&!/^\/api(?:\/|$)/i.test(req.path)) {
        res.locals.operatingStatus=provisionalStatus;
        res.locals.recoveryPresentation=presentation;
        next();
        return;
      }
      res.status(503).set({...noStore,'Retry-After':'60'}).json({
        code:'PROVISIONAL_RECOVERY',error:'Account services and order processing are temporarily paused.',
      });
    });
    return async () => false;
  }
  if (mode.maintenance) app.use((_request,response)=>{
    response.set({'Cache-Control':'no-store','Retry-After':'60'}).status(503).json({error:'Mystery Hub is temporarily in maintenance.'});
  });
  return checkReady;
}
