import { usePurchasesOpen } from '../../hooks/usePurchaseAvailability';
import React from 'react';
import type { DataBundle } from '../../types';
import { GHANA_NETWORKS } from '../../data/bundles';
import { formatGhs } from '../../../shared/money';
import { dataValidityLabel } from '../../utils/dataPurchasePresentation';
import { campaignPriceForBundle, welcomePriceForBundle, type WelcomeOffer } from '../../utils/welcomeOfferPresentation';
import { useTapFeedback } from '../../hooks/useTapFeedback';

/** Group markers use the same network accents as the tile artwork. */
export const TILE_NETWORK_COLOR: Record<DataBundle['network'], string> = { mtn: '#ffcc00', airteltigo: '#2f7fd8', telecel: '#e60000' };
const SHORT_NAME: Record<DataBundle['network'], string> = { mtn: 'MTN', airteltigo: 'AT', telecel: 'Telecel' };

/** "10GB" → ["10", "GB"], so the size can be set large with a quieter unit. Anything else is shown as written. */
export function splitDataAmount(amount: string): [string, string] {
  const match = /^\s*([\d.,]+)\s*([A-Za-z]+)\s*$/.exec(amount);
  return match ? [match[1], match[2]] : [amount, ''];
}

/** One lightweight, non-interactive face for Data and Instant packages. */
export function BundleBadge({ network }: { network: DataBundle['network'] }) {
  return <>
    <span className="mh-ds-tile-net">{SHORT_NAME[network]}</span>
    <svg className="mh-ds-curves" viewBox="0 0 100 55" fill="none" stroke="currentColor"
      aria-hidden="true" focusable="false" preserveAspectRatio="none">
      <path d="M0 -2 Q34 46 102 54 M10 -2 Q42 41 102 47 M20 -2 Q50 36 102 40
        M30 -2 Q57 30 102 33 M40 -2 Q64 24 102 26 M50 -2 Q71 18 102 19 M60 -2 Q78 12 102 12" />
    </svg>
  </>;
}

export function BundleCapacity({ value: [size, unit] }: { value: [string, string] }) {
  return <span className="mh-ds-tile-size">{size}{unit && <span className="mh-ds-tile-unit">{unit}</span>}</span>;
}

interface DataBundleTileProps {
  bundle: DataBundle;
  onBuy: (bundle: DataBundle) => void;
  directWelcomeOffer?: WelcomeOffer | null;
  readOnly?: boolean;
  sharedCampaign?: string;
  /** Position in the list, used only to stagger the one entrance. */
  index?: number;
}

/**
 * The Data page's catalogue tile (Mystery Hub 3.6). It is the Data page's own presentation of a bundle: the homepage
 * keeps CompactBundleRow and reseller storefronts keep BundleCard. Prices come from the same helpers as those
 * components (the server catalogue, its campaign fields and the confirmed Welcome Offer), so this file decides how a
 * price looks, never what it is. The whole tile opens checkout, where the number and the server total are confirmed.
 */
export const DataBundleTile: React.FC<DataBundleTileProps> = ({ bundle, onBuy, directWelcomeOffer, sharedCampaign, index = 0, readOnly = false }) => {
  const welcomePrice = readOnly ? null : welcomePriceForBundle(bundle, directWelcomeOffer);
  // One price per tile: the eligible first-order price, else a server campaign price, else the bundle price.
  const campaignPrice = readOnly || welcomePrice ? null : campaignPriceForBundle(bundle);
  const network = GHANA_NETWORKS[bundle.network];
  const [tapped, confirmTap] = useTapFeedback();
  // While new payments are paused the tile still opens checkout's review (the price and the pause), but never says Buy.
  const purchasesOpen = usePurchasesOpen();
  const verb = readOnly ? 'Paused' : purchasesOpen ? 'Buy' : 'View';
  const buy = () => { if (!readOnly) { confirmTap(); onBuy(bundle); } };
  const current = welcomePrice ? formatGhs(welcomePrice.totalMinor)
    : campaignPrice ? formatGhs(campaignPrice.priceMinor) : `GH₵${bundle.priceGhc.toFixed(2)}`;
  const previous = welcomePrice?.regularMinor ?? campaignPrice?.standardMinor;
  const saving = welcomePrice?.savingMinor ?? campaignPrice?.savingMinor;
  const capacity = splitDataAmount(bundle.dataAmount);
  const [size, unit] = capacity;
  // Keep the existing per-GB comparison when the catalogue has no public validity.
  const gigabytes = unit.toUpperCase() === 'GB' ? Number(size.replace(/,/g, '')) : 0;
  const perGb = !welcomePrice && Number.isFinite(gigabytes) && gigabytes >= 1 ? `GH₵${(bundle.priceGhc / gigabytes).toFixed(2)} per GB` : '';
  const note = welcomePrice ? 'Welcome Price'
    : campaignPrice ? (campaignPrice.label !== sharedCampaign && campaignPrice.label)
    : dataValidityLabel(bundle.validity) || perGb;

  return (
    <button
      type="button"
      disabled={readOnly}
      onClick={readOnly ? undefined : buy}
      data-tapped={tapped}
      data-net={bundle.network}
      data-offer={welcomePrice ? 'welcome' : campaignPrice ? 'campaign' : undefined}
      style={{ '--i': Math.min(index, 11) } as React.CSSProperties}
      aria-label={`${verb} ${bundle.dataAmount} ${network.name} data${welcomePrice ? '. ' + welcomePrice.description : campaignPrice ? '. ' + campaignPrice.description : ` for ${current}`}`}
      className="mh-ds-tile"
    >
      <BundleBadge network={bundle.network} />
      <BundleCapacity value={capacity} />
      {note && <span className="mh-ds-tile-meta">{note}</span>}
      <span className="mh-ds-tile-price">
        <strong>{current}</strong>
        {previous !== undefined && <del>{formatGhs(previous)}</del>}
      </span>
      {saving !== undefined && <span className="mh-ds-saving">Save {formatGhs(saving)}</span>}
      <span aria-hidden="true" className="mh-buy mh-ds-tile-buy">{verb}</span>
    </button>
  );
};
