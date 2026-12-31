import test from 'node:test';
import assert from 'node:assert/strict';
import { checkBundleCoverage } from '../../services/bundleCoverage.js';
import { TelcoghClient } from '../telcogh/client.js';
import { SuccessBizHubClient } from '../successBizHub/client.js';
import { telcoghCatalogueEvidence } from './fixtures/telcoghCatalogue.js';
import { directCatalogue } from '../../data/directSupplierCatalog.js';

const telco=(data:unknown[])=>new TelcoghClient('fixture',async(_url,init)=>{
  assert.equal(init?.method,'GET');
  return Response.json({status:'success',count:data.length,data});
});

test('standard catalogue preserves 39 existing sizes and reports three historical gaps without activation',async t=>{
  const sbh=new SuccessBizHubClient();
  t.mock.method(sbh,'isConfigured',()=>true);
  const endpoints:string[]=[];
  t.mock.method(sbh,'getReadinessResource',async(path:string)=>{
    endpoints.push(path);
    if(path==='/services') return {data:{keyPermissions:{orders:true},services:[{id:'orders',keyGranted:true,available:true}]}};
    return {data:[{kind:'data',network:'MTN',name:'MTN Express',slug:'mtn_express',packages:[
      {id:'sample',sizeLabel:'7GB',priceMinor:3000,validity:'30 days',available:true},
    ]}]};
  });
  const report=await checkBundleCoverage(sbh,telco(telcoghCatalogueEvidence.data));
  assert.deepEqual(endpoints,['/services','/catalog']);
  assert.deepEqual(report.networks.map(n=>n.configured),[13,18,8]);
  assert.deepEqual(report.rows.filter(r=>r.telco==='observed').map(r=>[r.id,r.telcoId,r.telcoCostMinor]),
    [['mtn-50gb',48,19500],['mtn-100gb',49,39000],['telecel-5gb',8,1950]]);
  assert.equal(report.rows.find(r=>r.id==='mtn-7gb')?.sbhCostMinor,3000);
  assert.ok(report.rows.every(r=>!r.qualified&&!r.listed&&r.validity===null&&r.stock==='unspecified'));
  assert.equal(directCatalogue.length,39);
});

test('unknown supplier state is distinct from a checked catalogue with no match',async t=>{
  const sbh=new SuccessBizHubClient();
  t.mock.method(sbh,'isConfigured',()=>false);
  const report=await checkBundleCoverage(sbh,new TelcoghClient(''));
  assert.ok(report.rows.every(r=>r.sbh==='unchecked'&&r.telco==='unchecked'));
  assert.equal(report.telcoStatus,'not_configured');
  const plan={network:'MTN',name:'50GB',package_size:'50GB',product_id:222,validity:'',price:'200.00',available:false};
  const other={...plan,name:'70GB',package_size:'70GB',product_id:223};
  const changed=await checkBundleCoverage(sbh,telco([plan,other]));
  assert.equal(changed.rows.find(r=>r.id==='mtn-50gb')?.telco,'selector_changed');
  assert.equal(changed.rows.find(r=>r.id==='mtn-50gb')?.stock,'unavailable');
  assert.equal(changed.rows.find(r=>r.id==='mtn-70gb')?.telco,'observed');
  assert.equal(changed.rows.find(r=>r.id==='mtn-9gb')?.telco,'not_listed');
  const ambiguous=await checkBundleCoverage(sbh,telco([plan,{...plan,product_id:224}]));
  assert.equal(ambiguous.rows.find(r=>r.id==='mtn-50gb')?.telco,'ambiguous');
});
