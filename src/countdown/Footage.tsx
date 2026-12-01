import { memo, useEffect, useRef, useState } from 'react';

/**
 * Midnight's fireworks: ONE continuous reel of real filmed fireworks (Mixkit free licence; scripts/countdown-concept/
 * build_reel.py), graded so its night is true black and screened into the page's sky. There is one reel per screen
 * shape (landscape 1280x720, portrait 540x960 with a crop that follows the action), and the celebration's sound was
 * built on the reel's own bursts, so what is seen is what is heard.
 *
 * Why one reel, played and never seeked: the earlier preview layered four separately timed clips, each started by
 * seeking, plus synthetic sparks. Seeking a video shows its old frame until the new one is decoded (on a phone, or for
 * a clip whose playback the browser refused, the page kept re-seeking every frame), which reads as the fireworks
 * jumping back and forth. Here the video is mounted early (hidden, buffering, from the final minute), started once at
 * midnight, and kept in step with the server clock by nudging its playback rate by a few percent; it is seeked only
 * once to join late, or if it has fallen more than a second behind (a stall), never more than once in three seconds.
 *
 * `startedAt` is the performance.now() of midnight (earlier for a visitor who joins late), or null before midnight.
 * If the reel cannot play (blocked, failed, data saver, or still not playable 4 s after midnight), `onFail` is called
 * once and the page shows its light fallback. A frame-by-frame recording (`data-cd-capture` on the root) sets the time itself; the page only shows it.
 */
export const FOOTAGE_BASE = 'https://res.cloudinary.com/da6oeat7m/video/upload/mystery-countdown/footage';
export const REEL_SECONDS = 105;
export const REEL_FADE_OUT = 2.5;
export const REEL_OPACITY = 0.92;
/** Playback-rate nudge limits, and the drift that is corrected by a single seek instead. */
export const MAX_NUDGE = 0.04;
export const SEEK_IF_OFF_BY = 1.0;
const MIN_SECONDS_BETWEEN_SEEKS = 3;
/** How long, from midnight (or from joining), the reel may take to become playable before the fallback is shown. */
export const LOAD_GRACE_MS = 4000;

export type ReelShape = 'wide' | 'tall';
export const reelShape = (w: number, h: number): ReelShape => (h > w * 1.1 ? 'tall' : 'wide');
export const reelUrl = (shape: ReelShape, format: 'webm' | 'mp4') => `${FOOTAGE_BASE}/reel-${shape}.${format}`;

/** The playback rate that brings the reel back to the clock within a few seconds, without a visible jump. */
export function nudge(drift: number): number {
  return 1 + Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, drift * 0.5));
}

/** How visible the reel is `t` seconds after midnight. */
export function reelOpacity(t: number): number {
  if (t < 0 || t >= REEL_SECONDS) return 0;
  return REEL_OPACITY * Math.min(1, t / 0.12 + 0.35, (REEL_SECONDS - t) / REEL_FADE_OUT);
}

const saveData = () => (navigator as Navigator & { connection?: { saveData?: boolean } }).connection?.saveData === true;

export const Footage = memo(function Footage({ startedAt, onFail }: { startedAt: number | null; onFail: () => void }) {
  const ref = useRef<HTMLVideoElement>(null);
  const [shape, setShape] = useState<ReelShape>(() => reelShape(window.innerWidth, window.innerHeight));
  const failed = useRef(false);
  const fail = () => { if (!failed.current) { failed.current = true; onFail(); } };

  // The screen turned: the other reel, joined where the clock is.
  useEffect(() => {
    let timer = 0;
    const onResize = () => { window.clearTimeout(timer); timer = window.setTimeout(() => setShape(reelShape(window.innerWidth, window.innerHeight)), 300); };
    window.addEventListener('resize', onResize);
    return () => { window.clearTimeout(timer); window.removeEventListener('resize', onResize); };
  }, []);

  // Data saver: no film at all (the video element is never created, so nothing is fetched); the drawn show instead.
  const [saver] = useState(saveData);
  useEffect(() => { if (saver) fail(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const v = ref.current;
    if (!v || startedAt === null || failed.current) return;
    const capture = document.documentElement.dataset.cdCapture !== undefined;
    let frame = 0, lastSeek = -Infinity, starting = false;
    const began = performance.now();
    let playable = false;
    const tick = () => {
      const t = (performance.now() - startedAt) / 1000;
      v.style.opacity = reelOpacity(capture ? v.currentTime : t).toFixed(3);
      if (t >= REEL_SECONDS) { v.pause(); return; }
      // Never playable a few seconds in (a slow connection): the drawn fireworks instead of an empty sky. A later stall
      // of a reel that has played is left to the browser to recover (and is then caught up by one seek).
      if (v.readyState >= 2) playable = true;
      else if (!capture && !playable && performance.now() - began > LOAD_GRACE_MS) { fail(); return; }
      if (!capture && v.readyState >= 2) {
        const drift = t - v.currentTime;
        if (v.paused) {
          if (!starting) {
            starting = true;
            if (Math.abs(drift) > 0.05) { v.currentTime = t; lastSeek = t; }
            v.play().then(() => { starting = false; }, () => fail());   // refused: the fallback, never a retry loop
          }
        } else if (Math.abs(drift) > SEEK_IF_OFF_BY && t - lastSeek > MIN_SECONDS_BETWEEN_SEEKS) {
          v.currentTime = t + 0.15; lastSeek = t;   // fell behind (a stall): one jump forward, then nudges
        } else {
          v.playbackRate = nudge(drift);
        }
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); v.pause(); };
  }, [startedAt, shape]); // eslint-disable-line react-hooks/exhaustive-deps

  if (saver) return null;
  return (
    <div className="cd-footage" aria-hidden="true">
      <video key={shape} ref={ref} muted playsInline preload="auto" disablePictureInPicture disableRemotePlayback
        data-shape={shape} onError={fail}>
        <source src={reelUrl(shape, 'webm')} type='video/webm; codecs="vp9"' />
        <source src={reelUrl(shape, 'mp4')} type="video/mp4" onError={fail} />
      </video>
    </div>
  );
});
