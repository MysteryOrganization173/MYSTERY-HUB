import React from 'react';
import type { SeasonStatus } from '../../../../shared/seasonal';
import { DATA_ONLY_TOKENS, HeroScene } from './heroArt';
import { isChristmasTime, seasonCountdown } from '../copy';
import './christmasHome.css';

/** The same compact Gift of Connection scene as Home; no account data or live controls in the mockup. */
export default function PhoneArtwork({ status, dataOnly }: { status: SeasonStatus; dataOnly: boolean }) {
  const { big, small } = seasonCountdown(status);
  const greeting = status.phase === 'boxing-day' ? 'Happy Boxing Day, Ghana' : isChristmasTime(status) ? 'Afehyia pa · Merry Christmas' : 'Happy New Year, Ghana';
  return <div className="mh-applp-phone-art is-seasonal">
    <p className="mh-applp-phone-season-greeting">{greeting}</p>
    <HeroScene phase={status.phase} countBig={big} countSmall={small} layout="compact" tokens={dataOnly ? DATA_ONLY_TOKENS : undefined} />
  </div>;
}
