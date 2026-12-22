import React, { useState } from 'react';
import { ArrowRight, Check, Clock, Gift, Globe, Home, Wifi, HelpCircle } from 'lucide-react';
import { BrandMark } from '../common/BrandLogo';
import { SeasonalPhoneArtwork } from '../../seasonal/Seasonal';

// The evergreen artwork has its own 4:3 composition for the small preview, not a crop of the desktop hero.
// Versioned public asset: /assets is allowed in Data-only and recovery operation, without relaxing any gate.
const HERO_ARTWORK = '/assets/app-preview-accra-v1.webp';

function EvergreenArtwork() {
  const [artFailed, setArtFailed] = useState(false);
  return <div className="mh-applp-phone-art">
    {artFailed ? <Wifi className="mh-applp-phone-art-fallback" /> : <img
      src={HERO_ARTWORK} width={720} height={540} alt="" loading="lazy" decoding="async"
      onError={() => setArtFailed(true)}
    />}
  </div>;
}

/**
 * A decorative, signed-out start screen, not an actual account. The artwork has its own bounded panel;
 * the headline, actions and tabs are live HTML and stay readable at every preview size.
 */
export const AppPhonePreview: React.FC<{ className?: string; dataOnly?: boolean }> = ({ className = '', dataOnly = false }) => {
  return <div className={`mh-applp-phone ${className}`} aria-hidden="true">
    <div className="mh-applp-phone-screen">
      <div className="mh-applp-phone-notch" />
      <div className="mh-applp-phone-bar">
        <span className="mh-applp-phone-brand"><BrandMark size="sm" ariaHidden /><b>Mystery <i>Hub</i></b></span>
        <span className="mh-applp-phone-signup">Sign Up</span>
      </div>
      <div className="mh-applp-phone-hero">
        <SeasonalPhoneArtwork dataOnly={dataOnly} fallback={<EvergreenArtwork />} />
        <div className="mh-applp-phone-copy">
          <p><span />{dataOnly ? 'Mobile data for Ghana' : 'Digital services for Ghana'}</p>
          <strong>{dataOnly ? <>Data bundles.<br /><em>Stay connected.</em></> : <>Everything digital.<br /><em>One trusted place.</em></>}</strong>
          {dataOnly ? <><span className="mh-applp-phone-cta"><Wifi />Browse Data Bundles<ArrowRight /></span><span className="mh-applp-phone-cta is-secondary"><Clock />Track an Order</span></> : <><span className="mh-applp-phone-cta"><Globe />Create a Free Website<ArrowRight /></span><span className="mh-applp-phone-cta is-secondary"><Wifi />Buy Data</span></>}
        </div>
      </div>
      <ul className="mh-applp-phone-live">
        {(dataOnly ? ['MTN, AirtelTigo & Telecel', 'Order tracking', 'Help & support'] : ['Data & airtime', 'Free business website', 'Order tracking']).map(item => <li key={item}><Check />{item}</li>)}
      </ul>
      <div className={`mh-applp-phone-tabs${dataOnly ? ' is-data-only' : ''}`}>
        {(dataOnly ? [[Home, 'Home'], [Wifi, 'Data'], [Clock, 'Orders'], [HelpCircle, 'Help']] : [[Home, 'Home'], [Wifi, 'Data'], [Globe, 'Website'], [Gift, 'Earn'], [Clock, 'Orders']]).map(([Icon, label], index) => {
          const TabIcon = Icon as typeof Home;
          return <span key={label as string} className={index === 0 ? 'is-active' : ''}><TabIcon />{label as string}</span>;
        })}
      </div>
    </div>
  </div>;
};
