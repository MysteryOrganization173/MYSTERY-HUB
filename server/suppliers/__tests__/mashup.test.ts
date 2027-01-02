import assert from 'node:assert/strict';
import {test} from 'node:test';
import {mashupPlans,mappingFor,type MashupMapping} from '../../data/mashup.js';
import {mashupCatalogue,mashupMargin} from '../../services/mashupCheckout.js';
import {sortTickets} from '../../../shared/mashup.js';
import {TelcoghClient} from '../telcogh/client.js';

const plan=mashupPlans[0];
const mapping:MashupMapping={id:'mashup-01',minutes:198,mb:512,sms:45,eligibility:'confirmed-mtn',
  apiId:99001,network:'MOCK',name:'Sample',size:'512MB',validity:null,evidence:'test only',
  auth:'bearer',statusParameter:'order_reference',statuses:{processing:['pending'],delivered:['completed'],failed:['failed']}};

test('eleven approved portal tuples in pesewas, no accidental API mappings or disclosures',async()=>{
  const expected=[
    [111,198,512,45,1200,1499],[222,442,1015,90,2200,2499],[333,514,2000,90,3200,3499],
    [444,222,4000,90,4200,4599],[555,718,3500,90,5150,5599],[6,355,5500,90,5600,5999],
    [7,460,6000,90,6100,6599],[8,575,7000,90,7600,8099],[9,975,6500,90,8100,8699],
    [10,712,7900,90,8600,9199],[11,1325,7900,90,10000,10699],
  ];
  assert.deepEqual(mashupPlans.map(p=>[p.portalId,p.minutes,p.mb,p.sms,p.costMinor,p.priceMinor]),expected);
  assert.deepEqual(mashupPlans.map(p=>p.id),expected.map((_,i)=>'mashup-'+String(i+1).padStart(2,'0')));
  process.env.MASHUP_RELEASE='off';
  assert.deepEqual(await mashupCatalogue(),[]);
  process.env.MASHUP_RELEASE='public';
  process.env.MASHUP_PURCHASES=process.env.MASHUP_TELCOGH_DISPATCH='true';
  const tickets=await mashupCatalogue();
  assert.equal(tickets.length,11);
  assert.ok(tickets.every(p=>!p.available));
  assert.doesNotMatch(JSON.stringify(tickets),/apiId|portalId|supplier|costMinor|telcogh/i);
  assert.deepEqual(sortTickets([...tickets].reverse(),'All'),tickets);
  assert.deepEqual(sortTickets(tickets,'Data').slice(0,2).map(p=>p.id),['mashup-10','mashup-11']);
  assert.equal(sortTickets(tickets,'Minutes')[0].minutes,1325);
  assert.deepEqual(sortTickets([...tickets,{...tickets[0],priceMinor:5000}],'Under GH₵50'),tickets.slice(0,4));
});

test('ambiguous, unverified and stale mappings fail closed, including equal MB packages',()=>{
  assert.equal(mappingFor(plan,[mapping]),mapping);
  for(const rows of [[],[mapping,mapping],[mapping,{...mapping,id:'other'}],[{...mapping,retired:true}],
    [{...mapping,minutes:222}],[{...mapping,sms:99}],[{...mapping,apiId:0}],[{...mapping,evidence:'  '}]])
    assert.equal(mappingFor(plan,rows),null);
  assert.equal(mappingFor({...plan,enabled:false},[mapping]),null);
  assert.equal(mappingFor(mashupPlans[10],[{...mapping,id:'mashup-11',mb:7900,minutes:712,sms:90}]),null);
});

test('one conservative processing allowance, no missing cost or negative margin',()=>{
  const r={reserveConfigured:true,reserveBps:100,reserveFixedMinor:0};
  const fee={bps:195,fixedMinor:0};
  assert.deepEqual(mashupMargin(plan,fee,r),{variableMinor:30,contributionMinor:269});
  assert.equal(mashupMargin(plan,null,r),null);
  assert.equal(mashupMargin(plan,fee,{...r,reserveConfigured:false}),null);
  assert.equal(mashupMargin(plan,fee,{...r,reserveFixedMinor:400}),null);
  assert.equal(mashupMargin({...plan,costMinor:1480},fee,r),null);
});

test('TELCOGH catalogue needs exact qualified evidence and confirmed price',async()=>{
  const product={product_id:mapping.apiId,network:mapping.network,package_size:mapping.size,
    name:mapping.name,validity:'',price:'12.00',is_custom_price:false};
  const check=(rows:unknown[],status=200)=>new TelcoghClient('fixture',async(url,init)=>{
    assert.equal(url,'https://telcogh.com/api/v1/products');
    assert.equal(init?.method,'GET');
    return Response.json({status:'success',count:rows.length,data:rows},{status});
  }).checkMashup(plan,mapping);
  await check([product]);
  for(const override of [{product_id:plan.portalId},{price:'12.01'},{currency:'USD'},{available:false},
    {sms:90},{minutes:199},{network:'mtn'},{validity:'7 days'},{price:null}])
    await assert.rejects(check([{...product,...override}]));
  await assert.rejects(check([],401));
  await assert.rejects(check([product,product]));
  await assert.rejects(check([null]));
});
