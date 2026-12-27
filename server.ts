import {startDeveloperJobs} from './server/developer/supplier.js';
import {developerLive,developerRouter,developerTest,developerAdmin} from './server/routes/developers.js';
import { recoverySeasonalStatus } from './server/routes/seasonalApi.js';
import { provisionalAccountsGate, provisionalAccountsStatus, verifyProvisionalAccounts } from './server/services/provisionalAccounts.js';
import {websitePresentation} from './server/services/websitePresentation.js';
import {paidDelayedOrdersRouter,adminPaidDelayedOrdersRouter} from './server/routes/paidDelayedOrdersApi.js';
import {recipientWatchRouter,adminRecipientWatchRouter} from './server/routes/recipientWatchApi.js';
import {enforceOperatingMode} from './server/middleware/operatingMode.js';
import {operatingStatus} from './server/services/operatingMode.js';
import {ServiceControlService} from './server/services/serviceControlService.js';
import {smsAdminRouter,smsPublicRouter} from './server/sms/routes.js';
import {startSmsWorker} from './server/sms/worker.js';
import {experienceRouter,adminExperienceRouter} from './server/routes/experienceApi.js';
import {campaignPublicRouter,campaignAdminRouter,campaignShortRouter} from './server/routes/campaignApi.js';
import { createShieldRouter, shieldAdminRouter } from './server/routes/shieldApi.js';
import { corsMiddleware } from './server/middleware/cors.js';
import express from 'express';
import {notificationRouter,adminNotificationRouter} from './server/routes/notificationApi.js';
import {startNotificationWorker} from './server/services/notificationWorker.js';
import {startSalesReliabilityMonitor} from './server/services/salesReliability.js';
import {growthAnalyticsRouter,adminGrowthAnalyticsRouter} from './server/routes/growthAnalyticsApi.js';
import { loadApplicationEnvironment } from './server/utils/environment.js';
import path from 'path';
import { fileURLToPath } from 'url';
import { createMysteryAiRouter } from './server/routes/mysteryAiApi.js';
import {mysteryAiHistoryRouter} from './server/routes/mysteryAiHistoryApi.js';
import {mysteryAiFeedbackRouter} from './server/routes/mysteryAiFeedbackApi.js';
import { apiRouter, handlePaystackWebhook, handleSuccessBizHubWebhook } from './server/routes/api.js';
import { adminRouter } from './server/routes/adminApi.js';
import { getPool, initDatabase } from './server/db/connection.js';
import { bootstrapAdminAccount } from './server/services/adminBootstrap.js';
import { OrdersStore } from './server/db/ordersStore.js';
import { FulfilmentService } from './server/services/fulfilmentService.js';
import { createPublicHtmlRouter } from './server/routes/publicHtml.js';
import { databaseMode, mountDatabaseMode, requireRestoredDatabase } from './server/services/databaseReadiness.js';

loadApplicationEnvironment();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT || 3000;
const database = databaseMode(process.env);

app.use(corsMiddleware);

// Public seasonal presentation must remain independent of recovery readiness and authorization.
if (database.offlineStorefront || database.provisionalRecovery || database.provisionalAccounts) {
  app.get('/api/seasonal/status', recoverySeasonalStatus);
}

// Root-level health check endpoint for monitoring & Render checks
app.get('/health', (_req, res) => {
  res.json({
    status: 'ok',
    service: 'mysteryhub-api',
  });
});

