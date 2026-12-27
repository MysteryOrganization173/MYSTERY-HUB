import os, json, http.client
key, intent = os.environ['MH_TEST_KEY'], os.environ['MH_INTENT']

def call(path, data=None):
    c = http.client.HTTPSConnection('mysterybundlehub.com', timeout=15)
    c.request('POST' if data else 'GET', '/api/developers/test/v1/' + path,
              json.dumps(data) if data else None,
              {'Authorization': 'Bearer ' + key, 'Idempotency-Key': intent,
               'Content-Type': 'application/json'})
    r = c.getresponse()
    out = json.load(r)
    c.close()
    if r.status != 200:
        raise RuntimeError(r.status, out.get('code'), out.get('requestId'), out.get('error'))
    return out

item = next(p for p in call('packages')['packages'] if p['available'])
body = dict(package_id=item['id'], version=item['version'], recipient='0241234567')
if call('recipients/check', body)['eligibility_status'] != 'eligible':
    raise RuntimeError('Review recipient')
order = call('orders', body)
print(call('orders/' + order['id']))
