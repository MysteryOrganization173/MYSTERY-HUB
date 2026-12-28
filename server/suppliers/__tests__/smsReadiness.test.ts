import assert from 'node:assert/strict';
import {test} from 'node:test';
import {smsAllowances,smsReviewBlocker} from '../../../src/utils/smsReadiness.js';
import {requiresPerformanceEvidence} from '../../../shared/smsStudio.js';

test('automatic allowance uses the smaller cap and delivery issues stay in the selected mode',()=>{
 const status={sandbox:true,counts:{'live:failed':17,'sandbox:expired':1,'sandbox:uncertain':2,'sandbox:accepted':7},
   usage:{reserved:198,automatic:31},limits:{dailyCredits:200,autoDailyCredits:50,lowCreditThreshold:10}};
 assert.deepEqual(smsAllowances(status),{remaining:2,automatic:2,issues:3});
 assert.deepEqual(smsAllowances({...status,sandbox:false,usage:null}),{remaining:null,automatic:null,issues:17});
 assert.deepEqual(smsAllowances({...status,usage:{reserved:80,automatic:60}}),{remaining:120,automatic:0,issues:3});
});
test('review requires eligible recipients and fresh SMS credits including the reserve',()=>{
 const now=Date.now(),review={unique:3,estimated:{segments:2},credits:16,balanceCurrent:true,
  balanceAt:new Date(now).toISOString(),expiresAt:new Date(now+600000).toISOString()};
 assert.equal(smsReviewBlocker(review,10,now),'');
 assert.match(smsReviewBlocker({...review,credits:15},10,now),/reserve/);
 assert.match(smsReviewBlocker({...review,balanceCurrent:false},10,now),/current/);
 assert.match(smsReviewBlocker({...review,credits:null},10,now),/current/);
 assert.match(smsReviewBlocker({...review,unique:0},10,now),/eligible/);
 assert.match(smsReviewBlocker(review,10,now+300001),/current/);
 assert.match(smsReviewBlocker(review,10,now+600000),/expired/);
});
test('claim evidence is requested for claims and designated templates even when edited',()=>{
 assert.equal(requiresPerformanceEvidence(undefined,'Updated hours'),false);
 assert.equal(requiresPerformanceEvidence(undefined,'Fast delivery'),true);
 assert.equal(requiresPerformanceEvidence('fast_delivery','Current details'),true);
});
