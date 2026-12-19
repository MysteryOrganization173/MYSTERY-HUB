import {useEffect,useState} from 'react';
import {subscribeThisDevice} from '../../../pwa/push';
import {notificationPermissionState} from '../../../pwa/notifications';
import {httpCustomerNotificationsClient} from '../../../services/customerNotifications';
import {notificationHttp} from '../../../services/notificationHttp';
import {AdminButton,AdminError,AdminLoading,AdminNotice,AdminPanel,ConfirmAction,StatusPill} from '../ui/AdminUi';

type StaffAlert = {
 id:string;label:string;created_at:string;acknowledged_at:string|null;
 reference:string|null;assistance_reference:string|null;payment_basis?:'verified'|'operator_recorded';resolved:boolean;
 delivery:string[]|null;delivery_codes?:string[]|null;
};
type StaffRead = {
 installed:boolean;enabled:boolean;paused:boolean;unacknowledged:number;hasMore:boolean;
 devices:{id:string;enrolled:boolean;updated_at:string}[];alerts:StaffAlert[];
};
type StaffSms = {
 configured:boolean;installed:boolean;enrolled:boolean;ready:boolean;enabled?:boolean;mask?:string;
 sandbox?:boolean;dailySegments?:number;acknowledgementMinutes?:number;
 history?:{id:string;state:string;provider_status:string|null;created_at:string}[];
};
const smsStates:Record<string,string>={
 queued:'Queued',submission_started:'Submitting',accepted:'Accepted by Arkesel',delivered:'Reported delivered',
 not_delivered:'Reported not delivered',expired:'Expired',prohibited:'Prohibited',uncertain:'Acceptance unknown',
 failed:'Rejected or failed',cancelled:'Cancelled',
};
const eventLabels:Record<string,string>={
 test:'Staff push test',
 checkout_assistance:'Checkout assistance requested',
 paid_funding_hold:'Paid order waiting for supplier funding',
 supplier_uncertain:'Original supplier submission needs investigation',
 reconciliation_required:'Payment or refund needs reconciliation',
 telcogh_paused:'TELCOGH reports a low-float pause',
 telcogh_recovered:'TELCOGH balance and API access verified',
 delayed_review_due:'Paid order review is due',
 delayed_manual_ready:'Paid order ready for manual fulfillment',
 delayed_payment_recorded:'Delayed order collection recorded',
 paid_order_failed:'Paid order needs attention',
 supplier_capacity:'Supplier capacity is affecting checkout',
 supplier_incident:'Supplier service incident',
 supplier_recovered:'Supplier service has recovered',
};
const deliveryLabels:Record<string,string>={
 queued:'Queued',retry:'Waiting to retry',provider_accepted:'Accepted by push service',
 invalid:'Device subscription expired',failed:'Failed',skipped:'Skipped',
};
const deliveryProblems:Record<string,string>={
 endpoint_expired:'Enroll the device again',subscription_invalid:'Enroll the device again',
 ineligible:'Check the current case and device enrollment',provider_rate_limit:'Push service rate limit',
 provider_unavailable:'Push service temporarily unavailable',provider_rejected:'Push service rejected the request',
 retry_exhausted:'Retry limit reached',
};

