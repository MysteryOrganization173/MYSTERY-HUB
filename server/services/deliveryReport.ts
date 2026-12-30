import type {PoolClient} from 'pg';
import {getPool} from '../db/connection.js';
import {FinanceError} from '../db/financeStore.js';

/** One on-demand aggregate, classified by payment date rather than delivery
 * date so slow and unresolved purchases stay in the denominator. No raw order
 * content, references, account IDs or phone numbers leave the database. */
export async function deliveryReport(client?:Pick<PoolClient,'query'>) {
  const db=client??getPool();
  if(!db)throw new FinanceError('Delivery history is unavailable.',503);
  const result=await db.query(`
    WITH cohort AS (
      SELECT CASE WHEN supplier_provider IN ('success_biz_hub','telcogh') THEN supplier_provider ELSE 'unassigned' END AS provider,
        CASE WHEN network IN ('mtn','telecel','airteltigo') THEN network ELSE 'other' END AS network,
        service_type AS service, paid_at, delivered_at, status, manual_review,
        resolution_json->>'stage' AS stage, resolution_json->>'outcome' AS remedy
      FROM orders
      WHERE paid_at>=now()-interval '7 days' AND paid_at<=now()
        AND payment_status='success' AND currency='GHS' AND amount>0
        AND payment_provider IN ('paystack','wallet') AND service_type IN ('data','instant_bundle','airtime')
    ), classified AS (
      SELECT *,
        CASE
          WHEN stage='resolved' AND remedy IN ('paystack_refund','wallet_refund') THEN 'refunded'
          WHEN stage='resolved' AND remedy IN ('manual_fulfillment','external_compensation') THEN 'remedied'
          WHEN stage IN ('under_review','refund_pending') OR manual_review
            OR status IN ('cancelled','failed','expired','refund_pending','refunded') THEN 'review'
          WHEN status='delivered' AND delivered_at BETWEEN paid_at AND now() THEN 'delivered'
          WHEN status IN ('paid','queued','submitted','processing') THEN 'pending'
          ELSE 'review'
        END AS outcome
      FROM cohort
    )
    SELECT provider, network, service, count(*)::int AS paid,
      count(*) FILTER (WHERE outcome='delivered')::int AS delivered,
      count(*) FILTER (WHERE outcome='refunded')::int AS refunded,
      count(*) FILTER (WHERE outcome='remedied')::int AS remedied,
      count(*) FILTER (WHERE outcome='review')::int AS review,
      count(*) FILTER (WHERE outcome='pending')::int AS pending,
      min(paid_at) FILTER (WHERE outcome IN ('pending','review')) AS oldest_open,
      round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM delivered_at-paid_at))
        FILTER (WHERE outcome='delivered'))::numeric)::int AS median_seconds,
      round((percentile_cont(0.9) WITHIN GROUP (ORDER BY extract(epoch FROM delivered_at-paid_at))
        FILTER (WHERE outcome='delivered'))::numeric)::int AS p90_seconds
    FROM classified GROUP BY provider,network,service
    ORDER BY review DESC, pending DESC, provider, network, service
  `);
  return {days:7,groups:result.rows};
}
