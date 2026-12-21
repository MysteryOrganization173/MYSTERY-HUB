import {Router} from 'express';
import {requireAuth,requireAdmin} from '../middleware/authMiddleware.js';
import {createRateLimiter} from '../middleware/rateLimiter.js';
import {FinanceError} from '../db/financeStore.js';
import {NotificationService,exact} from '../services/notificationService.js';
import {draftNotification} from '../services/notificationDraft.js';
import {notificationWorkerHealth} from '../services/notificationWorker.js';
import {acknowledgeStaffOperationalAlert,setStaffOperationalDevice,staffOperationalAlert,staffOperationalRead,testStaffOperationalAlert} from '../services/staffOperationalAlerts.js';
import {setStaffSmsConsent,staffSmsReadiness} from '../sms/staffEscalation.js';
import {visitorKey} from '../utils/visitorKey.js';
const handler=(work:(req:any)=>Promise<unknown>)=>async(req:any,res:any)=>{try{res.json(await work(req));}catch(error){res.status(error instanceof FinanceError?error.status:503).json({error:error instanceof FinanceError?error.message:'Notification service unavailable. No send success is confirmed.'});}};
const offset=(value:unknown)=>{const n=value===undefined?0:Number(value);if(!Number.isInteger(n)||n<0||n>100000)throw new FinanceError('Invalid pagination.');return n;};
export const notificationRouter=Router();notificationRouter.use((_req,res,next)=>{res.set('Cache-Control','no-store');next();});
notificationRouter.get('/config',async(_req,res)=>res.json(await NotificationService.publicConfig()));
// Guest news (no account): the browser's own credential in a header, never in a URL. Throttled per visitor (the
// proxy's own hop, which a client cannot forge); new registrations also have a site-wide budget in the database.
const guestLimiter=createRateLimiter({windowMs:10*60000,max:30,key:visitorKey});
notificationRouter.put('/guest',guestLimiter,handler(req=>NotificationService.guestSubscribe(req.body)));
notificationRouter.get('/guest',guestLimiter,handler(req=>NotificationService.guestStatus(req.get('x-guest-notifications'))));
notificationRouter.delete('/guest',guestLimiter,handler(req=>NotificationService.guestUnsubscribe(req.get('x-guest-notifications'))));
notificationRouter.use(requireAuth,createRateLimiter({windowMs:60000,max:40,key:req=>req.user!.id}));
notificationRouter.get('/preferences',handler(req=>NotificationService.preferences(req.user.id)));
notificationRouter.put('/preferences',handler(req=>NotificationService.setPreferences(req.user.id,req.body)));
notificationRouter.put('/subscriptions',handler(req=>NotificationService.subscribe(req.user.id,req.sessionToken,req.body)));
notificationRouter.get('/subscriptions',handler(async req=>({success:true,devices:await NotificationService.devices(req.user.id,req.sessionToken)})));
notificationRouter.delete('/subscriptions/:id',handler(req=>NotificationService.revoke(req.user.id,req.params.id)));
notificationRouter.get('/inbox',handler(async req=>({success:true,items:await NotificationService.inbox(req.user.id,offset(req.query.offset))})));
// `open`: the token an operator's own test carried in its push; it is what records the phone check.
notificationRouter.get('/inbox/:id',handler(async req=>({success:true,notification:(await NotificationService.inbox(req.user.id,0,req.params.id,req.query.open))[0]})));
export const adminNotificationRouter=Router();adminNotificationRouter.use(requireAdmin,(_req,res,next)=>{res.set('Cache-Control','no-store');next();},createRateLimiter({windowMs:60000,max:40,key:req=>req.user!.id}));
adminNotificationRouter.get('/templates',handler(async()=>({success:true,templates:await NotificationService.templates()})));
adminNotificationRouter.post('/templates',handler(req=>NotificationService.saveTemplate(req.user.id,undefined,req.body)));
adminNotificationRouter.put('/templates/:id',handler(req=>NotificationService.saveTemplate(req.user.id,req.params.id,req.body)));
adminNotificationRouter.get('/templates/:id/history',handler(async req=>({success:true,history:await NotificationService.templateHistory(req.params.id)})));
adminNotificationRouter.post('/preview',handler(req=>{exact(req.body,['templateId']);return NotificationService.preview(req.body.templateId);}));
adminNotificationRouter.post('/audiences/preview',handler(req=>NotificationService.previewAudience(req.user.id,req.body)));
adminNotificationRouter.post('/campaigns',createRateLimiter({windowMs:10*60000,max:10,key:req=>req.user!.id}),handler(req=>NotificationService.campaign(req.user.id,req.body)));
// The operator's own test: their own signed-in devices only; works while paused. Also limited in the database.
adminNotificationRouter.post('/test',createRateLimiter({windowMs:10*60000,max:6,key:req=>req.user!.id}),handler(req=>NotificationService.testToSelf(req.user.id,req.body)));
adminNotificationRouter.get('/history',handler(req=>NotificationService.history({kind:req.query.kind,state:req.query.state,offset:offset(req.query.offset),actor:req.user.id})));
adminNotificationRouter.post('/announcements/cancel',createRateLimiter({windowMs:10*60000,max:10,key:req=>req.user!.id}),handler(req=>NotificationService.cancelQueued(req.user.id,req.body)));
adminNotificationRouter.get('/history/:kind/:id',handler(req=>NotificationService.historyDetail(req.params.kind,req.params.id)));
adminNotificationRouter.get('/campaigns',handler(async req=>({success:true,campaigns:await NotificationService.campaigns(offset(req.query.offset))})));
adminNotificationRouter.get('/deliveries',handler(async req=>({success:true,deliveries:await NotificationService.deliveries(offset(req.query.offset)),total:await NotificationService.deliveryCount()})));
adminNotificationRouter.get('/deliveries/:id',handler(async req=>{const delivery=(await NotificationService.deliveries(0,req.params.id))[0];if(!delivery)throw new FinanceError('Delivery attempt not found.',404);return {success:true,delivery};}));
adminNotificationRouter.get('/health',handler(async req=>({...await NotificationService.health(req.user.id),worker:notificationWorkerHealth()})));
adminNotificationRouter.get('/settings',handler(()=>NotificationService.settings()));
adminNotificationRouter.put('/settings',handler(req=>NotificationService.setSettings(req.user.id,req.body)));
adminNotificationRouter.post('/draft',createRateLimiter({windowMs:60000,max:6,enforceInTests:true,key:req=>req.user!.id}),handler(req=>draftNotification(req.body)));

