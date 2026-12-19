import {dataOnlySocialHead} from '../../src/utils/socialMetadata.js';
import express from 'express';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { injectSocialHead } from '../../src/utils/socialHtml.js';
import { resolvePublicSocialMetadata, publicMetadataReaders, type PublicMetadataReaders } from '../services/publicSocialMetadata.js';

export { injectSocialHead };

/** People and crawlers get the same HTML. Mount after API/webhook routers.
 * This does not activate routing on Render's separate static frontend; see the release guide.
 */
export function createPublicHtmlRouter(distDirectory: string, readers: PublicMetadataReaders = publicMetadataReaders) {
  const router = express.Router();
  const index = readFileSync(path.join(distDirectory, 'index.html'), 'utf8');
  router.use('/api', (_req, res) => { res.status(404).set('Cache-Control', 'no-store').json({ error: 'API route not found.' }); });
  const staticFiles = express.static(distDirectory, { index: false, redirect: false, dotfiles: 'deny', setHeaders(res, file) {
    res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  } });
  // Generated entry HTML still needs query-aware preview/noindex policy on the web service.
  router.use((req, res, next) => ['/index.html', '/app/index.html'].includes(req.path) ? next() : staticFiles(req, res, next));
  router.get('*', async (req, res) => {
    res.set('Cache-Control', 'no-store').set('X-Content-Type-Options', 'nosniff');
    if ((/\.[^/]+$/.test(req.path) && !req.path.endsWith('/index.html')) || req.path.startsWith('/assets/')) {
      res.status(404).type('text').send('Not found'); return;
    }
    try {
      const dataPage = req.path.toLowerCase().split('/')[1];
      const page = dataPage==='results-checkers' ? 'orders' : dataPage==='data'||dataPage==='help'||dataPage==='orders'||dataPage==='admin' ? dataPage : 'home';
      const { head, status, customerSite } = res.locals.operatingStatus?.mode==='DATA_ONLY' ?
        {head:dataOnlySocialHead(page),status:200,customerSite:false} : await resolvePublicSocialMetadata(req.originalUrl, readers);
      const provisional=res.locals.operatingStatus?.provisionalRecovery===true;
      if (head.noindex||provisional) res.set('X-Robots-Tag', 'noindex, nofollow');
      const html=injectSocialHead(index, head, customerSite);
      res.status(status).type('html').send(provisional
        ?html.replace('<head>','<head><meta name="mysteryhub-provisional-recovery" content="true">')
        :html);
    } catch {
      // Never serve stale owner/product metadata or leak internal errors/PII in responses or logs.
      res.status(503).set('Retry-After', '30').type('html').send('<!doctype html><html><head><meta name="robots" content="noindex"><title>Page temporarily unavailable</title></head><body>Please try again shortly.</body></html>');
    }
  });
  return router;
}
