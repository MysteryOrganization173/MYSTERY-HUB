import type { PoolClient } from 'pg';
import type { Context, Env } from './core.js';
import { previewVersion } from '../../shared/developerPreview.js';

// Calendar days use Accra time. Request counts cover only the retained diagnostic window.
export async function dashboard({ c, owner, env, row }: Context, period: number) {
  const days = [1, 7, 30].includes(period) ? period : 7;
  const since = new Date();
  since.setUTCHours(0, 0, 0, 0);
  since.setUTCDate(since.getUTCDate() - days + 1);
  const params = [owner, env, row.epoch, since];
  const series = (
    await c.query(
      `SELECT to_char(created_at AT TIME ZONE 'UTC','YYYY-MM-DD') AS "day",
 count(*)::int orders,count(*) FILTER(WHERE status='delivered')::int delivered,
 count(*) FILTER(WHERE financial='reserved')::int held,
 count(*) FILTER(WHERE status='under_review')::int review,
 coalesce(sum(amount) FILTER(WHERE financial='debited'),0) spent
 FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND created_at>=$4 GROUP BY 1 ORDER BY 1`,
      params,
    )
  ).rows;
  const health = (
    await c.query(
      `SELECT
 (SELECT count(*) FROM mysteryhub_developers.deliveries WHERE owner=$1 AND environment=$2 AND epoch=$3 AND state='failed' AND created_at>=$4) failed_hooks,
 (SELECT count(*) FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND financial='reserved') outstanding,
 (SELECT count(*) FROM mysteryhub_developers.credentials WHERE user_id=$1 AND environment=$2 AND revoked_at IS NULL) keys,
 EXISTS(SELECT FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND created_at>now()-interval '30 days') requested,
 EXISTS(SELECT FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3) ordered`,
      params,
    )
  ).rows[0];
  const requests = (
    await c.query(
      'SELECT operation,status,created_at,id,duration_ms FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND created_at>=$3 ORDER BY created_at DESC LIMIT 100',
      [owner, env, since],
    )
  ).rows;
  return { series, health, days, requests };
}
export async function adminMetrics(c: PoolClient, env: Env) {
  const orders = (
    await c.query(
      `SELECT count(*) AS orders,count(*) FILTER (WHERE delayed AND financial='reserved') delayed,
 count(*) FILTER (WHERE status='under_review') AS investigation,
 count(*) FILTER (WHERE status IN ('failed','refunded')) failed,
 coalesce(sum(amount) FILTER(WHERE financial IN ('debited','refunded')),0) captured,
 coalesce(sum(amount) FILTER(WHERE financial='refunded'),0) refunds,
 CASE WHEN count(*) FILTER(WHERE status='delivered' AND cost IS NULL)=0 THEN sum(cost) FILTER(WHERE status='delivered' AND environment='live') END AS supplier_cost,
 (CASE WHEN count(*) FILTER(WHERE status='delivered' AND cost IS NULL)=0 THEN sum(amount-cost) FILTER(WHERE status='delivered' AND environment='live') END) gross
 FROM mysteryhub_developers.purchases JOIN mysteryhub_developers.accounts USING(owner,environment,epoch) WHERE environment=$1`,
      [env],
    )
  ).rows[0];
  const counts = (
    await c.query(
      `SELECT count(*) AS registered,count(*) FILTER(WHERE p.verified_at IS NOT NULL AND p.terms=$2 AND NOT p.suspended AND u.status='active' AND NOT u.must_change_password) activated,
 (SELECT count(distinct user_id) FROM mysteryhub_developers.credentials WHERE environment=$1 AND revoked_at IS NULL AND last_used_at>now()-interval '30 days') integrations,
 (SELECT count(*) FROM mysteryhub_developers.deliveries JOIN mysteryhub_developers.accounts USING(owner,environment,epoch) WHERE environment=$1 AND state='failed') failed_hooks
 FROM mysteryhub_developers.profiles p JOIN users u ON p.user_id=u.id`,
      [env, previewVersion],
    )
  ).rows[0];
  const deposits = (
    await c.query(
      `SELECT count(*) FILTER(WHERE status IN ('submitted','under_review')) AS reviews,
 count(*) FILTER(WHERE status IN ('awaiting_transfer','pending')) pending,coalesce(sum(amount) FILTER(WHERE status='approved'),0) credited
 FROM mysteryhub_developers.deposits JOIN mysteryhub_developers.accounts USING(owner,environment,epoch) WHERE environment=$1`,
      [env],
    )
  ).rows[0];
  return { ...orders, ...counts, ...deposits };
}
