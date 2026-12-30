// Run after building with the legacy flag in either presentation. No live API or database required.
import assert from 'node:assert/strict';
import express from 'express';
import { once } from 'node:events';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createPublicHtmlRouter } from '../server/routes/publicHtml.js';
import { discovery } from '../src/tools/discovery.js';
import { origin } from '../src/tools/registry.js';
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
  assert.doesNotMatch(xml, /\/tools/);
  for (const tool of tools) {
    const response = await get(tool.path);
    assert.equal(response.status, 410);
    assert.match(response.headers.get('x-robots-tag') || '', /noindex/);
    assert.match(readFileSync('dist' + tool.path + '/index.html', 'utf8'), /noindex/);
  }
  assert.equal((await get('/tools/nonexistent')).status, 404);
  assert.equal(existsSync('dist/pdf-assets'), false);
  assert.equal(readdirSync('dist/assets').some(name => /ToolsApp|pdf\.worker/i.test(name)), false);
} finally {
  server.close();
}
