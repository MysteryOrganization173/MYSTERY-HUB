import { Router, type Request } from 'express';
import type { PoolClient } from 'pg';
import { randomUUID } from 'node:crypto';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { previewVersion } from '../../shared/developerPreview.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { ApiProblem, account, ensure, gates, sha, transaction, type Env } from './core.js';
import { execute } from './operations.js';
import { purchaseAllowed } from './access.js';
import { requireLive } from './core.js';
import { eligibility, supplierReady } from './supplier.js';

async function authenticate(c: PoolClient, env: Env, token: string) {
  const key = (
    await c.query(
      `SELECT k.id,k.user_id,k.prefix,u.phone,p.contact_digest FROM mysteryhub_developers.credentials k
 JOIN mysteryhub_developers.profiles p ON p.user_id=k.user_id JOIN users u ON u.id=k.user_id
 WHERE k.digest=$1 AND k.environment=$3 AND k.revoked_at IS NULL AND NOT p.suspended AND p.verified_at IS NOT NULL AND p.terms=$2
 AND u.status='active' AND NOT u.must_change_password AND (u.password_changed_at IS NULL OR k.created_at>=u.password_changed_at) FOR UPDATE OF p,k`,
      [sha(token), previewVersion, env],
    )
  ).rows[0];
  const phone = canonicalGhanaPhone(key?.phone || '');
  ensure(
    key && phone && sha('developer-contact:' + phone) === key.contact_digest,
    401,
    'invalid_key',
    'Use an active key from this environment.',
  );
  return key;
}
export async function logRequest(
  c: PoolClient,
  owner: string,
  prefix: string,
  id: string,
  operation: string,
  status: number,
  env: Env,
) {
  await c.query(
    'INSERT INTO mysteryhub_developers.activity(id,user_id,operation,status,prefix,environment) VALUES($1,$2,$3,$4,$5,$6)',
    [id, owner, operation, status, prefix, env],
  );
  await c.query(
    `DELETE FROM mysteryhub_developers.activity WHERE id IN (
 (SELECT id FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND (prefix='Playground')=$3 ORDER BY created_at DESC OFFSET 100)
 UNION ALL (SELECT id FROM mysteryhub_developers.activity WHERE created_at<now()-interval '30 days' ORDER BY created_at LIMIT 100))`,
    [owner, env, prefix === 'Playground'],
  );
}
export function apiV1(env: Env) {
  const router = Router();
  router.use(createRateLimiter({ windowMs: 60000, max: 600, enforceInTests: true }));
  router.all('*', async (req: Request, res) => {
    const start = Date.now();
    const requestId = randomUUID();
    res.set({ 'Cache-Control': 'private, no-store', 'X-Request-ID': requestId });
    const base = { environment: env, requestId };
    const token = /^Bearer (mh_(test|live)_[\w-]{43})$/.exec(req.headers.authorization || '');
    const path = req.path.slice(1);
    const route = req.method === 'POST' && path === 'orders' ? 'submit' : path;
    const b = req.method === 'GET' ? req.query : req.body || {};
    const intent = req.get('Idempotency-Key') || '';
    try {
      ensure(token && token[2] === env, 401, 'invalid_key', 'Use an active key from this environment.');
      const operation = route.startsWith('packages/')
        ? 'packages/id'
        : route.replace(/\/[a-f0-9-]{36}/, '/id').slice(0, 24);
      const admission = await transaction(async (c) => {
        const key = await authenticate(c, env, token[1]);
        const ctx = await account(c, key.user_id, env);
        if (env === 'live') requireLive(ctx);
        const limit = ctx.row.limits?.rate ?? 30;
        const recent = await c.query(
          "SELECT 1 FROM mysteryhub_developers.activity WHERE user_id=$1 AND environment=$2 AND prefix<>'Playground' AND created_at>now()-interval '1 minute' LIMIT $3",
          [key.user_id, env, limit],
        );
        ensure(recent.rowCount !== limit, 429, 'rate_limited', 'Wait one minute.');
        await c.query('UPDATE mysteryhub_developers.credentials SET last_used_at=now() WHERE id=$1', [
          key.id,
        ]);
        await logRequest(c, key.user_id, key.prefix, requestId, operation, 503, env);
        return key;
      });
      let result;
      try {
        let offer: any;
        const confirmation = /^orders\/([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\/confirm$/.exec(route);
        if (confirmation)
          ensure(
            Object.keys(b).length === 0,
            422,
            'invalid_field',
            'Confirmation accepts only the original order ID.',
          );
        if (env === 'live' && (confirmation || ['submit', 'recipients/check'].includes(route))) {
          const target = await transaction(async (c) => {
            const ctx = await account(c, admission.user_id, env);
            requireLive(ctx);
            let recipient: string, packageId: string;
            if (confirmation) {
              const order = (
                await c.query(
                  "SELECT recipient,package,status,created_at>clock_timestamp()-interval '5 minutes' fresh,version,access_revision,terms_version FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment='live' AND epoch=$2 AND id=$3",
                  [ctx.owner, ctx.row.epoch, confirmation[1]],
                )
              ).rows[0];
              ensure(order, 404, 'missing', 'Order not found.');
              if (order.status !== 'confirmation_required') return;
              ensure(
                order.fresh &&
                  order.version === ctx.config.revision &&
                  order.access_revision === ctx.row.access_revision &&
                  order.terms_version === ctx.row.terms,
                409,
                'confirmation_closed',
                'The quote expired or changed. Request a fresh quote.',
              );
              recipient = order.recipient;
              packageId = order.package;
            } else {
              const number = typeof b.recipient === 'string' && canonicalGhanaPhone(b.recipient);
              ensure(
                number && typeof b.package_id === 'string',
                422,
                'invalid_request',
                'Check the recipient and package.',
              );
              ensure(
                Object.keys(b).every((k) => ['recipient', 'package_id', 'version', 'policy'].includes(k)) &&
                  (b.policy === undefined ||
                    ['verified_only', 'confirm_unverified', 'accept_delayed'].includes(b.policy)),
                422,
                'invalid_field',
                'Check the request fields.',
              );
              if (route === 'submit') {
                ensure(
                  /^[a-zA-Z0-9._-]{8,96}$/.test(intent) && Number.isInteger(b.version),
                  422,
                  'invalid_request',
                  'Provide a version and Idempotency-Key.',
                );
                if (
                  (
                    await c.query(
                      "SELECT 1 FROM mysteryhub_developers.purchases WHERE owner=$1 AND environment='live' AND intent=$2",
                      [ctx.owner, sha(intent)],
                    )
                  ).rowCount
                )
                  return;
                ensure(ctx.config.revision === b.version, 409, 'quote_changed', 'Refresh pricing.');
              }
              recipient = number;
              packageId = b.package_id;
            }
            ensure(
              purchaseAllowed(ctx, packageId) && supplierReady().ready,
              503,
              'maintenance',
              'Purchases are unavailable for this product.',
            );
            return {
              recipient,
              packageId,
              revision: ctx.config.revision,
              accessRevision: ctx.row.access_revision,
            };
          });
          if (target) offer = { ...(await eligibility(target.recipient, target.packageId)), ...target };
        }
        result = await transaction(async (c) => {
          const key = await authenticate(c, env, token[1]);
          const ctx = await account(c, key.user_id, env);
          if (offer) {
            ensure(
              ctx.config.revision === offer.revision && ctx.row.access_revision === offer.accessRevision,
              409,
              'quote_changed',
              'Eligibility or pricing changed. Refresh the quote.',
            );
            ctx.row.offer = offer;
          }
          const data = await execute(ctx, route, b, intent);
          await c.query(
            'UPDATE mysteryhub_developers.activity SET status=200,duration_ms=$2,order_id=$3 WHERE id=$1',
            [requestId, Date.now() - start, 'financial' in data && 'id' in data ? data.id : null],
          );
          return data;
        });
      } catch (e) {
        if (e instanceof ApiProblem)
          await transaction((c) =>
            c.query(
              'UPDATE mysteryhub_developers.activity SET status=$2,duration_ms=$3,code=$4 WHERE id=$1',
              [requestId, e.status, Date.now() - start, e.code],
            ),
          );
        throw e;
      }
      res.json({ ...base, success: true, ...result });
    } catch (e) {
      const err =
        e instanceof ApiProblem
          ? e
          : new ApiProblem(503, 'unavailable', 'Service unavailable. Retry with the original key.');
      if (err.status === 429) res.set('Retry-After', '60');
      res.status(err.status).json({ ...base, success: false, code: err.code, error: err.message });
    }
  });
  return router;
}
