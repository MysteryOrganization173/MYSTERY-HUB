import {useEffect} from 'react';
import {BUSINESS_CONFIG} from '../../config/business';

export function ProvisionalRecoveryPage() {
  useEffect(()=>{
    document.title='Service recovery | Mystery Hub';
    const robots=document.createElement('meta');
    robots.name='robots';
    robots.content='noindex, nofollow';
    document.head.append(robots);
    return ()=>robots.remove();
  },[]);
  return <main className="mx-auto grid min-h-dvh max-w-xl content-center gap-6 px-6 py-12 text-slate-100">
    <img src={BUSINESS_CONFIG.brandMarkUrl} width="56" height="56" alt={BUSINESS_CONFIG.brandName} className="rounded-xl" />
    <div className="space-y-3">
      <h1 className="text-3xl font-bold sm:text-4xl">Mystery Hub is restoring services</h1>
      <p className="text-slate-300">Online purchases, accounts and order tracking are temporarily paused while we verify recent records.</p>
      <p className="text-slate-300">Contact support for MTN, Telecel or AT data bundle enquiries, or for help with an existing order. Wait for support to confirm an existing payment before trying again.</p>
    </div>
    <nav aria-label="Contact support" className="flex flex-wrap gap-4">
      <a href={BUSINESS_CONFIG.contact.supportWhatsAppUrl}
        className="inline-flex min-h-11 items-center rounded-xl bg-emerald-400 px-5 font-semibold text-slate-950 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400">WhatsApp support</a>
      <a href={BUSINESS_CONFIG.contact.phoneLink}
        className="inline-flex min-h-11 items-center rounded-xl border border-slate-500 px-5 font-semibold focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-emerald-400">Call support</a>
    </nav>
  </main>;
}
