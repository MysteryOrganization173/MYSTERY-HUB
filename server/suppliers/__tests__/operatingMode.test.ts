import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import {after, before, test} from 'node:test';
import type { AddressInfo } from 'node:net';
import express from 'express';
import { enforceOperatingMode, dataApiAllowed } from '../../middleware/operatingMode.js';
import { operatingStatus, saveOperatingMode } from '../../services/operatingMode.js';
import { apiRouter } from '../../routes/api.js';
import { adminServiceControlRouter } from '../../routes/serviceControlApi.js';
import { PaystackServerService } from '../../services/paystackService.js';
import { ReferralService } from '../../services/referralService.js';
import type {OrderRecord} from '../../types/orders.js';

const app=express();
app.use(enforceOperatingMode,express.json());
app.use('/api/admin/service-control',adminServiceControlRouter);
app.use('/api',apiRouter);
app.all('*',(_req,res)=>res.sendStatus(204));
const server=app.listen(0,'127.0.0.1');
let origin: string;
before(async()=>{ if(!server.listening) await new Promise<void>(resolve=>server.once('listening',resolve)); origin='http://127.0.0.1:'+(server.address() as AddressInfo).port; });
after(async()=>{delete process.env.PLATFORM_OPERATING_MODE;delete process.env.PAYSTACK_NEW_CHECKOUT_ENABLED;await new Promise<void>(resolve=>server.close(()=>resolve()));});
const http=(path:string,method='GET',body?:object)=>fetch(origin+path,{method,headers:body?{'Content-Type':'application/json'}:{},body:body?JSON.stringify(body):undefined});

test('Admin changes are versioned and the public restriction does not control the merchant pause',async()=>{
  process.env.PLATFORM_OPERATING_MODE='DATA_ONLY';
  process.env.PAYSTACK_NEW_CHECKOUT_ENABLED='false';
  const initial=await operatingStatus();
  assert.equal(initial.mode,'DATA_ONLY');
  const input={mode:'FULL_PLATFORM',confirmation:'FULL_PLATFORM',expectedRevision:initial.revision};
  assert.equal((await http('/api/admin/service-control/operating-mode','POST',input)).status,401);
  await assert.rejects(saveOperatingMode('admin-fixture',{...input,confirmation:'yes'}),/exact name/);
  const full=await saveOperatingMode('admin-fixture',input);
  assert.equal(full.newPaystackPayments,false);
  assert.equal((await http('/marketplace')).status,204);
  await assert.rejects(saveOperatingMode('admin-fixture',input),/Refresh/);
  const next=await saveOperatingMode('admin-fixture',{mode:'DATA_ONLY',confirmation:'DATA_ONLY',expectedRevision:full.revision});
  assert.equal(next.mode,'DATA_ONLY');
  assert.notEqual(next.revision,full.revision);
});

test('direct routes, alternate preview paths, methods and public APIs are gated',async()=>{
  for(const p of ['/website-builder/edit/fixture','/sites/fixture','/marketplace/item','/g/example','/greetings','/countdown','/wallet','/c/example','/?isolated_template_preview=fixture',
    '/data?owner_preview=1','/assets/%2e%2e%2fapp/index.html']) {
    const r=await http(p);assert.equal(r.status,503,p);assert.match(r.headers.get('x-robots-tag')!,/noindex/);
  }
  for(const p of ['/api/afa/config','/api/websites/fixture/storefront','/api/public/sites/fixture','/api/marketplace/products',
    '/api/experiences/countdown','/api/mystery-ai/history','/api/campaigns/resolve/fixture','/api/creative-studio/config','/api/results-checkers/config']) {
    assert.equal((await http(p)).status,503,p);
  }
  for(const p of ['/api/referrals/capture','/api/finance/topups','/api/finance/transfer','/api/websites/fixture/store-checkout','/api/experiences/greetings','/api/commercial/products']) {
    assert.equal((await http(p,'POST',{})).status,503,p);
  }
  for(const p of ['/','/data','/help','/orders','/airtime','/afa','/website-builder','/marketplace','/creative-studio','/about','/services','/earn','/developers','/developers/reference/payments','/results-checkers','/results-checkers?order=MH-fixture']) assert.equal((await http(p)).status,204,p);
  assert.equal((await http('/api/account/orders')).status,401);
  assert.equal((await http('/api/orders/lookup/MH-FIXTURE')).status,404);
  assert.equal((await http('/api/payments/verify/MH_FIXTURE')).status,404);
  assert.equal(dataApiAllowed('POST','/api/webhooks/paystack'),true);
  assert.equal(dataApiAllowed('POST','/api/webhooks/success-biz-hub'),true);
});

