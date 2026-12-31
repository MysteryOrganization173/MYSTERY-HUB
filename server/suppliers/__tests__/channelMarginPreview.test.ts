import assert from 'node:assert/strict';
import { test } from 'node:test';
import { previewChannelMargins } from '../../services/channelMarginPreview.js';
import { MoneyValidationError, MAX_MONEY_MINOR } from '../../../shared/money.js';

const costs = { otherCostMinor: 0, targetMinor: 1, processorBps: 195, processorFixedMinor: 0 };
const developer = {
  ...costs, supplierMinor: 390, priceMinor: 399, depositMinor: 10000, method: 'mobile_money', passMomoFee: false,
};
const store = {
  ...costs, supplierMinor: 395, wholesaleMinor: 409, subAgentCostMinor: 429, retailMinor: 550,
  reserveBps: 200, reserveFixedMinor: 0, sellerTargetMinor: 1,
};
const scenario = {productId: 'mtn-1gb', developer, store};
const preview = (d = {}, s = {}) => previewChannelMargins({
  ...scenario, developer: {...developer, ...d}, store: {...store, ...s},
});

test('one deposit funds multiple purchases without charging the gateway fee on every sale', () => {
  const r = preview();
  assert.ok(r.simulationOnly);
  assert.deepEqual(r.issues, []);
  assert.equal(r.developer.grossSpreadMinor, 9);
  assert.equal(r.developer.funding.processorFeeMinor, 195);
  assert.equal(r.developer.fundingCostPerOrderMinor, 8);
  assert.equal(r.developer.contributionMinor, 1);
  assert.equal(r.developer.minimumPriceMinor, 399);
  assert.deepEqual(r.developer.batch, {
    orders:25, spentMinor:9975, remainingCreditMinor:25, allocatedFundingCostMinor:195,
    unallocatedFundingCostMinor:0, contributionMinor:30,
  });
});

test('Mobile Money fee is charged on top and the processor takes its fee on gross, never on credit alone', () => {
  const r = preview({passMomoFee:true}).developer;
  assert.equal(r.funding.grossPaidMinor, 10200);
  assert.equal(r.funding.processorFeeMinor, 199);
  assert.equal(r.funding.excessRecoveryMinor, 1);
  assert.equal(r.funding.absorbedMinor, 0);
  assert.equal(r.contributionMinor, 9);
  assert.equal(r.batch.remainingCreditMinor, 25);
  const fixed = preview({passMomoFee:true, processorFixedMinor:5}).developer;
  assert.equal(fixed.funding.absorbedMinor, 4);
  assert.equal(fixed.fundingCostPerOrderMinor, 1);
  assert.equal(fixed.batch.allocatedFundingCostMinor, 4);
});

test('price floor includes overhead and a supplier increase can wipe out the contribution', () => {
  assert.equal(preview({method:'manual', processorBps:0}).developer.contributionMinor, 9);
  assert.equal(preview({method:'card'}).developer.funding.surchargeMinor, 0);
  const stressed = preview({supplierMinor:392,otherCostMinor:1});
  assert.equal(stressed.developer.contributionMinor, -2);
  assert.equal(stressed.developer.minimumPriceMinor, 402);
  assert.ok(stressed.issues.includes('developer_below_target'));
  assert.equal(preview({depositMinor:399, targetMinor:2}).developer.minimumPriceMinor, null);
});

test('exact developer floor is minimal even at rounding boundaries', () => {
  for (const principal of [400, 795, 999, 10000, 99873]) {
    for(const bps of [0, 15, 195, 290, 5000]) {
      const r = preview({depositMinor:principal,processorBps:bps,processorFixedMinor:1}).developer;
      const meets = (price:number) => price - Math.ceil(price*r.funding.absorbedMinor/principal) >= 391;
      const minimum = r.minimumPriceMinor;
      if (minimum === null) assert.equal(meets(principal), false);
      else {
        assert.ok(meets(minimum));
        assert.ok(!meets(minimum - 1));
      }
      assert.equal(r.batch.spentMinor + r.batch.remainingCreditMinor, principal);
      assert.equal(r.batch.allocatedFundingCostMinor + r.batch.unallocatedFundingCostMinor, r.funding.absorbedMinor);
    }
  }
});

