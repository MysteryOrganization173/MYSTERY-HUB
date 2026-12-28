import { decimal, depositFee, money, pesewas } from '../../../shared/developerMoney';
import { samples } from '../../../src/developers/snippets';
import { Script } from 'node:vm';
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

test('GHS amounts preserve integer pesewas through formatting and valid funding inputs', () => {
  for (const [minor, formatted] of [
    [0, 'GH₵0.00'],
    [1, 'GH₵0.01'],
    [409, 'GH₵4.09'],
    [850, 'GH₵8.50'],
    [100000, 'GH₵1,000.00'],
    [-409, '−GH₵4.09'],
  ] as const) {
    assert.equal(money(minor), formatted);
    assert.equal(money(String(minor)), formatted);
  }
  for (const value of [1, 9, 10, 29, 409, 850, 100000, 99999999, 100000000]) {
    assert.equal(pesewas(decimal(value)), value);
  }
  assert.equal(pesewas(' 10.2 '), 1020);
  assert.equal(pesewas('10'), 1000);
  assert.equal(money(1.5), '—');
  assert.equal(money('9007199254740992'), '—');
  for (const invalid of [
    '',
    '0',
    '0.00',
    '-1',
    '+1',
    '1.001',
    '1e2',
    'NaN',
    '1,000',
    'GH₵4.09',
    '1000000.01',
  ])
    assert.equal(pesewas(invalid), null, invalid);
});

test('enabled Mobile Money fees round once in pesewas and never apply to card or manual deposits', () => {
  for (const [amount, expected] of [
    [1, 0],
    [24, 0],
    [25, 1],
    [74, 1],
    [75, 2],
    [409, 8],
    [100000, 2000],
    [100000000, 2000000],
  ]) {
    assert.equal(depositFee(amount, 'mobile_money', true), expected);
    assert.equal(depositFee(amount, 'mobile_money', false), 0);
    assert.equal(depositFee(amount, 'card', true), 0);
    assert.equal(depositFee(amount, 'manual', true), 0);
  }
});

test('generated server examples use documented methods, test routes and only environment credentials', async () => {
  for (let index = 0; index < ops.length; index++) {
    const expected = endpoint(index);
    const code = samples(index);
    for (const language of ['cURL', 'Node.js', 'Python', 'PHP'] as const) {
      const sample = code[language];
      assert.ok(sample.includes(expected.method), language + ' ' + expected.path);
      assert.ok(sample.includes(new URL(expected.url).pathname), language + ' ' + expected.path);
      assert.match(sample, /MH_TEST_KEY/);
      assert.doesNotMatch(sample, /mh_(test|live)_|\/live\//);
      assert.equal(sample.includes('Idempotency-Key'), index === 3);
    }
    if (expected.body) assert.deepEqual(JSON.parse(code.JSON), expected.body);
    else assert.equal(code.JSON, 'No request body');
    // Run the generated Node example with a local recorder. No service, key or network is used.
    let calls = 0;
    const script = new Script('(async()=>{' + code['Node.js'] + '})()');
    await script.runInNewContext({
      process: { env: { MH_TEST_KEY: 'local fixture' } },
      console: { log() {} },
      fetch: async (url: string, options: RequestInit) => {
        calls++;
        assert.equal(url, expected.url);
        assert.equal(options.method, expected.method);
        assert.equal(options.redirect, 'error');
        assert.deepEqual(
          { ...options.headers },
          { Authorization: 'Bearer local fixture', ...expected.headers },
        );
        assert.deepEqual(options.body ? JSON.parse(String(options.body)) : undefined, expected.body);
        return { status: 200, json: async () => expected.response };
      },
    });
    assert.equal(calls, 1);
  }
});

test('Playground templates honor current IDs, page, version, scenario and purchase intent', () => {
  const uuid = 'ec7ecd6b-a181-419a-b286-59ca499a5027';
  const input = { recipient: '0241234567', package_id: 'test_002', version: 23, scenario: 'timeout' };
  const purchase = samples(3, input, 'purchase-101');
  assert.deepEqual(JSON.parse(purchase.JSON), input);
  for (const language of ['cURL', 'Node.js', 'Python', 'PHP'] as const) {
    assert.ok(samples(1, undefined, undefined, 'test_002')[language].includes('/packages/test_002'));
    assert.ok(samples(4, undefined, undefined, uuid)[language].includes('/orders/' + uuid + '/confirm'));
    assert.ok(samples(5, undefined, undefined, uuid)[language].includes('/orders/' + uuid));
    assert.ok(
      samples(7, undefined, undefined, undefined, '?page=2')[language].includes('/transactions?page=2'),
    );
    assert.ok(purchase[language].includes('purchase-101'));
    assert.ok(purchase[language].includes('"version":23'));
    assert.ok(purchase[language].includes('timeout'));
    assert.ok(
      !samples(1, undefined, undefined, 'invalid path', '?page=2&extra=value')[language].includes(
        'invalid path',
      ),
    );
    assert.ok(
      !samples(7, undefined, undefined, undefined, '?page=2&extra=value')[language].includes('extra=value'),
    );
    assert.ok(!samples(3, input, 'invalid key')[language].includes('invalid key'));
  }
});
