import { eligibleRow } from '../developer/access.js';
import { directory } from '../developer/directory.js';
import { apiV1, logRequest } from '../developer/api.js';
import { account, ApiProblem, environment, gates, requireLive } from '../developer/core.js';
import { adminAction, consoleAction } from '../developer/operations.js';
import { initialize, verifyDeposit } from '../developer/funding.js';
import { verifyPassword } from '../utils/crypto.js';
import { developerOtpProvider, OtpProviderError } from '../sms/developerOtp.js';
import { visitorKey } from '../utils/visitorKey.js';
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
      res.status(e instanceof Failure || e instanceof ApiProblem ? e.status : 503).json({
        ...(e instanceof ApiProblem
          ? {
              code: e.code,
              ...('requestId' in e ? { requestId: e.requestId, environment: 'test', success: false } : {}),
            }
          : {}),
        error:
          e instanceof Failure || e instanceof ApiProblem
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
async function profile(c: PoolClient, user: UserRecord, brief = false): Promise<DeveloperProfile> {
  const args = [user.id];
  const row = (
    await c.query(
      'SELECT *,expires_at>now() AS pending FROM mysteryhub_developers.profiles WHERE user_id=$1',
      args,
    )
  ).rows[0];
  const matches = !!phone(user) && row?.contact_digest === digest(user);
  const verified = matches && !!row?.verified_at;
  const otp =
    !verified && phone(user)
      ? (
          await c.query(
            `
    SELECT state,attempts,ceil(extract(epoch FROM created_at+interval '60 seconds'-now()))::int AS wait,
      created_at>now()-interval '5 minutes' AS current
    FROM mysteryhub_developers.otp_requests WHERE user_id=$1 AND contact_digest=$2 AND created_at>now()-interval '24 hours'
    ORDER BY created_at DESC LIMIT 1`,
            [user.id, digest(user)],
          )
        ).rows[0]
      : null;
  const result: DeveloperProfile = {
    id: user.id,
    name: user.name,
    admin: user.role === 'admin',
    contact: phone(user)?.slice(-4) || '',
    sms: {
      available: developerOtpProvider.ready(),
      resendIn: Math.max(0, otp?.wait ?? 0),
      pending: otp?.state === 'sent' && otp.current && otp.attempts < 5,
    },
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
  if (!row || brief) return result;
  if (gates().keys && result.active) {
    const commercial = (
      await c.query(
        "SELECT membership FROM mysteryhub_developers.accounts WHERE owner=$1 AND environment='live' AND terms=$2",
        [user.id, gates().terms],
      )
    ).rows[0];
    result.liveIssuance = !!commercial && eligibleRow(commercial);
  }
  if (user.password_changed_at)
    await c.query(
      'UPDATE mysteryhub_developers.credentials SET revoked_at=now(),digest=NULL WHERE user_id=$1 AND created_at<$2 AND revoked_at IS NULL',
      [user.id, user.password_changed_at],
    );
  result.keys = (
    await c.query(
      'SELECT id,label,environment,prefix,created_at,last_used_at,revoked_at FROM mysteryhub_developers.credentials WHERE user_id=$1 ORDER BY revoked_at IS NULL DESC,created_at DESC LIMIT 30',
      args,
    )
  ).rows;
  result.activity = (
    await c.query(
      "SELECT id,environment,operation,status,prefix,created_at,duration_ms,code,order_id FROM mysteryhub_developers.activity WHERE user_id=$1 AND created_at>now()-interval '30 days' ORDER BY created_at DESC LIMIT 50",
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
const smsRequests = createRateLimiter({
  windowMs: 60_000,
  max: 25,
  key: (req) => req.user!.id,
  enforceInTests: true,
});
developerRouter.post(
  '/verification/sms',
  smsRequests,
  endpoint(async (req) => {
    check(
      developerOtpProvider.ready(),
      503,
      'SMS verification is temporarily unavailable. Use support if needed.',
    );
    const destination = await locked(req, req.user!.id, async (c, u) => {
      const p = await profile(c, u);
      const number = phone(u);
      check(number && !p.verified && !p.suspended, 409, 'Review your verification status.');
      const contact = digest(u);
      const address = hash('developer-otp-ip:' + (process.env.RENDER === 'true' ? visitorKey(req) : req.ip));
      // Serialize durable reservations across replicas. The provider call runs after commit.
      await c.query('SELECT pg_advisory_xact_lock(84216120)');
      const usage = (
        await c.query(
          `
        SELECT count(*)::int AS total,
          count(*) FILTER (WHERE user_id=$1)::int AS account,
          count(*) FILTER (WHERE contact_digest=$2)::int AS phone,
          count(*) FILTER (WHERE ip_digest=$3)::int AS address,
          bool_or((user_id=$1 OR contact_digest=$2) AND
            (created_at>now()-interval '60 seconds' OR checking_until>now())) AS cooling,
          bool_or(contact_digest=$2 AND user_id<>$1 AND created_at>now()-interval '5 minutes') AS other_account
        FROM mysteryhub_developers.otp_requests WHERE created_at>now()-interval '24 hours'`,
          [u.id, contact, address],
        )
      ).rows[0];
      check(!usage.cooling && !usage.other_account, 429, 'Wait before requesting another code.');
      check(
        usage.total < 30 && usage.account < 3 && usage.phone < 3 && usage.address < 10,
        429,
        'SMS request limit reached. Try again later or use support.',
      );
      await c.query(
        "DELETE FROM mysteryhub_developers.otp_requests WHERE created_at<now()-interval '7 days'",
      );
      // A provider OTP is addressed by phone, so every resend supersedes the previous local challenge.
      await c.query(
        "UPDATE mysteryhub_developers.otp_requests SET state='closed' WHERE user_id=$1 AND state IN ('sending','sent')",
        [u.id],
      );
      const id = randomUUID();
      await c.query(
        'INSERT INTO mysteryhub_developers.otp_requests(id,user_id,contact_digest,ip_digest) VALUES($1,$2,$3,$4)',
        [id, u.id, contact, address],
      );
      await c.query(
        `
        INSERT INTO mysteryhub_developers.profiles(user_id,contact_digest) VALUES($1,$2)
        ON CONFLICT(user_id) DO UPDATE SET challenge=NULL,expires_at=NULL,contact_digest=$2,
          verified_at=NULL,updated_at=now()`,
        [u.id, contact],
      );
      await revokeAll(c, u.id);
      await audit(c, u.id, 'SMS verification requested');
      return { id, number };
    });
    try {
      await developerOtpProvider.send(destination.number, async () => {
        const current = await getPool()!.query(
          `
          SELECT 1 FROM mysteryhub_developers.otp_requests WHERE id=$1 AND state='sending'
          AND created_at>clock_timestamp()-interval '30 seconds'`,
          [destination.id],
        );
        check(current.rowCount, 409, 'Verification details changed. Request another code.');
      });
    } catch (err) {
      await getPool()!.query(
        "UPDATE mysteryhub_developers.otp_requests SET state='failed',failure=$2 WHERE id=$1 AND state='sending'",
        [destination.id, err instanceof OtpProviderError ? err.reason : 'unavailable'],
      );
      throw new Failure(
        503,
        'We couldn’t send a verification code. Please try again later or use WhatsApp support.',
      );
    }
    const sent = await getPool()!.query(
      "UPDATE mysteryhub_developers.otp_requests SET state='sent' WHERE id=$1 AND state='sending'",
      [destination.id],
    );
    check(sent.rowCount, 409, 'Your verification details changed. Refresh the console.');
    return { sent: true };
  }),
);

developerRouter.post(
  '/verification/confirm',
  smsRequests,
  endpoint(async (req) => {
    const code = req.body?.code;
    check(typeof code === 'string' && /^\d{6}$/.test(code), 422, 'Enter the six-digit code from your SMS.');
    const attempt = await locked(req, req.user!.id, async (c, u) => {
      const p = await profile(c, u);
      const number = phone(u);
      check(number && !p.verified && !p.suspended, 409, 'Review your verification status.');
      const otp = (
        await c.query(
          `
        SELECT id,attempts,created_at>clock_timestamp()-interval '5 minutes' AS current,
          checking_until>clock_timestamp() AS checking
        FROM mysteryhub_developers.otp_requests WHERE user_id=$1 AND contact_digest=$2 AND state='sent'
        ORDER BY created_at DESC LIMIT 1 FOR UPDATE`,
          [u.id, digest(u)],
        )
      ).rows[0];
      check(otp?.current, 422, 'The code expired or is unavailable. Request a new code.');
      check(!otp.checking, 409, 'A code is already being checked.');
      check(otp.attempts < 5, 429, 'Too many attempts. Request a new code.');
      await c.query(
        `
        UPDATE mysteryhub_developers.otp_requests SET attempts=attempts+1,
          checking_until=clock_timestamp()+interval '15 seconds' WHERE id=$1`,
        [otp.id],
      );
      return { id: otp.id, number, count: otp.attempts + 1 };
    });
    let providerResult;
    try {
      providerResult = await developerOtpProvider.verify(attempt.number, code);
    } catch {
      providerResult = 'unavailable';
    }
    const result = await locked(req, req.user!.id, async (c, u) => {
      // A resend, contact edit, suspension or lease expiry makes this provider result stale.
      const current = await c.query(
        `
        UPDATE mysteryhub_developers.otp_requests SET checking_until=NULL,
          state=CASE WHEN $4 IN ('ok','expired') THEN 'closed' ELSE state END
        WHERE id=$1 AND user_id=$2 AND contact_digest=$3 AND state='sent' AND attempts=$5
          AND checking_until>clock_timestamp() AND created_at>clock_timestamp()-interval '5 minutes'`,
        [attempt.id, u.id, digest(u), providerResult, attempt.count],
      );
      if (!current.rowCount) return 'expired';
      if (providerResult === 'wrong') return attempt.count === 5 ? 'limit' : 'wrong';
      if (providerResult !== 'ok') return providerResult;
      const verified = await c.query(
        `
        UPDATE mysteryhub_developers.profiles SET verified_at=clock_timestamp(),challenge=NULL,expires_at=NULL,updated_at=now()
        WHERE user_id=$1 AND verified_at IS NULL AND NOT suspended AND contact_digest=$2`,
        [u.id, digest(u)],
      );
      if (!verified.rowCount) return 'expired';
      await audit(c, u.id, 'Contact verified by SMS');
      return 'ok';
    });
    if (result === 'unavailable') throw new Failure(503, 'SMS verification is temporarily unavailable.');
    if (result === 'limit') throw new Failure(429, 'Too many attempts. Request a new code.');
    if (result !== 'ok')
      throw new Failure(
        422,
        result === 'expired' ? 'The code expired. Request a new code.' : 'That code does not match.',
      );
    return { verified: true };
  }),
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
        check(gates().registration, 403, 'New developer registration is paused.');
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
        const env = environment(req.body?.environment ?? 'test');
        if (env === 'live' && action !== 'revoke') {
          check(gates().keys, 403, 'Live key issuance is paused.');
          requireLive(await account(c, u.id, env));
          await stepUp(req.body, u);
        }
        if (action !== 'create') {
          const id = req.body?.id;
          check(
            typeof id === 'string' &&
              p.keys.some((k) => k.id === id && k.environment === env && !k.revoked_at),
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
          /^[\p{L}\p{N} ._-]{1,48}$/u.test(label) && !/mh_(test|live)_/i.test(label),
          422,
          'Use a short name with letters, numbers, periods, spaces, underscores or hyphens.',
        );
        check(
          action === 'replace' || p.keys.filter((k) => k.environment === env && !k.revoked_at).length < 5,
          409,
          'Revoke an unused key first. Five active keys are allowed.',
        );
        const secret = 'mh_' + env + '_' + randomBytes(32).toString('base64url');
        const id = randomUUID();
        await c.query(
          'INSERT INTO mysteryhub_developers.credentials(id,user_id,label,prefix,digest,environment) VALUES($1,$2,$3,$4,$5,$6)',
          [id, u.id, label, secret.slice(0, 16), hash(secret), env],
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
      await c.query(
        "UPDATE mysteryhub_developers.otp_requests SET state='closed' WHERE user_id=$1 AND state IN ('sending','sent')",
        [id],
      );
      await audit(c, id, 'Contact verified by support');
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
      const {
        suspended,
        reason = suspended
          ? 'Administrator suspended developer access and revoked keys.'
          : 'Administrator restored developer access.',
      } = req.body;
      check(
        u.id !== req.user!.id &&
          typeof suspended === 'boolean' &&
          typeof reason === 'string' &&
          reason.trim().length >= 1 &&
          reason.length <= 160 &&
          !/mh_(test|live)_/i.test(reason),
        422,
        'Select another developer and provide valid access settings.',
      );
      const changed = await c.query(
        'UPDATE mysteryhub_developers.profiles SET suspended=$1,challenge=NULL,expires_at=NULL,updated_at=now() WHERE user_id=$2 AND suspended<>$1',
        [suspended, u.id],
      );
      check(changed.rowCount, 409, 'Refresh developer status.');
      if (suspended) {
        await revokeAll(c, u.id);
        await c.query('UPDATE mysteryhub_developers.accounts SET hook=NULL WHERE owner=$1', [u.id]);
        await c.query(
          "UPDATE mysteryhub_developers.deliveries SET state='cancelled',next_try=NULL WHERE owner=$1 AND next_try IS NOT NULL",
          [u.id],
        );
        await c.query(
          "UPDATE mysteryhub_developers.otp_requests SET state='closed' WHERE user_id=$1 AND state IN ('sending','sent')",
          [u.id],
        );
      }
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

async function stepUp(body: any, user: UserRecord) {
  check(
    typeof body.password === 'string' &&
      body.password.length <= 128 &&
      (await verifyPassword(body.password, user.password_hash)),
    403,
    'Confirm your current password.',
  );
}
developerRouter.post(
  '/workspace',
  endpoint(async (req) => {
    const b = req.body || {};
    const result = await locked(req, req.user!.id, async (c, u) => {
      check((await profile(c, u, true)).active, 403, 'Activate your profile.');
      const env = environment(b.env);
      if (env === 'live' && ['deposit', 'policy', 'hook', 'terms', 'sample', 'replay'].includes(b.action))
        await stepUp(b, u);
      const ctx = await account(c, u.id, env);
      if (b.action === 'verify_payment') {
        check(env === 'live', 403, 'Live payment only.');
        return { verify: true };
      }
      if (b.action === 'deposit' && env === 'live' && b.method !== 'manual')
        check(u.email, 422, 'Add an email address in your account.');
      if (b.action === 'play' && env === 'test') {
        const requestId = randomUUID(),
          start = Date.now();
        const operation =
          b.route === 'confirm'
            ? 'orders/id/confirm'
            : b.route === 'lookup'
              ? 'orders/id'
              : b.route === 'package'
                ? 'packages/id'
                : b.route;
        await c.query('SAVEPOINT play_request');
        let data: any, problem: ApiProblem | undefined;
        try {
          data = await consoleAction(ctx, b);
        } catch (e) {
          if (!(e instanceof ApiProblem) || e.code === 'play') throw e;
          await c.query('ROLLBACK TO SAVEPOINT play_request');
          problem = e;
        }
        await logRequest(c, u.id, 'Playground', requestId, operation, problem?.status ?? 200, env);
        await c.query(
          'UPDATE mysteryhub_developers.activity SET duration_ms=$2,code=$3,order_id=$4 WHERE id=$1',
          [requestId, Date.now() - start, problem?.code, data?.financial ? data.id : null],
        );
        if (problem) return { playError: problem, requestId };
        return { ...data, success: true, environment: env, requestId };
      }
      const data = await consoleAction(ctx, b);
      if (['hook', 'policy', 'terms', 'reset', 'deposit', 'transfer'].includes(b.action))
        await audit(c, u.id, env + ' ' + b.action + (b.action === 'policy' ? ' ' + b.policy : ''));
      return data;
    });
    if (result.playError) throw Object.assign(result.playError, { requestId: result.requestId });
    if (b.action === 'verify_payment') return verifyDeposit(b.id, req.user!.id);
    if (b.action === 'deposit' && b.env === 'live' && result.method !== 'manual')
      return initialize(result, req.user!.email);
    return result;
  }),
);
developerAdmin.post(
  '/operations',
  endpoint((req) =>
    locked(req, req.user!.id, async (c, u) => {
      const b = req.body || {};
      if (b.action === 'directory') return directory(c, u, b);
      const readOnly =
        ['summary', 'commercialList', 'commercialDetail', 'investigations'].includes(b.action) ||
        (b.action === 'finance' && b.mode === 'inspect');
      if (b.env === 'live' && !readOnly) await stepUp(b, u);
      return adminAction(c, u.id, b);
    }),
  ),
);
export const developerTest = apiV1('test');
export const developerLive = apiV1('live');
