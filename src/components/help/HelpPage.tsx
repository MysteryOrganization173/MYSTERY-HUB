import {useWebsitePresentation} from '../../context/WebsitePresentation';
import {useDatabaseAvailable,useFullOperations,useOperatingMode} from '../../context/OperatingMode';
import React from 'react';
import { ArrowUpRight, MessageCircle, MessageSquareText, Sparkles } from 'lucide-react';
import { BUSINESS_CONFIG } from '../../config/business';
import { HELP_CATEGORIES } from '../../data/helpFaqs';
import { useApp } from '../../context/AppContext';
import { FaqAccordion } from '../common/FaqAccordion';
import '../home/homepage.css';
import { Seasonal } from '../../seasonal/Seasonal';

export function HelpPage() {
  const {newPaystackPayments} = useOperatingMode();
  const dataOnly = useWebsitePresentation() === 'DATA_ONLY_WEBSITE';
  const databaseAvailable = useDatabaseAvailable();
  const fullOperations = useFullOperations();
  const categories = dataOnly ? HELP_CATEGORIES.filter(category=>['data-airtime','payments-orders','wallet-accounts'].includes(category.id)).map(category=>({
    ...category, title: category.id==='data-airtime' ? 'Mobile Data' : category.id==='wallet-accounts' ? 'Accounts and Privacy' : category.title,
    questions: category.questions.filter(faq=>!['wallet','payment-safety','service-paused'].includes(faq.id)),
  })) : HELP_CATEGORIES;
  const { openMysteryAi } = useApp();
  return (
    <div className="help-page home-container">
      <header className="help-intro">
        <Seasonal slot="page" page="help" />
        <p className="home-eyebrow">Help & FAQs</p>
        <h1>Useful answers.<br /><span>More confidence.</span></h1>
        <p>Find your next step, understand an order or get to know Mystery Hub.</p>
        <div className="help-intro-actions">
          <a className="mh-button" href="/orders">Track an Order<ArrowUpRight size={17} aria-hidden="true" /></a>
          <a className="mh-button-secondary" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={17} aria-hidden="true" />WhatsApp Support
          </a>
          <a className="mh-button-secondary" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText size={17} aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a>
        </div>
      </header>
      <nav aria-label="FAQ categories" className="help-category-nav">
        {categories.map(category => <a key={category.id} href={'#' + category.id}>{category.title}</a>)}
      </nav>
      <div className="help-categories">
        {categories.map(category => (
          <section key={category.id} id={category.id} aria-labelledby={category.id + '-heading'} className="help-category">
            <div><h2 id={category.id + '-heading'}>{category.title}</h2><p>{category.description}</p></div>
            <FaqAccordion questions={category.questions} />
          </section>
        ))}
      </div>
            {dataOnly && <section id="privacy" className="help-category">
        <h2>Order support and privacy</h2>
        <p>We use the details you provide to manage accounts, match payments, deliver bundles and investigate orders. Keep your password, Mobile Money PIN and security codes private. Contact support about access to your records, an outstanding balance or a previous purchase.</p>
        {!newPaystackPayments && <p>New payments are temporarily unavailable. {databaseAvailable ? 'You can still track existing orders.' : 'Contact support about an existing order.'}</p>}
      </section>}
      <section className="help-support"  aria-labelledby="help-support-heading">
        <div>
          <p className="home-eyebrow">Still have a question?</p>
          <h2 id="help-support-heading">The right help for your next step.</h2>
          <p>Contact support with your order reference for purchase help. {!dataOnly && fullOperations && ' For general guidance, you can also ask Mystery AI.'}</p>
        </div>
        <div className="help-intro-actions">
          <a className="mh-button-secondary" href={BUSINESS_CONFIG.contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer">
            <MessageCircle size={17} aria-hidden="true" />Contact Support
          </a>
          <a className="mh-button-secondary" href={BUSINESS_CONFIG.contact.smsLink}><MessageSquareText size={17} aria-hidden="true" />SMS {BUSINESS_CONFIG.contact.supportSmsDisplay}</a>
          {!dataOnly && fullOperations && <button type="button" className="mh-button-secondary" onClick={() => openMysteryAi()}>
            <Sparkles size={17} aria-hidden="true" />Ask Mystery AI
          </button>}
        </div>
      </section>
    </div>
  );
}
