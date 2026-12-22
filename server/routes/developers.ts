import { Router, type Request, type Response } from 'express';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type { PoolClient } from 'pg';
import { getPool } from '../db/connection.js';
import { AuthStore } from '../db/authStore.js';
import { AdminAuditStore } from '../db/adminAuditStore.js';
import { requireAdmin, requireAuth } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { canonicalGhanaPhone } from '../utils/phone.js';
import { hashSessionToken } from '../utils/crypto.js';
import { previewVersion, testFixtures, type DeveloperProfile } from '../../shared/developerPreview.js';
import type { UserRecord } from '../types/auth.js';

const hash = (v: string) => createHash('sha256').update(v).digest('hex');
const phone = (user: Pick<UserRecord, 'phone'>) => canonicalGhanaPhone(user.phone || '');
const digest = (user: Pick<UserRecord, 'phone'>) => hash('developer-contact:' + phone(user));
class Failure extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function check(ok: unknown, status: number, message: string): asserts ok {
  if (!ok) throw new Failure(status, message);
}
function endpoint(handler: (req: Request) => Promise<unknown>) {
  return async (req: Request, res: Response) => {
    try {
      res.json(await handler(req));
    } catch (e) {
      res
        .status(e instanceof Failure ? e.status : 503)
        .json({
          error:
            e instanceof Failure
              ? e.message
              : 'Developer service temporarily unavailable. Try again shortly.',
        });
    }
  };
}
const noStore = (_req: Request, res: Response, next: () => void) => {
  res.set({ 'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer' });
  next();
};
async function audit(c: PoolClient, userId: string, action: string, id?: string) {
  await c.query(
    'INSERT INTO mysteryhub_developers.events(id,user_id,action,credential) VALUES($1,$2,$3,$4)',
    [randomUUID(), userId, action, id],
  );
}
async function locked<T>(req: Request, id: string, fn: (c: PoolClient, user: UserRecord) => Promise<T>) {
  check(getPool(), 503, 'A database connection is required.');
  return AuthStore.withLockedUser(id, async (user, c) => {
    check(user && c, 404, 'Account not found.');
    if (req.user!.id === id)
      check(
        user.status === 'active' && !user.must_change_password,
        403,
        'Review your account in the storefront.',
      );
    const session = await c.query(
      `SELECT 1 FROM sessions s JOIN users actor ON actor.id=s.user_id
 WHERE s.user_id=$1 AND s.token_hash=$2 AND s.expires_at>now() AND actor.status='active'
 AND NOT actor.must_change_password AND ($3 OR actor.role='admin') FOR SHARE`,
      [req.user!.id, hashSessionToken(req.sessionToken!), req.baseUrl.toLowerCase() === '/api/developers'],
    );
    check(session.rowCount, 401, 'Sign in again.');
    return fn(c, user);
  });
}
async function profile(c: PoolClient, user: UserRecord): Promise<DeveloperProfile> {
  const args = [user.id];
  const row = (
    await c.query(
      'SELECT *,expires_at>now() AS pending FROM mysteryhub_developers.profiles WHERE user_id=$1',
      args,
    )
  ).rows[0];
  const matches = !!phone(user) && row?.contact_digest === digest(user);
  const verified = matches && !!row?.verified_at;
  const result: DeveloperProfile = {
    id: user.id,
    name: user.name,
    admin: user.role === 'admin',
    contact: phone(user)?.slice(-4) || '',
    pending: matches && !!row?.pending,
    verified,
    verified_at: verified ? row.verified_at : null,
    terms: row?.terms ?? null,
    accepted_at: row?.accepted_at ?? null,
    suspended: !!row?.suspended,
    active:
      verified &&
      !row?.suspended &&
      row?.terms === previewVersion &&
      user.status === 'active' &&
      !user.must_change_password,
    keys: [],
    activity: [],
    events: [],
  };
  if (!row) return result;
  result.keys = (
    await c.query(
      'SELECT id,label,prefix,created_at,last_used_at,revoked_at FROM mysteryhub_developers.credentials WHERE user_id=$1 ORDER BY revoked_at IS NULL DESC,created_at DESC LIMIT 30',
      args,
    )
  ).rows;
  result.activity = (
    await c.query(
      "SELECT id,operation,status,prefix,created_at FROM mysteryhub_developers.activity WHERE user_id=$1 AND created_at>now()-interval '30 days' ORDER BY created_at DESC LIMIT 50",
      args,
    )
  ).rows;
  result.events = (
    await c.query(
      'SELECT action,credential,created_at FROM mysteryhub_developers.events WHERE user_id=$1 ORDER BY created_at DESC LIMIT 20',
      args,
    )
  ).rows;
  return result;
}
async function revokeAll(c: PoolClient, id: string) {
  await c.query(
    'UPDATE mysteryhub_developers.credentials SET revoked_at=now(),digest=NULL WHERE user_id=$1 AND revoked_at IS NULL',
    [id],
  );
}
export const developerRouter = Router();
developerRouter.use(
  noStore,
  requireAuth,
  createRateLimiter({ windowMs: 60000, max: 60, key: (req) => req.user!.id, enforceInTests: true }),
);
const writes = createRateLimiter({
  windowMs: 60000,
  max: 12,
  key: (req) => req.user!.id,
  enforceInTests: true,
});
developerRouter.get(
  '/profile',
  endpoint((req) => locked(req, req.user!.id, profile)),
);
developerRouter.post(
  '/verification',
  writes,
  createRateLimiter({ windowMs: 3600000, max: 5, key: (req) => req.user!.id, enforceInTests: true }),
  endpoint((req) =>
    locked(req, req.user!.id, async (c, u) => {
      const p = await profile(c, u);
      check(
        !p.suspended && !p.verified && phone(u),
        403,
        'Check your account phone and verification status.',
      );
      const code = randomBytes(12).toString('hex').toUpperCase();
      await c.query(
        `INSERT INTO mysteryhub_developers.profiles(user_id,contact_digest,challenge,expires_at)
 VALUES($1,$2,$3,now()+interval '2 hours') ON CONFLICT(user_id) DO UPDATE SET
 contact_digest=excluded.contact_digest,challenge=excluded.challenge,expires_at=excluded.expires_at,verified_at=NULL,updated_at=now()`,
        [u.id, digest(u), hash(code)],
      );
      await revokeAll(c, u.id);
      await audit(c, u.id, 'Verification requested');
      return { code };
    }),
  ),
);
developerRouter.post(
  '/activate',
  writes,
  endpoint((req) =>
    locked(req, req.user!.id, async (c, u) => {
      const p = await profile(c, u);
      check(p.verified && !p.suspended, 403, 'A verified contact and eligible account are required.');
      check(
        req.body?.terms === previewVersion && req.body?.accepted === true,
        422,
        'Accept the current preview terms.',
      );
      if (!p.active) {
        await c.query(
          'UPDATE mysteryhub_developers.profiles SET terms=$1,accepted_at=now(),updated_at=now() WHERE user_id=$2',
          [previewVersion, u.id],
        );
        await audit(c, u.id, 'Accepted ' + previewVersion);
      }
      return profile(c, u);
    }),
  ),
);
for (const action of ['create', 'replace', 'revoke']) {
  developerRouter.post(
    '/keys/' + action,
    writes,
    endpoint((req) =>
      locked(req, req.user!.id, async (c, u) => {
        const p = await profile(c, u);
        check(p.active || action === 'revoke', 403, 'Activate your test profile first.');
        if (action !== 'create') {
          const id = req.body?.id;
          check(
            typeof id === 'string' && p.keys.some((k) => k.id === id && !k.revoked_at),
            404,
            'Active key not found.',
          );
          const updated = await c.query(
            'UPDATE mysteryhub_developers.credentials SET revoked_at=now(),digest=NULL WHERE id=$1 AND user_id=$2 AND revoked_at IS NULL',
            [id, u.id],
          );
          check(updated.rowCount, 409, 'Refresh your key list.');
          await audit(c, u.id, 'Key revoked', id);
          if (action === 'revoke') return { ok: true };
        }
        const label = typeof req.body?.label === 'string' ? req.body.label.trim() : '';
        check(
          /^[\p{L}\p{N} ._-]{1,48}$/u.test(label) && !/mh_test_/i.test(label),
          422,
          'Use a short name with letters, numbers, periods, spaces, underscores or hyphens.',
        );
        check(
          action === 'replace' || p.keys.filter((k) => !k.revoked_at).length < 5,
          409,
          'Revoke an unused key first. Five active keys are allowed.',
        );
        const secret = 'mh_test_' + randomBytes(32).toString('base64url');
        const id = randomUUID();
        await c.query(
          'INSERT INTO mysteryhub_developers.credentials(id,user_id,label,prefix,digest) VALUES($1,$2,$3,$4,$5)',
          [id, u.id, label, secret.slice(0, 16), hash(secret)],
        );
        await audit(c, u.id, 'Key created', id);
        return { secret };
      }),
    ),
  );
}

