import { financeAction } from './finance.js';
import { checkFunding, access } from './access.js';
import { depositFee } from '../../shared/developerMoney.js';
import { newPaystackPaymentsAllowed } from '../services/operatingMode.js';
import { randomUUID } from 'node:crypto';
import { getPool } from '../db/connection.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { account, type Context, ensure, gates, integer, post, transaction } from './core.js';

export function funding(ctx: Context) {
  const { env, config } = ctx;
  const flags = gates();
  const test = env === 'test';
  const allowed = access(ctx).funding;
  return {
    manual: allowed && config.manual && (test || (flags.manual && !!config.receiver)),
    paystack:
      allowed &&
      config.paystack &&
      (test || (flags.paystack && newPaystackPaymentsAllowed() && process.env.NODE_ENV === 'production')),
    fee: config.fee && (test || flags.fee),
    receiver: test
      ? { number: 'DEMO ONLY', name: 'Simulated transfer' }
      : allowed && config.manual && flags.manual
        ? config.receiver
        : null,
  };
}
export async function deposit(ctx: Context, b: any) {
  const { c, env, owner, row } = ctx;
  const options = funding(ctx);
  const { method, amount } = b;
  ensure(integer(amount), 422, 'amount', 'Enter a positive integer in pesewas.');
  ensure(
    method === 'manual' ? options.manual : ['card', 'mobile_money'].includes(method) && options.paystack,
    403,
    'funding_disabled',
    'Funding method unavailable.',
  );
  const fee = depositFee(amount, method, options.fee);
  ensure(b.fee === fee, 409, 'fee_changed', 'Review the funding quote.');
  await checkFunding(ctx, amount);
  const id = 'MH-DEP-' + randomUUID();
  const result = (
    await c.query(
      `INSERT INTO mysteryhub_developers.deposits(id,owner,environment,epoch,method,amount,fee,instructions,status)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,
      [
        id,
        owner,
        env,
        row.epoch,
        method,
        amount,
        fee,
        method === 'manual' ? options.receiver : null,
        method === 'manual' ? 'awaiting_transfer' : 'pending',
      ],
    )
  ).rows[0];
  if (env === 'test' && method !== 'manual') await credit(ctx, result, 'simulation', id);
  return result;
}
async function credit(ctx: Context, d: any, actor: string, receipt: string) {
  if (['approved', 'disputed', 'reversed'].includes(d.status)) return;
  const r = await ctx.c.query(
    "UPDATE mysteryhub_developers.deposits SET status='approved',reason=NULL,receipt=$2,reviewer=$3,updated_at=clock_timestamp() WHERE id=$1 AND status IN ('submitted','under_review','pending','failed','abandoned') RETURNING *",
    [d.id, receipt, actor],
  );
  ensure(r.rowCount, 409, 'deposit_closed', 'Review the deposit status.');
  Object.assign(d, r.rows[0]);
  await post(ctx, 'credit', d.amount, d.id, actor);
}
const transferId = (value: unknown) =>
  typeof value === 'string' ? value.toUpperCase().replace(/[ -]/g, '') : '';

export async function evidence(ctx: Context, b: any) {
  const id = transferId(b.transaction);
  const payer = typeof b.payer === 'string' ? canonicalGhanaPhone(b.payer) : null;
  ensure(
    /^[A-Z0-9]{6,40}$/.test(id) && payer,
    422,
    'evidence',
    'Enter a transaction ID and the sending phone.',
  );
  const result = await ctx.c.query(
    `UPDATE mysteryhub_developers.deposits SET status='submitted',payer=$1,evidence=$2,updated_at=now()
 WHERE id=$3 AND owner=$4 AND environment=$5 AND epoch=$6 AND status='awaiting_transfer' RETURNING id`,
    [payer, id, b.id, ctx.owner, ctx.env, ctx.row.epoch],
  );
  ensure(result.rowCount, 409, 'deposit_closed', 'Transfer instructions unavailable.');
}
export async function review(ctx: Context, b: any, actor: string) {
  const d = (
    await ctx.c.query(
      "SELECT * FROM mysteryhub_developers.deposits WHERE id=$1 AND owner=$2 AND environment=$3 AND epoch=$4 AND method='manual' FOR UPDATE",
      [b.id, ctx.owner, ctx.env, ctx.row.epoch],
    )
  ).rows[0];
  ensure(
    d && ['submitted', 'under_review'].includes(d.status) && actor !== ctx.owner,
    409,
    'deposit_closed',
    'Select an open deposit from another account.',
  );
  if (b.decision === 'approve') {
    ensure(
      funding(ctx).manual &&
        b.matched === true &&
        b.amount === d.amount &&
        d.evidence &&
        transferId(b.transaction) === d.evidence &&
        d.payer &&
        typeof b.payer === 'string' &&
        canonicalGhanaPhone(b.payer) === d.payer,
      409,
      'mismatch',
      'Independently match sender, time, receiver, amount and transfer ID.',
    );
    await checkFunding(ctx, d.amount, true);
    const receipt = ctx.env + ':momo:' + d.evidence;
    try {
      // Both source workflows insert the provider claim via DB triggers in this transaction.
      await credit(ctx, d, actor, receipt);
    } catch (error) {
      const dbError = error as { code?: string; constraint?: string };
      ensure(
        !(
          dbError.code === '23505' &&
          ['incoming_claims_pkey', 'deposits_receipt_key'].includes(dbError.constraint || '')
        ),
        409,
        'duplicate_transfer',
        'Already claimed. Hold this request for review.',
      );
      throw error;
    }
  } else {
    ensure(
      ['rejected', 'under_review'].includes(b.decision) &&
        (b.reason == null ||
          (typeof b.reason === 'string' &&
            b.reason.length <= 160 &&
            !/[\x00-\x08\x0b\x0c\x0e-\x1f]|sk_(?:live|test)_|Bearer\s/i.test(b.reason))),
      422,
      'reason',
      'Choose a review outcome. Optional notes can contain up to 160 characters and must exclude secrets.',
    );
    const reason =
      b.reason?.trim() ||
      (b.decision === 'rejected'
        ? 'Deposit declined. Contact support with the deposit reference before sending another transfer.'
        : 'Deposit under review. Keep your receipt and wait for an update before sending another transfer.');
    await ctx.c.query(
      'UPDATE mysteryhub_developers.deposits SET status=$1,reason=$2,reviewer=$3,updated_at=now() WHERE id=$4',
      [b.decision, reason, actor, d.id],
    );
  }
}
async function gateway(path: string, body?: object) {
  const response = await fetch('https://api.paystack.co/transaction/' + path, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(9000),
    headers: {
      Authorization: 'Bearer ' + process.env.PAYSTACK_SECRET_KEY,
      'Content-Type': 'application/json',
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const json = await response.json();
  ensure(
    response.ok && json?.status === true && json.data && typeof json.data === 'object',
    503,
    'payment_unavailable',
    'Check your deposit before retrying.',
  );
  return json.data;
}
export async function initialize(d: any, email: string | null) {
  ensure(
    process.env.NODE_ENV === 'production' &&
      newPaystackPaymentsAllowed() &&
      gates().paystack &&
      d.environment === 'live' &&
      email,
    403,
    'payment_disabled',
    'Live funding needs an email and commercial authorization.',
  );
  const data = await gateway('initialize', {
    email,
    amount: d.amount + d.fee,
    currency: 'GHS',
    reference: d.id,
    channels: [d.method],
    metadata: { purpose: 'developer_funding', owner: d.owner },
    callback_url: 'https://mysterybundlehub.com/developers/console#balance',
  });
  ensure(
    data.reference === d.id &&
      typeof data.authorization_url === 'string' &&
      new URL(data.authorization_url).origin === 'https://checkout.paystack.com' &&
      !new URL(data.authorization_url).username &&
      !new URL(data.authorization_url).password,
    503,
    'payment_unavailable',
    'Review the pending payment.',
  );
  return { url: data.authorization_url };
}
export function paymentMatches(d: any, p: any) {
  return (
    p.status === 'success' &&
    p.domain === 'live' &&
    p.currency === 'GHS' &&
    p.reference === d.id &&
    p.amount === d.amount + d.fee &&
    p.channel === d.method &&
    p.metadata?.purpose === 'developer_funding' &&
    p.metadata?.owner === d.owner &&
    integerId(p.id)
  );
}
const integerId = (id: unknown) => Number.isSafeInteger(id) && Number(id) > 0;
export async function verifyDeposit(id: string, owner?: string) {
  const d = (
    await getPool()!.query(
      "SELECT * FROM mysteryhub_developers.deposits WHERE id=$1 AND environment='live' AND method IN ('card','mobile_money')",
      [id],
    )
  ).rows[0];
  ensure(d && (!owner || d.owner === owner), 404, 'missing', 'Deposit not found.');
  if (['approved', 'disputed', 'reversed'].includes(d.status))
    return { approved: d.status === 'approved', status: d.status };
  // Verification of a previously issued deposit must survive a pause on *new* collection.
  ensure(
    process.env.PAYSTACK_SECRET_KEY?.startsWith('sk_live_') &&
      ['pending', 'failed', 'abandoned'].includes(d.status),
    503,
    'payment_unavailable',
    'Verification is temporarily unavailable. Keep the reference and try again.',
  );
  const p = await gateway('verify/' + encodeURIComponent(id));
  const unsuccessful =
    ['failed', 'abandoned'].includes(p.status) &&
    p.domain === 'live' &&
    p.reference === d.id &&
    p.currency === 'GHS' &&
    p.amount === d.amount + d.fee &&
    p.metadata?.owner === d.owner &&
    p.metadata?.purpose === 'developer_funding';
  ensure(
    unsuccessful || paymentMatches(d, p),
    409,
    'payment_pending',
    'Payment pending or details require review.',
  );
  return transaction(async (c) => {
    const ctx = await account(c, d.owner, 'live');
    const latest = (
      await c.query(
        "SELECT * FROM mysteryhub_developers.deposits WHERE id=$1 AND owner=$2 AND environment='live' AND epoch=$3 FOR UPDATE",
        [id, d.owner, ctx.row.epoch],
      )
    ).rows[0];
    ensure(latest, 409, 'deposit_closed', 'Deposit no longer available.');
    if (['pending', 'failed', 'abandoned'].includes(latest.status)) {
      if (unsuccessful) {
        await c.query('UPDATE mysteryhub_developers.deposits SET status=$2,updated_at=now() WHERE id=$1', [
          id,
          p.status,
        ]);
        return { approved: false, status: p.status };
      }
      ensure(paymentMatches(latest, p), 409, 'mismatch', 'Review payment details.');
      const alert = latest.pending_dispute;
      ensure(
        !alert || alert.payment === p.id,
        409,
        'mismatch',
        'Resolve the disputed provider reference before credit.',
      );
      await credit(ctx, latest, 'paystack', 'paystack:' + p.id);
      if (alert) {
        // Verify and restrict atomically, including on a late successful charge.
        await financeAction(
          ctx,
          {
            mode: 'dispute',
            id,
            evidence: 'paystack:' + alert.dispute,
            confirmed: true,
            amount: latest.amount,
          },
          'paystack',
        );
        await c.query('UPDATE mysteryhub_developers.deposits SET pending_dispute=NULL WHERE id=$1', [id]);
        return { approved: false, status: 'disputed' };
      }
    }
    return { approved: latest.status === 'approved', status: latest.status };
  });
}
