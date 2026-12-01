import { SHOW_END } from './fireworksShow';

/**
 * Mystery Countdown 3.7 final: when each sound plays around midnight, and the celebration's shared timeline.
 * Kept in step with scripts/countdown-music/previews.py, which mixes the founder previews with the same numbers.
 *
 * The clock is authoritative: every cue is started when the page shows its moment (the visible second changes, the
 * celebration begins), at the offset that moment calls for, so a late or slow start never delays what is on screen.
 */

/** Seconds before midnight. */
/** The playlist fades from T-95 and is paused before T-90; the piano build plays from T-90 into midnight. */
export const PLAYLIST_FADE_AT = 95;
export const PLAYLIST_FADE_SECONDS = 4;
export const BUILD_AT = 90;
/** Second k's cue is ticks[(10 - k) * 2 s, +2 s], played when the clock shows k; the last gives way to midnight. */
export const TICK_SLOT = 2;
export const LAST_TICK_FADE = 0.06;
/**
 * Seconds after midnight. The celebration (about 1 min 45 s, see fireworksShow.ts) plays out in full; the welcome
 * playlist begins only when its final chord has rung and the last spark has gone, while the celebration music fades.
 */
export const NEW_YEAR_AT = Math.round(SHOW_END);
export const MIDNIGHT_MUSIC_FADE_AT = NEW_YEAR_AT;
export const MIDNIGHT_MUSIC_FADE_SECONDS = 4;
/** Between playlist tracks. */
export const CROSSFADE = 2.5;
/** The next track starts loading this long before the current one ends (never with data saver on). */
export const PREFETCH_BEFORE_END = 30;
/** The ten second cues are fetched once the final hour starts (about 300 KB). */
export const CUES_FROM_SECONDS = 3600;
/** The celebration's two recordings start loading with the build (they are streamed, not decoded). */
export const MIDNIGHT_FROM_SECONDS = BUILD_AT;

export const tickOffset = (secondsShown: number) => (10 - secondsShown) * TICK_SLOT;
/** Where the build should be, `remainingMs` before midnight (null outside the final minute). */
export const buildOffset = (remainingMs: number) => remainingMs > BUILD_AT * 1000 || remainingMs <= 0 ? null : BUILD_AT - remainingMs / 1000;

/** The celebration: how long the page celebrates (with motion, and with reduced motion: a calm moment, nothing moving). */
export const CELEBRATION_SECONDS = NEW_YEAR_AT;
export const CELEBRATION_REDUCED_SECONDS = 6;
/** The way back and sharing return to a live celebration once its festive first minute has passed. */
export const CELEBRATION_ACTIONS_AT = 60;
/** A visitor who opens or returns to the page this long after midnight still joins the celebration, where it is now. */
export const CELEBRATION_JOIN_UNTIL = CELEBRATION_SECONDS - 5;
/** Where the celebration is, by the server's clock: seconds since midnight (null before it, or once it is over). */
export const celebrationElapsed = (serverNow: number, midnight: number) => {
  const s = (serverNow - midnight) / 1000;
  return s >= 0 && s < CELEBRATION_JOIN_UNTIL ? s : null;
};
export { SHOW, SHOW_END, SHOW_FINAL_CHORD, CELEBRATION_AUDIO_SECONDS } from './fireworksShow';