if (database.provisionalAccounts) {
  let snapshot = { ready:false, expiresAt:0 };
  let inFlight: Promise<boolean> | undefined;
  const checkAccounts = async () => {
    if (snapshot.expiresAt > Date.now()) return snapshot.ready;
    const pool = getPool();
    if (!pool) return false;
    inFlight ??= verifyProvisionalAccounts(pool).catch(() => false).then(ready => {
      snapshot = { ready, expiresAt:Date.now() + 3_000 };
      return ready;
    }).finally(() => { inFlight = undefined; });
    return inFlight;
  };
  app.get('/ready', async (_req, res) => {
    const ready = await checkAccounts();
    res.set('Cache-Control','no-store').status(ready ? 200 : 503).json({ status:ready ? 'accounts_ready' : 'unavailable', maintenance:false });
  });
  app.get('/api/health', (_req,res) => res.json({status:'ok',service:'mysteryhub-api'}));
  app.get('/api/operating-mode', async (_req,res) => res.set('Cache-Control','no-store').json({
    ...provisionalAccountsStatus, presentation:'DATA_ONLY_WEBSITE', databaseAvailable:await checkAccounts(),
  }));
  app.use(provisionalAccountsGate(checkAccounts));
  app.use(express.json({limit:'16kb'}));
  app.use('/api', apiRouter);
  app.use(createPublicHtmlRouter(path.resolve(__dirname, 'dist')));
  app.use((_req,res) => res.sendStatus(404));
} else {
  const databaseReady = mountDatabaseMode(app, database);
  if (database.provisionalRecovery || database.offlineStorefront) {
    app.use(createPublicHtmlRouter(path.resolve(__dirname, 'dist')));
  }
  app.get('/api/operating-mode', async (_req,res) => {
    const status = await operatingStatus();
    const databaseAvailable = status.revision !== 'unavailable' && await databaseReady();
    const presentation = await websitePresentation(databaseAvailable);
    res.set('Cache-Control','no-store').json({ ...status, presentation, databaseAvailable });
  });
  app.use(enforceOperatingMode);
  app.use(campaignShortRouter);

  // Paystack Webhook endpoint requires raw body for HMAC signature verification
  app.post(
    '/api/webhooks/paystack',
    express.raw({ type: 'application/json' }),
    (req, res, next) => {
      try {
        if (Buffer.isBuffer(req.body)) {
          (req as unknown as { rawBody: Buffer }).rawBody = req.body;
          req.body = JSON.parse(req.body.toString('utf8'));
        }
      } catch {
        // ignore JSON parse error for raw body capture
      }
      next();
    },
    handlePaystackWebhook
  );

  // Success Biz Hub Webhook endpoint requires raw body for HMAC SHA256 signature verification
  app.post(
    '/api/webhooks/success-biz-hub',
    express.raw({ type: 'application/json' }),
    (req, res, next) => {
      try {
        if (Buffer.isBuffer(req.body)) {
          (req as unknown as { rawBody: Buffer }).rawBody = req.body;
          req.body = JSON.parse(req.body.toString('utf8'));
        }
      } catch {
        // ignore JSON parse error for raw body capture
      }
      next();
    },
    handleSuccessBizHubWebhook
  );

  // Optional experience APIs parse bounded private bodies before the general parser.
  app.use('/api/experiences',experienceRouter);
  app.use('/api/admin/experiences',adminExperienceRouter);
  app.use(express.json({ limit: '1mb' }));
  app.use('/api/developers/test/v1',developerTest);
  app.use('/api/developers/live/v1',developerLive);
  app.use('/api/developers',developerRouter);
  app.use('/api/admin/developers',developerAdmin);
  app.use('/api/campaigns',campaignPublicRouter);
  app.use('/api/admin/campaigns',campaignAdminRouter);
  app.use('/api/analytics',growthAnalyticsRouter);
  app.use('/api/admin/analytics',adminGrowthAnalyticsRouter);

  // Mount Core Payments & Orders API Router
  app.use('/api/sms',smsPublicRouter);
  app.use('/api/admin/sms',smsAdminRouter);
  app.use('/api/paid-delayed-orders',paidDelayedOrdersRouter);
  app.use('/api/admin/paid-delayed-orders',adminPaidDelayedOrdersRouter);
  app.use('/api/recipient-watches',recipientWatchRouter);
  app.use('/api/admin/recipient-watches',adminRecipientWatchRouter);
  app.use('/api/notifications',notificationRouter);
  app.use('/api/admin/notifications',adminNotificationRouter);
  app.use('/api/shield', createShieldRouter());
  app.use('/api/admin/shield', shieldAdminRouter);
  app.use('/api', apiRouter);

  // Mount Protected Admin V1 API Router
  app.use('/api/admin', adminRouter);

  // Bounded informational AI endpoint (no account or transaction tools).
  app.use('/api/mystery-ai', createMysteryAiRouter());
  app.use('/api/mystery-ai/history', mysteryAiHistoryRouter);
  app.use('/api/mystery-ai/feedback', mysteryAiFeedbackRouter);
}