test('Data-only permits the precise customer push registration, settings and inbox routes, not arbitrary writes', () => {
  const allowed = [
    ['GET', '/api/notifications/config'], ['GET', '/api/notifications/preferences'],
    ['GET', '/api/notifications/subscriptions'], ['PUT', '/api/notifications/subscriptions'],
    ['PUT', '/api/notifications/preferences'], ['GET', '/api/notifications/guest'],
    ['PUT', '/api/notifications/guest'], ['DELETE', '/api/notifications/guest'],
    ['GET', '/api/notifications/inbox'], ['GET', '/api/notifications/inbox/01234567-89ab-4def-8123-456789abcdef'],
    ['DELETE', '/api/notifications/subscriptions/01234567-89ab-4def-8123-456789abcdef'],
  ];
  for (const [method,path] of allowed) assert.equal(dataApiAllowed(method,path),true,`${method} ${path}`);
  for (const [method,path] of [
    ['POST','/api/notifications/subscriptions'], ['PUT','/api/notifications/inbox'],
    ['GET','/api/notifications/inbox/invalid'], ['POST','/api/notifications/campaigns'],
    ['PUT','/api/notifications/settings'], ['PUT','/api/notifications/guest/other'],
  ]) assert.equal(dataApiAllowed(method,path),false,`${method} ${path}`);
});

test('legacy browser checkout is rejected before any provider call; no rewards on marked orders',async t=>{
  for(const body of [{productId:'mtn-1gb'},{productId:'instant-fixture'},{productId:'airtime'},{productId:'mtn-1gb',paymentMethod:'wallet'}]) {
    const r=await http('/api/payments/initialize','POST',body);
    assert.equal(r.status,503);
    assert.equal((await r.json()).code, body.paymentMethod || body.productId==='airtime'?'SERVICE_SUSPENDED':'PAYMENTS_PAUSED');
  }
  // The shared initializer may reject before it reaches the adapter. Exercise the private submission gate independently.
  const outbound=t.mock.method(globalThis,'fetch',async()=>assert.fail('Paused merchant contacted'));
  const adapter=PaystackServerService as unknown as {sendInitialization(input:{reference:string,email:string,amountPesewas:number}):Promise<{success:boolean;definitiveFailure?:boolean}>};
  const result=await adapter.sendInitialization({reference:'fixture',email:'fixture@example.invalid',amountPesewas:499});
  assert.equal(result.success,false);assert.equal(result.definitiveFailure,true);
  assert.equal(outbound.mock.callCount(),0);
  assert.equal(await ReferralService.processOrderReward({commercial_context:{referralSuspended:true}} as OrderRecord),null);
});

test('every responsive Mashup image reaches static serving in data-only mode',async()=>{
  assert.equal((await operatingStatus()).mode,'DATA_ONLY');
  const source=readFileSync(new URL('../../../src/components/data/MashupCatalogue.tsx',import.meta.url),'utf8');
  const paths=new Set(source.match(/\/[\w/-]+\.webp/g));
  assert.equal(paths.size,3);
  for(const path of paths){
    assert.equal((await http(path)).status,204,path);
    const image=readFileSync(new URL('../../../public'+path,import.meta.url));
    assert.equal(image.toString('ascii',8,12),'WEBP',path);
  }
});
