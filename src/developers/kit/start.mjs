const { MH_TEST_KEY, MH_INTENT } = process.env;
if (!MH_TEST_KEY || !MH_INTENT) throw Error('Set MH_TEST_KEY and MH_INTENT');
async function call(path, data) {
  const response = await fetch('https://mysterybundlehub.com/api/developers/test/v1/' + path, {
    method: data ? 'POST' : 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(15000),
    headers: {
      Authorization: 'Bearer ' + MH_TEST_KEY,
      'Content-Type': 'application/json',
      'Idempotency-Key': MH_INTENT,
    },
    body: JSON.stringify(data),
  });
  const out = await response.json();
  if (!response.ok) throw Error([response.status, out.code, out.requestId, out.error].join(' '));
  return out;
}
const { packages } = await call('packages');
const { id, version } = packages.find((p) => p.available);
const body = { package_id: id, version, recipient: '0241234567' };
const check = await call('recipients/check', body);
if (check.eligibility_status !== 'eligible') throw Error('Review recipient');
const order = await call('orders', body);
console.log(await call('orders/' + order.id));
