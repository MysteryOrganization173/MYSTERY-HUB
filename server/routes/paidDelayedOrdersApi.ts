import {Router,type Request,type Response,type RequestHandler} from 'express';
import {requireAdmin,requireAuth} from '../middleware/authMiddleware.js';
import {createRateLimiter} from '../middleware/rateLimiter.js';
import {FinanceError} from '../db/financeStore.js';
import {exact} from '../services/notificationService.js';
import {adminDelayedAction,adminDelayedDetails,adminDelayedQueue,admitDelayedOrder,customerDelayedOrder,delayedIntakeAvailable,delayedQuote} from '../services/paidDelayedOrders.js';

const noStore:RequestHandler=(_req,res,next)=>{res.set('Cache-Control','no-store');next();};
const limit=createRateLimiter({windowMs:60_000,max:25,key:req=>req.user!.id});
const handler=(fn:(req:Request)=>Promise<unknown>)=>async(req:Request,res:Response)=>{
 try{res.json(await fn(req));}catch(error){
  const unique=(error as {code?:string})?.code==='23505';
  res.status(error instanceof FinanceError?error.status:unique?409:503)
    .json({error:error instanceof FinanceError?error.message:unique?'This reference or request already exists. Review the original order.':'The order service is temporarily unavailable. Review the current order before trying again.'});
 }
};
export const paidDelayedOrdersRouter=Router();
paidDelayedOrdersRouter.use(noStore,requireAuth,limit);
paidDelayedOrdersRouter.post('/quote',handler(req=>{
 exact(req.body,['productId','recipient']);
 return delayedQuote(req.user!.id,req.body.productId,req.body.recipient);
}));
paidDelayedOrdersRouter.post('/',handler(req=>{
 exact(req.body,['productId','recipient','policy','reviewHours','consent','requestId','amountMinor','revision','promotionRevision']);
 return admitDelayedOrder(req.user!.id,req.body);
}));
paidDelayedOrdersRouter.get('/availability/:id',handler(req=>delayedIntakeAvailable(req.params.id)));
paidDelayedOrdersRouter.get('/:ref',handler(req=>customerDelayedOrder(req.user!.id,req.params.ref)));

export const adminPaidDelayedOrdersRouter=Router();
adminPaidDelayedOrdersRouter.use(noStore,requireAdmin,limit);
adminPaidDelayedOrdersRouter.get('/',handler(req=>{
 const {q='',offset='0',scope='active'}=req.query;
 if(typeof q!=='string'||q.length>32||typeof offset!=='string'||!/^\d{1,4}$/.test(offset)||
  typeof scope!=='string'||!['active','all','overdue'].includes(scope))throw new FinanceError('Invalid queue filter.');
 return adminDelayedQueue(q,Number(offset),scope);
}));
adminPaidDelayedOrdersRouter.get('/:ref',handler(req=>adminDelayedDetails(req.params.ref)));
adminPaidDelayedOrdersRouter.post('/:ref',handler(req=>{
 exact(req.body,['action','receipt','amountMinor','confirmed','supplierReference','actualCostMinor','outcome','evidence']);
 return adminDelayedAction(req.user!.id,req.params.ref,req.body);
}));
