import assert from 'node:assert/strict';
import {test} from 'node:test';
import {randomUUID} from 'node:crypto';
import {requestAssistance,assistanceStatus,saveAssistanceStatus} from '../../services/checkoutAssistance.js';
import {FinanceStore} from '../../db/financeStore.js';
import {AdminAuditStore} from '../../db/adminAuditStore.js';
import {dataApiAllowed} from '../../middleware/operatingMode.js';
import {assistanceMessage} from '../../../src/components/checkout/CheckoutAssistance.js';
import {BUSINESS_CONFIG} from '../../../src/config/business.js';
import {assistedBuyer} from '../../sms/assistedEvidence.js';
import {validationFields,ArkeselClient,arkeselConfig} from '../../sms/arkesel.js';

test('WhatsApp fallback labels displayed price, distinguishes denial, uncertainty and technical checks',()=>{
 const base={productId:'mtn-5gb',network:'MTN',bundle:'5GB',recipient:'024 123 4567',displayedMinor:2199,reason:'verification_required' as const};
 const text=assistanceMessage(base);
 assert.match(text,/Recipient: 0241234567/);
 assert.match(assistanceMessage({...base,compact:true}),/Recipient: ending in 4567/);
 assert.doesNotMatch(assistanceMessage({...base,compact:true}),/0241234567/);
 assert.match(text,/GH₵21.99 \(last displayed; please confirm\)/);
 assert.match(text,/may need additional verification/);
 assert.doesNotMatch(text,/queue|Request reference/);
 assert.match(assistanceMessage({...base,reason:'verification_unavailable'}),/could not be completed/);
 const uncertain=assistanceMessage({...base,reason:'payment_status',orderReference:'MH-FIXTURE'},
   {reference:'MH-HELP-FIXTURE000000000',orderReference:'MH-FIXTURE',minor:2199,current:true,promotion:'December Special'});
 assert.match(uncertain,/check my existing payment/);
 assert.match(uncertain,/Existing order reference: MH-FIXTURE/);
 assert.doesNotMatch(uncertain,/0241234567/);
 assert.doesNotMatch(uncertain,/before I pay/);
 const unassociated=assistanceMessage({...base,reason:'payment_status',orderReference:'MH-UNASSOCIATED'},
   {reference:'MH-HELP-FIXTURE000000000',orderReference:null,minor:2199,current:true,promotion:null});
 assert.doesNotMatch(unassociated,/MH-UNASSOCIATED|before I pay/);
 const address=new URL(BUSINESS_CONFIG.getGeneralWhatsAppUrl(uncertain));
 assert.equal(address.origin+address.pathname,BUSINESS_CONFIG.contact.supportWhatsAppUrl);
 assert.equal(address.searchParams.get('text'),uncertain);
});

test('fallback works honestly without a storage migration; feature setting is audited and scoped',async()=>{
 FinanceStore._reset();AdminAuditStore._clearDevStore();
 const input={productId:'mtn-5gb',recipient:'0241234567',reason:'payment_unavailable',requestKey:randomUUID()};
 assert.equal(dataApiAllowed('POST','/api/checkout-assistance'),true);
 assert.equal(dataApiAllowed('POST','/api/afa/payments/initialize'),false);
 assert.equal((await assistanceStatus()).available,true);
 await assert.rejects(requestAssistance(input,null),/storage is unavailable/);
 await assert.rejects(requestAssistance({...input,price:1},null),/Invalid/);
 const changed=await saveAssistanceStatus('synthetic-admin',{enabled:false,revision:'initial'});
 assert.equal(changed.available,false);
 await assert.rejects(requestAssistance(input,null),/disabled/);
 await assert.rejects(saveAssistanceStatus('synthetic-admin',{enabled:true,revision:'initial'}),/Settings changed/);
 assert.equal((await AdminAuditStore.findRecent()).filter(a=>a.action==='checkout_assistance_setting_changed').length,1);
});

test('assisted SMS uses matching immutable external evidence and a fresh rollout cutoff',()=>{
 const saved={...process.env};try{
  process.env.ARKESEL_ASSISTED_TRANSACTIONAL_ENABLED='true';
  process.env.ARKESEL_ASSISTED_TRANSACTIONAL_START_AT='2026-01-01T00:00:00Z';
  const time=new Date(Date.now()-2000).toISOString();
  const order={created_at:time,payment_provider:'admin_external',payment_status:'recorded',service_type:'data',
    amount:2199,currency:'GHS',recipient_phone:'+233241234567',customer_phone:'+233501234567',user_id:null};
  const evidence={source:'admin_external',created_at:time,snapshot:{transactionalSms:true,externalReference:'FIXTURE-CASH',
    recipient:order.recipient_phone,customerPhone:order.customer_phone,customerId:null,product:{retailMinor:2199}}};
  assert.equal(assistedBuyer(order,evidence,'order_processing')?.phone,order.customer_phone);
  assert.equal(assistedBuyer(order,evidence,'refund_update'),null);
  assert.equal(assistedBuyer({...order,payment_provider:'complimentary'},evidence,'order_delivered'),null);
  assert.equal(assistedBuyer({...order,amount:1},evidence,'order_delivered'),null);
  assert.equal(assistedBuyer(order,{...evidence,snapshot:{...evidence.snapshot,transactionalSms:false}},'order_delivered'),null);
  process.env.ARKESEL_ASSISTED_TRANSACTIONAL_START_AT='2099-01-01T00:00:00Z';
  assert.equal(assistedBuyer(order,evidence,'order_delivered'),null);
 }finally{process.env=saved;}
});

test('ordinary SMS JSON and structured message field match the official v2 contract',async()=>{
 const config=()=>arkeselConfig({ARKESEL_SMS_ENABLED:'true',ARKESEL_API_KEY:'fixture',ARKESEL_SENDER_ID:'MYSTERY HUB',
  ARKESEL_TEST_ONLY:'true',ARKESEL_TEST_NUMBERS:'+233241234567'});
 const send=new ArkeselClient(config,async(url,opts)=>{
  assert.equal(url,'https://sms.arkesel.com/api/v2/sms/send');
  assert.equal(opts?.method,'POST');
  assert.equal(new Headers(opts.headers).get('api-key'),'fixture');
  assert.deepEqual(JSON.parse(String(opts.body)),{sender:'MYSTERY HUB',message:'Synthetic transaction only.',recipients:['233241234567'],sandbox:true,callback_url:'https://mysteryhub-api.onrender.com/api/sms/arkesel/callback'});
  return Response.json({errors:{message:['synthetic field rule']},message:'private text redacted'},{status:422});
 });
 await assert.rejects(send.send('Synthetic transaction only.',['+233241234567']),(error:any)=>{
  assert.deepEqual(error.details,{httpStatus:422,fields:['message']});
  assert.equal(error.uncertain,false);return true;
 });
 assert.deepEqual(validationFields({message:'SMS message rejected'}),[]);
});
