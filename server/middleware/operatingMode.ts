import { developerPath } from '../../src/developers/routes.js';
import { fullWebsiteInformationPath } from '../../shared/websitePresentation.js';
import { websitePresentation } from '../services/websitePresentation.js';
import type { RequestHandler } from 'express';
import { operatingStatus } from '../services/operatingMode.js';
import { dataPublicPage, servicePausedMessage } from '../../shared/operatingMode.js';

// Match methods and routes, not service names supplied by the browser. The default for new public APIs is closed.
const reads = /^\/api\/(?:health|mashup|operating-mode|checkout-assistance|recipient-watches|paid-delayed-orders\/(?:MH-WAIT-[0-9A-F]{12}|availability\/[a-z0-9-]{1,48})|auth\/me|service-status|seasonal\/status|commercial\/(?:products|quote\/[^/]+)|instant-bundles(?:\/[^/]+\/quote)?|websites\/[^/]+\/store-orders\/[^/]+|results-checkers\/orders\/[^/]+\/receipt|orders\/(?:lookup\/[^/]+|my-orders)|account\/orders(?:\/[^/]+\/reorder)?|payments\/verify\/[^/]+|sms\/(?:arkesel\/callback|preferences)|notifications\/(?:config|preferences|subscriptions|guest|inbox(?:\/[0-9a-f-]{36})?))$/i;
const writes = /^\/api\/(?:checkout-assistance|recipient-watches|paid-delayed-orders(?:\/quote)?|auth\/(?:register|login|logout|logout-all|change-password)|payments\/(?:initialize|cancel)|finance\/topups\/[^/]+\/verify|webhooks\/(?:paystack|success-biz-hub))$/i;
export function developerOperation(method:string,path:string){
  const match=/^\/api\/developers\/(test|live)\/v1\/(.+)$/.exec(path);
  if(!match)return false;
  const route=match[2];
  if(method==='GET')return /^(ping|account|balance|networks|packages(?:\/[\w-]{1,64})?|status|transactions|events|orders(?:\/[a-f0-9-]{36})?)$/.test(route);
  return method==='POST'&&/^(recipients\/check|orders|orders\/[a-f0-9-]{36}\/confirm)$/.test(route);
}
export function dataApiAllowed(method: string, path: string) {
  if(developerOperation(method,path)||method==='GET'&&path==='/api/developers/profile')return true;
  if(method==='POST'&&/^\/api\/developers\/(?:workspace|verification(?:\/sms|\/confirm)?|activate|keys\/(?:create|replace|revoke))$/.test(path))return true;
  const canonical = path.replace(/\/$/, '');
  if (/^\/api\/admin(?:\/|$)/i.test(canonical)) return true; // Individual Admin routers authorize all their operations.
  if (method === 'GET' || method === 'HEAD') return reads.test(canonical);
  if (method === 'POST') return writes.test(canonical);
  if (method === 'PATCH') return /^\/api\/auth\/profile$/i.test(canonical) || /^\/api\/notifications\/preferences$/i.test(canonical);
  if (method === 'PUT') return /^\/api\/(?:(?:sms|notifications)\/preferences|notifications\/(?:subscriptions|guest)|auth\/receipt-email)$/i.test(canonical);
  return method === 'DELETE' && /^\/api\/(?:notifications\/(?:subscriptions\/[^/]+|guest)|recipient-watches\/[0-9a-f-]{36})$/i.test(canonical);
}

export const enforceOperatingMode: RequestHandler = async (req,res,next) => {
  // Test keys cannot be treated as anonymous guest checkout requests.
  const credential=/^\s*Bearer\s+mh_(test|live)_/i.exec(req.headers.authorization||'');
  if(credential&&(!developerOperation(req.method,req.path)||!req.path.startsWith('/api/developers/'+credential[1]+'/'))){
    res.status(401).set('Cache-Control','no-store').json({error:'Incorrect credential environment.',code:'invalid_key'});return;
  }
  if(/^\/api\/developers\/(test|live)\/v1\//i.test(req.path)&&!developerOperation(req.method,req.path)){
    res.sendStatus(404);return;
  }
  // Recovery callbacks must never wait for the public mode setting. Their original auth is unchanged.
  if (req.method==='POST' && /^\/api\/webhooks\/(?:paystack|success-biz-hub)\/?$/i.test(req.path) ||
      req.method==='GET' && /^\/api\/sms\/arkesel\/callback\/?$/i.test(req.path) ||
      /^\/api\/admin(?:\/|$)/i.test(req.path)) {next();return;}
  // The public HTML router checks presentation separately for these local-only tools.
  // No API or commercial route is included.
  if ((req.method === 'GET' || req.method === 'HEAD') &&
      (/^\/tools(?:\/|$)/.test(req.path) || req.path === '/tools-mark.png' ||
       /^\/assets\/pdf\.worker[\w.-]+\.mjs$/.test(req.path) ||
       /^\/pdf-assets\/(?:cmaps|standard_fonts|wasm|iccs)\/[\w.-]+$/.test(req.path))) {
    next(); return;
  }
  // Public assets are inert, including cached JS needed for order recovery and the Admin shell.
  if (/^\/(?:assets|og)\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css|json|webmanifest|png|jpe?g|svg|webp|avif|ico|woff2?|mp4|webm|gif)$/i.test(req.path) || /^\/(?:manifest\.json|push-sw\.js|robots\.txt|sitemap\.xml)$/i.test(req.path) ||
      /^\/(?:@vite|@react-refresh|src|node_modules)\b/.test(req.path) && process.env.NODE_ENV !== 'production') {next();return;}
  const status = await operatingStatus();
  res.locals.operatingStatus = status;
  if (/^\/api(?:\/|$)/i.test(req.path)) {
    if (status.mode === 'FULL_PLATFORM' || dataApiAllowed(req.method,req.path)) { next();return; }
    res.status(503).set('Cache-Control','no-store').json({code:'SERVICE_SUSPENDED',error:servicePausedMessage});
    return;
  }
  const search = new URLSearchParams(req.originalUrl.split('?').slice(1).join('?'));
  if (/^\/developers(?:\/|$)/.test(req.path)) {
    const read = req.method === 'GET' || req.method === 'HEAD';
    const full = read && status.mode === 'FULL_PLATFORM' && await websitePresentation(status.revision !== 'unavailable') === 'FULL_WEBSITE';
    if (read && developerPath(full ? 'FULL_WEBSITE' : 'DATA_ONLY_WEBSITE', req.path, search)) {
      res.locals.developerPage = true;
      next(); return;
    }
    res.status(404).set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}).type('html').send(
      '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Page unavailable</title><h1>Page unavailable</h1><a href="/developers">Developers</a> · <a href="/">Mystery Hub</a></html>');
    return;
  }
  const corePage = dataPublicPage(req.path,search);
  const informationRoute = fullWebsiteInformationPath(req.path,search);
  if (corePage || informationRoute) {
    if ((req.method === 'GET' || req.method === 'HEAD') && await websitePresentation(status.revision !== 'unavailable') === 'FULL_WEBSITE') {
      res.locals.websiteInformation = true;
      next();return;
    }
    if (corePage) { next();return; }
  } else if (status.mode === 'FULL_PLATFORM') { next();return; }
  res.status(503).set({'Cache-Control':'no-store','X-Robots-Tag':'noindex, nofollow'}).type('html').send(
    '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex,nofollow"><title>Service temporarily unavailable | Mystery Hub</title><h1>Service temporarily unavailable</h1><p><a href="/data">Data bundles</a> · <a href="/orders">Track an order</a> · <a href="/help">Support</a></p></html>'
  );
};
