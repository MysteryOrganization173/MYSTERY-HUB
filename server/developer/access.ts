import type { PoolClient } from 'pg';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { previewVersion } from '../../shared/developerPreview.js';
import { ensure, gates, sha, type Context } from './core.js';

export const liveProducts = [{ id: 'mtn-standard-1gb', network: 'mtn', allowance: '1 GB' }];
export function eligibleRow(row: Record<string, any>) {
  const g = gates();
  return (
    g.live &&
    ['standard', 'approved'].includes(row.membership) &&
    (g.mode === 'general' || (g.mode === 'pilot' && row.membership === 'approved'))
  );
}
export function purchaseAllowed(ctx: Context, packageId: string) {
  const { row, env, config } = ctx;
  if (
    row.financial_hold ||
    row.purchases_paused ||
    !config.purchases ||
    row.blocked_products?.includes(packageId)
  )
    return false;
  if (env === 'test') return true;
  const product = liveProducts.find((p) => p.id === packageId);
  const g = gates();
  return !!(
    product &&
    eligibleRow(row) &&
    row.terms === g.terms &&
    g.orders &&
    !config.pausedNetworks?.includes(product.network) &&
    !config.pausedPackages?.includes(packageId)
  );
}
export function access(ctx: Context) {
  const { row, env, config } = ctx,
    g = gates(),
    test = env === 'test';
  const eligible = test || eligibleRow(row);
  const termsAccepted = test || (!!g.terms && row.terms === g.terms);
  const ready = eligible && termsAccepted;
  const funding = ready && !row.funding_paused && !row.financial_hold;
  const purchases = test
    ? config.purchases && !row.purchases_paused && !row.financial_hold
    : liveProducts.some((p) => purchaseAllowed(ctx, p.id)) && !!config.qualified;
  const state = test
    ? 'test_active'
    : ['revoked', 'suspended'].includes(row.membership)
      ? row.membership
      : !g.live
        ? 'unavailable'
        : !eligible
          ? 'pending'
          : !termsAccepted
            ? 'terms_required'
            : row.funding_paused || row.purchases_paused || row.financial_hold
              ? 'restricted'
              : g.mode === 'pilot'
                ? 'pilot_approved'
                : 'commercial_active';
  return {
    state,
    mode: g.mode,
    eligible,
    termsAccepted,
    keys: ready && (test || g.keys),
    purchases,
    funding,
    restrictedProducts: row.blocked_products || [],
    limits: { ...row.limits, daily: row.spend_limit },
    financialHold: !!row.financial_hold,
  };
}
// Check the current identity even for administrator actions that bypass developer sign-in.
export async function activeProfile(c: PoolClient, owner: string) {
  const p = (
    await c.query(
      `SELECT u.status,u.phone,u.must_change_password,p.verified_at,p.contact_digest,p.suspended,p.terms
 FROM mysteryhub_developers.profiles p JOIN users u ON p.user_id=u.id WHERE p.user_id=$1`,
      [owner],
    )
  ).rows[0];
  const number = canonicalGhanaPhone(p?.phone || '');
  return !!(
    number &&
    p.verified_at &&
    p.terms === previewVersion &&
    !p.suspended &&
    p.status === 'active' &&
    !p.must_change_password &&
    p.contact_digest === sha('developer-contact:' + number)
  );
}
// All callers hold the account row lock. Pending deposits count towards admission,
// but a confirmed gateway settlement must still be reconciled after a new pause.
export async function checkFunding(ctx: Context, amount: number, approval = false) {
  const { c, row, owner, env } = ctx;
  ensure(
    access(ctx).funding && (!approval || (await activeProfile(c, owner))),
    403,
    'funding_restricted',
    'Funding is restricted on this account.',
  );
  const cap = row.limits?.balance;
  if (cap) {
    const pending = approval
      ? 0
      : Number(
          (
            await c.query(
              `SELECT coalesce(sum(amount),0) total FROM mysteryhub_developers.deposits WHERE owner=$1 AND environment=$2 AND epoch=$3 AND status IN ('pending','submitted','under_review','awaiting_transfer')`,
              [owner, env, row.epoch],
            )
          ).rows[0].total,
        );
    ensure(
      Number(row.available) + Number(row.reserved) + pending + amount <= cap,
      409,
      'balance_limit',
      'Check pending deposits and the maximum purchasing balance.',
    );
  }
}
export function exposure(ctx: Context, amount: number, pending: number, delayed: number, isDelayed: boolean) {
  const limits = ctx.row.limits || {};
  ensure(
    !limits.order || amount <= limits.order,
    409,
    'order_limit',
    'Purchase exceeds the per-order limit.',
  );
  ensure(
    !limits.reserved || Number(ctx.row.reserved) + amount <= limits.reserved,
    409,
    'reserve_limit',
    'Outstanding reservations would exceed your limit.',
  );
  ensure(
    !limits.pending || pending < limits.pending,
    409,
    'pending_limit',
    'Wait for a pending purchase to settle.',
  );
  ensure(
    !isDelayed || delayed < Math.min(ctx.config.limit, limits.delayed ?? ctx.config.limit),
    409,
    'delay_limit',
    'Outstanding delayed order limit reached.',
  );
}
