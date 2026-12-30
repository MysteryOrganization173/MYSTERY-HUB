import { test } from 'node:test';
import assert from 'node:assert/strict';
import { quoteCapacity } from '../../services/quoteCapacity.js';

const at='2026-12-29T23:30:00Z';
function sample(availableMinor:string|null,observationFresh=true,costMinor=400){
  return quoteCapacity({state:'enforcing',wallets:[{
    provider:'telcogh',observedAt:at,observedMinor:'2000',reserveMinor:'100',openingExposureMinor:'0',
    openCount:'0',committedMinor:'100',deductionUnconfirmedCount:'0',developerCommittedMinor:'300',
    availableMinor,observationFresh
  }]},{provider:'telcogh',costMinor});
}
test('capacity uses the net observation once, rounds down and includes deficits',()=>{
  assert.deepEqual(sample('1500'),{units:3,shortfallMinor:0,observedAt:at});
  assert.deepEqual(sample('400'),{units:1,shortfallMinor:0,observedAt:at});
  assert.deepEqual(sample('399'),{units:0,shortfallMinor:1,observedAt:at});
  assert.deepEqual(sample('-23'),{units:0,shortfallMinor:423,observedAt:at});
});
test('unknowns do not become zero or a guessed count',()=>{
  for(const value of [null,'','abc','9999999999999999999999'])assert.equal(sample(value),null);
  assert.equal(sample('1500',false),null);
  assert.equal(sample('1500',true,0),null);
  assert.equal(quoteCapacity({state:'disabled',wallets:[]},{provider:'success_biz_hub',costMinor:390}),null);
});
