import {strict as assert} from 'node:assert';
import {test} from 'node:test';
import {telcoghCatalogueEvidence} from './fixtures/telcoghCatalogue.js';
import {TelcoghClient,TelcoghError,qualifiedTelcoghMappings} from '../telcogh/client.js';
import {directCatalogue} from '../../data/directSupplierCatalog.js';

const client=(evidence:unknown)=>new TelcoghClient('fixture',async(_input,init)=>{
 assert.equal(init?.method,'GET');
 return Response.json(evidence);
});

test('authenticated catalogue normalizes the exact observed alias and retains unknown validity and availability',async()=>{
 const c=client(telcoghCatalogueEvidence);
 const {entries,rejected,unsupported}=await c.catalogue();
 assert.equal(unsupported,11);assert.deepEqual(rejected,[]);
 assert.equal(entries.length,39);
 assert.deepEqual(entries.find(e=>e.productId===8),{productId:8,network:'telecel',size:'5GB',supplierSize:'5',name:'5GB',validity:null,costMinor:1950,availability:'unspecified'});
 assert.ok(entries.every(e=>e.validity===null&&e.availability==='unspecified'));
 assert.equal(entries.filter(p=>p.network==='airteltigo').length,16);
 assert.deepEqual(await c.products(),[]);
 assert.deepEqual(qualifiedTelcoghMappings,[]);
 const live=new Set(directCatalogue.filter(e=>e.product.isActive).map(e=>e.product.network+':'+e.product.dataAmount));
 assert.equal(live.size,39);
 for(const e of entries)live.add(e.network+':'+e.size);
 assert.deepEqual(['mtn','airteltigo','telecel'].map(n=>[...live].filter(s=>s.startsWith(n+':')).length),[15,18,9]);
 assert.ok(live.has('telecel:100GB')&&live.has('airteltigo:9GB')&&live.has('airteltigo:12GB'));
 assert.ok(!live.has('mtn:7GB')&&!live.has('mtn:9GB')&&!live.has('mtn:12GB'));
});

test('quarantines malformed known rows for discovery while duplicate selectors and bad envelopes fail closed',async()=>{
 const good=telcoghCatalogueEvidence.data[0],alias=telcoghCatalogueEvidence.data.find(p=>p.product_id===8)!;
 const entries=[good,{...alias,name:'10GB'},{...good,product_id:999,price:'4.005'},
  {...good,product_id:998,package_size:'1GB',name:'2GB'},{...good,product_id:997,validity:'30 days',available:false}];
 const c=client({status:'success',data:entries,count:entries.length});
 const observations=await c.catalogue();
 assert.equal(observations.entries.length,2);
 assert.equal(observations.entries[1].availability,'unavailable');
 assert.deepEqual(observations.rejected.map(p=>p.issue),['catalogue_size_missing_or_invalid','catalogue_cost_invalid','catalogue_name_size_conflict']);
 await assert.rejects(c.products(),TelcoghError);
 for(const evidence of [{status:'success',count:2,data:[good,{...good,network:'OTHER'}]}, {status:'success',count:2,data:[good]}])
  await assert.rejects(client(evidence).catalogue(),TelcoghError);
});

test('qualified Telecel 5GB retains catalogue selector 5 and submits canonical 5GB once',async t=>{
 const {SupplierFundingStore}=await import('../../db/supplierFundingStore.js');
 const {routingOrder}=await import('./fixtures/routingOrder.js');
 const {telcoghCompletedStatuses}=await import('../telcogh/client.js');
 const previous=process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;
 process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED='true';
 t.after(()=>{if(previous===undefined)delete process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED;else process.env.SUPPLIER_FUNDING_ADMISSION_ENABLED=previous;});
 const mapping={productId:8,network:'telecel' as const,size:'5GB',supplierSize:'5',name:'5GB',validity:null,supplierStatedValidityDays:90 as const,
  hubProductId:'telecel-5gb',sbhEligibilityOffer:'telecel_expiry',auth:'bearer' as const,statusParameter:'order_reference' as const,
  submissionSelector:'network_size' as const,statuses:telcoghCompletedStatuses};
 let latched=false,posts=0;
 t.mock.method(SupplierFundingStore,'beginAttempt',async()=>{if(latched)return false;latched=true;return true;});
 const client=new TelcoghClient('synthetic',async(input,init)=>{
  if(String(input).endsWith('/products'))return Response.json({status:'success',count:1,data:[
   {product_id:8,network:'Telecel',package_size:'5',name:'5GB',validity:'',price:'19.50'}]});
  assert.ok(latched);assert.equal(init?.method,'POST');
  assert.deepEqual(JSON.parse(String(init?.body)),{network:'TELECEL',recipient:'0271234567',package_size:'5GB'});
  posts++;
  return Response.json({status:'success',order_reference:'fixture-telecel-5',recipient:'0271234567',network:'Telecel',package:'5GB',amount:19.5,order_status:'PAID'});
 });
 assert.deepEqual(await client.products(),[]);
 const products=await client.products([8]);
 assert.equal(products[0].supplierSize,'5');assert.equal(products[0].validity,null);
 const order=routingOrder({network:'telecel',product_id:'telecel-5gb',bundle_size_snapshot:'5GB',supplier_provider:'telcogh',
  supplier_offer_ref:'8',supplier_cost_minor:1950,payment_provider:'wallet'});
 assert.equal((await client.submit(order,products,mapping)).status,'accepted');
 await assert.rejects(client.submit(order,products,mapping),/uncertain_submission/);
 assert.equal(posts,1);
});
