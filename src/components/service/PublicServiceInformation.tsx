import { ArrowRight, CircleHelp } from 'lucide-react';
import { useApp } from '../../context/AppContext';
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

export function PublicServiceInformation({ service }: { service: keyof typeof descriptions }) {
  const { setActivePage } = useApp();
  const phoneService = service === 'data' || service === 'airtime';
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
