import {deliveryReport} from '../services/deliveryReport.js';
import {proposedDirectExpansionPrices} from '../data/directSupplierCatalog.js';
import {directRoutePolicy,saveDirectRoutePolicy} from '../services/directRoutePolicy.js';
import { SupplierFundingStore } from '../db/supplierFundingStore.js';
import {FulfilmentService} from '../services/fulfilmentService.js';
import { Router } from 'express';
import { optionalAuth,requireAdmin } from '../middleware/authMiddleware.js';
import { createRateLimiter } from '../middleware/rateLimiter.js';
import { supplierBalanceCheck } from '../services/supplierBalanceCheck.js';
import { CommercialReadinessService } from '../services/commercialReadinessService.js';
import { CommercialService } from '../services/commercialService.js';
import { FinanceError } from '../db/financeStore.js';
import {newPaystackPaymentsAllowed} from '../services/operatingMode.js';
import { MoneyValidationError } from '../../shared/money.js';
const handle=(fn:(req:any,res:any)=>Promise<unknown>)=>async(req:any,res:any)=>{
  res.setHeader('Cache-Control','no-store');
  try{res.json(await fn(req,res));}catch(e){res.status(e instanceof FinanceError?e.status:e instanceof MoneyValidationError?400:503).json({error:e instanceof FinanceError||e instanceof MoneyValidationError?e.message:'Commercial service unavailable.'});}
};
export const commercialRouter=Router();
// The headline adds AFA's saving only while its promotional price applies and AFA can be bought.
commercialRouter.get('/products',handle(async(_req,res)=>{
  const catalog = await CommercialService.catalog();
  return res.locals.operatingStatus?.mode === 'DATA_ONLY' || !newPaystackPaymentsAllowed() ? catalog : CommercialService.withAfaHeadline(catalog);
}));
commercialRouter.get('/quote/:productId',optionalAuth,handle(async req=>{
  const {buyerPhone,...safe}=await CommercialService.quote(req.params.productId,req.user?.id);return safe;
}));
export const adminCommercialRouter=Router();
adminCommercialRouter.use(requireAdmin);
adminCommercialRouter.get('/delivery-report',createRateLimiter({windowMs:60_000,max:6}),handle(()=>deliveryReport()));
adminCommercialRouter.get('/supplier-routing',handle(async()=>({ ...FulfilmentService.routingOverview(), policy:await directRoutePolicy(), funding: await SupplierFundingStore.snapshot(), proposedExpansions:proposedDirectExpansionPrices })));
adminCommercialRouter.get('/supplier-routing/economics/:productId',createRateLimiter({windowMs:60_000,max:6}),
  handle(req=>CommercialService.routeEconomics(req.params.productId)));
adminCommercialRouter.post('/supplier-routing/policy',createRateLimiter({windowMs:60_000,max:8}),
  handle(req=>saveDirectRoutePolicy(req.user.id,req.body)));
adminCommercialRouter.get('/supplier-balance-check',createRateLimiter({windowMs:60_000,max:3}),handle(()=>supplierBalanceCheck()));
adminCommercialRouter.get('/readiness',createRateLimiter({windowMs:60_000,max:6}),handle(()=>CommercialReadinessService.snapshot()));
adminCommercialRouter.get('/',handle(()=>CommercialService.admin()));
adminCommercialRouter.post('/',createRateLimiter({windowMs:60_000,max:10}),handle(req=>CommercialService.save(req.user.id,req.body)));
