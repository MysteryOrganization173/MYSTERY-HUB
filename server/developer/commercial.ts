import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { account, environment, ensure, gates, integer, settings, type Env } from './core.js';
import { access, activeProfile, liveProducts } from './access.js';
import { supplierReady } from './supplier.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';

const states = ['standard', 'approved', 'revoked', 'suspended'];
const controls = (a: any) => ({
  membership: a.membership ?? 'standard',
  purchasesPaused: !!a.purchases_paused,
  fundingPaused: !!a.funding_paused,
  blocked: a.blocked_products || [],
  limits: { ...a.limits, ...(a.spend_limit ? { daily: a.spend_limit } : {}) },
});
const columns = `p.user_id AS owner,u.name,p.suspended,p.verified_at,p.accepted_at,p.terms test_terms,a.terms,a.membership,a.access_revision,a.limits,a.spend_limit,a.purchases_paused,a.funding_paused,a.blocked_products,a.financial_hold,a.available,a.reserved,a.epoch`;
const from = `FROM mysteryhub_developers.profiles p JOIN users u ON p.user_id=u.id LEFT JOIN mysteryhub_developers.accounts a ON a.owner=p.user_id AND a.environment=$1`;
async function detail(c: PoolClient, owner: string, env: Env) {
  const row = (await c.query('SELECT ' + columns + ' ' + from + ' WHERE p.user_id=$2', [env, owner])).rows[0];
  ensure(row, 404, 'missing', 'Select a developer profile.');
  const config = await settings(c, env);
  config.qualified = supplierReady().ready;
  const args = [owner, env, row.epoch];
  const stats = (
    await c.query(
      `SELECT count(*) FILTER(WHERE financial='reserved') pending,count(*) FILTER(WHERE status='delivered') delivered,count(*) FILTER(WHERE delayed) delayed
 FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3`,
      args,
    )
  ).rows[0];
  const recent = (
    await c.query(
      'SELECT id,amount,status,created_at FROM mysteryhub_developers.deposits WHERE owner=$1 AND environment=$2 AND epoch=$3 ORDER BY created_at DESC LIMIT 4',
      args,
    )
  ).rows;
  const keys = (
    await c.query(
      'SELECT count(*) FILTER(WHERE revoked_at IS NULL) active,max(last_used_at) last_used FROM mysteryhub_developers.credentials WHERE user_id=$1 AND environment=$2',
      [owner, env],
    )
  ).rows[0];
  const history = (
    await c.query(
      'SELECT actor,before_state,after_state,created_at FROM mysteryhub_developers.access_history WHERE owner=$1 AND environment=$2 ORDER BY created_at DESC LIMIT 10',
      [owner, env],
    )
  ).rows;
  return {
    owner,
    name: row.name,
    verified: row.verified_at,
    active: await activeProfile(c, owner),
    terms: row.terms,
    testTerms: row.test_terms,
    available: row.available ?? 0,
    reserved: row.reserved ?? 0,
    revision: row.access_revision ?? 1,
    control: controls(row),
    access: access({ c, owner, env, row, config }),
    price: config.overrides?.[owner] ?? config.price,
    stats,
    recent,
    keys,
    history,
  };
}
export async function commercial(c: PoolClient, actor: string, b: any) {
  const env = environment(b.env);
  if (b.action === 'commercialList') {
    const cfg = await settings(c, env);
    const page = integer(b.page) && b.page <= 10000 ? b.page : 1;
    const q = typeof b.query === 'string' ? b.query.trim().slice(0, 80) : '';
    const rows = (
      await c.query(
        `SELECT p.user_id owner,u.name,p.verified_at,p.suspended,a.membership,a.reserved,a.funding_paused,a.purchases_paused ${from}
   WHERE ($2='' OR p.user_id=$2 OR strpos(lower(u.name),lower($2))>0)
   ORDER BY p.updated_at DESC,p.user_id LIMIT 26 OFFSET $3`,
        [env, q, (page - 1) * 25],
      )
    ).rows;
    const attention = (
      await c.query(
        `SELECT id,owner,created_at,'Webhook failed' kind FROM mysteryhub_developers.deliveries d JOIN mysteryhub_developers.accounts a USING(owner,environment,epoch)
    WHERE environment=$1 AND d.state='failed' ORDER BY created_at DESC LIMIT 10`,
        [env],
      )
    ).rows;
    const payments = (
      await c.query(
        `SELECT id,owner,created_at,CASE WHEN d.status='disputed' THEN 'Disputed credit' WHEN d.status='pending' THEN 'Pending payment' ELSE 'Transfer review' END kind FROM mysteryhub_developers.deposits d JOIN mysteryhub_developers.accounts a USING(owner,environment,epoch)
   WHERE environment=$1 AND d.status IN ('disputed','pending','submitted','under_review') ORDER BY created_at LIMIT 10`,
        [env],
      )
    ).rows;
    const quarantined = (
      await c.query(
        "SELECT count(*) FROM mysteryhub_developers.incoming_claims WHERE environment=$1 AND outcome='quarantined'",
        [env],
      )
    ).rows[0].count;
    return {
      items: rows.slice(0, 25),
      more: rows.length > 25,
      mode: gates().mode,
      live: gates().live,
      dispatch: gates().dispatch,
      revision: cfg.revision,
      networks: cfg.pausedNetworks || [],
      packages: cfg.pausedPackages || [],
      attention: [...payments, ...attention],
      quarantined,
    };
  }
  const owner = b.owner;
  ensure(typeof owner === 'string' && owner.length <= 64, 422, 'account', 'Select an account.');
  if (b.action === 'commercialDetail') return detail(c, owner, env);
  ensure(
    b.action === 'commercialSave' && owner !== actor,
    403,
    'access',
    'An independent administrator must change this account.',
  );
  const v = b.control;
  ensure(
    v &&
      states.includes(v.membership) &&
      typeof v.purchasesPaused === 'boolean' &&
      typeof v.fundingPaused === 'boolean' &&
      Array.isArray(v.blocked) &&
      v.blocked.length <= liveProducts.length &&
      v.blocked.every((x: string) => liveProducts.some((p) => p.id === x)) &&
      v.limits &&
      typeof v.limits === 'object' &&
      !Array.isArray(v.limits),
    422,
    'controls',
    'Check the commercial controls.',
  );
  ensure(
    env === 'live' || (v.membership === 'standard' && !v.blocked.length),
    422,
    'membership',
    'Pilot membership applies only to Live.',
  );
  const caps: Record<string, number> = {
    rate: 100,
    pending: 10000,
    delayed: 100,
    order: 100000000,
    daily: 100000000,
    balance: 100000000,
    reserved: 100000000,
  };
  for (const [k, n] of Object.entries(v.limits))
    ensure(
      Object.hasOwn(caps, k) && integer(n) && n <= caps[k],
      422,
      'limits',
      'Enter positive limits in the supported range.',
    );
  const { daily, ...limits } = v.limits;
  ensure(
    (await c.query('SELECT 1 FROM mysteryhub_developers.profiles WHERE user_id=$1 FOR UPDATE', [owner]))
      .rowCount,
    404,
    'account',
    'Unknown developer.',
  );
  const ctx = await account(c, owner, env);
  const before = controls(ctx.row);
  if (v.membership === 'approved' && before.membership !== 'approved')
    ensure(await activeProfile(c, owner), 403, 'activation', 'Activate the Test profile first.');
  const updated = await c.query(
    `UPDATE mysteryhub_developers.accounts SET membership=$3,purchases_paused=$4,funding_paused=$5,blocked_products=$6,limits=$7,spend_limit=$8,access_revision=access_revision+1 WHERE owner=$1 AND environment=$2 AND access_revision=$9 RETURNING *`,
    [owner, env, v.membership, v.purchasesPaused, v.fundingPaused, v.blocked, limits, daily, b.revision],
  );
  ensure(updated.rowCount, 409, 'stale', 'Account settings changed. Refresh before saving.');
  const after = controls(updated.rows[0]);
  if (
    env === 'live' &&
    (v.membership === 'revoked' ||
      v.membership === 'suspended' ||
      (v.membership === 'standard' && before.membership === 'approved'))
  ) {
    await c.query(
      "UPDATE mysteryhub_developers.credentials SET revoked_at=clock_timestamp(),digest=NULL WHERE user_id=$1 AND environment='live' AND revoked_at IS NULL",
      [owner],
    );
    await c.query(
      "UPDATE mysteryhub_developers.accounts SET hook=NULL WHERE owner=$1 AND environment='live'",
      [owner],
    );
    await c.query(
      "UPDATE mysteryhub_developers.deliveries SET state='cancelled',next_try=NULL WHERE owner=$1 AND environment='live' AND next_try IS NOT NULL",
      [owner],
    );
  }
  const id = randomUUID();
  await c.query(
    'INSERT INTO mysteryhub_developers.access_history(id,owner,environment,actor,before_state,after_state) VALUES($1,$2,$3,$4,$5,$6)',
    [id, owner, env, actor, before, after],
  );
  await AdminAuditStore.record(
    {
      adminUserId: actor,
      entityId: owner,
      entityType: 'developer',
      action: 'developer.commercial',
      metadata: { environment: env, before, after, requestId: id },
    },
    c,
  );
  return detail(c, owner, env);
}
