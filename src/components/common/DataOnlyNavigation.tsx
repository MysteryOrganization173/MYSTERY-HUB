import React from 'react';
import { BrandLogo } from './BrandLogo';
import { useApp } from '../../context/AppContext';
import { SeasonalShell } from '../../seasonal/Seasonal';
import { BUSINESS_CONFIG } from '../../config/business';

const links = [
  { href:'/', label:'Home' }, { href:'/data', label:'Data Bundles' },
  { href:'/orders', label:'My Orders' }, { href:'/orders#mh-track-order', label:'Track Order' },
  { href:'/help', label:'Help' },
];

export function DataOnlyNavigation() {
  const {user, openAuth, openAccount, logoutUser} = useApp();
  return <header className="border-b border-emerald-500/20 bg-[#090d11]">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-x-4 px-4 sm:px-6">
      <a href="/" className="relative my-2 rounded"><BrandLogo size="md" /><SeasonalShell slot="logo-hat" /></a>
      <nav aria-label="Main navigation" className="order-last flex w-full flex-wrap gap-x-4 text-sm font-semibold lg:order-none lg:w-auto">
        {links.map(link=><a key={link.href} href={link.href} className="inline-flex min-h-11 items-center rounded hover:text-emerald-300">{link.label}</a>)}
        {user?.role==='admin' && <a href="/admin" className="inline-flex min-h-11 items-center rounded hover:text-emerald-300">Admin</a>}
      </nav>
      <div className="flex items-center gap-3 text-sm">
        <button type="button" className="min-h-11 font-semibold text-emerald-300" onClick={()=>user?openAccount():openAuth('login')}>{user?'My Account':'Sign In'}</button>
        {user && <button type="button" className="min-h-11 text-slate-300" onClick={logoutUser}>Sign Out</button>}
      </div>
    </div>
  </header>;
}

export function DataOnlyFooter() {
  const contact = BUSINESS_CONFIG.contact;
  return <footer className="mt-12 border-t border-emerald-500/20 bg-[#090d11] text-sm text-slate-300">
    <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-6 sm:px-6">
      <BrandLogo size="sm" />
      <span>© {new Date().getFullYear()} Mystery Hub</span>
      <a className="py-2 hover:text-emerald-300" href={contact.supportWhatsAppUrl} target="_blank" rel="noopener noreferrer">WhatsApp Support</a>
      <a className="py-2 hover:text-emerald-300" href={contact.emailLink}>Email Support</a>
      <a className="py-2 hover:text-emerald-300" href="/help#privacy">Privacy</a>
    </div>
  </footer>;
}