export const developerAdmin = Router();
developerAdmin.use(
  noStore,
  requireAdmin,
  createRateLimiter({ windowMs: 60000, max: 30, key: (req) => req.user!.id, enforceInTests: true }),
);
developerAdmin.get(
  '/',
  endpoint(async () => {
    const db = getPool();
    check(db, 503, 'Database unavailable.');
    return (
      await db.query(
        'SELECT p.user_id,u.name,p.suspended,p.accepted_at FROM mysteryhub_developers.profiles p JOIN users u ON u.id=p.user_id ORDER BY p.updated_at DESC LIMIT 50',
      )
    ).rows;
  }),
);
developerAdmin.post(
  '/inspect',
  endpoint((req) => locked(req, String(req.body?.id), profile)),
);
developerAdmin.post(
  '/verify',
  writes,
  endpoint(async (req) => {
    const { code, sender } = req.body || {};
    check(
      typeof code === 'string' &&
        /^[0-9A-F]{24}$/.test(code) &&
        typeof sender === 'string' &&
        sender.length <= 24,
      422,
      'Enter the contact reference and actual sender number.',
    );
    const db = getPool();
    check(db, 503, 'Database unavailable.');
    const id = (
      await db.query(
        'SELECT user_id FROM mysteryhub_developers.profiles WHERE challenge=$1 AND expires_at>now()',
        [hash(code)],
      )
    ).rows[0]?.user_id;
    check(id && id !== req.user!.id, 409, 'Invalid, expired or self-issued reference.');
    return locked(req, id, async (c, u) => {
      check(
        phone(u) && canonicalGhanaPhone(sender) === phone(u),
        409,
        'The sender does not match the account.',
      );
      const changed = await c.query(
        `UPDATE mysteryhub_developers.profiles SET verified_at=now(),updated_at=now(),challenge=NULL,expires_at=NULL WHERE user_id=$1 AND challenge=$2 AND expires_at>now() AND NOT suspended AND contact_digest=$3`,
        [id, hash(code), digest(u)],
      );
      check(changed.rowCount, 409, 'This request cannot be verified.');
      await audit(c, id, 'Contact verified');
      await AdminAuditStore.record(
        {
          adminUserId: req.user!.id,
          action: 'developer.contact_verified',
          entityType: 'developer',
          entityId: id,
        },
        c,
      );
      return profile(c, u);
    });
  }),
);
developerAdmin.post(
  '/access',
  writes,
  endpoint((req) =>
    locked(req, String(req.body?.id), async (c, u) => {
      const { suspended, reason } = req.body;
      check(
        u.id !== req.user!.id &&
          typeof suspended === 'boolean' &&
          typeof reason === 'string' &&
          reason.trim().length >= 5 &&
          reason.length <= 160 &&
          !/mh_test_/i.test(reason),
        422,
        'Give a reason for changing access.',
      );
      const changed = await c.query(
        'UPDATE mysteryhub_developers.profiles SET suspended=$1,challenge=NULL,expires_at=NULL,updated_at=now() WHERE user_id=$2 AND suspended<>$1',
        [suspended, u.id],
      );
      check(changed.rowCount, 409, 'Refresh developer status.');
      if (suspended) await revokeAll(c, u.id);
      const action = suspended ? 'suspended' : 'restored';
      await audit(c, u.id, 'Access ' + action);
      await AdminAuditStore.record(
        {
          adminUserId: req.user!.id,
          action: 'developer.' + action,
          entityType: 'developer',
          entityId: u.id,
          metadata: { reason },
        },
        c,
      );
      return profile(c, u);
    }),
  ),
);