test('one completed storefront sale distributes exactly the retail total with or without a parent', () => {
  for (const subAgentCostMinor of [429, null]) {
    for (const reserveBps of [100, 200, 400]) {
      const s = preview({}, {subAgentCostMinor,reserveBps,otherCostMinor:2}).store;
      assert.equal(s.parentSpreadMinor, subAgentCostMinor === null ? 0 : 20);
      assert.equal(s.sellerEarningsMinor, 550 - (subAgentCostMinor ?? 409) - s.reserveMinor);
      assert.equal(s.supplierMinor + s.processorFeeMinor + s.otherCostMinor + s.contributionMinor +
        s.excessReserveMinor + s.parentSpreadMinor + s.sellerEarningsMinor, 550);
    }
  }
  const s = preview().store;
  assert.equal(s.grossSpreadMinor, 14);
  assert.equal(s.sellerEarningsMinor, 110);
  assert.equal(s.sellerFloorMinor, 439);
  assert.equal(s.contributionMinor, 14);
  assert.equal(preview({}, {reserveFixedMinor:3}).store.sellerFloorMinor,442);
});

test('flag uncovered costs, inverted price tiers and loss-making sales independently', () => {
  const r = preview({}, {wholesaleMinor:398,subAgentCostMinor:397,retailMinor:398,processorFixedMinor:6});
  assert.equal(r.store.shortfallMinor,6);
  assert.equal(r.store.contributionMinor,-3);
  assert.equal(r.store.wholesaleFloorAtRetailMinor,402);
  assert.deepEqual(r.issues, ['wholesale_below_developer','platform_below_target','parent_below_cost',
    'seller_below_target','reserve_shortfall']);
  assert.ok(preview({}, {reserveBps:0}).issues.includes('no_processing_reserve'));
  assert.equal(preview({}, {supplierMinor:MAX_MONEY_MINOR}).store.wholesaleFloorAtRetailMinor,null);
  assert.equal(preview({}, {subAgentCostMinor:MAX_MONEY_MINOR}).store.sellerFloorMinor,null);
});

test('reject missing, unknown and out-of-range inputs instead of assuming costs or accepting overrides', () => {
  for (const bad of [null, [], {}, {...scenario,productId:'mtn-1gb-7d'}, {...scenario,productId:'__proto__'},
    {...scenario,confirmed:true}, {...scenario,store:null}, {...scenario,developer:{...developer,method:'other'}}]) {
    assert.throws(() => previewChannelMargins(bad), MoneyValidationError);
  }
  for (const bad of [null, 0, -1, 399.5, '399', undefined, Infinity, NaN, MAX_MONEY_MINOR+1]) {
    assert.throws(() => preview({priceMinor:bad}), MoneyValidationError);
    assert.throws(() => preview({}, {supplierMinor:bad}), MoneyValidationError);
  }
  for (const bad of [{method:'manual',passMomoFee:true},{method:'card',passMomoFee:true},{processorBps:10000},
    {depositMinor:398},{processorFixedMinor:10000},{extra:1},{passMomoFee:'false'},
    {depositMinor:MAX_MONEY_MINOR,passMomoFee:true},{depositMinor:MAX_MONEY_MINOR,priceMinor:1,supplierMinor:MAX_MONEY_MINOR}]) {
    assert.throws(() => preview(bad), MoneyValidationError);
  }
  for (const bad of [{reserveBps:10000},{reserveBps:2.5},{subAgentCostMinor:0},{child:{}},{retailMinor:'550'}]) {
    assert.throws(() => preview({},bad), MoneyValidationError);
  }
});
