import {test} from 'node:test';
import assert from 'node:assert/strict';
import {SuccessBizHubClient} from '../successBizHub/client.js';
import {instantPackages} from '../successBizHub/instantCatalogue.js';
import {toPublicInstantBundle} from '../../data/instantBundlePricing.js';

const plan={id:'17',network:'MTN',name:'Test',priceMinor:100};
test('documented envelopes, numeric identifiers and shared Flexi ratios are normalized once',()=>{
  for(const list of [[plan],{packages:[plan]},{products:[plan]},{items:[plan]}]){
    assert.deepEqual(instantPackages({data:list}),[plan]);
  }
  const data={items:[{...plan,id:17,mode:'flexi'}],flexiPayRatio:'0.94',available:true};
  const row=instantPackages({data} as any)[0];
  assert.equal(row.id,'17');
  assert.equal(row.payableRatio,0.94);
  assert.equal(instantPackages({data:{...data,available:false}} as any).length,0);
  assert.equal(instantPackages({data:{...data,flexiPayRatio:'0.7bad'}} as any).length,0);
});
test('stale, malformed and conflicting catalogue entries cannot be selected',()=>{
  for(const response of [{status:'error',data:[plan]},{success:false,data:[plan]},
    {data:[plan,{...plan,id:17}]},{data:[plan,{...plan,id:'instant-17',enabled:false}]},
    {data:[{...plan,available:'false'}]},{data:[{...plan,mode:'fixed',isFlexi:true}]},
    {data:[{...plan,network:'unknown'}]}]){
    assert.deepEqual(instantPackages(response as any),[]);
  }
  assert.equal(toPublicInstantBundle({...plan,network:'unknown'}),null);
});
test('entitlement denial, service suspension and duplicate service IDs cannot be overridden by another positive field', async t=>{
  const client=new SuccessBizHubClient();
  const service={id:'instant_bundles',keyGranted:true,available:true};
  let data:any;
  t.mock.method(client,'getServices',async()=>({status:'success',data}));
  for(const [permission,services] of [[false,[service]],[true,[{...service,keyGranted:false}]],
    [true,[{...service,enabled:false}]],[true,[service,service]],[true,[{...service,available:'false'}]]]){
    data={keyPermissions:{instant_bundles:permission},services};
    assert.equal((await client.checkInstantBundlesService()).available,false);
  }
});
test('failed catalogue envelopes never poison retries or share results between credentials', async t=>{
  const previous=process.env.SUCCESS_BIZ_HUB_API_KEY;
  try{
    process.env.SUCCESS_BIZ_HUB_API_KEY='test-only-a';
    let calls=0; const get=t.mock.method(globalThis,'fetch',async()=>Response.json(++calls===1?
      {success:false,data:[plan]}:{success:true,data:[plan]}));
    const client=new SuccessBizHubClient();
    assert.equal((await client.getInstantBundles()).success,false);
    assert.equal((await client.getInstantBundles()).success,true);
    await client.getInstantBundles();
    assert.equal(get.mock.callCount(),2);
    process.env.SUCCESS_BIZ_HUB_API_KEY='test-only-b';
    await client.getInstantBundles();
    assert.equal(get.mock.callCount(),3);
  }finally{
    if(previous===undefined)delete process.env.SUCCESS_BIZ_HUB_API_KEY;
    else process.env.SUCCESS_BIZ_HUB_API_KEY=previous;
  }
});
