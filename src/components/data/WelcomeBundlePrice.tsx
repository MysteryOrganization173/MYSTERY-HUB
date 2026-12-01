import React from 'react';
import { formatGhs } from '../../../shared/money';
import type { CampaignPrice, WelcomePrice } from '../../utils/welcomeOfferPresentation';

export function WelcomeBundlePrice({ price }: { price: WelcomePrice }) {
  return <div className="text-right" aria-label={price.description}>
    <div className="flex flex-wrap justify-end items-baseline gap-x-1.5 text-[10px] leading-snug text-slate-400"><span>Welcome Price</span><del>{formatGhs(price.regularMinor)}</del></div>
    <strong className="block text-xl font-extrabold text-emerald-300 tabular-nums tracking-tight">{formatGhs(price.totalMinor)}</strong>
    <span className="block text-[10px] leading-snug text-emerald-200">You save {formatGhs(price.savingMinor)}</span>
  </div>;
}

/** A server campaign price (December Special): the label and crossed-out standard price say it, not colour alone. */
export function CampaignBundlePrice({ price }: { price: CampaignPrice }) {
  return <div className="max-w-[6.75rem] text-right min-[390px]:max-w-[7.75rem] sm:max-w-none" aria-label={price.description}>
    <div className="flex flex-wrap justify-end items-baseline gap-x-1.5 text-[10px] leading-snug text-slate-400"><span className="font-semibold text-amber-200">{price.label}</span><del>{formatGhs(price.standardMinor)}</del></div>
    <strong className="block text-lg font-extrabold text-white tabular-nums tracking-tight min-[390px]:text-xl">{formatGhs(price.priceMinor)}</strong>
    <span className="block text-[10px] leading-snug text-amber-100">You save {formatGhs(price.savingMinor)}</span>
  </div>;
}