function StaffAlertCard({alert,busy,onAcknowledge}:{alert:StaffAlert;busy:boolean;onAcknowledge:()=>void}) {
 const problems=[...new Set((alert.delivery_codes??[]).map(code=>deliveryProblems[code]).filter(Boolean))];
 return <div className="space-y-2 rounded-xl border border-slate-800 p-3 text-sm">
  <div className="flex flex-wrap items-center gap-2"><strong className="mr-auto">{eventLabels[alert.label]??'Operational alert'}</strong>
   <StatusPill tone={alert.resolved||alert.acknowledged_at?'neutral':'warning'}>{alert.resolved?(alert.assistance_reference?'Request no longer open':'Resolved'):alert.acknowledged_at?'Acknowledged':'New'}</StatusPill>
  </div>
  {alert.payment_basis==='operator_recorded'&&<p className="text-xs text-slate-400">Externally collected payment recorded by Admin</p>}
  <p className="text-slate-400">{new Date(alert.created_at).toLocaleString('en-GH',{timeZone:'Africa/Accra'})} · {alert.delivery?.length?alert.delivery.map(state=>deliveryLabels[state]??'Unknown status').join(', '):'No push queued'}</p>
  {!!problems.length&&<p className="text-xs text-slate-400">{problems.join(' · ')}</p>}
  <div className="flex flex-wrap items-center gap-2">
   {(alert.label.startsWith('supplier_')||alert.label.startsWith('telcogh_'))&&!alert.reference&&alert.label!=='supplier_uncertain'&&<a href="/admin#system" className="inline-flex min-h-11 items-center text-emerald-300">Open supplier health</a>}
   {alert.reference&&<a href={'/admin#orders/ref/'+encodeURIComponent(alert.reference)} className="inline-flex min-h-11 items-center text-emerald-300">Open order</a>}
   {alert.assistance_reference&&<a href={'/admin#orders/assistance/'+encodeURIComponent(alert.assistance_reference)} className="inline-flex min-h-11 items-center text-emerald-300">Open assistance request</a>}
   {!alert.resolved&&!alert.acknowledged_at&&<AdminButton disabled={busy} onClick={onAcknowledge}>Acknowledge</AdminButton>}
  </div>
 </div>;
}

export function AdminStaffAlertDetail({token,id,onChanged}:{token:string;id:string;onChanged?:()=>void}) {
 const [alert,setAlert]=useState<StaffAlert|null>(null);
 const [error,setError]=useState('');
 const [busy,setBusy]=useState(false);
 const [revision,refresh]=useState(0);
 const path='admin/notifications/staff/alerts/'+encodeURIComponent(id);
 useEffect(()=>{
  const abort=new AbortController();
  void notificationHttp(token,path,'GET',undefined,abort.signal).then(value=>{
   if(!abort.signal.aborted)setAlert(value.alert);
  },e=>{
   if(!abort.signal.aborted){setAlert(null);setError(e.message);}
  });
  return ()=>abort.abort();
 },[token,path,revision]);
 async function acknowledge(){
  setBusy(true);setError('');
  try{
   await notificationHttp(token,path+'/ack','PUT',{});
   setAlert(current=>current?{...current,acknowledged_at:new Date().toISOString()}:null);
   refresh(n=>n+1);onChanged?.();
  }catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 }
 return <AdminPanel title="Staff operational alert" actions={<a href="/admin#notifications/staff" className="inline-flex min-h-11 items-center text-sm text-emerald-300">Staff alert history</a>}>
  {error&&<AdminError message={error} onRetry={()=>{setError('');refresh(n=>n+1);}}/>}
  {alert?<StaffAlertCard alert={alert} busy={busy} onAcknowledge={()=>void acknowledge()}/>:!error&&<AdminLoading label="Loading staff alert…"/>}
 </AdminPanel>;
}

