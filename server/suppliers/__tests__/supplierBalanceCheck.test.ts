import assert from 'node:assert/strict';
import {afterEach, beforeEach, mock, test} from 'node:test';
import express from 'express';
import {AuthStore} from '../../db/authStore.js';
import {adminCommercialRouter} from '../../routes/commercialApi.js';
import {CommercialService} from '../../services/commercialService.js';
import {FulfilmentService} from '../../services/fulfilmentService.js';
import {ServiceControlService} from '../../services/serviceControlService.js';
import {supplierBalanceCheck} from '../../services/supplierBalanceCheck.js';

const provider = FulfilmentService.getProvider();
const balance = (minor:number) => ({providerName:'SBH',balancePesewas:minor,balanceGhc:minor/100,currency:'GHS' as const});
const http = globalThis.fetch;
beforeEach(() => {
  assert.equal(process.env.DATABASE_URL,undefined);
  mock.method(globalThis,'fetch',async () => {throw Error('External requests prohibited');});
  mock.method(provider.client,'isConfigured',() => true);
  mock.method(ServiceControlService,'blockedNetworks',async () => new Set(['mtn']));
});
afterEach(() => mock.restoreAll());

test('one fresh SBH wallet and catalogue for listed bundles only, using the cost of one order',async () => {
  const {products} = await CommercialService.catalog();
  const offers = ['airteltigo','telecel'].map(network => ({
    kind:'data', name:network, network, slug:network==='airteltigo'?'ishare_data_bundle':'telecel',
    packages:products.filter(p => p.network===network).map(p => ({
      sizeLabel:p.dataAmount,priceMinor:parseInt(p.dataAmount)*(network==='telecel'?400:390),
    })),
  }));
  const wallet=mock.method(provider,'getBalance',async () => balance(6900));
  const catalog=mock.method(provider,'getRawCatalog',async () => offers);
  const result=await supplierBalanceCheck();
  assert.equal(result.total,26);
  assert.deepEqual(result.unknown,[]);
  assert.equal(result.gaps.length,12);
  assert.deepEqual(result.gaps.slice(0,2),[
    {label:'AirtelTigo (AT) 20GB',costMinor:7800,gapMinor:900},
    {label:'Telecel Ghana 20GB',costMinor:8000,gapMinor:1100},
  ]);
  assert.ok(!JSON.stringify(result).includes('ishare_data_bundle'));
  for (const method of [wallet,catalog]) {
    assert.equal(method.mock.callCount(),1);
    assert.deepEqual(method.mock.calls[0].arguments,[true]);
  }
});

test('exact balance fits and disabled, duplicate, zero and missing costs remain unverified',async () => {
  mock.method(provider,'getBalance',async () => balance(4000));
  mock.method(provider,'getRawCatalog',async () => [{kind:'data',name:'Telecel',network:'telecel',packages:[
    {sizeLabel:'10GB',priceMinor:4000}, {sizeLabel:'15GB',priceMinor:4001},
    {sizeLabel:'20GB',priceMinor:8000,enabled:false}, {sizeLabel:'25GB',priceMinor:0},
    {sizeLabel:'30GB',priceMinor:11000}, {sizeLabel:'30 GB',priceMinor:12000},
  ]}]);
  const result=await supplierBalanceCheck();
  assert.deepEqual(result.gaps,[{label:'Telecel Ghana 15GB',costMinor:4001,gapMinor:1}]);
  assert.equal(result.unknown.length,result.total-2);
  assert.ok(!result.unknown.some(label => label.includes('MTN')));
});

test('no active products skips both provider reads',async () => {
  mock.method(CommercialService,'catalog',async () => ({version:'test',products:[]}));
  const wallet=mock.method(provider,'getBalance'), catalog=mock.method(provider,'getRawCatalog');
  assert.equal((await supplierBalanceCheck()).total,0);
  assert.equal(wallet.mock.callCount()+catalog.mock.callCount(),0);
});

test('invalid balances fail closed without suggesting a zero balance', async () => {
  mock.method(provider,'getRawCatalog',async () => []);
  for (const value of [balance(-1),balance(0.5),{...balance(1000),currency:'USD'}]) {
    const wallet=mock.method(provider,'getBalance',async () => value);
    await assert.rejects(supplierBalanceCheck,/Unverified/);
    wallet.mock.restore();
  }
});

test('only an authenticated admin can request the check, with no cache or supplier errors exposed',async () => {
  const app=express(); app.use('/admin',adminCommercialRouter);
  const server=app.listen(0,'127.0.0.1');
  await new Promise<void>(r => server.once('listening',r));
  const url=`http://127.0.0.1:${(server.address() as any).port}/admin/supplier-balance-check`;
  const wallet=mock.method(provider,'getBalance',async () => balance(0));
  mock.method(provider,'getRawCatalog',async () => []);
  try {
    for (const role of ['customer','admin'] as const) {
      await AuthStore.createUser({id:'balance-'+role,name:'Fixture',email:null,phone:null,passwordHash:'fixture',role});
      await AuthStore.createSession('balance-'+role,'balance-token-'+role);
    }
    const headers={Authorization:'Bearer balance-token-admin'};
    assert.equal((await http(url)).status,401);
    assert.equal((await http(url,{headers:{Authorization:'Bearer balance-token-customer'}})).status,403);
    assert.equal((await http(url,{method:'POST',headers})).status,404);
    assert.equal(wallet.mock.callCount(),0);
    const response=await http(url,{headers});
    assert.equal(response.status,200);
    assert.equal(response.headers.get('cache-control'),'no-store');
    const data=await response.json();
    assert.equal(data.balanceMinor,0);
    assert.equal(data.unknown.length,data.total);
    wallet.mock.mockImplementation(async () => {throw Error('private supplier response');});
    const failed=await http(url,{headers});
    assert.equal(failed.status,503);
    assert.doesNotMatch(await failed.text(),/private supplier response/);
  } finally {await new Promise<void>(r=>server.close(()=>r()));}
});
