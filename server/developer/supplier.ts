import { getPool } from '../db/connection.js';
import { SupplierFundingStore, supplierFundingEnabled } from '../db/supplierFundingStore.js';
import { SuccessBizHubProvider } from '../suppliers/successBizHub/provider.js';
import { TelcoghClient } from '../suppliers/telcogh/client.js';
import { telcoghOffer } from '../suppliers/telcogh/fulfilment.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { account, ensure, gates, settle, transaction } from './core.js';
import { deliver } from './hooks.js';

const mapping = () =>
  TelcoghClient.qualifications().find(
    (m) => m.hubProductId === 'mtn-standard-1gb' && m.network === 'mtn' && m.size === '1GB',
  );
export function supplierReady() {
  const checks = {
    mapping: !!mapping(),
    credential: !!process.env.TELCOGH_API_KEY,
    sharedFunding: supplierFundingEnabled(),
    resale: process.env.DEVELOPER_RESALE_APPROVED === 'true',
  };
  return { ...checks, ready: Object.values(checks).every(Boolean) };
}
export async function eligibility(recipient: string) {
  const m = mapping();
  ensure(
    gates().orders && supplierReady().ready && m,
    503,
    'supplier_unavailable',
    'Route qualification pending.',
  );
  const offer = await telcoghOffer(
    m.hubProductId,
    m.network,
    m.size,
    recipient,
    new SuccessBizHubProvider(),
    true,
  );
  ensure(
    offer,
    503,
    'eligibility_unknown',
    'Could not confirm availability and eligibility. No new order was submitted.',
  );
  return offer;
}
export async function dispatch() {
  const m = mapping();
  if (!m || !supplierReady().ready) return;
  const db = getPool()!;
  const o = (
    await db.query(
      `SELECT * FROM mysteryhub_developers.purchases WHERE environment='live' AND next_check<=now() AND financial='reserved' AND ($1 OR attempted_at IS NOT NULL) ORDER BY next_check LIMIT 1`,
      [gates().orders],
    )
  ).rows[0];
  if (!o) return;
  const client = new TelcoghClient(process.env.TELCOGH_API_KEY!, fetch, m.auth);
  if (!o.attempted_at) {
    if (!gates().orders) return;
    await db.query(
      "UPDATE mysteryhub_developers.purchases SET next_check=now()+interval '1 minute' WHERE id=$1 AND attempted_at IS NULL",
      [o.id],
    );
    const offer = await eligibility(o.recipient).catch(() => null);
    const claimed = await transaction(async (c) => {
      const active = await c.query(
        `SELECT 1 FROM mysteryhub_developers.profiles p JOIN users u ON u.id=p.user_id
 WHERE p.user_id=$1 AND NOT p.suspended AND p.verified_at IS NOT NULL AND u.status='active' AND NOT u.must_change_password FOR SHARE`,
        [o.owner],
      );
      const ctx = await account(c, o.owner, 'live');
      const current = (
        await c.query(
          "SELECT * FROM mysteryhub_developers.purchases WHERE id=$1 AND attempted_at IS NULL AND financial='reserved' FOR UPDATE",
          [o.id],
        )
      ).rows[0];
      if (!current) return false;
      if (
        !active.rowCount ||
        !offer ||
        offer.product.costMinor !== o.cost ||
        !ctx.config.purchases ||
        ctx.config.revision !== o.version ||
        ctx.row.terms !== gates().terms
      ) {
        await settle(ctx, current, 'cancelled');
        return false;
      }
      await SupplierFundingStore.checkDeveloperCapacity(c, 0);
      await c.query(
        "UPDATE mysteryhub_developers.purchases SET status='under_review',attempted_at=clock_timestamp(),next_check=NULL WHERE id=$1",
        [o.id],
      );
      return true;
    });
    if (!claimed || !offer) return;
    // A lost response leaves a reserved, non-retriable order for investigation.
    const receipt = await client.submitDeveloper(offer.product, m, o.recipient);
    await db.query(
      "UPDATE mysteryhub_developers.purchases SET supplier_ref=$2,status='processing',next_check=now()+interval '1 minute' WHERE id=$1 AND supplier_ref IS NULL",
      [o.id, receipt.reference],
    );
    return;
  }
  if (!o.supplier_ref) return;
  const claim = await db.query(
    `UPDATE mysteryhub_developers.purchases SET checks=checks+1,next_check=CASE WHEN checks<11 THEN now()+interval '5 minutes' END,
 status=CASE WHEN checks>=11 THEN 'under_review' ELSE status END WHERE id=$1 AND next_check<=now() RETURNING id`,
    [o.id],
  );
  if (!claim.rowCount) return;
  const evidence = await client.status(
    {
      reference: o.supplier_ref,
      network: m.network,
      recipient: o.recipient,
      size: m.size,
      costMinor: o.cost,
      notBefore: o.attempted_at,
    },
    m.statusParameter,
    m.statuses,
    true,
  );
  if (!['delivered', 'failed'].includes(evidence)) return;
  await transaction(async (c) => {
    const ctx = await account(c, o.owner, 'live');
    const latest = (
      await c.query('SELECT * FROM mysteryhub_developers.purchases WHERE id=$1 FOR UPDATE', [o.id])
    ).rows[0];
    await settle(ctx, latest, evidence);
  });
}
export function startDeveloperJobs() {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy || (!gates().hooks && !supplierReady().ready)) return;
    busy = true;
    try {
      await Promise.allSettled([dispatch(), deliver()]);
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
  return () => clearInterval(timer);
}
