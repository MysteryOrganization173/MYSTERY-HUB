import {adminWebsitePresentation, saveWebsitePresentation} from '../services/websitePresentation.js';
import {operatingStatus, saveOperatingMode} from '../services/operatingMode.js';
import {requireAdmin} from '../middleware/authMiddleware.js';
import { Router } from 'express';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { FinanceError } from '../db/financeStore.js';
import { ServiceControlService } from '../services/serviceControlService.js';

/**
 * Mystery Hub 3.6.3 Release B · Service Control Center routes.
 * Public: GET /api/service-status, customer words only, briefly cacheable (the server also caches for 15 s).
 * Admin (mounted under the Admin router, which requires an administrator session): read, change a service's
 * operating state, and manage announcements. Every write is validated, version-checked and audited on the server;
 * the browser is never trusted for any of it.
 */
export const serviceStatusRouter = Router();
// No per-IP limiter here: behind the hosting proxy every visitor shares one address, so a limit would throttle the
// whole site. The answer comes from a 15 s in-process snapshot (at most two small reads per 15 s per instance).
serviceStatusRouter.get('/', async (_req, res) => {
  try {
    const status = await ServiceControlService.publicStatus();
    if (res.locals.operatingStatus?.mode === 'DATA_ONLY') {
      res.setHeader('Cache-Control','no-store').json({...status, controls:status.controls.filter(control=>control.service!=='airtime'), announcements:[]});
      return;
    }
    res.setHeader('Cache-Control', 'public, max-age=30').json(status);
  } catch {
    res.setHeader('Cache-Control', 'no-store');
    res.status(503).json({ error: 'Service status is temporarily unavailable.' });
  }
});

const handle = (fn: (req: any) => Promise<unknown>) => async (req: any, res: any) => {
  res.setHeader('Cache-Control', 'no-store');
  try { res.json(await fn(req)); }
  catch (e) { res.status(e instanceof FinanceError ? e.status : 503).json({ error: e instanceof FinanceError ? e.message : 'The Service Control Center is temporarily unavailable. Nothing was changed.' }); }
};
export const adminServiceControlRouter = Router();
adminServiceControlRouter.get('/', handle(() => ServiceControlService.admin()));
adminServiceControlRouter.post('/control', createRateLimiter({ windowMs: 60_000, max: 20 }), handle((req) => ServiceControlService.saveControl(req.user.id, req.body)));
adminServiceControlRouter.post('/announcement', createRateLimiter({ windowMs: 60_000, max: 30 }), handle((req) => ServiceControlService.saveAnnouncement(req.user.id, req.body)));

adminServiceControlRouter.get('/website-presentation', requireAdmin, handle(() => adminWebsitePresentation()));
adminServiceControlRouter.post('/website-presentation', requireAdmin, createRateLimiter({windowMs:60_000,max:10}), handle(req => saveWebsitePresentation(req.user.id, req.body)));

adminServiceControlRouter.get('/operating-mode', requireAdmin, handle(() => operatingStatus()));
adminServiceControlRouter.post('/operating-mode', requireAdmin, createRateLimiter({windowMs:60_000,max:10}), handle(req => saveOperatingMode(req.user.id, req.body)));
