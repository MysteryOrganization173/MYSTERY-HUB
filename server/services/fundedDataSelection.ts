import type {FinanceTx} from '../db/financeStore.js';
import type {OrderRecord} from '../types/orders.js';
import {SupplierFundingStore, SupplierFundingUnavailable} from '../db/supplierFundingStore.js';
import {directRoutePolicy} from './directRoutePolicy.js';
import {rankDirectOffers, type VerifiedRouteOffer} from '../suppliers/directRouteSelection.js';
import {ReferralStore} from '../db/referralStore.js';
import {FinanceStore} from '../db/financeStore.js';
import {computeEconomicReward,type RewardEconomicsOrder,type EconomicsPolicy} from './referralEconomics.js';
import {percentMinor} from '../../shared/money.js';
import type {ReferralRewardRuleRecord} from '../types/referral.js';
import type {CommercialSnapshot} from '../../shared/directPricing.js';

// The reward becomes final at delivery. Cover the greater applicable stage under the current
// authoritative rules, as another purchase may complete first. Never modify the reward ledger.
export async function selectFundedData(order: OrderRecord, snapshot: CommercialSnapshot, payment: 'wallet' | 'paystack',
  offers: readonly VerifiedRouteOffer[], tx?: FinanceTx) {
  if (order.network !== 'mtn' && order.network !== 'telecel') throw new SupplierFundingUnavailable();
  const client = tx?.client;
  const policy = await directRoutePolicy(client);
  const funding = await SupplierFundingStore.snapshot(client);
  const referralPossible = Boolean(order.user_id || order.referral_attribution_id || order.referrer_user_id || order.referral_code);
  const exposure = await referralExposure(order.network,order.product_id,referralPossible,tx);
  const assessments = offers.map(candidate => {
    const wallet = funding.wallets.find(w => w.provider === candidate.provider);
    const estimate = {...order,amount:snapshot.paidMinor,supplier_cost_minor:candidate.costMinor,commercial_context:snapshot};
    return {candidate, availableMinor:wallet?.availableMinor == null ? null : BigInt(wallet.availableMinor), referralMinor:exposure(estimate)};
  });
  const [selected] = rankDirectOffers({policy,network:order.network,productId:order.product_id,recipient:order.recipient_phone,
    paidMinor:snapshot.paidMinor,promoted:!!snapshot.priceCampaignId || snapshot.discountMinor > 0,
    payment,reserveMinor:snapshot.reserveMinor,now:Date.now()},assessments);
  if (!selected) throw new SupplierFundingUnavailable();
  return selected;
}

export async function referralExposure(network:string,product:string,possible:boolean,tx?:FinanceTx) {
  const stages = ['acquisition','recurring','any'] as const;
  const rules: (ReferralRewardRuleRecord|null)[] = [];
  const economics:EconomicsPolicy|undefined = possible ? await (tx ? tx.config('economics:data') : FinanceStore.readConfig('economics:data')) : undefined;
  if (possible) for (const stage of stages) rules.push(await ReferralStore.findMatchingRule('data',network,product,stage,tx?.client));
  return (estimate:RewardEconomicsOrder) => {
    const rewards = rules.map((rule,i) => {
      if (!rule) return 0;
      const requested = rule.reward_type === 'fixed_minor' ? rule.reward_minor : rule.reward_type==='percent_bps' && rule.reward_percent_bps!=null
        ? percentMinor(estimate.amount,rule.reward_percent_bps) : null;
      if (requested == null || !Number.isSafeInteger(requested) || requested<0) throw new SupplierFundingUnavailable();
      if (economics?.enabled && economics.mode === 'stage_margin_percent') {
        percentMinor(0,economics.acquisitionBps!); percentMinor(0,economics.recurringBps!);
      }
      return computeEconomicReward(estimate,rule,requested,economics,stages[i]).amount;
    });
    return Math.max(0,...rewards);
  };
}
