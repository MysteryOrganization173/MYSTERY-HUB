import { discovery,toolsHtml } from '../../src/tools/discovery.js';
import { directory,resolveTool } from '../../src/tools/registry.js';
import { websitePresentation } from '../services/websitePresentation.js';
import { operatingStatus } from '../services/operatingMode.js';
import { existsSync } from 'node:fs';
import { websiteInformationPath } from '../../shared/websitePresentation.js';
import { developerPath, pageNames } from '../../src/developers/routes.js';
import {dataOnlySocialHead, pageIndexingHead} from '../../src/utils/socialMetadata.js';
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
  // Only advertise files from an opted-in build. Recheck runtime policy before serving
  // generated pages, including explicit /index.html requests during recovery.
  const builtTools = existsSync(path.join(distDirectory, 'tools/index.html')) &&
    readFileSync(path.join(distDirectory, 'tools/index.html'), 'utf8').includes('id="mt-schema"');
  const minimalMap = discovery({}).sitemap;
  router.get(/^\/(?:tools(?:\/.*)?|sitemap\.xml)$/, async (req, res) => {
    res.set('Cache-Control','no-store');
    const map = req.path === '/sitemap.xml';
    const t = /^\/tools(?:\/index\.html|\/)?$/.test(req.path) ? directory : resolveTool(req.path);
    try {
      const status = res.locals.operatingStatus ?? (map && builtTools && !res.locals.recoveryPresentation ? await operatingStatus() : undefined);
      const full = builtTools && !res.locals.recoveryPresentation && status?.mode === 'FULL_PLATFORM' &&
        status.revision !== 'unavailable' && await websitePresentation() === 'FULL_WEBSITE';
      if (map) {
        res.type('application/xml').send(full ? discovery({VITE_WEBSITE_PRESENTATION:'FULL_WEBSITE',VITE_TOOLS_ENABLED:'true'}).sitemap : minimalMap);
        return;
      }
      if (full && t) {
        res.type('html').send(toolsHtml(index,t,true));
        return;
      }
    } catch { /* Do not fall through to generated files if readiness cannot be established. */ }
    if (map) { res.type('application/xml').send(minimalMap); return; }
    res.status(t ? 503 : 404).set('X-Robots-Tag','noindex, nofollow').type('html').send(
      '<!doctype html><html lang="en"><title>Unavailable | Mystery Hub</title><h1>Tool unavailable</h1><a href="/">Mystery Hub</a></html>');
  });
  const staticFiles = express.static(distDirectory, { index: false, redirect: false, dotfiles: 'deny', setHeaders(res, file) {
    res.setHeader('Cache-Control', file.includes(`${path.sep}assets${path.sep}`) ? 'public, max-age=31536000, immutable' : 'public, max-age=3600');
  } });
  // Generated entry HTML still needs query-aware preview/noindex policy on the web service.
  router.use((req, res, next) => req.path.endsWith('/index.html') ? next() : staticFiles(req, res, next));
  router.get('*', async (req, res) => {
    res.set('Cache-Control', 'no-store').set('X-Content-Type-Options', 'nosniff');
    if ((/\.[^/]+$/.test(req.path) && !req.path.endsWith('/index.html')) || req.path.startsWith('/assets/')) {
      res.status(404).type('text').send('Not found'); return;
    }
    try {
      const presentation = res.locals.recoveryPresentation;
      if (presentation) {
        const search = new URLSearchParams(req.originalUrl.slice(req.path.length));
        const developers = developerPath('DATA_ONLY_WEBSITE', req.path, search);
        const allowed = developers || websiteInformationPath(presentation, req.path, search);
        const home = presentation === 'DATA_ONLY_WEBSITE' ? dataOnlySocialHead(/^\/app(?:\/index\.html)?\/?$/i.test(req.path) ? 'app' : 'home') : pageIndexingHead('/');
        const head = developers ? { ...home, title: 'Mystery Hub Developers', url: new URL('/developers', home.url).href }
          : allowed && presentation === 'FULL_WEBSITE' ? pageIndexingHead(req.path) : home;
        const html = injectSocialHead(index, {...head, noindex: true}, false);
        res.set('X-Robots-Tag', 'noindex, nofollow');
        if (!allowed) res.set('Retry-After', '60');
        res.status(allowed ? 200 : 503).type('html').send(
          res.locals.operatingStatus?.provisionalRecovery
            ? html.replace('<head>', '<head><meta name="mysteryhub-provisional-recovery" content="true">') : html,
        );
        return;
      }
      if (res.locals.developerPage) {
        const home = dataOnlySocialHead('home');
        const route = req.path.replace(/\/$/, '');
        const head = { ...home, title: (pageNames[route] ?? 'API roadmap') + ' | Mystery Hub Developers',
          description: 'Explore mobile data bundle integration guides, preview pricing and run local API simulations for Ghana.',
          url: new URL(route, home.url).href };
        if (route === '/developers/console') {
          head.noindex = true;
          res.set('X-Robots-Tag','noindex, nofollow');
        }
        res.type('html').send(injectSocialHead(index, head));
        return;
      }
      const dataPage = req.path.toLowerCase().split('/')[1];
      const page = dataPage==='results-checkers' ? 'orders' : dataPage==='data'||dataPage==='help'||dataPage==='orders'||dataPage==='admin'||dataPage==='app' ? dataPage : 'home';
      const { head, status, customerSite } = res.locals.operatingStatus?.mode==='DATA_ONLY' ?
        {head:res.locals.websiteInformation && page !== 'orders' && page !== 'admin'
          ? pageIndexingHead(req.path) : dataOnlySocialHead(page),status:200,customerSite:false} : await resolvePublicSocialMetadata(req.originalUrl, readers);
      if (head.noindex) res.set('X-Robots-Tag', 'noindex, nofollow');
      res.status(status).type('html').send(injectSocialHead(index, head, customerSite));
    } catch {
      // Never serve stale owner/product metadata or leak internal errors/PII in responses or logs.
      res.status(503).set('Retry-After', '30').type('html').send('<!doctype html><html><head><meta name="robots" content="noindex"><title>Page temporarily unavailable</title></head><body>Please try again shortly.</body></html>');
    }
  });
  return router;
}