// Only synthetic reads. A credential digest is never a customer session identifier.
export const developerTest = Router();
developerTest.use(noStore, createRateLimiter({ windowMs: 60000, max: 600, enforceInTests: true }));
for (const operation of Object.keys(testFixtures) as (keyof typeof testFixtures)[]) {
  developerTest.get('/' + operation, async (req, res) => {
    const token = /^Bearer (mh_test_[\w-]{43})$/.exec(req.headers.authorization || '')?.[1];
    const denied = () => res.status(401).json({ error: 'A valid test key is required.' });
    if (!token) {
      denied();
      return;
    }
    const requestId = randomUUID();
    const db = getPool();
    try {
      if (!db) throw new Error();
      const c = await db.connect();
      try {
        await c.query('BEGIN');
        const key = (
          await c.query(
            `SELECT k.id,k.user_id,k.prefix,u.phone,p.contact_digest FROM mysteryhub_developers.credentials k
 JOIN mysteryhub_developers.profiles p ON p.user_id=k.user_id JOIN users u ON u.id=k.user_id
 WHERE k.digest=$1 AND k.revoked_at IS NULL AND NOT p.suspended AND p.verified_at IS NOT NULL AND p.terms=$2
 AND u.status='active' AND NOT u.must_change_password FOR UPDATE OF p,k`,
            [hash(token), previewVersion],
          )
        ).rows[0];
        if (!key || !phone(key) || digest(key) !== key.contact_digest) {
          await c.query('ROLLBACK');
          denied();
          return;
        }
        const recent = await c.query(
          "SELECT 1 FROM mysteryhub_developers.activity WHERE user_id=$1 AND created_at>now()-interval '1 minute' LIMIT 30",
          [key.user_id],
        );
        if (recent.rowCount === 30) {
          await c.query('ROLLBACK');
          res.status(429).set('Retry-After', '60').json({ error: 'Wait one minute before retrying.' });
          return;
        }
        await c.query('UPDATE mysteryhub_developers.credentials SET last_used_at=now() WHERE id=$1', [
          key.id,
        ]);
        await c.query(
          'INSERT INTO mysteryhub_developers.activity(id,user_id,operation,status,prefix) VALUES($1,$2,$3,200,$4)',
          [requestId, key.user_id, operation, key.prefix],
        );
        await c.query(
          `DELETE FROM mysteryhub_developers.activity WHERE id IN (
 (SELECT id FROM mysteryhub_developers.activity WHERE user_id=$1 ORDER BY created_at DESC OFFSET 100)
 UNION ALL (SELECT id FROM mysteryhub_developers.activity WHERE created_at<now()-interval '30 days' ORDER BY created_at LIMIT 100))`,
          [key.user_id],
        );
        await c.query('COMMIT');
        res.set('X-Request-ID', requestId).json({ ...testFixtures[operation], requestId });
      } catch (e) {
        await c.query('ROLLBACK');
        throw e;
      } finally {
        c.release();
      }
    } catch {
      res.status(503).json({ error: 'Test service unavailable.' });
    }
  });
}
