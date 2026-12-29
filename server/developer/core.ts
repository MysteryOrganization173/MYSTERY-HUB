import { access, eligibleRow, purchaseAllowed, liveProducts, exposure } from './access.js';
import { SupplierFundingStore } from '../db/supplierFundingStore.js';
import { createHash, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '../db/connection.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { testFixtures } from '../../shared/developerPreview.js';

export class ApiProblem extends Error {
  constructor(
    public status: number,
    public code: string,
    message: string,
  ) {
    super(message);
  }
}
export function ensure(ok: unknown, status: number, code: string, message: string): asserts ok {
  if (!ok) throw new ApiProblem(status, code, message);
}
export const sha = (s: string) => createHash('sha256').update(s).digest('hex');
export const policies = ['verified_only', 'confirm_unverified', 'accept_delayed'];
export const scenarios = [
  'success',
  'unverified',
  'delayed',
  'failed',
  'timeout',
  'suspended',
  'unavailable',
  'ineligible',
  'maintenance',
  'insufficient',
  'rate_limit',
  'webhook_retry',
];
export const eventTypes = [
  'order.accepted',
  'order.verification_pending',
  'order.processing',
  'order.delivered',
  'order.failed',
  'order.refunded',
  'order.cancelled',
  'order.under_review',
  'balance.credited',
  'balance.low',
  'endpoint.test',
];
export const integer = (v: unknown): v is number =>
  Number.isSafeInteger(v) && Number(v) > 0 && Number(v) <= 100000000;
export type Env = 'test' | 'live';
export const environment = (value: unknown): Env => {
  ensure(value === 'test' || value === 'live', 422, 'environment', 'Choose test or live.');
  return value;
};
export async function transaction<T>(fn: (c: PoolClient) => Promise<T>) {
  const c = await getPool()!.connect();
  try {
    await c.query('BEGIN');
    const result = await fn(c);
    await c.query('COMMIT');
    return result;
  } catch (e) {
    await c.query('ROLLBACK');
    throw e;
  } finally {
    c.release();
  }
}
export function gates() {
  const on = (name: string) => process.env['DEVELOPER_' + name] === 'true';
  const terms = process.env.DEVELOPER_TERMS_VERSION;
  const termsUrl = process.env.DEVELOPER_TERMS_URL;
  const raw = process.env.DEVELOPER_COMMERCIAL_MODE;
  const mode = raw === 'pilot' || raw === 'general' ? raw : 'disabled';
  const live = !!(mode !== 'disabled' && on('LIVE') && terms && termsUrl?.startsWith('https://'));
  return {
    live,
    mode,
    dispatch: !on('DISPATCH_PAUSED'),
    terms,
    termsUrl,
    keys: live && on('LIVE_KEYS'),
    orders: live && on('LIVE_ORDERS'),
    manual: live && on('MANUAL_AUTHORIZED'),
    paystack: live && on('PAYSTACK_AUTHORIZED') && !!process.env.PAYSTACK_SECRET_KEY?.startsWith('sk_live_'),
    fee: on('MOMO_FEE_APPROVED'),
    hooks: on('WEBHOOKS') && (process.env.DEVELOPER_HOOK_MASTER?.length || 0) >= 32,
    registration: process.env.DEVELOPER_REGISTRATION !== 'false',
    testApi: process.env.DEVELOPER_TEST_API !== 'false',
  };
}
export async function settings(c: PoolClient, env: Env) {
  const { settings, revision, updated_at } = (
    await c.query('SELECT * FROM mysteryhub_developers.controls WHERE environment=$1 FOR SHARE', [env])
  ).rows[0];
  return {
    purchases: env === 'test',
    verified: true,
    delayed: env === 'test',
    automatic: env === 'test',
    confirmation: true,
    verification: env === 'test',
    price: 409,
    margin: 1,
    cost: null,
    opening: 100000,
    limit: 10,
    manual: env === 'test',
    paystack: env === 'test',
    fee: false,
    ...settings,
    revision,
    updated_at,
  };
}
export async function account(c: PoolClient, owner: string, env: Env) {
  const config = await settings(c, env);
  const added = await c.query(
    'INSERT INTO mysteryhub_developers.accounts(owner,environment) VALUES($1,$2) ON CONFLICT DO NOTHING',
    [owner, env],
  );
  const row = (
    await c.query(
      'SELECT * FROM mysteryhub_developers.accounts WHERE owner=$1 AND environment=$2 FOR UPDATE',
      [owner, env],
    )
  ).rows[0];
  const ctx = { c, owner, env, config, row };
  if (added.rowCount && env === 'test') await post(ctx, 'opening', config.opening, randomUUID());
  return ctx;
}
export type Context = {
  c: PoolClient;
  owner: string;
  env: Env;
  config: Record<string, any>;
  row: Record<string, any>;
};
export function balance({ row, env }: Context) {
  return {
    available_minor: Number(row.available),
    reserved_minor: Number(row.reserved),
    currency: 'GHS',
    virtual: env === 'test',
  };
}
export function requireLive(ctx: Context) {
  const flags = gates();
  ensure(
    eligibleRow(ctx.row) && ctx.row.terms === flags.terms,
    403,
    'live_unavailable',
    'Live access requires approved commercial terms.',
  );
}
export async function emit(
  { c, owner, env, row }: Context,
  event: string,
  reference: string,
  data: object,
  simulate = false,
) {
  await c.query(
    'DELETE FROM mysteryhub_developers.deliveries WHERE id IN (SELECT id FROM mysteryhub_developers.deliveries WHERE owner=$1 AND environment=$2 AND next_try IS NULL ORDER BY created_at DESC OFFSET 499 LIMIT 25)',
    [owner, env],
  );
  const hook = row.hook?.events.includes(event) ? row.hook : null;
  const room =
    hook &&
    (
      await c.query(
        'SELECT 1 FROM mysteryhub_developers.deliveries WHERE owner=$1 AND environment=$2 AND subscription IS NOT NULL AND next_try IS NOT NULL LIMIT 50',
        [owner, env],
      )
    ).rowCount! < 50;
  const state = simulate ? 'retry' : room && gates().hooks ? 'queued' : 'local';
  await c.query(
    `INSERT INTO mysteryhub_developers.deliveries(id,owner,environment,epoch,event,reference,payload,subscription,state,next_try,attempts,last_result)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,CASE WHEN $9='queued' THEN now() WHEN $9='retry' THEN now()+interval '5 seconds' END,$10,$11)`,
    [
      randomUUID(),
      owner,
      env,
      row.epoch,
      event,
      reference,
      data,
      state === 'queued' ? hook?.id : null,
      state,
      state === 'retry' ? 1 : 0,
      state === 'retry' ? 'Simulated timeout' : null,
    ],
  );
}
const deltas = {
  opening: [1, 0],
  credit: [1, 0],
  reserve: [-1, 1],
  capture: [0, -1],
  release: [1, -1],
  refund: [1, 0],
  reset: [-1, 0],
  reversal: [-1, 0],
  recovery: [1, 0],
} as const;
export async function post(
  ctx: Context,
  kind: keyof typeof deltas,
  amount: number,
  reference: string,
  actor = 'system',
) {
  const { c, owner, env, row } = ctx;
  const [a, r] = deltas[kind].map((n) => n * amount);
  ensure(
    Number.isSafeInteger(amount) &&
      amount > 0 &&
      Number(row.available) + a >= 0 &&
      Number(row.reserved) + r >= 0,
    409,
    'insufficient_balance',
    'Insufficient purchasing funds.',
  );
  const updated = await c.query(
    'UPDATE mysteryhub_developers.accounts SET available=available+$3,reserved=reserved+$4 WHERE owner=$1 AND environment=$2 RETURNING available,reserved',
    [owner, env, a, r],
  );
  Object.assign(row, updated.rows[0]);
  await c.query(
    `INSERT INTO mysteryhub_developers.entries(id,owner,environment,epoch,reference,kind,amount,available_delta,reserved_delta,available,reserved,actor)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)`,
    [randomUUID(), owner, env, row.epoch, reference, kind, amount, a, r, row.available, row.reserved, actor],
  );
  if (kind === 'credit') await emit(ctx, 'balance.credited', reference, { amount_minor: amount });
  if (kind === 'reserve' && Number(row.available) < amount)
    await emit(ctx, 'balance.low', reference, balance(ctx));
}
export function catalogue(ctx: Context) {
  const { env, config, row } = ctx;
  const price = config.overrides?.[ctx.owner] ?? config.price;
  const viable = env === 'test' || (integer(config.cost) && price >= config.cost + config.margin);
  const enabled = viable && (env === 'test' || !!config.qualified);
  return (env === 'test' ? testFixtures.packages.packages : liveProducts).map((item, i) => ({
    ...item,
    amount_minor: i ? 850 : price,
    currency: 'GHS',
    version: config.revision,
    available: enabled && purchaseAllowed(ctx, item.id),
  }));
}
export function publicOrder(o: any) {
  const {
    id,
    package: package_id,
    amount: amount_minor,
    version,
    status,
    financial,
    delayed,
    policy,
    confirmed_at,
    created_at,
    updated_at,
  } = o;
  return {
    id,
    package_id,
    amount_minor,
    version,
    status,
    financial,
    delayed,
    policy,
    confirmed_at,
    created_at,
    updated_at,
    last_observed_at: o.supplier_checked_at ?? null,
    network: o.product_snapshot?.network ?? null,
    allowance: o.product_snapshot ? o.product_snapshot.allowance + ' ' + o.product_snapshot.unit : null,
    eligibility_status: o.eligibility_state || 'unknown',
    eligibility_at: o.eligibility_at,
    fulfillment_category: o.product_snapshot?.category ?? null,
    next_action:
      status === 'confirmation_required'
        ? Date.now() >= +new Date(created_at) + 300000
          ? 'request_new_quote'
          : 'confirm_delay'
        : status === 'under_review'
          ? 'await_reconciliation'
          : financial === 'reserved'
            ? 'check_status'
            : 'reconcile',
    recipient_suffix: o.recipient.slice(-4),
    ...(status === 'confirmation_required'
      ? {
          confirmation_expires_at: new Date(+new Date(created_at) + 300000),
          message: 'Delivery may take several days. Confirm this order ID before expiry.',
        }
      : {}),
  };
}
export async function transition(
  ctx: Context,
  o: any,
  status: string,
  financial: string,
  kind?: 'reserve' | 'capture' | 'release' | 'refund',
  actor = 'system',
) {
  if (kind) await post(ctx, kind, o.amount, o.id, actor);
  const result = (
    await ctx.c.query(
      'UPDATE mysteryhub_developers.purchases SET status=$2,financial=$3,updated_at=clock_timestamp() WHERE id=$1 RETURNING *',
      [o.id, status, financial],
    )
  ).rows[0];
  Object.assign(o, result);
  await emit(
    ctx,
    'order.' + status,
    o.id,
    publicOrder(o),
    o.scenario === 'webhook_retry' && status === 'delivered',
  );
}
export async function settle(ctx: Context, o: any, outcome: string) {
  if (o.financial !== 'reserved') return;
  ensure(
    [
      'delivered',
      'success',
      'cancelled',
      'failed',
      'timeout',
      'webhook_retry',
      'unverified',
      'delayed',
    ].includes(outcome),
    409,
    'unknown_outcome',
    'Unrecognized settlement outcome.',
  );
  if (outcome === 'timeout') {
    await transition(ctx, o, 'under_review', 'reserved');
    return;
  }
  if (outcome === 'cancelled') {
    await transition(ctx, o, 'cancelled', 'released', 'release');
    return;
  }
  await transition(ctx, o, 'processing', 'debited', 'capture');
  if (outcome === 'failed') {
    await transition(ctx, o, 'failed', 'debited');
    await transition(ctx, o, 'refunded', 'refunded', 'refund');
  } else await transition(ctx, o, 'delivered', 'debited');
}
export async function advance(ctx: Context) {
  if (ctx.env !== 'test') return;
  const args = [ctx.owner, ctx.row.epoch];
  const due = await ctx.c.query(
    `SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment='test' AND epoch=$2 AND status='verification_pending' AND next_check<=now() LIMIT 10 FOR UPDATE`,
    args,
  );
  for (const o of due.rows) await settle(ctx, o, 'success');
  await ctx.c.query(
    "UPDATE mysteryhub_developers.deliveries SET state='simulated',attempts=2,next_try=NULL,last_result='Simulated success',attempt_history=jsonb_build_array(jsonb_build_object('attempt',1,'at',created_at,'result','Simulated timeout'),jsonb_build_object('attempt',2,'at',now(),'result','Simulated success')) WHERE owner=$1 AND environment='test' AND epoch=$2 AND state='retry' AND next_try<=now()",
    args,
  );
}
// A provider observation is attached to a locked context by the server. It is
// never accepted as part of the developer request body.
export function liveObservation(ctx: Context, recipient: string, packageId: string) {
  const offer = ctx.row.offer;
  ensure(
    offer &&
      offer.candidate?.recipient === recipient &&
      offer.packageId === packageId &&
      offer.mappingVersion &&
      Number.isFinite(offer.observedAt) &&
      Math.abs(Date.now() - offer.observedAt) <= 60_000,
    503,
    'eligibility_unknown',
    'Obtain a fresh eligibility observation.',
  );
  const state = offer.state;
  ensure(state !== 'invalid', 422, 'invalid_recipient', 'Check the recipient number.');
  ensure(state !== 'ineligible', 422, 'ineligible', 'This destination is not eligible.');
  ensure(
    state !== 'suspended',
    503,
    'verification_suspended',
    'Verification is suspended. Retry after service resumes.',
  );
  ensure(state !== 'unavailable', 503, 'verification_unavailable', 'Verification temporarily unavailable.');
  ensure(
    state === 'verified' || state === 'unverified' || state === 'pending',
    503,
    'eligibility_unknown',
    'Unable to determine eligibility.',
  );
  ensure(
    state === 'verified' ? offer.delayed === false : offer.delayed === true,
    409,
    'recipient_restricted',
    'No qualified route for this recipient.',
  );
  ensure(
    integer(ctx.config.cost) && offer.product?.costMinor === ctx.config.cost,
    409,
    'quote_changed',
    'Supplier cost changed. Refresh the quote.',
  );
  return offer;
}
export async function purchase(ctx: Context, b: any, intent: string, checkOnly = false) {
  const { c, owner, env, row, config } = ctx;
  const scenario = b.scenario ?? 'success';
  ensure(
    env === 'test' ? scenarios.includes(scenario) : b.scenario === undefined,
    422,
    'invalid_scenario',
    'Use documented test scenarios only.',
  );
  const number = typeof b.recipient === 'string' && canonicalGhanaPhone(b.recipient);
  ensure(number, 422, 'invalid_recipient', 'Enter a valid Ghana mobile number.');
  ensure(
    Object.keys(b).every((k) => ['recipient', 'package_id', 'scenario', 'policy', 'version'].includes(k)),
    422,
    'invalid_field',
    'Check the request fields.',
  );
  const fingerprint = sha(JSON.stringify([number, b.package_id, scenario, b.policy, b.version]));
  if (!checkOnly) {
    ensure(
      /^[a-zA-Z0-9._-]{8,96}$/.test(intent),
      422,
      'idempotency_required',
      'Provide an Idempotency-Key of 8–96 characters.',
    );
    const prior = (
      await c.query(
        'SELECT * FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND intent=$3',
        [owner, env, sha(intent)],
      )
    ).rows[0];
    if (prior) {
      ensure(
        prior.fingerprint === fingerprint && prior.epoch === row.epoch,
        409,
        'idempotency_conflict',
        'The key belongs to a different request or reset.',
      );
      return publicOrder(prior);
    }
  }
  const product = catalogue(ctx).find((x) => x.id === b.package_id);
  ensure(product, 404, 'package_missing', 'Unknown package.');
  ensure(
    product.available && scenario !== 'maintenance',
    503,
    'maintenance',
    'Purchases paused for this package.',
  );
  ensure(scenario !== 'rate_limit', 429, 'rate_limited', 'Wait one minute.');
  ensure(
    scenario !== 'unavailable',
    503,
    'verification_unavailable',
    'Verification temporarily unavailable.',
  );
  ensure(scenario !== 'ineligible', 422, 'ineligible', 'Recipient is ineligible.');
  const observation = env === 'live' ? liveObservation(ctx, number, product.id) : null;
  const delayed = observation
    ? observation.delayed
    : ['unverified', 'delayed', 'suspended'].includes(scenario);
  const state =
    observation?.state ?? (delayed ? (scenario === 'delayed' ? 'pending' : 'unverified') : 'verified');

  const policy = b.policy ?? row.policy;
  ensure(
    policies.includes(policy) && policies.indexOf(policy) <= policies.indexOf(row.policy),
    422,
    'policy',
    'Only stricter recipient rules are allowed.',
  );
  ensure(
    delayed
      ? config.delayed &&
          config.verification &&
          scenario !== 'suspended' &&
          policy !== 'verified_only' &&
          (policy === 'accept_delayed' ? config.automatic : config.confirmation)
      : config.verified,
    409,
    'recipient_restricted',
    'This recipient is restricted by the current policy.',
  );
  const confirm = delayed && policy === 'confirm_unverified';
  if (checkOnly)
    return {
      eligibility_status: delayed ? 'verification_required' : 'eligible',
      confirmation_required: confirm,
      recipient_state: state,
      verification_available: true,
      delayed_allowed: delayed,
      financial: 'not_charged',
      reason_code: state,
      fulfillment_category: delayed ? 'delayed' : 'standard',
      next_action: confirm ? 'request_confirmation' : 'submit',

      charged: false,
      package: product,
    };
  ensure(
    product.version === b.version,
    409,
    'quote_changed',
    'Retrieve the current package and confirm its version.',
  );
  const id = randomUUID();
  const order = (
    await c.query(
      `INSERT INTO mysteryhub_developers.purchases(id,owner,environment,epoch,intent,fingerprint,recipient,package,amount,version,cost,scenario,delayed,policy,status,financial,product_snapshot,eligibility_state,eligibility_at,terms_version,access_revision)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,'confirmation_required','not_charged',$15,$16,$17,$18,$19) RETURNING *`,
      [
        id,
        owner,
        env,
        row.epoch,
        sha(intent),
        fingerprint,
        number,
        product.id,
        product.amount_minor,
        product.version,
        config.cost,
        scenario,
        delayed,
        policy,
        {
          id: product.id,
          network: product.network,
          allowance: Number(product.allowance.split(' ')[0]),
          unit: product.allowance.split(' ')[1],
          type: 'data',
          amount_minor: product.amount_minor,
          cost_minor: config.cost,
          revision: product.version,
          mapping_version: observation?.mappingVersion ?? 'test',
          category: delayed ? 'delayed' : 'standard',
          available: product.available,
        },
        state,
        new Date(observation?.observedAt ?? Date.now()),
        row.terms,
        row.access_revision,
      ],
    )
  ).rows[0];
  if (!confirm) await reserve(ctx, order);
  return publicOrder(order);
}
export async function reserve(ctx: Context, o: any) {
  const { row, owner, env, c, config } = ctx;
  const current = catalogue(ctx).find((p) => p.id === o.package);
  ensure(
    current?.available && current.version === o.version && current.amount_minor === o.amount,
    409,
    'quote_changed',
    'Review the current price and availability.',
  );
  ensure(
    !row.financial_hold,
    409,
    'financial_hold',
    'Resolve the outstanding payment dispute before placing orders.',
  );
  ensure(
    o.financial === 'not_charged' && o.owner === owner && o.environment === env && o.epoch === row.epoch,
    409,
    'confirmation_closed',
    'Review this purchase before proceeding.',
  );
  if (env === 'live') {
    requireLive(ctx);
    const offer = liveObservation(ctx, o.recipient, o.package);
    ensure(
      o.access_revision === row.access_revision &&
        o.terms_version === row.terms &&
        o.product_snapshot?.mapping_version === offer.mappingVersion &&
        o.eligibility_state === offer.state &&
        o.delayed === offer.delayed &&
        o.cost === config.cost,
      409,
      'quote_changed',
      'Access, eligibility or supplier terms changed. Request a fresh quote.',
    );
    await SupplierFundingStore.checkDeveloperCapacity(c, config.cost);
    const ongoing = await c.query(
      "SELECT 1 FROM mysteryhub_developers.purchases WHERE environment='live' AND recipient=$1 AND financial='reserved' LIMIT 1",
      [o.recipient],
    );
    ensure(!ongoing.rowCount, 409, 'active_order', 'An order is already pending.');
  }
  const active = (
    await c.query(
      `SELECT count(*) pending,count(*) FILTER(WHERE delayed) delayed,bool_or(recipient=$4) duplicate
 FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment=$2 AND epoch=$3 AND financial='reserved'`,
      [owner, env, row.epoch, o.recipient],
    )
  ).rows[0];
  ensure(!active.duplicate, 409, 'active_order', 'An order is already open for this recipient.');
  exposure(ctx, o.amount, +active.pending, +active.delayed, o.delayed);
  if (row.spend_limit != null) {
    const used = await c.query(
      "SELECT sum(amount) AS total FROM mysteryhub_developers.entries WHERE owner=$1 AND environment=$2 AND kind='reserve' AND created_at>now()-interval '24 hours'",
      [owner, env],
    );
    ensure(
      Number(used.rows[0].total) + o.amount <= row.spend_limit,
      403,
      'spending_limit',
      'Daily spending limit reached.',
    );
  }
  ensure(o.scenario !== 'insufficient', 409, 'insufficient_balance', 'Simulated insufficient funds.');
  await transition(ctx, o, 'accepted', 'reserved', 'reserve');
  if (env === 'live' || o.delayed) {
    if (o.delayed) await transition(ctx, o, 'verification_pending', 'reserved');
    await c.query(
      "UPDATE mysteryhub_developers.purchases SET next_check=now()+interval '10 seconds' WHERE id=$1",
      [o.id],
    );
  } else await settle(ctx, o, o.scenario);
}
export async function confirm(ctx: Context, id: string) {
  const { c, owner, env, row, config } = ctx;
  const o = (
    await c.query(
      "SELECT *,created_at>clock_timestamp()-interval '5 minutes' AS fresh FROM mysteryhub_developers.purchases WHERE id=$1 AND owner=$2 AND environment=$3 AND epoch=$4 FOR UPDATE",
      [id, owner, env, row.epoch],
    )
  ).rows[0];
  ensure(o, 404, 'missing', 'Order not found.');
  if (o.status !== 'confirmation_required') return publicOrder(o);
  ensure(
    o.fresh &&
      o.delayed &&
      config.delayed &&
      config.confirmation &&
      config.verification &&
      row.policy !== 'verified_only',
    409,
    'confirmation_closed',
    'Confirmation expired or restricted.',
  );
  const accepted = await c.query(
    "UPDATE mysteryhub_developers.purchases SET confirmed_at=clock_timestamp() WHERE id=$1 AND confirmed_at IS NULL AND created_at>clock_timestamp()-interval '5 minutes'",
    [id],
  );
  ensure(accepted.rowCount, 409, 'confirmation_closed', 'This quote expired. Start a new intent.');
  await reserve(ctx, o);
  return publicOrder(o);
}
