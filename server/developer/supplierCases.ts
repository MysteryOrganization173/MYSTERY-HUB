import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { AdminAuditStore } from '../db/adminAuditStore.js';
import { SupplierFundingStore } from '../db/supplierFundingStore.js';
import { type Context, type Env, ensure, settle, transition } from './core.js';

const ref = /^[A-Za-z0-9_-]{1,100}$/;
const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
async function staff(c: PoolClient, actor: string) {
  const valid = await c.query(
    "SELECT FROM users WHERE id=$1 AND role='admin' AND status='active' AND NOT must_change_password FOR SHARE",
    [actor],
  );
  ensure(valid.rowCount, 403, 'staff', 'Active administrator access required.');
}

// The protected Admin route already checked and locked the current operator.
// Return masked numbers only. Full identity access stays in Directory.
export async function investigationList(c: PoolClient, env: Env, b: any) {
  const page = Number(b.page ?? 1),
    id = typeof b.id === 'string' ? b.id.trim() : '';
  ensure(
    Number.isInteger(page) && page > 0 && page <= 10000 && (!id || uuid.test(id)),
    422,
    'invalid_filter',
    'Check the order ID or page.',
  );
  const rows = (
    await c.query(
      `SELECT p.id,p.owner,p.created_at,p.package,p.cost,p.amount,p.financial,p.attempted_at,
    right(p.recipient,4) AS suffix,p.status,p.delayed,p.next_check,p.checks,p.supplier_ref,p.supplier_last_result,
    p.supplier_checked_at,p.escalated_at,p.eligibility_state,p.product_snapshot,p.version,
    p.attempted_at IS NOT NULL AND p.supplier_ref IS NULL AS missing,
    p.created_at < now()-interval '72 hours' AS prolonged,
    p.supplier_lease IS NOT NULL AND coalesce(p.next_check,p.attempted_at+interval '2 minutes')>now() AS busy,
    history.actions
   FROM mysteryhub_developers.purchases p JOIN mysteryhub_developers.accounts USING(owner,environment,epoch)
   LEFT JOIN LATERAL (SELECT json_agg(h) actions FROM (SELECT decision,source,created_at FROM mysteryhub_developers.supplier_cases
     WHERE purchase=p.id ORDER BY created_at DESC LIMIT 10) h) history ON true
   WHERE environment=$1 AND (($2::uuid IS NULL AND p.financial='reserved') OR p.id=$2::uuid)
   ORDER BY (p.attempted_at IS NOT NULL AND p.supplier_ref IS NULL) DESC, (p.escalated_at IS NOT NULL) DESC,p.created_at,p.id
   LIMIT 26 OFFSET $3`,
      [env, id || null, (page - 1) * 25],
    )
  ).rows;
  return {
    cases: rows.slice(0, 25),
    more: rows.length > 25,
    page,
    capacity: env === 'live' ? await SupplierFundingStore.developerCapacity(c) : null,
  };
}

