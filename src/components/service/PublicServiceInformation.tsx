import { ArrowRight, CircleHelp } from 'lucide-react';
import { useApp } from '../../context/AppContext';
import { useState } from 'react';
import { DATA_BUNDLES } from '../../data/bundles';
import type { NetworkId } from '../../types';
import { DataBundleTile } from '../data/DataBundleTile';
import { DataNetworkSelector } from '../data/DataNetworkSelector';
import { DataStoreHero } from '../data/DataStoreHero';
import { dataStoreSeasonAttributes } from '../../seasonal/Seasonal';
import { useSeason } from '../../seasonal/SeasonProvider';
import '../data/dataStore.css';
import { BUSINESS_CONFIG } from '../../config/business';
import { HomeWebsiteSection } from '../home/HomeWebsiteSection';
import { HomeMarketplaceSection } from '../home/HomeMarketplaceSection';

const descriptions = {
  data: 'Mystery Hub offers mobile data bundles for MTN, AirtelTigo and Telecel.',
  airtime: 'Explore airtime top-ups for MTN, AirtelTigo and Telecel numbers.',
  website: 'Explore ready-made designs for a business website. No coding is needed.',
  marketplace: 'Explore technology, business equipment and digital tools.',
  creative: 'Mystery Creative Studio designs flyers, logos, posters, banners and social media graphics.',
  checkers: 'Learn about result-checker PINs for supported exams, including BECE and WASSCE.',
  afa: 'Find support for an existing MTN AFA registration.',
  earn: 'Learn about referral rewards on qualifying Mystery Hub purchases.',
  orders: 'Order tracking is temporarily unavailable. Have your order reference ready when contacting support.',
  admin: 'Staff sign-in is temporarily unavailable.',
} as const;

const labels: Record<keyof typeof descriptions, string> = {
  data: 'Data Bundles', airtime: 'Airtime Top-Up', website: 'Website Builder',
  marketplace: 'Marketplace', creative: 'Mystery Creative Studio', checkers: 'Results Checkers',
  afa: 'AFA Registration', earn: 'Mystery Earn', orders: 'Track an Order', admin: 'Staff Portal',
};

function ReadOnlyDataCatalogue() {
  const { dataNetwork, setDataNetwork } = useApp();
  const [query, setQuery] = useState('');
  const season = useSeason();
  const bundles = DATA_BUNDLES.filter(bundle => (dataNetwork === 'all' || bundle.network === dataNetwork) && bundle.dataAmount.toLowerCase().includes(query.toLowerCase().trim()));
  return <div className="mh-ds py-4 sm:py-8 text-slate-100" {...dataStoreSeasonAttributes(season)}>
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-4 sm:space-y-6">
      <DataStoreHero readOnly />
      <p role="status" className="mh-ds-notice px-3.5 py-3 text-sm text-slate-300">Reference packages and prices for browsing only. Current prices and availability will be confirmed when checkout reopens.</p>
      <DataNetworkSelector value={dataNetwork} onChange={(network: NetworkId | 'all') => setDataNetwork(network)} />
      <div className="mh-ds-search"><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search bundle size" aria-label="Search bundle size" /></div>
      <div className="mh-ds-grid">{bundles.map(bundle => <DataBundleTile key={bundle.id} bundle={bundle} readOnly onBuy={() => {}} />)}</div>
      {!bundles.length && <p className="mh-ds-empty">No bundles match your search.</p>}
      <a href="/help" className="mh-button-secondary">Help &amp; FAQs</a>
    </div>
  </div>;
}

export function PublicServiceInformation({ service }: { service: keyof typeof descriptions }) {
  const { setActivePage } = useApp();
  if (service === 'data') return <ReadOnlyDataCatalogue />;
  const phoneService = service === 'airtime';
  return (
    <div className="space-y-8 pb-12">
      <section className="help-page home-container" aria-labelledby="service-info-title">
        <header className="help-intro">
          <p className="home-eyebrow">Mystery Hub</p>
          <h1 id="service-info-title">{labels[service]}</h1>
          <p>{descriptions[service]}</p>
          {!['orders', 'admin'].includes(service) && <p role="status">Temporarily unavailable. You can still explore this service and contact support for help.</p>}
          <div className="help-intro-actions">
            <a className="mh-button-secondary" href="/help" onClick={event => { event.preventDefault(); setActivePage('help'); }}>
              <CircleHelp size={17} aria-hidden="true" />Help &amp; FAQs
            </a>
            <a className="mh-button-secondary" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer">
              Contact Support<ArrowRight size={17} aria-hidden="true" />
            </a>
          </div>
        </header>
        {phoneService && <div className="help-category"><h2>Supported networks</h2><ul className="flex flex-wrap gap-x-6 gap-y-2"><li>MTN</li><li>AirtelTigo</li><li>Telecel</li></ul></div>}
      </section>
      {service === 'website' && <HomeWebsiteSection readOnly showLink={false} />}
      {service === 'marketplace' && <HomeMarketplaceSection readOnly showLink={false} />}
    </div>
  );
}
