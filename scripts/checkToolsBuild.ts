// Run after an explicitly enabled build in either presentation. No live API or database required.
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPublicHtmlRouter } from '../server/routes/publicHtml.js';
import { discovery } from '../src/tools/discovery.js';
import { head, origin } from '../src/tools/registry.js';
if (process.env.VITE_WEBSITE_PRESENTATION === 'DATA_ONLY_WEBSITE') {
  assert.equal(readFileSync('dist/sitemap.xml', 'utf8'), discovery({
    VITE_WEBSITE_PRESENTATION: 'DATA_ONLY_WEBSITE', VITE_TOOLS_ENABLED: 'true',
  }).sitemap);
}
process.env.VITE_WEBSITE_PRESENTATION = 'FULL_WEBSITE';
const { paths, tools } = discovery({
  VITE_WEBSITE_PRESENTATION: 'FULL_WEBSITE',
  VITE_TOOLS_ENABLED: 'true',
});
const app = express();
let mode = 'FULL_PLATFORM';
app.use((_req, res, next) => {
  res.locals.operatingStatus = { mode, revision: 'fixture' };
  next();
});
app.use(createPublicHtmlRouter(resolve('dist')));
const server = app.listen(0, '127.0.0.1');
try {
  await once(server, 'listening');
  const address = server.address();
  assert(address && typeof address !== 'string');
  const get = (path: string) => fetch('http://127.0.0.1:' + address.port + path);
  const xml = await (await get('/sitemap.xml')).text();
  assert.deepEqual(
    [...xml.matchAll(/<loc>(.*?)<\/loc>/g)].map((m) => m[1]),
    paths.map((p) => origin + p),
  );
  const titles = new Set<string>();
  for (const tool of tools) {
    const response = await get(tool.path);
    assert.equal(response.status, 200);
    for (const html of [await response.text(), readFileSync('dist' + tool.path + '/index.html', 'utf8')]) {
      assert.equal(html.match(/<title>/g)?.length, 1);
      titles.add(html.match(/<title>(.*?)<\/title>/)![1]);
      assert.ok(html.includes('rel="canonical" href="' + head(tool).url + '"'));
      assert.ok(html.includes('property="og:url" content="' + head(tool).url + '"'));
      assert.match(html, /<meta name="description" content=".{35,}/);
      assert.doesNotMatch(html, /name="robots" content="noindex/);
      assert.equal(html.match(/<h1[^>]*>(.*?)<\/h1>/)?.[1], tool.name);
      assert.ok(readFileSync('render.yaml', 'utf8').includes('source: ' + tool.path + '\n'));
      assert.ok(readFileSync('dist/_redirects', 'utf8').includes(tool.path + '   ' + tool.path + '/index.html'));
      assert.ok(html.includes('<a href="/tools/'));
      for (const match of html.matchAll(/<script[^>]+type="application\/ld\+json">([\s\S]*?)<\/script>/g))
        JSON.parse(match[1]);
    }
  }
  assert.equal(titles.size, tools.length);
  assert.equal((await get('/tools/nonexistent')).status, 404);
  mode = 'DATA_ONLY';
  assert.equal((await get('/tools')).status, 200);
  process.env.VITE_WEBSITE_PRESENTATION = 'DATA_ONLY_WEBSITE';
  for (const tool of tools) assert.equal((await get(tool.path)).status, 200);
  assert.equal(await (await get('/sitemap.xml')).text(), discovery({
    VITE_WEBSITE_PRESENTATION: 'DATA_ONLY_WEBSITE', VITE_TOOLS_ENABLED: 'true',
  }).sitemap);
  process.env.VITE_TOOLS_ENABLED = 'false';
  assert.equal((await get('/tools')).status, 503);
  assert.equal((await get('/tools/merge-pdf/index.html')).status, 503);
  assert.doesNotMatch(await (await get('/sitemap.xml')).text(), /tools/);
  console.log(
    tools.length +
      ' static and Express routes verified, ' +
      paths.length +
      ' eligible URLs. Restricted mode verified.',
  );
} finally {
  server.close();
}
