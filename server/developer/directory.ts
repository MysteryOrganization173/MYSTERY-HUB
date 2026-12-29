import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { UserRecord } from '../types/auth.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { ensure, environment } from './core.js';

const rowLimit = 25;
const exportLimit = 5000;

// A fresh database admin check is necessary but insufficient. Staff grants never
// confer the admin role or inherit permissions from SMS, wallets or retail.
export function directoryAccess(actor: Pick<UserRecord, 'id' | 'role' | 'status' | 'must_change_password'>) {
  const grant = (name: string) =>
    !!actor.id &&
    (process.env['DEVELOPER_RECIPIENT_' + name + '_IDS'] || '').split(',').some((v) => v.trim() === actor.id);
  const active = actor.role === 'admin' && actor.status === 'active' && !actor.must_change_password;
  const owner = active && grant('OWNER');
  const reveal = owner || (active && grant('REVEAL'));
  return { view: reveal || (active && grant('VIEW')), reveal, export: owner || (reveal && grant('EXPORT')) };
}

function date(value: unknown) {
  if (!value) return null;
  ensure(
    typeof value === 'string' &&
      /^20\d{2}-\d{2}-\d{2}$/.test(value) &&
      Number.isFinite(Date.parse(value)) &&
      new Date(value).toISOString().slice(0, 10) === value,
    422,
    'invalid_date',
    'Choose a valid date.',
  );
  return value;
}
function text(value: unknown, max = 80) {
  if (value === undefined || value === null) return '';
  ensure(
    typeof value === 'string' && value.length <= max,
    422,
    'invalid_filter',
    'Check the directory filters.',
  );
  return value.trim();
}
function choice(value: unknown, allowed: string[]) {
  const v = text(value);
  ensure(!v || allowed.includes(v), 422, 'invalid_filter', 'Choose an available directory filter.');
  return v || null;
}

