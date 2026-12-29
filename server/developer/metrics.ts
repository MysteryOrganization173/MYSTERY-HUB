import type { PoolClient } from 'pg';
import type { Context, Env } from './core.js';
import { previewVersion } from '../../shared/developerPreview.js';

// Calendar days use Accra time. Daily rollups are independent of diagnostic retention.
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
 EXISTS(SELECT FROM mysteryhub_developers.credentials WHERE user_id=$1 AND environment=$2) key_created,
 EXISTS(SELECT FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND financial<>'not_charged') purchased,
 (SELECT reporting_since FROM mysteryhub_developers.controls WHERE environment=$2) reporting_since,
 EXISTS(SELECT FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND prefix<>'Playground' AND status BETWEEN 200 AND 299) retained_success,
 EXISTS(SELECT FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3) ordered`,
      params,
    )
  ).rows[0];
  if (health.retained_success && !row.api_succeeded) {
    await c.query(
      'UPDATE mysteryhub_developers.accounts SET api_succeeded=true WHERE owner=$1 AND environment=$2 AND NOT api_succeeded',
      [owner, env],
    );
  }
  Object.assign(health, {
    requested: row.api_succeeded || health.retained_success,
    ledger: row.ledger_visited,
    webhooks: row.webhooks_visited,
    hidden: row.checklist_hidden,
  });
  const usage = (
    await c.query(
      `SELECT coalesce(sum(requests),0) requests,
 coalesce(sum(successful),0) successful, coalesce(sum(failures),0) failures, coalesce(sum(limited),0) limited,
 coalesce(sum(requests-successful-failures-limited),0) unresolved,
 coalesce(sum(requests) FILTER(WHERE playground),0) playground,
 coalesce(sum(requests) FILTER(WHERE NOT playground),0) external
 FROM mysteryhub_developers.daily_requests WHERE owner=$1 AND environment=$2 AND day>=($3::timestamptz AT TIME ZONE 'UTC')::date`,
      [owner, env, since],
    )
  ).rows[0];
  usage.partial = +new Date(health.reporting_since) > +since;
  const requests = (
    await c.query(
      'SELECT operation,status,created_at,id,duration_ms,prefix FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND created_at>=$3 ORDER BY created_at DESC LIMIT 10',
      [owner, env, since],
    )
  ).rows;
  return { series, health, days, requests, usage };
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
