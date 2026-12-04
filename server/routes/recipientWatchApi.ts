import {Router,type Request} from 'express';
import {requireAdmin,requireAuth} from '../middleware/authMiddleware.js';
import {createRateLimiter} from '../middleware/rateLimiter.js';
import {FinanceError} from '../db/financeStore.js';
import {exact} from '../services/notificationService.js';
import {cancelRecipientWatch,enrollRecipientWatch,listRecipientWatches,listRecipientWatchesAdmin,watchAvailable} from '../services/recipientWatch.js';
import {WATCH_STATES} from '../../shared/recipientWatch.js';

const handler=(action:(req:Request)=>Promise<unknown>)=>async(req:Request,res:import('express').Response)=>{
 try{res.json(await action(req));}
 catch(error){res.status(error instanceof FinanceError?error.status:503).json({error:error instanceof FinanceError?error.message:'Eligibility monitoring is temporarily unavailable.'});}
};
const offset=(value:unknown)=>{
 if(value===undefined)return 0;
 if(typeof value!=='string'||!/^\d{1,4}$/.test(value))throw new FinanceError('Invalid monitoring page.');
 return Number(value);
};
const noStore:import('express').RequestHandler=(_req,res,next)=>{res.set('Cache-Control','no-store');next();};
const limit=createRateLimiter({windowMs:60000,max:20,key:req=>req.user!.id});
export const recipientWatchRouter=Router();
recipientWatchRouter.use(noStore,requireAuth,limit);
recipientWatchRouter.get('/',handler(async req=>({available:await watchAvailable(),watches:await listRecipientWatches(req.user!.id,offset(req.query.offset))})));
recipientWatchRouter.post('/',handler(req=>{exact(req.body,['productId','recipient','consentVersion']);return enrollRecipientWatch(req.user!.id,req.sessionToken!,req.body);}));
recipientWatchRouter.delete('/:id',handler(req=>cancelRecipientWatch(req.user!.id,req.sessionToken!,req.params.id)));
export const adminRecipientWatchRouter=Router();
adminRecipientWatchRouter.use(noStore,requireAdmin,limit);
adminRecipientWatchRouter.get('/',handler(req=>{
 const state=req.query.state??'all';
 if(typeof state!=='string'||!(state==='all'||WATCH_STATES.some(s=>s===state)))throw new FinanceError('Invalid monitoring state.');
 return listRecipientWatchesAdmin(state,offset(req.query.offset));
}));
adminRecipientWatchRouter.delete('/:id',handler(req=>cancelRecipientWatch(req.user!.id,req.sessionToken!,req.params.id,true)));
