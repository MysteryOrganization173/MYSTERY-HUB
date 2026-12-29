import { useToolsVisibility } from '../../tools/routes';
import { FileStack, CodeXml, ArrowUpRight } from 'lucide-react';
import React from 'react';
import './homepage.css';
import '../offers/welcomeAdvert.css';
import { useApp } from '../../context/AppContext';
import { Hero } from './Hero';
import { QuickServicesBar } from './QuickServicesBar';
import { HomeFeaturedData } from './HomeFeaturedData';
import { HomeWebsiteSection } from './HomeWebsiteSection';
import { HomeMarketplaceSection } from './HomeMarketplaceSection';
import { WhyMysteryHub } from './WhyMysteryHub';
import { HomeFaqPreview } from './HomeFaqPreview';
import { HomeComingSoonSection } from './HomeComingSoonSection';
import { MemberHome } from './MemberHome';
import { InstallAppPromo } from '../pwa/InstallAppPromo';
import { CreativeStudioEntry } from '../creative/CreativeStudioEntry';
import { useSeason } from '../../seasonal/SeasonProvider';
import { SeasonalHome } from '../../seasonal/Seasonal';
import { useDatabaseAvailable, useFullOperations } from '../../context/OperatingMode';
import { DataOnlyHome } from './DataOnlyHome';

export const HomePage: React.FC<{dataOnly?:boolean}> = ({dataOnly}) => (
  <>
    <StorefrontHome dataOnly={dataOnly} />
    <ToolsEntry />
    <DevelopersEntry />
  </>
);

const StorefrontHome: React.FC<{dataOnly?:boolean}> = ({dataOnly}) => {
  const { user, isAuthChecking } = useApp();
  // Seasonal Experience: while a season is on for a signed-out visitor, the homepage is the season's own
  // composition (lazy-loaded; the ordinary homepage is its fallback). Off, nothing here changes.
  const season = useSeason();
  const fullOperations = useFullOperations();

  // Emergency Data-only mode: its own guest and signed-in homepages, which read only what the Data scope permits.
  if (dataOnly) return <DataOnlyHome />;

  if (!fullOperations) return <NormalGuestHome />;

  if (isAuthChecking) {
    // While a season is on, a returning customer's session check holds the season's quiet placeholder, so the page
    // does not flash the ordinary skeleton between the seasonal header and footer before their homepage appears.
    if (season.shellActive) return <div className="mh-season-home-wait is-member" aria-busy="true"><p className="sr-only" role="status">Loading Mystery Hub…</p></div>;
    return (
      <div className="home-page space-y-0">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 pb-8">
          <div className="w-full h-[240px] rounded-3xl bg-[#090d11] border border-slate-800/80 animate-pulse flex items-center justify-center">
            <span className="text-xs text-slate-500 font-medium">Loading Mystery Hub...</span>
          </div>
        </div>
        <HomeFeaturedData />
        <HomeWebsiteSection />
        <HomeMarketplaceSection />
      </div>
    );
  }

  if (user) {
    return (
      <MemberHome />
    );
  }

  if (season.active) return <SeasonalHome fallback={<NormalGuestHome />} />;
  return <NormalGuestHome />;
};

/** The ordinary signed-out homepage. It is also the fallback if the seasonal homepage cannot load. */
export function NormalGuestHome() {
  const databaseAvailable = useDatabaseAvailable();
  const fullOperations = useFullOperations();
  return (
    <div className="home-page space-y-0">
      <Hero />
      <QuickServicesBar />
      {databaseAvailable && <HomeFeaturedData />}
      {/* P0-C: install card (renders nothing where installing cannot work). Layout around it belongs to Homepage V3. */}
      <div className="home-container home-install-band empty:hidden"><InstallAppPromo /></div>
      <HomeWebsiteSection readOnly={!fullOperations} />
      <HomeMarketplaceSection readOnly={!fullOperations} />
      <div className="home-container home-creative-entry mt-2 mb-10 sm:mb-14"><CreativeStudioEntry variant="home" /></div>
      <HomeComingSoonSection />
      <div className="home-container home-help">
        <WhyMysteryHub />
        <HomeFaqPreview />
      </div>
    </div>
  );
}

function ToolsEntry() {
  if (!useToolsVisibility()) return null;
  return (
    <div className="mx-auto my-10 w-[90%] max-w-6xl text-white">
      <a href="/tools" className="flex items-center gap-4 rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-5 sm:p-7 hover:border-emerald-400/60">
        <FileStack aria-hidden="true" className="shrink-0 text-emerald-400" size={30}/>
        <div><h2 className="text-xl font-semibold">Free Tools</h2>
          <p className="mt-1 text-sm text-slate-300">Convert images to PDF, merge documents and organize PDF pages for free on your device.</p>
          <span className="mt-2 inline-block font-semibold text-emerald-300">Explore Tools</span></div>
        <ArrowUpRight aria-hidden="true" className="ml-auto shrink-0 text-emerald-300"/>
      </a>
    </div>
  );
}

function DevelopersEntry() {
  return (
      <div className="mx-auto my-10 w-[90%] max-w-6xl text-white">
        <a href="/developers" className="flex items-center gap-4 rounded-2xl border border-emerald-400/20 bg-emerald-400/5 p-5 sm:p-7 hover:border-emerald-400/60">
          <CodeXml className="shrink-0 text-emerald-400" size={30}/>
          <div><h2 className="text-xl font-semibold">Mystery Hub Developers</h2>
            <p className="mt-1 text-sm text-slate-300">Build a data bundle integration. Read the guides and simulate your first order.</p></div>
          <ArrowUpRight className="ml-auto shrink-0 text-emerald-300"/>
        </a>
      </div>
  );
}
