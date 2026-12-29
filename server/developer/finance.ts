import { randomUUID } from 'node:crypto';
import { account, ensure, post, transaction, transition, type Context } from './core.js';
import { getPool } from '../db/connection.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';

const params = (ctx: Context) => [ctx.owner, ctx.env, ctx.row.epoch];

// Work on a locked account and its current epoch only. Verify both the aggregate
// journal and the per-transaction obligations. Never "repair" a mismatch here.
export async function inspectFinance(ctx: Context) {
  const args = params(ctx);
  const audit = (
    await ctx.c.query(
      `
 WITH journal AS MATERIALIZED (
 SELECT * FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND epoch=$3
 ), purchases AS (
 SELECT id::text AS ref,amount,financial FROM mysteryhub_developers.purchases
 WHERE owner=$1 AND environment=$2 AND epoch=$3
 ), posted AS (
 SELECT reference,sum(reserved_delta) AS held,
 sum(amount) FILTER (WHERE kind='reserve') AS reserved,
 sum(amount) FILTER (WHERE kind='release') AS released,
 sum(amount) FILTER (WHERE kind='capture') AS captured,
 sum(amount) FILTER (WHERE kind='refund') AS refunded,
 sum(amount) FILTER (WHERE kind='credit') AS credited
 FROM journal GROUP BY reference
 ), adjustments AS (
 SELECT f.reference,sum(j.available_delta) AS net FROM mysteryhub_developers.financial_cases f
 JOIN journal j ON j.id=f.adjustment
 WHERE f.owner=$1 AND f.environment=$2 AND f.epoch=$3 AND f.event IN ('reverse','recover') GROUP BY f.reference
 ), issues AS (
 SELECT ref FROM purchases p LEFT JOIN posted j ON p.ref=j.reference
 WHERE coalesce(j.held,0)<>CASE WHEN p.financial='reserved' THEN p.amount ELSE 0 END
 OR coalesce(j.reserved,0)<>CASE WHEN p.financial='not_charged' THEN 0 ELSE p.amount END
 OR coalesce(j.released,0)<>CASE WHEN p.financial='released' THEN p.amount ELSE 0 END
 OR coalesce(j.captured,0)<>CASE WHEN p.financial IN ('debited','refunded') THEN p.amount ELSE 0 END
 OR coalesce(j.refunded,0)<>CASE WHEN p.financial='refunded' THEN p.amount ELSE 0 END
 UNION ALL SELECT d.id FROM mysteryhub_developers.deposits d LEFT JOIN posted j ON d.id=j.reference
 LEFT JOIN adjustments x ON x.reference=d.id
 WHERE d.owner=$1 AND d.environment=$2 AND d.epoch=$3 AND (
 coalesce(j.credited,0)<>CASE WHEN d.status IN ('approved','disputed','reversed') THEN d.amount ELSE 0 END
 OR coalesce(x.net,0)<>CASE WHEN d.status='reversed' THEN -d.amount ELSE 0 END)
 UNION ALL SELECT j.reference FROM journal j WHERE j.kind IN ('reversal','recovery')
 AND NOT EXISTS(SELECT FROM mysteryhub_developers.financial_cases f WHERE f.adjustment=j.id
 AND f.owner=j.owner AND f.environment=j.environment AND f.epoch=j.epoch AND f.amount=j.amount)
 )
 SELECT coalesce(sum(available_delta),0) AS available,coalesce(sum(reserved_delta),0) AS reserved,
 coalesce(sum(amount) FILTER(WHERE kind='reversal'),0) AS reversed,
 coalesce(sum(amount) FILTER(WHERE kind='recovery'),0) AS recovered,
 (SELECT coalesce(sum(amount),0) FROM purchases WHERE financial='reserved') AS held,
 (SELECT count(*) FROM issues) AS issues,count(*) AS entries FROM journal`,
      args,
    )
  ).rows[0];
  const consistent =
    audit.available === String(ctx.row.available) &&
    audit.reserved === String(ctx.row.reserved) &&
    audit.held === audit.reserved &&
    Number(audit.issues) === 0;
  const disputed = (
    await ctx.c.query(
      `SELECT id,amount,fee,method,status,updated_at FROM mysteryhub_developers.deposits
 WHERE owner=$1 AND environment=$2 AND epoch=$3 AND status IN ('disputed','reversed') ORDER BY (status='disputed') DESC,updated_at DESC LIMIT 30`,
      args,
    )
  ).rows;
  const history = (
    await ctx.c.query(
      `SELECT f.id,f.event,f.reference,f.amount,f.currency,f.evidence,f.actor,f.created_at,f.original_entry,
 f.adjustment,e.available_delta,e.available FROM mysteryhub_developers.financial_cases f LEFT JOIN mysteryhub_developers.entries e ON e.id=f.adjustment
 WHERE f.owner=$1 AND f.environment=$2 AND f.epoch=$3 ORDER BY f.created_at DESC LIMIT 30`,
      args,
    )
  ).rows;
  const quarantine = (
    await ctx.c.query(
      `SELECT source,reference,conflicts,created_at FROM mysteryhub_developers.incoming_claims
 WHERE environment=$1 AND outcome='quarantined' ORDER BY created_at DESC LIMIT 50`,
      [ctx.env],
    )
  ).rows;
  return { audit: { ...audit, consistent }, quarantine, disputed, history, hold: !!ctx.row.financial_hold };
}
async function caseRecord(
  ctx: Context,
  actor: string,
  b: any,
  kind: string | null,
  entry: string | null,
  amount: number,
  postingRef: string,
) {
  const args = [...params(ctx), b.id];
  const adjustment = kind
    ? (
        await ctx.c.query(
          'SELECT id FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND epoch=$3 AND reference=$4 AND kind=$5',
          [...params(ctx), postingRef, kind],
        )
      ).rows[0]?.id
    : null;
  ensure(!kind || adjustment, 409, 'adjustment', 'Verify the original journal.');
  await ctx.c.query(
    `INSERT INTO mysteryhub_developers.financial_cases(owner,environment,epoch,reference,event,actor,evidence,amount,original_entry,adjustment,id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
    [...args, b.mode, actor, b.evidence, amount, entry, adjustment, randomUUID()],
  );
  if (actor !== 'paystack')
    await AdminAuditStore.record(
      {
        adminUserId: actor,
        action: 'developer.finance.' + b.mode,
        entityType: 'developer',
        entityId: ctx.owner,
        metadata: { environment: ctx.env, reference: b.id, adjustment, amount },
      },
      ctx.c,
    );
}
async function refreshHold(ctx: Context) {
  const result = await ctx.c.query(
    `UPDATE mysteryhub_developers.accounts SET financial_hold=EXISTS(
 SELECT FROM mysteryhub_developers.deposits WHERE owner=$1 AND environment=$2 AND epoch=$3 AND status='disputed')
 WHERE owner=$1 AND environment=$2 AND epoch=$3 RETURNING financial_hold`,
    params(ctx),
  );
  ctx.row.financial_hold = result.rows[0].financial_hold;
}
export async function financeAction(ctx: Context, b: any, actor: string) {
  if (b.mode === 'inspect') {
    const facts = await inspectFinance(ctx);
    if (!b.id) return facts;
    ensure(typeof b.id === 'string' && b.id.length <= 96, 422, 'reference', 'Use an order or deposit ID.');
    const args = [...params(ctx), b.id];
    const d = (
      await ctx.c.query(
        'SELECT id,amount,method,fee,status FROM mysteryhub_developers.deposits WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4',
        args,
      )
    ).rows[0];
    if (d)
      return {
        ...facts,
        item: {
          ...d,
          actions:
            d.status === 'approved'
              ? ['dispute']
              : d.status === 'disputed'
                ? ['reverse', 'clear']
                : d.status === 'reversed'
                  ? ['recover']
                  : [],
        },
      };
    if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(b.id)) return facts;
    const o = (
      await ctx.c.query(
        'SELECT id,amount,status,financial FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4',
        args,
      )
    ).rows[0];
    return {
      ...facts,
      item: o
        ? {
            ...o,
            actions:
              o.financial === 'debited'
                ? ['refund']
                : ['refunded', 'released'].includes(o.financial)
                  ? ['late_delivery']
                  : [],
          }
        : null,
    };
  }
  ensure(
    actor !== ctx.owner,
    403,
    'self_review',
    'A different authorized administrator must reconcile this account.',
  );
  ensure(
    ['dispute', 'reverse', 'clear', 'recover', 'refund', 'late_delivery'].includes(b.mode) &&
      b.confirmed === true &&
      typeof b.id === 'string' &&
      /^[a-zA-Z0-9-]{1,96}$/.test(b.id) &&
      typeof b.evidence === 'string' &&
      /^[a-zA-Z0-9][a-zA-Z0-9_.:/-]{0,95}$/.test(b.evidence) &&
      !/mh_(?:test|live)_|sk_(?:test|live)_|bearer/i.test(b.evidence),
    422,
    'evidence',
    'Confirm the independently checked record and provide its evidence reference.',
  );
  const args = [...params(ctx), b.id];
  const prior = await ctx.c.query(
    `SELECT id FROM mysteryhub_developers.financial_cases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND reference=$4 AND event=$5 AND evidence=$6`,
    [...args, b.mode, b.evidence],
  );
  if (prior.rowCount) return inspectFinance(ctx);
  const order = ['late_delivery', 'refund'].includes(b.mode);
  const original = (
    await ctx.c.query(
      `SELECT id,amount FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND epoch=$3 AND reference=$4 AND kind=$5`,
      [...args, order ? 'capture' : 'credit'],
    )
  ).rows[0];
  if (order) {
    const o = (
      await ctx.c.query(
        `SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id::text=$4 FOR UPDATE`,
        args,
      )
    ).rows[0];
    ensure(o && o.amount === b.amount, 409, 'mismatch', 'Match the order and its exact amount.');
    if (b.mode === 'refund') {
      ensure(
        o.financial === 'debited' && original && Number(original.amount) === o.amount,
        409,
        'not_captured',
        'Only an unreimbursed capture may be refunded.',
      );
      await transition(ctx, o, 'refunded', 'refunded', 'refund', actor);
      await caseRecord(ctx, actor, b, 'refund', original.id, o.amount, o.id);
    } else {
      ensure(
        ['released', 'refunded'].includes(o.financial),
        409,
        'not_released',
        'Review outstanding orders in the investigation queue.',
      );
      const released = (
        await ctx.c.query(
          "SELECT id FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND epoch=$3 AND reference=$4 AND kind IN ('release','refund')",
          args,
        )
      ).rows[0];
      ensure(released, 409, 'mismatch', 'Missing release evidence.');
      // Never recharge the customer or undo a refund on a late supplier signal.
      await caseRecord(ctx, actor, b, null, released.id, o.amount, o.id);
    }
  } else {
    const d = (
      await ctx.c.query(
        'SELECT * FROM mysteryhub_developers.deposits WHERE owner=$1 AND environment=$2 AND epoch=$3 AND id=$4 FOR UPDATE',
        args,
      )
    ).rows[0];
    ensure(
      d && original && Number(original.amount) === d.amount && d.amount === b.amount,
      409,
      'mismatch',
      'Match the original credit, account and principal.',
    );
    const next: Record<string, [string, string, string | null]> = {
      dispute: ['approved', 'disputed', 'Payment disputed. Contact support with the reference.'],
      reverse: ['disputed', 'reversed', 'The original funding was reversed after review.'],
      clear: ['disputed', 'approved', null],
      recover: ['reversed', 'approved', 'The original funding was reinstated.'],
    };
    const [required, status, reason] = next[b.mode];
    ensure(d.status === required, 409, 'stale', 'Refresh the original record before adjusting it.');
    const kind = b.mode === 'reverse' ? 'reversal' : b.mode === 'recover' ? 'recovery' : null;
    if (kind === 'reversal')
      ensure(
        Number(ctx.row.available) >= d.amount,
        409,
        'dispute_shortfall',
        'Insufficient unreserved funds. Keep the restriction in place until the shortfall is independently reconciled.',
      );
    const reference = randomUUID();
    if (kind) await post(ctx, kind, d.amount, reference, actor);
    await ctx.c.query(
      'UPDATE mysteryhub_developers.deposits SET status=$2,reason=$3,updated_at=clock_timestamp() WHERE id=$1',
      [d.id, status, reason],
    );
    await caseRecord(ctx, actor, b, kind, original.id, d.amount, reference);
    await refreshHold(ctx);
  }
  return inspectFinance(ctx);
}

// A signed opened dispute is a risk signal only. Never debit based on it.
export async function flagGatewayDispute(data: any) {
  const payment = data?.transaction;
  ensure(
    typeof payment?.reference === 'string' &&
      Number.isSafeInteger(data.id) &&
      data.id > 0 &&
      Number.isSafeInteger(payment.id) &&
      payment.id > 0,
    422,
    'dispute',
    'Check the provider event.',
  );
  const d = (
    await getPool()!.query(
      "SELECT owner,id,amount FROM mysteryhub_developers.deposits WHERE environment='live' AND id=$1 AND method IN ('card','mobile_money')",
      [payment.reference],
    )
  ).rows[0];
  ensure(d, 404, 'missing', 'Deposit not found.');
  await transaction(async (c) => {
    const ctx = await account(c, d.owner, 'live');
    const deposit = (
      await c.query(
        'SELECT receipt,status,pending_dispute FROM mysteryhub_developers.deposits WHERE id=$1 FOR UPDATE',
        [d.id],
      )
    ).rows[0];
    if (!deposit?.receipt && ['pending', 'failed', 'abandoned'].includes(deposit?.status)) {
      // An authenticated dispute can arrive before verification. Persist it under
      // the same account/deposit locks as settlement. Never grant funds here.
      ensure(
        !deposit.pending_dispute || deposit.pending_dispute.payment === payment.id,
        409,
        'mismatch',
        'Reconcile the original payment ID.',
      );
      await c.query(
        'UPDATE mysteryhub_developers.deposits SET pending_dispute=coalesce(pending_dispute,$2::jsonb) WHERE id=$1',
        [d.id, { payment: payment.id, dispute: data.id }],
      );
      return;
    }
    ensure(
      deposit?.receipt === 'paystack:' + payment.id,
      409,
      'pending',
      'Reconcile the original charge before processing a dispute.',
    );
    if (deposit.status === 'approved')
      await financeAction(
        ctx,
        { mode: 'dispute', id: d.id, evidence: 'paystack:' + data.id, confirmed: true, amount: d.amount },
        'paystack',
      );
  });
}
