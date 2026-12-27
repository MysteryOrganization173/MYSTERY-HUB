import { createHmac, timingSafeEqual } from 'node:crypto';
// Pass the raw request Buffer before JSON parsing. Persist event.id once per environment.
export function verify(raw, headers, secret) {
  const ts = headers['x-mh-timestamp'],
    sig = headers['x-mh-signature'];
  if (
    !secret ||
    !/^\d{10}$/.test(ts) ||
    Math.abs(Date.now() / 1000 - Number(ts)) > 300 ||
    !/^[a-f0-9]{64}$/.test(sig)
  )
    throw Error('Invalid signature or timestamp');
  const mac = createHmac('sha256', secret)
    .update(ts + '.')
    .update(raw)
    .digest();
  if (!timingSafeEqual(mac, Buffer.from(sig, 'hex'))) throw Error('Signature mismatch');
  return JSON.parse(raw.toString('utf8'));
}
