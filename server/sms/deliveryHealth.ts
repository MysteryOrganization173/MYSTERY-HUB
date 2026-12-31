import { SMS_SELECTABLE_EVENTS } from '../../shared/smsTransactional.js';
import { getPool } from '../db/connection.js';

/** One bounded, read-only query on Admin refresh. Never call the provider or
 * return message contents, references, account IDs, phone numbers or raw errors.
 * State counts refer to messages created in this window, not billable segments. */
export async function automaticDeliveryHealth(sandbox: boolean) {
  const db = getPool();
  if (!db) return null;
  const result = await db.query(`
    SELECT context->>'eventType' AS event, created_at >= now()-interval '24 hours' AS recent,
      count(*) FILTER (WHERE state IN ('not_delivered','expired','prohibited'))::int AS undelivered,
      count(*)::int AS total,
      count(*) FILTER (WHERE state='queued')::int AS queued,
      count(*) FILTER (WHERE state='submission_started')::int AS submitting,
      count(*) FILTER (WHERE state='accepted')::int AS accepted,
      count(*) FILTER (WHERE state='delivered')::int AS delivered,
      count(*) FILTER (WHERE state IN ('failed','not_delivered','expired','prohibited'))::int AS failed,
      count(*) FILTER (WHERE state='uncertain')::int AS uncertain,
      count(*) FILTER (WHERE state='cancelled')::int AS cancelled,
      min(created_at) FILTER (WHERE state='queued') AS oldest_queued,
      min(network_started_at) FILTER (WHERE state='accepted') AS oldest_unconfirmed
    FROM mysteryhub_sms.messages
    WHERE created_at >= now()-interval '168 hours' AND created_at <= now()
      AND sandbox=$1 AND origin='automatic' AND purpose='transactional'
      AND state<>'draft' AND context->>'eventType'=ANY($2::text[])
    GROUP BY context->>'eventType', recent`, [sandbox, SMS_SELECTABLE_EVENTS]);
  // A final provider report can arrive after the send has left the daily view.
  // Each message belongs to just one time bucket, even after repeated callbacks.
  const week = {total:0, delivered:0, undelivered:0, failed:0, accepted:0, pending:0, uncertain:0, cancelled:0};
  for (const row of result.rows) {
    week.total += row.total;
    week.delivered += row.delivered;
    week.undelivered += row.undelivered;
    week.failed += row.failed - row.undelivered;
    week.accepted += row.accepted;
    week.pending += row.queued + row.submitting;
    week.uncertain += row.uncertain;
    week.cancelled += row.cancelled;
  }
  const daily = result.rows.filter(row => row.recent).map(({recent, undelivered, ...counts}) => counts);
  return { sandbox, week, events: SMS_SELECTABLE_EVENTS.map(event => daily.find(row => row.event === event)
    ?? { event, total: 0, queued: 0, submitting: 0, accepted: 0, delivered: 0, failed: 0, uncertain: 0,
      cancelled: 0, oldest_queued: null, oldest_unconfirmed: null }) };
}
