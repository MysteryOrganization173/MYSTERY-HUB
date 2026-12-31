import { depositFee } from '../../shared/developerMoney.js';
import { MAX_MONEY_MINOR, MoneyValidationError, moneyMinor, percentMinor } from '../../shared/money.js';
import { minimumStorePrice, STORE_POLICY_DEFAULTS, storeReserve } from '../../shared/storeEconomics.js';
import { getAuthoritativeProduct } from '../data/productCatalog.js';

// Scenario inputs only. This module cannot issue an apply revision, qualify an
// offer, reserve wallet funds or award earnings. A scenario covers one exact SKU.
function fields(value: unknown, keys: string[]): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || Object.keys(value).length !== keys.length || keys.some(k => !Object.hasOwn(value, k))) {
    throw new MoneyValidationError('Provide all and only the expected scenario fields.');
  }
  return value as Record<string, unknown>;
}

function rate(value: unknown) {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value >= 10_000) {
    throw new MoneyValidationError('Enter a fee below 100% in whole basis points.');
  }
  return value;
}

function charge(gross: number, bps: number, fixed: number) {
  const fee = percentMinor(gross, bps) + fixed;
  if (fee >= gross) throw new MoneyValidationError('Processing consumes the entire payment.');
  return fee;
}

// Multiply before dividing without losing precision on large balances. Round
// the cost up for a single sale, but allocate only once for an entire batch.
function ceilShare(amount: number, part: number, whole: number) {
  const divisor = BigInt(whole);
  return Number((BigInt(amount) * BigInt(part) + divisor - 1n) / divisor);
}

const costs = ['supplierMinor', 'otherCostMinor', 'targetMinor', 'processorBps', 'processorFixedMinor'];

function developerPreview(value: unknown) {
  const d = fields(value, [...costs, 'priceMinor', 'depositMinor', 'method', 'passMomoFee']);
  const price = moneyMinor(d.priceMinor);
  const principal = moneyMinor(d.depositMinor);
  const supplier = moneyMinor(d.supplierMinor);
  const other = moneyMinor(d.otherCostMinor, true);
  const target = moneyMinor(d.targetMinor, true);
  const method = d.method;
  if (method !== 'manual' && method !== 'mobile_money' && method !== 'card') {
    throw new MoneyValidationError('Choose a supported funding method.');
  }
  if (typeof d.passMomoFee !== 'boolean' || (method !== 'mobile_money' && d.passMomoFee)) {
    throw new MoneyValidationError('Only Mobile Money can model a developer processing surcharge.');
  }
  if (principal < price) throw new MoneyValidationError('Model enough principal for at least one purchase.');

  const surcharge = depositFee(principal, method, d.passMomoFee);
  const gross = moneyMinor(principal + surcharge);
  const fee = charge(gross, rate(d.processorBps), moneyMinor(d.processorFixedMinor, true));
  // Never use excess fee recovery to justify a below-cost product price.
  const absorbed = Math.max(0, fee - surcharge);
  const fundingCost = ceilShare(absorbed, price, principal);
  const spread = price - supplier;
  const contribution = spread - other - fundingCost;
  const required = supplier + other + target;
  // price - ceil(price * absorbed / principal) >= required
  const minimumPrice = required > principal - absorbed
    ? null : ceilShare(required, principal, principal - absorbed);
  const orders = Math.floor(principal / price);
  const spent = orders * price;
  const allocated = ceilShare(absorbed, spent, principal);
  // A batch can contain many orders. Keep totals in safe integer pesewas.
  const batchCost = (supplier + other) * orders;
  if (!Number.isSafeInteger(batchCost) || !Number.isSafeInteger(batchCost + allocated)) {
    throw new MoneyValidationError('The modelled batch cost is too large.');
  }
  return {
    priceMinor: price, supplierMinor: supplier, grossSpreadMinor: spread,
    funding: {
      method, principalMinor: principal, surchargeMinor: surcharge, grossPaidMinor: gross,
      processorFeeMinor: fee, absorbedMinor: absorbed, excessRecoveryMinor: Math.max(0, surcharge - fee),
    },
    fundingCostPerOrderMinor: fundingCost, otherCostMinor: other, contributionMinor: contribution,
    targetMinor: target, headroomMinor: contribution - target, minimumPriceMinor: minimumPrice,
    batch: {
      orders, spentMinor: spent, remainingCreditMinor: principal - spent,
      allocatedFundingCostMinor: allocated, unallocatedFundingCostMinor: absorbed - allocated,
      contributionMinor: spent - batchCost - allocated,
    },
  };
}