// A supplied proof ID names the independent support record, never a pasted
// provider response. The economic consequence is derived from that record.
export async function investigate(ctx: Context, b: any, actor: string) {
  const { env, owner, c, row } = ctx;
  await staff(c, actor);
  const { id, decision } = b;
  const terminal = decision === 'delivered' || decision === 'failed';
  ensure(
    typeof id === 'string' &&
      uuid.test(id) &&
      ['attach', 'failed', 'delivered', 'escalate', 'resume', 'cancel_unsent'].includes(decision),
    422,
    'invalid_resolution',
    'Select a valid order and resolution.',
  );
  const o = (
    await c.query(
      `SELECT *,supplier_lease IS NOT NULL AND coalesce(next_check,attempted_at+interval '2 minutes')>now() AS busy
 FROM mysteryhub_developers.purchases WHERE id=$1 AND owner=$2 AND environment=$3 AND epoch=$4 FOR UPDATE`,
      [id, owner, env, row.epoch],
    )
  ).rows[0];
  ensure(o, 404, 'missing', 'Order not found in this environment.');
  const requiresProof = terminal || decision === 'attach';
  ensure(
    !requiresProof || owner !== actor,
    403,
    'independent_review',
    'Another administrator must reconcile this account.',
  );
  ensure(
    env === 'live' || decision !== 'attach',
    422,
    'invalid_resolution',
    'Test orders have no supplier reference.',
  );

  const evidence = requiresProof && typeof b.evidence === 'string' ? b.evidence.trim() : null;
  const source = requiresProof ? b.source : null;
  const reference =
    env === 'test'
      ? null
      : o.supplier_ref ||
        ((decision === 'attach' || decision === 'delivered') && typeof b.reference === 'string'
          ? b.reference.trim()
          : null);
  const note = typeof b.note === 'string' ? b.note.trim() : null;
  ensure(
    !note || (note.length <= 160 && !/mh_(test|live)_|\d{9}/i.test(note)),
    422,
    'note',
    'Omit contact information and keys.',
  );
  if (requiresProof) {
    ensure(
      b.matched === true &&
        evidence &&
        ref.test(evidence) &&
        !/^mh_(?:test|live)_/i.test(evidence) &&
        ['provider_statement', 'provider_support'].includes(source) &&
        (!reference || (ref.test(reference) && !/^mh_(?:test|live)_/i.test(reference))) &&
        (env === 'test' || decision === 'failed' || reference),
      422,
      'evidence_required',
      'Match independent provider evidence and supply its record ID.',
    );
    const prior = (
      await c.query('SELECT * FROM mysteryhub_developers.supplier_cases WHERE lower(evidence)=lower($1)', [
        env + '-' + evidence,
      ])
    ).rows[0];
    if (prior) {
      ensure(
        prior.purchase === id &&
          prior.decision === decision &&
          prior.reference === reference &&
          prior.source === source,
        409,
        'evidence_conflict',
        'Evidence is already assigned.',
      );
      return { status: o.status, replayed: true };
    }
  }
  ensure(
    o.financial === 'reserved' && !o.busy,
    409,
    'closed_or_busy',
    'This order is closed or being checked. Refresh the queue.',
  );
  if (decision === 'cancel_unsent') {
    ensure(
      !o.attempted_at && !o.supplier_ref && env === 'live' && b.confirmed === true,
      409,
      'already_attempted',
      'Only confirmed unattempted reservations may be cancelled.',
    );
  } else if (decision !== 'escalate') {
    ensure(
      o.attempted_at || (env === 'test' && o.status === 'under_review'),
      409,
      'not_submitted',
      'Review the submission state.',
    );
  }
  if (decision === 'attach')
    ensure(!o.supplier_ref, 409, 'already_linked', 'A supplier reference is already attached.');
  if (decision === 'resume')
    ensure(
      o.supplier_ref &&
        env === 'live' &&
        (!o.supplier_checked_at || +new Date(o.supplier_checked_at) < Date.now() - 60000),
      409,
      'poll_unavailable',
      'An attached reference and a one-minute interval are required.',
    );
  // A late receipt may arrive while a reviewer has an obsolete case open.
  ensure(
    !requiresProof || !o.supplier_ref || b.reference === o.supplier_ref,
    409,
    'reference_changed',
    'Review the current supplier reference before proceeding.',
  );
  if (reference && !o.supplier_ref) {
    const duplicate = await c.query(
      `SELECT FROM mysteryhub_developers.purchases WHERE supplier_ref=$1
   UNION ALL SELECT FROM public.orders WHERE supplier_provider='telcogh' AND supplier_order_id=$1 LIMIT 1`,
      [reference],
    );
    ensure(!duplicate.rowCount, 409, 'reference_conflict', 'Supplier reference belongs to another purchase.');
  }
  if (decision === 'escalate' && o.escalated_at) return { status: o.status, replayed: true };
  const recorded = await c.query(
    `INSERT INTO mysteryhub_developers.supplier_cases(id,purchase,actor,decision,evidence,source,reference,note)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT DO NOTHING RETURNING id`,
    [randomUUID(), id, actor, decision, evidence ? env + '-' + evidence : null, source, reference, note],
  );
  ensure(recorded.rowCount, 409, 'evidence_conflict', 'Evidence already recorded. Refresh the case.');
  const before = o.status;
  await c.query(
    `UPDATE mysteryhub_developers.purchases SET supplier_ref=coalesce(supplier_ref,$2),
  supplier_lease=NULL,escalated_at=CASE WHEN $3 THEN coalesce(escalated_at,now()) ELSE escalated_at END,
  next_check=CASE WHEN $4 THEN NULL WHEN $5 THEN now() ELSE next_check END,
  supplier_last_result=$6 WHERE id=$1`,
    [
      id,
      reference,
      decision === 'escalate',
      terminal || decision === 'cancel_unsent',
      env === 'live' && ['attach', 'resume'].includes(decision),
      'operator_' + decision,
    ],
  );
  if (terminal || decision === 'cancel_unsent')
    await settle(ctx, o, decision === 'cancel_unsent' ? 'cancelled' : decision);
  else if (o.status !== 'under_review' && decision === 'escalate')
    await transition(ctx, o, 'under_review', 'reserved');
  await AdminAuditStore.record(
    {
      adminUserId: actor,
      action: 'developer.supplier.' + decision,
      entityType: 'developer_order',
      entityId: id,
      metadata: {
        environment: env,
        caseId: recorded.rows[0].id,
        source,
        prior: before,
        outcome: o.status,
        financial: o.financial,
        amount: o.amount,
      },
    },
    c,
  );
  return { status: o.status };
}
