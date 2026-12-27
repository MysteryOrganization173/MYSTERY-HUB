import { test } from 'node:test';
import assert from 'node:assert/strict';
import { downloads, endpoint, ops, scenarios } from '../../../src/developers/contracts';
import { scenarios as supported } from '../../developer/core';
import { developerOperation } from '../../middleware/operatingMode';
import { sign } from '../../developer/hooks';
import { verify } from '../../../src/developers/kit/verify.mjs';

test('every documented operation uses the actual route allowlist and the collection has no key', () => {
  const kit = downloads();
  const spec = kit['openapi.json'];
  const collection = kit['postman.json'];
  assert.deepEqual(scenarios, supported);
  assert.equal(kit['environment.json'].values.find((v) => v.key === 'testKey')?.value, '');
  assert.equal(Object.values(spec.paths).flatMap((p) => Object.keys(p)).length, 14);
  ops.forEach((_, i) => {
    const { method, url, path, body } = endpoint(i);
    for (const env of ['test', 'live'])
      assert.ok(developerOperation(method, new URL(url).pathname.replace('/test/', '/' + env + '/')));
    assert.equal(collection.item[i].request.method, method);
    assert.ok(spec.paths['/' + path][method.toLowerCase()]);
    if (body)
      assert.deepEqual(JSON.parse(collection.item[i].request.body!.raw.replace('{{version}}', '1')), body);
  });
});
test('downloaded verifier accepts authentic raw bytes and rejects tampering or stale signatures', () => {
  const ts = String(Math.floor(Date.now() / 1000));
  const raw = Buffer.from('{"sample": true}');
  const secret = 'fixture';
  const headers = { 'x-mh-timestamp': ts, 'x-mh-signature': sign(secret, ts, raw.toString()) };
  assert.equal(verify(raw, headers, secret).sample, true);
  assert.throws(() => verify(Buffer.from('{}'), headers, secret));
  assert.throws(() => verify(raw, headers, 'other'));
  const old = '1000000000';
  assert.throws(() =>
    verify(raw, { 'x-mh-timestamp': old, 'x-mh-signature': sign(secret, old, raw.toString()) }, secret),
  );
});