function storePreview(value: unknown, developerPrice: number) {
  const s = fields(value, [...costs, 'wholesaleMinor', 'subAgentCostMinor', 'retailMinor',
    'reserveBps', 'reserveFixedMinor', 'sellerTargetMinor']);
  const supplier = moneyMinor(s.supplierMinor);
  const other = moneyMinor(s.otherCostMinor, true);
  const target = moneyMinor(s.targetMinor, true);
  const wholesale = moneyMinor(s.wholesaleMinor);
  const subAgentCost = s.subAgentCostMinor === null ? null : moneyMinor(s.subAgentCostMinor);
  const retail = moneyMinor(s.retailMinor);
  const sellerTarget = moneyMinor(s.sellerTargetMinor, true);
  const policy = { ...STORE_POLICY_DEFAULTS, reserveBps: rate(s.reserveBps),
    reserveFixedMinor: moneyMinor(s.reserveFixedMinor, true) };
  const reserve = storeReserve(retail, policy);
  const fee = charge(retail, rate(s.processorBps), moneyMinor(s.processorFixedMinor, true));
  const sellerCost = subAgentCost ?? wholesale;
  const parent = sellerCost - wholesale;
  const seller = retail - sellerCost - reserve;
  const spread = wholesale - supplier;
  // The reserve comes out of seller proceeds once. Charge the platform only
  // for an uncovered shortfall. A reserve surplus stays separate.
  const shortfall = Math.max(0, fee - reserve);
  const contribution = spread - other - shortfall;
  const minimumWholesale = Math.max(developerPrice, supplier + other + shortfall + target);
  const canReachSellerTarget = sellerCost + sellerTarget <= MAX_MONEY_MINOR - storeReserve(MAX_MONEY_MINOR, policy);
  const minimumRetail = canReachSellerTarget ? minimumStorePrice(sellerCost + sellerTarget, policy) : null;
  return {
    retailMinor: retail, wholesaleMinor: wholesale, supplierMinor: supplier,
    subAgentCostMinor: subAgentCost, parentSpreadMinor: parent, sellerEarningsMinor: seller,
    sellerTargetMinor: sellerTarget, sellerFloorMinor: minimumRetail,
    processorFeeMinor: fee, reserveMinor: reserve, shortfallMinor: shortfall,
    excessReserveMinor: Math.max(0, reserve - fee), grossSpreadMinor: spread, otherCostMinor: other,
    contributionMinor: contribution, targetMinor: target, headroomMinor: contribution - target,
    wholesaleFloorAtRetailMinor: minimumWholesale > MAX_MONEY_MINOR ? null : minimumWholesale,
  };
}

export function previewChannelMargins(input: unknown) {
  const scenario = fields(input, ['productId', 'developer', 'store']);
  const id = scenario.productId;
  const product = typeof id === 'string' ? getAuthoritativeProduct(id) : null;
  if (!product || product.id !== id) {
    throw new MoneyValidationError('Choose an active data product by its exact catalogue ID.');
  }
  const developer = developerPreview(scenario.developer);
  const store = storePreview(scenario.store, developer.priceMinor);
  const issues: string[] = [];
  if (developer.headroomMinor < 0) issues.push('developer_below_target');
  if (store.wholesaleMinor < developer.priceMinor) issues.push('wholesale_below_developer');
  if (store.headroomMinor < 0) issues.push('platform_below_target');
  if (store.parentSpreadMinor < 0) issues.push('parent_below_cost');
  if (store.sellerEarningsMinor < store.sellerTargetMinor) issues.push('seller_below_target');
  if (!store.reserveMinor) issues.push('no_processing_reserve');
  if (store.shortfallMinor) issues.push('reserve_shortfall');
  return { simulationOnly: true, currency: 'GHS', productId: product.id, network: product.network,
    dataAmount: product.dataAmount, developer, store, issues };
}
