import { randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '../db/connection.js';
import {
  developerReserve,
  SupplierFundingStore,
  supplierFundingEnabled,
} from '../db/supplierFundingStore.js';
import {
  developerMappings,
  matchTelcoghProduct,
  TelcoghClient,
  TelcoghError,
  type DeveloperMapping,
  type VerificationState,
  type TelcoghProduct,
} from '../suppliers/telcogh/client.js';
import { observeTelcoghWallet } from '../suppliers/telcogh/readiness.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { previewVersion } from '../../shared/developerPreview.js';
import { account, ensure, gates, settle, sha, transaction, transition, type Context } from './core.js';
import { purchaseAllowed } from './access.js';
import { deliver } from './hooks.js';
export { investigate, investigationList } from './supplierCases.js';

type Order = Record<string, any>;
function mapping(id: string, version?: string) {
  const matches = developerMappings.filter(
    (m) => m.hubProductId === id && m.version && (version ? m.version === version : !m.retired),
  );
  return matches.length === 1 ? matches[0] : undefined;
}
function client(m: DeveloperMapping) {
  return new TelcoghClient(process.env.TELCOGH_API_KEY!, fetch, m.auth);
}
const active = (id: string) => {
  const m = mapping(id);
  return m && typeof m.verify === 'function' && m.statuses.delivered.length > 0 ? m : undefined;
};
export function supplierReady(packageId = 'mtn-standard-1gb') {
  const m = active(packageId);
  const checks = {
    mapping: !!m,
    credential: !!process.env.TELCOGH_API_KEY?.trim(),
    sharedFunding: supplierFundingEnabled(),
    reserveConfigured: developerReserve() !== null,
    resale: process.env.DEVELOPER_RESALE_APPROVED === 'true',
    dispatch: process.env.DEVELOPER_DISPATCH_PAUSED !== 'true',
  };
  return {
    ...checks,
    ready: Object.values(checks).every(Boolean),
    mappingVersion: m?.version,
    capabilities: {
      recipientVerification: !!m,
      delayed: m?.allowDelayed === true,
      polling: !!m,
      cancellation: false,
      callbacks: false,
      merchantLookup: false,
      idempotentSubmission: false,
    },
  };
}

export interface SupplierOffer {
  packageId: string;
  candidate: { recipient: string };
  product: TelcoghProduct;
  state: VerificationState;
  delayed: boolean;
  mappingVersion: string;
  observedAt: number;
}
export function recipientDecision(state: VerificationState, supportsDelay: boolean) {
  return { state, delayed: supportsDelay && (state === 'unverified' || state === 'pending') };
}
let walletRead: { at: number; promise: ReturnType<typeof observeTelcoghWallet> } | undefined;
async function readWallet(provider: TelcoghClient) {
  // The authoritative DB freshness and all outstanding exposures are checked
  // again with the GHS wallet row locked at reservation and submission.
  if (!walletRead || Date.now() - walletRead.at >= 15_000) {
    const next = { at: Date.now(), promise: observeTelcoghWallet(provider) };
    walletRead = next;
    void next.promise.catch(() => {
      if (walletRead === next) walletRead = undefined;
    });
  }
  return walletRead.promise;
}
export async function eligibility(recipient: string, packageId = 'mtn-standard-1gb'): Promise<SupplierOffer> {
  const m = active(packageId),
    number = canonicalGhanaPhone(recipient);
  ensure(number, 422, 'invalid_recipient', 'Check the recipient number.');
  ensure(
    gates().orders && supplierReady(packageId).ready && m,
    503,
    'supplier_unavailable',
    'Route qualification pending.',
  );
  const blocked = (
    await getPool()!.query(
      "SELECT supplier_retry_at>now() AS blocked FROM mysteryhub_developers.controls WHERE environment='live'",
    )
  ).rows[0].blocked;
  ensure(!blocked, 503, 'supplier_unavailable', 'Provider cooldown is active. Try again later.');
  const provider = client(m);
  const observedAt = Date.now();
  try {
    const products = await provider.products(
      m.validity === null && m.supplierStatedValidityDays === 90 ? [m.productId] : [],
      true,
    );
    const product = matchTelcoghProduct(products, m);
    await readWallet(provider);
    const state = await m.verify(number).catch(async (e) => {
      if (e instanceof TelcoghError && e.reason === 'rate_limited') await cooldown();
      return 'unavailable' as const;
    });
    return {
      packageId,
      candidate: { recipient: number },
      product,
      ...recipientDecision(state, m.allowDelayed),
      mappingVersion: m.version,
      observedAt,
    };
  } catch (e) {
    if (e instanceof TelcoghError && e.reason === 'rate_limited') await cooldown();
    ensure(false, 503, 'supplier_unavailable', 'Unable to confirm the package or supplier capacity.');
  }
}

export function nextPollSeconds(elapsedMs: number, failures = 0, jitter = Math.random()) {
  const minutes = elapsedMs / 60_000;
  const interval =
    minutes < 5
      ? 60
      : minutes < 30
        ? 300
        : minutes < 120
          ? 900
          : minutes < 720
            ? 3600
            : minutes < 2880
              ? 10800
              : minutes < 4320
                ? 21600
                : 43200;
  return Math.ceil(
    Math.max(interval, failures ? Math.min(43200, 60 * 2 ** Math.min(failures, 10)) : 0) *
      (1 + jitter * 0.15),
  );
}
export type SupplierDriver = {
  quote: (recipient: string, id: string) => Promise<SupplierOffer>;
  submit: (o: Order, offer: SupplierOffer) => Promise<{ reference: string }>;
  status: (o: Order) => Promise<'unknown' | 'processing' | 'delivered' | 'failed' | 'accepted'>;
};
const telcogh: SupplierDriver = {
  quote: eligibility,
  async submit(o, offer) {
    const m = active(o.package);
    if (!m || m.version !== offer.mappingVersion) throw new TelcoghError('unqualified_product');
    return client(m).submitDeveloper(offer.product, m, o.recipient);
  },
  async status(o) {
    const version = o.product_snapshot?.mapping_version;
    const m = version && mapping(o.package, version);
    if (!m) throw new TelcoghError('unqualified_product');
    return client(m).status(
      {
        reference: o.supplier_ref,
        recipient: o.recipient,
        network: m.network,
        size: m.size,
        costMinor: o.cost,
        notBefore: o.attempted_at,
      },
      m.statusParameter,
      m.statuses,
      true,
      true,
    );
  },
};
async function cooldown() {
  await getPool()!.query(
    "UPDATE mysteryhub_developers.controls SET supplier_retry_at=now()+interval '5 minutes' WHERE environment='live'",
  );
}
async function claim(allowSubmit: boolean) {
  return (
    await getPool()!.query(
      `WITH due AS (
 SELECT id FROM mysteryhub_developers.purchases
 WHERE environment='live' AND financial='reserved' AND next_check<=now()
 AND (attempted_at IS NOT NULL AND supplier_ref IS NOT NULL OR attempted_at IS NULL AND $1)
 AND NOT EXISTS(SELECT FROM mysteryhub_developers.controls WHERE environment='live' AND supplier_retry_at>now())
 ORDER BY next_check,id LIMIT 1 FOR UPDATE SKIP LOCKED)
 UPDATE mysteryhub_developers.purchases p SET supplier_lease=$2,next_check=clock_timestamp()+interval '2 minutes'
 FROM due WHERE p.id=due.id RETURNING p.*`,
      [allowSubmit, randomUUID()],
    )
  ).rows[0] as Order | undefined;
}
async function lock(c: PoolClient, o: Order) {
  return (
    await c.query(
      `SELECT * FROM mysteryhub_developers.purchases
 WHERE id=$1 AND financial='reserved' AND supplier_lease=$2 FOR UPDATE`,
      [o.id, o.supplier_lease],
    )
  ).rows[0] as Order | undefined;
}
const code = (e: unknown) => (e instanceof TelcoghError ? e.reason : 'unavailable');
async function recordPoll(o: Order, state: string) {
  await transaction(async (c) => {
    const ctx = await account(c, o.owner, 'live'),
      current = await lock(c, o);
    if (!current || current.supplier_ref !== o.supplier_ref) return;
    const age = Date.now() - new Date(current.attempted_at).valueOf();
    const terminal = state === 'delivered' || state === 'failed';
    const failures =
      terminal || ['accepted', 'processing'].includes(state) ? 0 : current.supplier_failures + 1;
    const escalate = age >= 72 * 3600000 || failures >= 4;
    await c.query(
      `UPDATE mysteryhub_developers.purchases SET supplier_lease=NULL,supplier_checked_at=clock_timestamp(),
    checks=checks+1,supplier_last_result=$2,supplier_failures=$3,
    escalated_at=CASE WHEN $4 THEN coalesce(escalated_at,now()) ELSE escalated_at END,
    next_check=now()+$5*interval '1 second' WHERE id=$1`,
      [o.id, state, failures, escalate, terminal ? null : nextPollSeconds(age, failures)],
    );
    if (terminal) await settle(ctx, current, state);
    else if (escalate && current.status !== 'under_review')
      await transition(ctx, current, 'under_review', 'reserved');
  });
}
async function beginSubmission(o: Order, offer: SupplierOffer) {
  return transaction(async (c) => {
    const profile = (
      await c.query(
        `SELECT u.phone,p.contact_digest FROM mysteryhub_developers.profiles p JOIN users u ON u.id=p.user_id
 WHERE p.user_id=$1 AND NOT p.suspended AND p.verified_at IS NOT NULL AND p.terms=$2 AND u.status='active' AND NOT u.must_change_password FOR SHARE`,
        [o.owner, previewVersion],
      )
    ).rows[0];
    const ctx = await account(c, o.owner, 'live'),
      current = await lock(c, o);
    if (!current || current.attempted_at) return false;
    const phone = profile && canonicalGhanaPhone(profile.phone || '');
    const policyOk = current.delayed
      ? offer.delayed &&
        ctx.config.delayed &&
        ctx.config.verification &&
        ctx.row.policy !== 'verified_only' &&
        (current.confirmed_at
          ? ctx.config.confirmation
          : ctx.config.automatic && ctx.row.policy === 'accept_delayed')
      : offer.state === 'verified' && ctx.config.verified;
    const cost = offer.product.costMinor;
    if (
      !phone ||
      sha('developer-contact:' + phone) !== profile.contact_digest ||
      !purchaseAllowed(ctx, current.package) ||
      ctx.row.terms !== gates().terms ||
      current.access_revision !== ctx.row.access_revision ||
      current.terms_version !== ctx.row.terms ||
      current.package !== offer.packageId ||
      !policyOk ||
      offer.state !== current.eligibility_state ||
      offer.candidate.recipient !== current.recipient ||
      !Number.isFinite(offer.observedAt) ||
      Date.now() - offer.observedAt > 60000 ||
      offer.observedAt > Date.now() ||
      cost !== current.cost ||
      cost !== ctx.config.cost ||
      cost + ctx.config.margin > current.amount ||
      current.product_snapshot?.mapping_version !== offer.mappingVersion ||
      ctx.config.revision !== current.version
    ) {
      await c.query(
        "UPDATE mysteryhub_developers.purchases SET next_check=NULL,supplier_lease=NULL,supplier_last_result='preflight_changed' WHERE id=$1",
        [current.id],
      );
      await settle(ctx, current, 'cancelled');
      return false;
    }
    if (process.env.DEVELOPER_DISPATCH_PAUSED === 'true') return false;
    await SupplierFundingStore.checkDeveloperCapacity(c, 0);
    // This latch commits BEFORE the only POST. A process crash cannot turn the
    // ambiguous window into a second submission. No network I/O inside this lock.
    await c.query(
      `UPDATE mysteryhub_developers.purchases SET status='under_review',attempted_at=clock_timestamp(),
    updated_at=clock_timestamp(),next_check=NULL,supplier_last_result='sending' WHERE id=$1`,
      [current.id],
    );
    return true;
  });
}
async function deferUnsent(o: Order, result: string) {
  await transaction(async (c) => {
    const ctx = await account(c, o.owner, 'live'),
      current = await lock(c, o);
    if (!current || current.attempted_at) return;
    const attempts = current.supplier_failures + 1;
    await c.query(
      `UPDATE mysteryhub_developers.purchases SET supplier_last_result=$2,supplier_lease=NULL,
   supplier_checked_at=now(),supplier_failures=$3,next_check=now()+$4*interval '1 second' WHERE id=$1`,
      [o.id, result, attempts, attempts >= 3 ? null : nextPollSeconds(0, attempts)],
    );
    // Safe cancellation only for a purchase that has never crossed the POST latch.
    if (attempts >= 3) await settle(ctx, current, 'cancelled');
  });
}
export async function dispatch(driver: SupplierDriver = telcogh) {
  const o = await claim(gates().orders && process.env.DEVELOPER_DISPATCH_PAUSED !== 'true');
  if (!o) return false;
  if (o.attempted_at) {
    let state: string;
    try {
      state = await driver.status(o);
    } catch (e) {
      state = code(e);
      if (state === 'rate_limited') await cooldown();
    }
    await recordPoll(o, state);
    return true;
  }
  let offer: SupplierOffer;
  try {
    offer = await driver.quote(o.recipient, o.package);
    if (!(await beginSubmission(o, offer))) return true;
  } catch (e) {
    await deferUnsent(o, code(e));
    return true;
  }
  try {
    const receipt = await driver.submit(o, offer);
    if (
      typeof receipt.reference !== 'string' ||
      !/^(?!mh_(?:test|live)_)[A-Za-z0-9_-]{1,100}$/i.test(receipt.reference)
    )
      throw new TelcoghError('uncertain_submission');
    await transaction(async (c) => {
      const ctx = await account(c, o.owner, 'live'),
        current = await lock(c, o);
      if (!current || current.supplier_ref || !current.attempted_at) return;
      const retail = await c.query(
        "SELECT 1 FROM public.orders WHERE supplier_provider='telcogh' AND supplier_order_id=$1 LIMIT 1",
        [receipt.reference],
      );
      if (retail.rowCount) throw new TelcoghError('uncertain_submission');
      await c.query(
        `UPDATE mysteryhub_developers.purchases SET supplier_ref=$2,supplier_lease=NULL,
     supplier_last_result='submitted',supplier_failures=0,next_check=clock_timestamp()+interval '1 minute' WHERE id=$1`,
        [o.id, receipt.reference],
      );
      await transition(ctx, current, 'processing', 'reserved');
    });
  } catch (e) {
    const why = code(e);
    if (why === 'rate_limited') await cooldown();
    await transaction(async (c) => {
      const ctx = await account(c, o.owner, 'live'),
        current = await lock(c, o);
      if (!current || !current.attempted_at || current.supplier_ref) return;
      await c.query(
        `UPDATE mysteryhub_developers.purchases SET supplier_lease=NULL,escalated_at=now(),supplier_last_result=$2 WHERE id=$1`,
        [o.id, why],
      );
      await transition(ctx, current, 'under_review', 'reserved');
    });
  }
  return true;
}
export function startDeveloperJobs() {
  let busy = false;
  const timer = setInterval(async () => {
    // Keep polling references even if all purchasing and resale gates close.
    const canPoll = developerMappings.length > 0 && !!process.env.TELCOGH_API_KEY;
    if (busy || (!canPoll && !gates().hooks)) return;
    busy = true;
    try {
      const tasks: Promise<unknown>[] = [];
      if (canPoll) tasks.push(dispatch());
      if (gates().hooks) tasks.push(deliver());
      await Promise.allSettled(tasks);
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
  return () => clearInterval(timer);
}