export function AdminStaffAlerts({token,onChanged}:{token:string;onChanged?:()=>void}){
 const request=(path='',method='GET',body?:unknown,signal?:AbortSignal)=>
  notificationHttp(token,'admin/notifications/staff'+path,method,body,signal);
 const [data,setData]=useState<StaffRead|null>(null);
 const [sms,setSms]=useState<StaffSms|null>(null);
 const [smsEdit,setSmsEdit]=useState(false);
 const [smsError,setSmsError]=useState('');
 const [revision,refresh]=useState(0);
 const [page,setPage]=useState(0);
 const [busy,setBusy]=useState(false);
 const [error,setError]=useState('');
 const [message,setMessage]=useState('');
 const [setupStage,setSetupStage]=useState<'registration'|'enrollment'|'enrolled'|null>(null);
 const [permission,setPermission]=useState(notificationPermissionState);
 useEffect(()=>{
  const abort=new AbortController();
  const timer=window.setTimeout(()=>{
   void request('?offset='+page*25,'GET',undefined,abort.signal).then(value=>{if(!abort.signal.aborted)setData(value);},e=>{
    if(!abort.signal.aborted)setError(e.message);
   });
   void request('/sms','GET',undefined,abort.signal).then(value=>{if(!abort.signal.aborted){setSms(value);setSmsError('');}},e=>{
    if(!abort.signal.aborted)setSmsError(e.message);
   });
  },0);
  return ()=>{abort.abort();window.clearTimeout(timer);};
 },[token,revision,page]);
 const update=async(action:()=>Promise<unknown>,feedback:string)=>{
  setBusy(true);setError('');setMessage('');setSetupStage(null);
  try{await action();setMessage(feedback);refresh(n=>n+1);onChanged?.();}
  catch(e){setError((e as Error).message);}
  finally{setBusy(false);}
 };
 async function enroll(){
  setSetupStage('registration');
  let deviceId:string|undefined;
  const client={...httpCustomerNotificationsClient,async register(_session:string,subscription:Parameters<typeof httpCustomerNotificationsClient.register>[1]){
   try{
    const registered=await request('/subscriptions','PUT',{subscription});
    if(registered.success!==true||typeof registered.deviceId!=='string')throw new Error('Device registration could not be confirmed.');
    deviceId=registered.deviceId;
    return {ok:true as const,value:undefined};
   }catch(e){return {ok:false as const,message:(e as Error).message};}
  }};
  const result=await subscribeThisDevice(client,token);
  setPermission(result.permission);
  if(result.permission!=='granted')throw new Error(result.message||'Allow notifications in your browser settings, then try again.');
  if(result.server!=='subscribed'||!deviceId)throw new Error(result.message||'The server could not confirm this browser registration. Try again.');
  setSetupStage('enrollment');
  await request('/devices/'+encodeURIComponent(deviceId),'PUT',{enabled:true});
  setSetupStage('enrolled');
 }
 return <div className="space-y-4">
  <AdminPanel title="Staff operational alerts">
   <div className="space-y-3 text-sm text-slate-300">
    <p>Get checkout assistance and other operational alerts on an enrolled Admin device.</p>
    <div className="flex flex-wrap gap-2">
     <StatusPill tone={data?.enabled&&!data.paused?'success':'warning'}>{!data?'Checking setup':!data.installed?'Storage not installed':!data.enabled?'Push disabled':data.paused?'Global push paused':'Push ready'}</StatusPill>
     <StatusPill tone={permission==='granted'?'success':'neutral'}>{permission==='granted'?'Browser permission granted':permission==='denied'?'Browser permission blocked':'Browser permission pending'}</StatusPill>
    </div>
    <div className="flex flex-wrap gap-2">
     <AdminButton disabled={busy||!data?.enabled} onClick={()=>void update(enroll,'Staff alerts are enabled on this device.')}>Enable Admin alerts on this device</AdminButton>
     <AdminButton disabled={busy} onClick={()=>{setError('');refresh(n=>n+1);}}>Refresh</AdminButton>
    </div>
    {data?.devices.filter(device=>device.enrolled).map(device=><div key={device.id} className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2">
     <span className="mr-auto">Enrolled device · {new Date(device.updated_at).toLocaleDateString('en-GH')}</span>
     <AdminButton disabled={busy||!data.enabled||data.paused} onClick={()=>void update(()=>request('/test','POST',{deviceId:device.id}),'Test queued. Refresh to check provider acceptance, then check the device for receipt.')}>Send test</AdminButton>
     <AdminButton disabled={busy} onClick={()=>void update(()=>request('/devices/'+device.id,'PUT',{enabled:false}),'Staff alerts disabled on that device.')}>Disable</AdminButton>
    </div>)}
    {busy&&setupStage==='registration'&&<p role="status">Checking browser permission and registering this device…</p>}
    {busy&&setupStage==='enrollment'&&<p role="status">Browser registered. Enrolling it for staff alerts…</p>}
    {error&&<div role="alert"><AdminNotice title={setupStage==='registration'?'Browser registration incomplete':setupStage==='enrollment'?'Browser registered. Staff enrollment incomplete.':'Could not confirm the latest request'}>{error}</AdminNotice></div>}
    {message&&<p role="status">{message}</p>}
   </div>
  </AdminPanel>
  <AdminPanel title="Critical SMS escalation">
   <div className="space-y-3 text-sm text-slate-300">
    <p role={smsError?'status':undefined}>{smsError||(!sms?'Checking readiness…':!sms.configured?'No verified staff destination is configured for this account.':!sms.installed?'Staff SMS storage is pending.':!sms.enabled?'Staff SMS sending is disabled.':sms.ready?'Staff SMS is ready for eligible critical alerts.':sms.enrolled?'Staff SMS is enrolled. The sending checks have not cleared.':'Confirm your own configured handset to receive critical SMS alerts.')}</p>
    {sms?.configured&&sms.installed&&<div className="flex flex-wrap items-center gap-2">
     <span className="mr-auto">{sms.mask} · {sms.sandbox?'Sandbox':'Live'} · Up to {sms.dailySegments} segments per day · Escalates after {sms.acknowledgementMinutes} minutes without acknowledgement</span>
     <AdminButton disabled={busy||!!smsError} onClick={()=>setSmsEdit(true)}>{sms.enrolled?'Withdraw SMS permission':'Opt in to critical SMS'}</AdminButton>
    </div>}
    {!!sms?.history?.length&&<ul className="space-y-1">{sms.history.map(row=><li key={row.id}>{new Date(row.created_at).toLocaleString('en-GH',{timeZone:'Africa/Accra'})} · {smsStates[row.state]??'Unknown status'}</li>)}</ul>}
   </div>
  </AdminPanel>
  {smsEdit&&sms&&<ConfirmAction title={sms.enrolled?'Withdraw staff SMS permission?':'Allow critical SMS on your handset?'} summary={sms.enrolled?'Queued alerts must pass the permission check before sending.':`Confirm that the configured number ${sms.mask} is yours and can receive critical Mystery Hub alerts.`}
    acknowledgement={sms.enrolled?undefined:'I control this number and consent to critical staff SMS.'} confirmLabel={sms.enrolled?'Withdraw permission':'Save permission'}
    onClose={()=>setSmsEdit(false)} onConfirm={()=>{setSmsEdit(false);void update(()=>request('/sms','PUT',{enabled:!sms.enrolled,confirmed:true}),'Staff SMS permission saved.');}} />}
  {data?.installed&&<AdminPanel title={`Operational history · ${data.unacknowledged} unacknowledged`}>
   <ul className="space-y-3">
    {data.alerts.map(alert=><li key={alert.id}><StaffAlertCard alert={alert} busy={busy}
      onAcknowledge={()=>void update(()=>request('/alerts/'+alert.id+'/ack','PUT',{}),'Alert acknowledged.')}/></li>)}
   </ul>
   {!data.alerts.length&&<p className="text-sm text-slate-400">{page?'No alerts on this page.':'No staff alerts have been recorded.'}</p>}
   {(page>0||data.hasMore)&&<div className="mt-3 flex flex-wrap gap-2">
    <AdminButton disabled={busy||page===0} onClick={()=>setPage(page-1)}>Previous</AdminButton>
    <AdminButton disabled={busy||!data.hasMore} onClick={()=>setPage(page+1)}>Next</AdminButton>
   </div>}
  </AdminPanel>}
 </div>;
}
