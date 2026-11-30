import { memo, useEffect, useRef } from 'react';

/**
 * Midnight's real fireworks: short clips of filmed fireworks (Mixkit, free licence), screened into the sky so their black
 * becomes the page's night, feathered on every edge and graded to the page's gold. They sit behind the dial and the
 * spark layer (Fireworks.tsx), which carries the bursts that are heard; the footage gives the sky its depth and scale.
 *
 * Loaded with the fireworks (only at midnight, never with reduced motion). Each clip plays once, at its time after
 * midnight, from the right point for a visitor who arrives during the celebration; nothing loops. A clip that cannot
 * load simply stays invisible.
 *
 * Hosting: the clips are planned for Cloudinary (not uploaded until the founder approves the creative preview).
 */
export const FOOTAGE_BASE = 'https://res.cloudinary.com/da6oeat7m/video/upload/mystery-countdown/footage';

interface Clip {
  id: string;
  /** Seconds after midnight it appears, the point in the clip it starts from, and how long it shows. */
  at: number; from: number; len: number;
  fadeIn: number; fadeOut: number; alpha: number;
  /** Where it sits, as shares of the screen: landscape and portrait layouts. */
  wide: [number, number, number]; tall: [number, number, number];
  grade: string;
}

/** x, y (top left) and width, as shares of the screen width (y of the height); height follows 16:9. */
export const CLIPS: readonly Clip[] = [
  // The midnight shell: a great gold peony opening behind the dial with the midnight salute.
  { id: '45739-midnight', at: -0.1, from: 0, len: 3.2, fadeIn: 0.1, fadeOut: 1.1, alpha: 1, wide: [0, -0.12, 1], tall: [-0.75, 0.02, 2.5], grade: 'saturate(.85) sepia(.12)' },
  // The city's show across the sky.
  { id: '4151', at: 1.0, from: 0, len: 15.9, fadeIn: 0.8, fadeOut: 0.6, alpha: 0.9, wide: [0.02, -0.06, 0.96], tall: [-0.9, -0.02, 2.8], grade: 'contrast(1.3) brightness(.9) saturate(1.05)' },
  { id: '4064', at: 3.5, from: 0, len: 12.5, fadeIn: 1.2, fadeOut: 1.0, alpha: 0.55, wide: [-0.06, 0.18, 0.62], tall: [-0.6, 0.32, 2.2], grade: 'contrast(1.3) brightness(.9) saturate(.75) sepia(.12)' },
  { id: '45739', at: 8.0, from: 0, len: 5.0, fadeIn: 0.3, fadeOut: 1.0, alpha: 0.75, wide: [0.56, -0.02, 0.5], tall: [0.1, 0.02, 1.2], grade: 'saturate(.85) sepia(.12)' },
];
export const FOOTAGE_END = Math.max(...CLIPS.map(c => c.at + c.len));

export const Footage = memo(function Footage({ startedAt }: { startedAt: number }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const box = ref.current;
    if (!box) return;
    const videos = [...box.querySelectorAll('video')];
    // A frame-by-frame recording (the founder's preview) seeks the clips itself; the page only sets their opacity.
    const capture = document.documentElement.dataset.cdCapture !== undefined;
    let frame = 0;
    const place = () => {
      const w = window.innerWidth, h = window.innerHeight, tall = h > w;
      CLIPS.forEach((c, i) => {
        const [x, y, width] = tall ? c.tall : c.wide;
        const v = videos[i];
        v.style.left = `${x * w}px`; v.style.top = `${y * h}px`; v.style.width = `${width * w}px`; v.style.height = `${width * w * 9 / 16}px`;
      });
    };
    place();
    window.addEventListener('resize', place);
    const tick = (now: number) => {
      const t = (now - startedAt) / 1000;
      CLIPS.forEach((c, i) => {
        const v = videos[i], u = t - c.at;
        const on = u >= 0 && u <= c.len;
        const a = on ? c.alpha * Math.min(1, c.fadeIn ? u / c.fadeIn : 1, c.fadeOut ? (c.len - u) / c.fadeOut : 1) : 0;
        v.style.opacity = a.toFixed(3);
        if (capture) return;
        if (on && v.paused && v.readyState >= 2) { v.currentTime = c.from + u; void v.play().catch(() => undefined); }
        if (!on && !v.paused) v.pause();
      });
      if (t <= FOOTAGE_END) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', place); videos.forEach(v => v.pause()); };
  }, [startedAt]);
  return (
    <div ref={ref} className="cd-footage" aria-hidden="true">
      {CLIPS.map(c => (
        <video key={c.id} muted playsInline preload="auto" disablePictureInPicture data-at={c.at} data-from={c.from} data-len={c.len} style={{ filter: c.grade }}>
          <source src={`${FOOTAGE_BASE}/${c.id}.webm`} type="video/webm" />
          <source src={`${FOOTAGE_BASE}/${c.id}.mp4`} type="video/mp4" />
        </video>
      ))}
    </div>
  );
});