// Setup Vite in development or static serving in production
async function startServer() {
  if (database.provisionalAccounts) {
    const pool = getPool();
    if (!pool || !await verifyProvisionalAccounts(pool).catch(() => false)) throw new Error('Isolated account storage verification failed.');
    app.listen(PORT, () => console.log('Mystery Hub is serving isolated customer accounts without transaction workers.'));
    return;
  }
  if (database.maintenance) {
    app.listen(PORT, () => console.log(database.offlineStorefront
      ? 'Mystery Hub is serving the public storefront without a database connection or workers.'
      : 'Mystery Hub is running in database maintenance mode without workers.'));
    return;
  }
  await requireRestoredDatabase(database.expectedName);
  await initDatabase();
  await bootstrapAdminAccount();
  process.once('SIGTERM',startDeveloperJobs());
  const stopSms=startSmsWorker();
  process.once('SIGTERM',stopSms);
  const stopNotifications=startNotificationWorker();
  process.once('SIGTERM',stopNotifications);
  process.once('SIGTERM',startSalesReliabilityMonitor());
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(createPublicHtmlRouter(path.resolve(__dirname, 'dist')));
  }

  app.listen(PORT, () => {
    console.log(`Mystery Hub server running on http://localhost:${PORT}`);
  });

  // Schedule auto-reconciliation of stale pending payment attempts and active supplier orders
  setTimeout(async () => {
    try {
      const stats = await OrdersStore.reconcileStalePendingPayments();
      if (stats.scanned > 0) {
        console.info(`[Auto Reconciler] Initial startup run scanned ${stats.scanned} orders: paid=${stats.verifiedPaidCount}, cancelled=${stats.cancelledCount}, expired=${stats.expiredCount}`);
      }
      const supplierStats = await FulfilmentService.reconcileActiveSupplierOrders();
      if (supplierStats.scanned > 0) {
        console.info(`[Supplier Reconciler] Initial run scanned ${supplierStats.scanned} active orders, updated=${supplierStats.updatedCount}`);
      }
    } catch (err) {
      console.error('[Auto Reconciler] Initial reconciliation run failed:', err);
    }
  }, 10000); // 10 seconds post-startup

  setInterval(async () => {
    try {
      const stats = await OrdersStore.reconcileStalePendingPayments();
      if (stats.scanned > 0) {
        console.info(`[Auto Reconciler] Scheduled run scanned ${stats.scanned} orders: paid=${stats.verifiedPaidCount}, cancelled=${stats.cancelledCount}, expired=${stats.expiredCount}`);
      }
    } catch (err) {
      console.error('[Auto Reconciler] Scheduled reconciliation failed:', err);
    }
  }, 10 * 60 * 1000); // Every 10 minutes

  setInterval(async () => {
    try {
      const supplierStats = await FulfilmentService.reconcileActiveSupplierOrders();
      await ServiceControlService.tryMtnRestoration();
      if (supplierStats.scanned > 0) {
        console.info(`[Supplier Reconciler] Scheduled run scanned ${supplierStats.scanned} active orders, updated=${supplierStats.updatedCount}`);
      }
    } catch (err) {
      console.error('[Supplier Reconciler] Scheduled reconciliation failed:', err);
    }
  }, 3 * 60 * 1000); // Every 3 minutes
}

startServer().catch((err) => {
  console.error('FATAL: Failed to start Mystery Hub server:', err);
  process.exit(1);
});