adminNotificationRouter.get('/staff',handler(req=>staffOperationalRead(req.user.id,req.sessionToken,offset(req.query.offset))));
adminNotificationRouter.get('/staff/alerts/:id',handler(req=>staffOperationalAlert(req.user.id,req.params.id)));
// Staff enrollment also runs in DATA_ONLY. Only the authenticated Admin session
// can register this browser here, and the staff route cannot set customer consent.
adminNotificationRouter.put('/staff/subscriptions',handler(req=>{
  exact(req.body,['subscription']);
  return NotificationService.subscribe(req.user.id,req.sessionToken,req.body);
}));
adminNotificationRouter.put('/staff/devices/:id',handler(req=>{exact(req.body,['enabled']);return setStaffOperationalDevice(req.user.id,req.sessionToken,req.params.id,req.body.enabled);}));
adminNotificationRouter.put('/staff/alerts/:id/ack',handler(req=>{exact(req.body,[]);return acknowledgeStaffOperationalAlert(req.user.id,req.params.id);}));
adminNotificationRouter.post('/staff/test',handler(req=>{exact(req.body,['deviceId']);return testStaffOperationalAlert(req.user.id,req.sessionToken,req.body.deviceId);}));

adminNotificationRouter.get('/staff/sms',handler(req=>staffSmsReadiness(req.user.id)));
adminNotificationRouter.put('/staff/sms',handler(req=>{exact(req.body,['enabled','confirmed']);return setStaffSmsConsent(req.user.id,req.sessionToken,req.body.enabled,req.body.confirmed);}));