export function directoryCsv(records: Record<string, unknown>[]) {
  const cell = (value: unknown) => {
    const s = String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ');
    return '"' + (/^[\s\uFEFF]*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"';
  };
  if (!records.length) return '';
  const keys = Object.keys(records[0]);
  return [keys.map(cell).join(','), ...records.map((r) => keys.map((k) => cell(r[k])).join(','))].join(
    '\r\n',
  );
}

// Only committed attempts in the current environment and account epoch qualify.
// Snapshots are immutable. Historical rows without evidence remain unknown.
const sources = `
SELECT p.id, p.owner, p.package, p.created_at, p.updated_at, p.status,p.financial,p.amount,p.delayed,
 p.policy,p.confirmed_at,p.epoch,
 '+233'||right(regexp_replace(p.recipient,'[[:space:]()-]','','g'),9) AS phone,
 coalesce(nullif(p.product_snapshot->>'network',''),'unknown') AS network,
 CASE WHEN p.product_snapshot->>'unit'='GB' AND (p.product_snapshot->>'allowance')~'^[0-9]{1,9}([.][0-9]{1,6})?$'
   THEN (p.product_snapshot->>'allowance')::numeric END AS gb,
 coalesce(p.eligibility_state,'unknown') AS observation, p.eligibility_at,
 CASE WHEN p.status='under_review' THEN 'under_review'
 WHEN p.financial='reserved' THEN 'pending'
 WHEN p.status='delivered' THEN 'delivered'
 WHEN p.status='cancelled' THEN 'cancelled' ELSE 'failed' END AS outcome,
 CASE WHEN length(regexp_replace(u.name,'[^0-9]','','g')) >= 6 OR position('@' in u.name)>0
 THEN 'Developer' ELSE left(u.name,100) END AS developer
 FROM mysteryhub_developers.purchases p JOIN mysteryhub_developers.accounts a USING(owner,environment,epoch)
 JOIN users u ON u.id=p.owner
 WHERE p.environment=$1 AND p.financial <> 'not_charged'
 AND p.status <> 'confirmation_required'
 AND regexp_replace(p.recipient,'[[:space:]()-]','','g') ~ '^([+]?233|0)?[235][0-9]{8}$'
`;

// One statement for the filtered cohort, totals and page. Keep the real numbers
// inside PostgreSQL until the actor has explicitly requested and passed reveal.
const listing = `
WITH base AS NOT MATERIALIZED (
 ${sources}
), prior AS (
 SELECT DISTINCT phone FROM base WHERE created_at<now()-interval '30 days' AND ($2::text IS NULL OR phone=$2 OR (length($2)=4 AND right(phone,4)=$2))
), matching AS MATERIALIZED (
 SELECT * FROM base
 WHERE ($2::text IS NULL OR phone=$2 OR (length($2)=4 AND right(phone,4)=$2))
 AND ($3::text IS NULL OR network=$3)
 AND ($4::date IS NULL OR created_at >= ($4::date::timestamp AT TIME ZONE 'Africa/Accra'))
 AND ($5::date IS NULL OR created_at < (($5::date+1)::timestamp AT TIME ZONE 'Africa/Accra'))
 AND ($6::text IS NULL OR owner=$6 OR position(lower($6) in lower(developer))>0)
 AND ($7::text IS NULL OR outcome=$7)
 AND ($8::text IS NULL OR observation=$8 OR ($8='delayed' AND delayed))
), grouped AS MATERIALIZED (
 SELECT phone, min(created_at) first_order, max(created_at) last_order, count(*) orders,
 count(*) FILTER (WHERE outcome='delivered') delivered,
 count(*) FILTER (WHERE outcome IN ('pending','under_review')) pending,
 count(*) FILTER (WHERE outcome='under_review') uncertain,
 count(*) FILTER (WHERE outcome='failed') failed,
 count(*) FILTER (WHERE outcome='cancelled') cancelled,
 count(*) FILTER (WHERE delayed) delayed,
 coalesce(sum(gb) FILTER (WHERE outcome='delivered'),0) delivered_gb,
 count(*) FILTER (WHERE outcome='delivered' AND gb IS NULL) unknown_volume,
 coalesce(sum(amount) FILTER (WHERE financial='debited'),0)::text captured_minor,
 count(DISTINCT owner) developers, string_agg(DISTINCT network,', ' ORDER BY network) networks,
 bool_or(status='under_review') AS under_review
 FROM matching GROUP BY phone
 HAVING count(*) >= $9 AND (NOT $10 OR bool_or(outcome IN ('pending','under_review')))
 AND (NOT $11 OR max(created_at)>=now()-interval '30 days')
), cohort AS (
 SELECT m.* FROM matching m JOIN grouped g USING(phone)
), latest AS (
 SELECT DISTINCT ON (phone) phone,id,developer,owner,observation,status,eligibility_at FROM matching
 ORDER BY phone,coalesce(eligibility_at,created_at) DESC,id DESC
), page AS (
 SELECT CASE WHEN $12 THEN g.phone ELSE '+233 ••••• '||right(g.phone,4) END AS recipient,
 g.networks,g.first_order,g.last_order,g.orders,g.delivered,g.pending,g.failed,g.cancelled,
 g.delayed,g.uncertain,g.delivered_gb,g.unknown_volume,g.captured_minor,g.developers,
 l.eligibility_at AS observed_at, l.id AS latest_order, l.status AS latest_status, l.observation AS latest_observation,
 l.owner AS latest_developer_id,
 l.developer AS latest_developer,
 CASE WHEN g.under_review THEN 'Review' WHEN g.pending>0 THEN 'Pending' ELSE 'None' END AS outstanding
 FROM grouped g JOIN latest l USING(phone)
 ORDER BY g.last_order DESC,l.id DESC LIMIT $13 OFFSET $14
), stats AS (
 SELECT count(*) recipients, count(*) FILTER (WHERE orders=1) singles, count(*) FILTER (WHERE orders>1) returning_count,
 count(*) FILTER (WHERE prior.phone IS NULL) AS new_count,
 coalesce(sum(uncertain),0) uncertain, coalesce(sum(orders),0) orders, coalesce(sum(delivered),0) delivered,
 coalesce(sum(pending),0) pending, coalesce(sum(failed),0) failed,
 coalesce(sum(cancelled),0) cancelled, coalesce(sum(delayed),0) delayed,
 count(*) FILTER (WHERE delayed>0) delayed_recipients,
 coalesce(sum(delivered_gb),0) delivered_gb, coalesce(sum(unknown_volume),0) unknown_volume,
 coalesce(sum(captured_minor::numeric),0)::text captured_minor
 FROM grouped g LEFT JOIN prior ON prior.phone=g.phone
)
SELECT (SELECT row_to_json(stats) FROM stats) AS totals,
 coalesce((SELECT json_agg(page ORDER BY last_order DESC,latest_order DESC) FROM page),'[]') AS rows,
 (SELECT json_object_agg(network,qty) FROM (SELECT network,count(*) qty FROM cohort GROUP BY network) n) AS networks,
 (SELECT json_object_agg(package,qty) FROM (SELECT package,count(*) qty FROM cohort GROUP BY package ORDER BY qty DESC,package LIMIT 5) k) AS packages,
 (SELECT json_object_agg(day,qty ORDER BY day) FROM (
 SELECT (created_at AT TIME ZONE 'Africa/Accra')::date AS day,count(*) qty FROM cohort GROUP BY day ORDER BY day DESC LIMIT 14) d) AS days
`;
const detail = `
WITH base AS NOT MATERIALIZED (${sources}), history AS (
 SELECT b.id,b.owner,b.package,b.network,b.gb,b.created_at,b.updated_at,b.status,b.financial,b.amount,
 b.delayed,b.policy,b.confirmed_at,b.observation,b.eligibility_at,b.epoch,
 b.developer,
 CASE WHEN $3 THEN b.phone ELSE '+233 ••••• '||right(b.phone,4) END AS recipient
 FROM base b WHERE b.phone=(SELECT phone FROM base WHERE id=$2)
), page AS (
 SELECT o.*,
 (SELECT json_agg(json_build_object('event',d.event,'created_at',d.created_at) ORDER BY d.created_at,d.id)
 FROM mysteryhub_developers.deliveries d
 WHERE d.owner=o.owner AND d.environment=$1 AND d.epoch=o.epoch AND d.reference=o.id::text
 AND d.event LIKE 'order.%') AS events,
 (SELECT json_agg(json_build_object('kind',e.kind,'amount',e.amount,'created_at',e.created_at) ORDER BY e.created_at,e.id)
 FROM mysteryhub_developers.entries e
 WHERE e.owner=o.owner AND e.environment=$1 AND e.epoch=o.epoch AND e.reference=o.id::text
) AS entries
 FROM (SELECT * FROM history ORDER BY created_at DESC,id DESC LIMIT ${rowLimit} OFFSET $4) o
)
SELECT count(*) AS total, count(DISTINCT owner) AS developers,
 coalesce(sum(gb) FILTER(WHERE status='delivered'),0) AS delivered_gb,
 count(*) FILTER(WHERE status='delivered' AND gb IS NULL) AS unknown_volume,
 count(*) FILTER (WHERE delayed AND financial='reserved') AS delayed_pending,
 count(*) FILTER (WHERE financial='reserved') AS pending,
 min(created_at) AS first_order,max(created_at) AS last_order,
 (SELECT observation FROM history ORDER BY coalesce(eligibility_at,created_at) DESC,id DESC LIMIT 1) AS latest_observation,
 (SELECT eligibility_at FROM history ORDER BY coalesce(eligibility_at,created_at) DESC,id DESC LIMIT 1) AS observed_at,
 (SELECT json_agg(page ORDER BY created_at DESC,id DESC) FROM page) AS rows
 FROM history
`;

export async function directory(c: PoolClient, actor: UserRecord, b: Record<string, unknown>) {
  const permissions = directoryAccess(actor);
  ensure(
    permissions.view,
    403,
    'directory_restricted',
    'API recipient access requires a separate administrator permission.',
  );
  const env = environment(b.env);
  const mode = choice(b.mode, ['list', 'detail', 'export', 'summary']) || 'list';
  const reveal = mode !== 'summary' && (b.reveal === true || mode === 'export');
  ensure(
    !reveal || permissions.reveal,
    403,
    'reveal_restricted',
    'Your access is limited to masked records.',
  );
  ensure(
    mode !== 'export' || permissions.export,
    403,
    'export_restricted',
    'A separate recipient export permission is required.',
  );
  const page = Number(b.page ?? 1);
  ensure(
    Number.isSafeInteger(page) && page >= 1 && page <= 1000000,
    422,
    'invalid_page',
    'Choose a valid page.',
  );
  const request = randomUUID();
  const audit = async (count: number, reference = env as string) =>
    AdminAuditStore.record(
      {
        adminUserId: actor.id,
        action: 'developer.recipients.' + mode,
        entityType: 'developer_directory',
        entityId: reference,
        metadata: {
          request,
          source: 'developer_admin',
          environment: env,
          identified: reveal,
          exactSearch: !!b.search && typeof b.search === 'string' && b.search.trim().length > 4,
          records: count,
          outcome: 'success',
        },
      },
      c,
    );
  if (mode === 'detail') {
    const reference = text(b.reference);
    ensure(
      /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(reference),
      422,
      'invalid_reference',
      'Select a valid order.',
    );
    const row = (await c.query(detail, [env, reference, reveal, (page - 1) * rowLimit])).rows[0];
    ensure(row.rows?.length, 404, 'missing', 'No orders available. Refresh the directory.');
    await audit(row.rows.length, reference);
    return { permissions, rowLimit, ...row };
  }
  const search = text(b.search, 40);
  const number = search.length === 4 && /^\d+$/.test(search) ? search : canonicalGhanaPhone(search);
  ensure(
    !search || number,
    422,
    'invalid_phone',
    'Search by the last four digits or a complete Ghana mobile number.',
  );
  ensure(
    !number || number.length === 4 || permissions.reveal,
    403,
    'search_restricted',
    'Search by the last four digits.',
  );
  const from = date(b.from),
    to = date(b.to);
  ensure(!from || !to || from <= to, 422, 'invalid_dates', 'Choose an end date on or after the start date.');
  const min = Math.max(b.repeat === 'on' || b.repeat === true ? 2 : 1, Number(b.minimum || 1));
  ensure(
    Number.isSafeInteger(min) && min >= 1 && min <= 100000000,
    422,
    'invalid_frequency',
    'Use a positive minimum order count.',
  );
  const network = text(b.network, 48) || null;
  ensure(!network || /^[a-zA-Z0-9_ .-]+$/.test(network), 422, 'invalid_filter', 'Choose a network.');
  const status = choice(b.status, ['delivered', 'pending', 'under_review', 'failed', 'cancelled']);
  const observation = choice(b.verification, [
    'verified',
    'unverified',
    'pending',
    'unknown',
    'unavailable',
    'delayed',
    'suspended',
    'ineligible',
    'invalid',
  ]);
  const report = mode === 'summary',
    download = mode === 'export';
  const result = (
    await c.query(listing, [
      env,
      number,
      network,
      from,
      to,
      text(b.source) || null,
      status,
      observation,
      min,
      b.pending === true,
      b.recent === true,
      reveal,
      report ? 0 : download ? exportLimit : rowLimit,
      download ? 0 : (page - 1) * rowLimit,
    ])
  ).rows[0];
  if (download)
    ensure(
      result.totals.recipients <= exportLimit,
      422,
      'export_size',
      'Narrow the filters to at most 5,000 recipients to export a complete file.',
    );
  if (download || report) {
    ensure(result.totals.recipients > 0, 422, 'empty', 'No recipients match the filters.');
    const data = download
      ? result.rows
      : [
          {
            ...result.totals,
            networks: JSON.stringify(result.networks),
            packages: JSON.stringify(result.packages),
            days: JSON.stringify(result.days),
          },
        ];
    await audit(result.totals.recipients);
    return { csv: directoryCsv(data), count: result.totals.recipients };
  }
  await audit(result.rows.length);
  return { permissions, rowLimit, ...result };
}
