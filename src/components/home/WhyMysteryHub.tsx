import React from 'react';
import { useDatabaseAvailable, useOperatingMode } from '../../context/OperatingMode';
import { useApp } from '../../context/AppContext';
import { BUSINESS_CONFIG } from '../../config/business';
import { ShieldCheck, ArrowRight, MessageCircle, MessageSquareText } from 'lucide-react';

/** Support entry points beside the FAQ; the buying promises live next to the bundles. */
export const WhyMysteryHub: React.FC = () => {
  const { setActivePage } = useApp();
  const databaseAvailable = useDatabaseAvailable();
  const { provisionalAccounts } = useOperatingMode();
  const trackingAvailable = databaseAvailable && !provisionalAccounts;
  return (
    <section className="home-support" aria-labelledby="trust-heading">
      <p className="home-eyebrow">Help when you need it</p>
      <h2 id="trust-heading">Need help with an order?</h2>
      <p>Keep your order reference handy. {trackingAvailable ? 'Check its status online or contact support by WhatsApp or SMS.' : 'Contact support by WhatsApp or SMS while online tracking is unavailable.'}</p>
      <div className="home-support-actions">
        {trackingAvailable && <button type="button" onClick={() => setActivePage('orders')} className="mh-button">Track an Order<ArrowRight className="w-4 h-4" /></button>}
        <a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer" className="mh-button-secondary"><MessageCircle className="w-4 h-4" />WhatsApp Support</a>
        <a href={BUSINESS_CONFIG.contact.smsLink} className="mh-button-secondary"><MessageSquareText className="w-4 h-4" aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a>
      </div>
      <p className="home-support-safety"><ShieldCheck className="w-4 h-4" aria-hidden="true" />Mystery Hub and its support team will never ask for your MoMo PIN.</p>
    </section>
  );
};
