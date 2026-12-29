import { previewVersion } from '../../shared/developerPreview.js';
import { createHmac, randomUUID } from 'node:crypto';
import { resolve4 } from 'node:dns/promises';
import { isIP } from 'node:net';
import { request } from 'node:https';
import { getPool } from '../db/connection.js';
import { ensure, gates, transaction, eventTypes, type Context } from './core.js';

export function destination(input: string) {
  let url: URL | undefined;
  try {
    url = new URL(input);
  } catch {}
  ensure(
    typeof input === 'string' &&
      input.length <= 512 &&
      url?.protocol === 'https:' &&
      !url.port &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash &&
      !isIP(url.hostname) &&
      /^[a-z0-9.-]+\.[a-z]{2,}$/.test(url.hostname) &&
      !/(^|\.)(localhost|local|internal|arpa|invalid|test|example)$/.test(url.hostname),
    422,
    'invalid_endpoint',
    'Use a public HTTPS hostname on port 443 with no credentials, query or fragment.',
  );
  return url;
}
export function publicAddress(ip: string) {
  if (isIP(ip) !== 4) return false;
  const [a, b] = ip.split('.').map(Number);
  return !(
    [0, 10, 127].includes(a) ||
    a >= 224 ||
    (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && [0, 88, 168].includes(b)) ||
    (a === 198 && [18, 19, 51].includes(b)) ||
    (a === 203 && b === 0) ||
    ip === '168.63.129.16'
  );
}
const secret = (id: string) =>
  createHmac('sha256', process.env.DEVELOPER_HOOK_MASTER!)
    .update('developer:' + id)
    .digest('hex');
export async function subscribe(ctx: Context, b: any) {
  let hook = null;
  if (b.url) {
    ensure(
      gates().hooks,
      403,
      'delivery_disabled',
      'Outbound delivery requires a configured signing service.',
    );
    const url = destination(b.url);
    ensure(
      Array.isArray(b.events) &&
        b.events.length > 0 &&
        b.events.length <= eventTypes.length &&
        b.events.every((e: string) => eventTypes.includes(e)),
      422,
      'events',
      'Select valid events.',
    );
    hook = { id: randomUUID(), url: url.href, events: b.events, created: new Date().toISOString() };
  }
  await ctx.c.query('UPDATE mysteryhub_developers.accounts SET hook=$1 WHERE owner=$2 AND environment=$3', [
    hook,
    ctx.owner,
    ctx.env,
  ]);
  await ctx.c.query(
    "UPDATE mysteryhub_developers.deliveries SET state='cancelled',next_try=NULL WHERE owner=$1 AND environment=$2 AND next_try IS NOT NULL",
    [ctx.owner, ctx.env],
  );
  return hook ? { secret: secret(hook.id) } : {};
}
export function sign(key: string, timestamp: string, body: string) {
  return createHmac('sha256', key)
    .update(timestamp + '.' + body)
    .digest('hex');
}
type Transport = (url: URL, body: string, headers: Record<string, string>) => Promise<string>;
async function send(d: any, transport?: Transport) {
  const url = destination(d.hook.url);
  const body = JSON.stringify({
    id: d.id,
    event: d.event,
    environment: d.environment,
    created_at: d.created_at,
    reference: d.reference,
    data: d.payload,
  });
  if (Buffer.byteLength(body) > 16384) return 'Payload too large';
  const ts = String(Math.floor(Date.now() / 1000));
  const headers = {
    'Content-Type': 'application/json',
    'X-MH-Timestamp': ts,
    'X-MH-Signature': sign(secret(d.subscription), ts, body),
  };
  if (transport) return transport(url, body, headers);
  return transmit(url, body, headers);
}
async function transmit(url: URL, body: string, headers: Record<string, string>) {
  const addresses = await Promise.race([
    resolve4(url.hostname),
    new Promise<never>((_, reject) => setTimeout(reject, 3000).unref()),
  ]);
  if (!addresses.length || !addresses.every(publicAddress)) return 'Destination restricted';
  return new Promise<string>((resolve) => {
    const req = request(
      {
        method: 'POST',
        hostname: addresses[0],
        servername: url.hostname,
        path: url.pathname,
        port: 443,
        agent: false,
        rejectUnauthorized: true,
        maxHeaderSize: 8192,
        headers: {
          Host: url.hostname,
          ...headers,
          'Content-Length': Buffer.byteLength(body),
        },
      },
      (res) => {
        resolve('HTTP ' + res.statusCode);
        res.destroy();
      },
    );
    const timer = setTimeout(() => req.destroy(new Error('Timeout')), 5000);
    req.on('close', () => clearTimeout(timer));
    req.on('error', () => resolve('Transport error'));
    req.end(body);
  });
}
export async function deliver(transport?: Transport) {
  const g = gates();
  if (!g.hooks) return;
  const d = await transaction(async (c) => {
    const row = (
      await c.query(
        `SELECT d.*,a.hook FROM mysteryhub_developers.deliveries d JOIN mysteryhub_developers.accounts a USING(owner,environment)
 JOIN mysteryhub_developers.profiles p ON p.user_id=a.owner JOIN users u ON u.id=a.owner
 WHERE d.next_try<=now() AND d.state IN ('queued','sending') AND p.terms=$1
 AND (d.environment='test' OR ($2 AND a.terms=$3 AND a.membership NOT IN ('suspended','revoked') AND ($4 OR a.membership='approved')))
 AND d.subscription IS NOT NULL AND d.epoch=a.epoch AND NOT p.suspended AND p.verified_at IS NOT NULL
 AND (u.password_changed_at IS NULL OR u.password_changed_at<=(a.hook->>'created')::timestamptz) AND u.status='active' AND NOT u.must_change_password AND a.hook->>'id'=d.subscription::text
 ORDER BY d.next_try LIMIT 1 FOR UPDATE OF d SKIP LOCKED`,
        [previewVersion, g.live, g.terms ?? null, g.mode === 'general'],
      )
    ).rows[0];
    if (!row) return;
    await c.query(
      "UPDATE mysteryhub_developers.deliveries SET attempts=attempts+1,state='sending',next_try=now()+interval '1 minute' WHERE id=$1",
      [row.id],
    );
    return row;
  });
  if (!d) return;
  const result =
    d.attempts >= 5 ? 'Attempts exhausted' : await send(d, transport).catch(() => 'Destination unavailable');
  const state = /^HTTP 2/.test(result) ? 'delivered' : d.attempts >= 4 ? 'failed' : 'queued';
  await getPool()!.query(
    `UPDATE mysteryhub_developers.deliveries SET state=$1,last_result=$2,
    attempt_history=(CASE WHEN jsonb_array_length(attempt_history)>=25 THEN attempt_history - 0 ELSE attempt_history END)
      ||jsonb_build_array(jsonb_build_object('at',clock_timestamp(),'attempt',attempts,'result',$2::text)),next_try=CASE WHEN $1='queued' THEN now()+($3*interval '1 second') END WHERE id=$4 AND state='sending' AND attempts=$5`,
    [state, result, 30 * 4 ** d.attempts, d.id, d.attempts + 1],
  );
}
