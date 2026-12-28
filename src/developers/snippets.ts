import { endpoint, root } from './contracts';
// Only trusted endpoint definitions and validated path segments reach templates.
export function samples(index: number, payload?: object, key = 'demo-purchase-001', id?: string, query = '') {
  const e = endpoint(index);
  const method = e.method;
  const url = id && /^[a-zA-Z0-9_-]{1,64}$/.test(id) ? root + '/' + e.path.replace(/\{\w+\}/, id) : e.url;
  const target = url + (/^[?]page=\d+$/.test(query) ? query : '');
  const json = e.body ? JSON.stringify(payload || e.body).replaceAll("'", '\\u0027') : '';
  const intent = index === 3 && /^[A-Za-z0-9._-]{8,96}$/.test(key) ? key : '';
  const headers = ['Content-Type: application/json', ...(intent ? ['Idempotency-Key: ' + intent] : [])];
  const extra = JSON.stringify(Object.fromEntries(headers.map((h) => h.split(': '))));
  return {
    cURL: `curl -X ${method} "${target}" -H "Authorization: Bearer $MH_TEST_KEY" ${headers.map((h) => '-H "' + h + '"').join(' ')}${json ? " -d '" + json + "'" : ''}`,
    'Node.js': `const result = await fetch('${target}', {
  method: '${method}', redirect: 'error',
  headers: {
    Authorization: 'Bearer ' + process.env.MH_TEST_KEY,
    ...${extra}
  }${json ? ',\n  body: JSON.stringify(' + json + ')' : ''}
})
console.log(result.status, await result.json())`,
    Python: `import os, http.client, json
conn = http.client.HTTPSConnection('mysterybundlehub.com', timeout=15)
headers = ${extra}
headers['Authorization'] = 'Bearer ' + os.environ['MH_TEST_KEY']
conn.request('${method}', '${target.replace('https://mysterybundlehub.com', '')}',
             ${json ? "r'" + json + "'" : 'None'}, headers)
res = conn.getresponse()
print(res.status, json.load(res))
conn.close()`,
    PHP: `<?php
$ch = curl_init('${target}');
curl_setopt_array($ch, [
  CURLOPT_CUSTOMREQUEST => '${method}',
  CURLOPT_RETURNTRANSFER => true,
  CURLOPT_TIMEOUT => 15,
  CURLOPT_HTTPHEADER => [
    'Authorization: Bearer ' . getenv('MH_TEST_KEY'),
    ${headers.map((h) => "'" + h + "'").join(',\n    ')}
  ]${json ? ",\n  CURLOPT_POSTFIELDS => '" + json.replaceAll('\\', '\\\\') + "'" : ''}
]);
echo curl_exec($ch);`,
    JSON: json ? JSON.stringify(JSON.parse(json), null, 2) : 'No request body',
  };
}
export function download(file: string, value: unknown) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([JSON.stringify(value, null, 2)], { type: 'application/json' }));
  a.download = file + '.json';
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1500);
}
