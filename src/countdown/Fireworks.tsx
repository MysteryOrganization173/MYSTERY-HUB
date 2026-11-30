import { memo, useEffect, useRef } from 'react';
import { SHOW, SHOW_END, type Firework, type FireworkKind } from './fireworksShow';

/**
 * Midnight's fireworks: one canvas, drawn only during the celebration and never with reduced motion. The show is one
 * list (fireworksShow.ts, generated with the sound by scripts/countdown-music/fireworks.py), so every firework is seen
 * when it is heard: the shell climbing (a mortar's ember, a whistle's thin spark, a comet's bright trail), then its
 * burst, each kind with its own shape (peony, chrysanthemum, willow, ring, palm, crossette, crackle, salute, comet).
 *
 * Every spark's position is worked out from the time since its burst (never stepped frame by frame), so the show looks
 * the same on a slow phone and a fast TV, a dropped frame never makes it run late, and a visitor who arrives during the
 * celebration sees it from where it already is. Cost is bounded: sparks scale with the screen's area up to a cap, the
 * canvas has a pixel budget (lower resolution on very large screens), and the loop stops when the last spark fades.
 *
 * Nothing flashes: the bloom behind a burst is soft, covers a small part of the screen, and at most three begin in any
 * second; the white salutes are small points. Sparks twinkle gently.
 */

/**
 * The canvas never holds more pixels than a Full-HD screen. On a 4K screen a full-resolution canvas made the page's
 * main thread about three times busier during the show (lab, headless Chromium); sparks and glow are soft, so a 4K TV
 * draws them at half resolution and the browser scales the canvas up. Phones keep up to 1.5x.
 */
export const MAX_CANVAS_PIXELS = 1920 * 1080;
export const canvasScale = (width: number, height: number, ratio: number) =>
  Math.min(ratio || 1, 1.5, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)));
export const FIREWORKS_END = SHOW_END;
/** At most this many blooms begin within any one second (the rest burst without one). */
export const MAX_BLOOMS_PER_SECOND = 3;

const TONES: Record<Firework['tone'], { early: string[]; late: string }> = {
  gold: { early: ['#fff0c8', '#ffe2a1', '#f6c768', '#f1d38f'], late: '#d9963a' },
  champagne: { early: ['#fff6dc', '#f6e3b0', '#efd9a7', '#ffffff'], late: '#e3c27a' },
  white: { early: ['#ffffff', '#f4f6ff', '#eef3f0', '#fff6dc'], late: '#d9dee6' },
  // Mystery green, used sparingly: a few palms and peonies, with gold tips as they fall.
  emerald: { early: ['#e9fff3', '#9ff0c6', '#3ddc97', '#00c46a'], late: '#e6c06e' },
};

/**
 * How each kind moves and lasts. drag: how fast the air slows it; sink: the speed it settles to as it falls (share of
 * reach per second; a burning star soon stops gaining speed, so a willow hangs and droops instead of raining down);
 * trail: streak length (s).
 */
interface Look { count: number; speed: number; drag: number; sink: number; life: number; trail: number; width: number; twinkle: number }
export const LOOKS: Record<FireworkKind, Look> = {
  peony:         { count: 96,  speed: 1.5,  drag: 2.6, sink: 0.15, life: 2.0, trail: 0.06, width: 1.7, twinkle: 0.1 },
  chrysanthemum: { count: 120, speed: 1.6,  drag: 2.2, sink: 0.19, life: 2.5, trail: 0.2,  width: 1.2, twinkle: 0.22 },
  willow:        { count: 80,  speed: 1.3,  drag: 1.5, sink: 0.4,  life: 3.8, trail: 0.42, width: 1.1, twinkle: 0.18 },
  ring:          { count: 64,  speed: 1.45, drag: 2.6, sink: 0.12, life: 1.9, trail: 0.08, width: 1.6, twinkle: 0.08 },
  palm:          { count: 9,   speed: 2.1,  drag: 1.5, sink: 0.5,  life: 2.6, trail: 0.32, width: 2.8, twinkle: 0.05 },
  crossette:     { count: 14,  speed: 1.7,  drag: 2.0, sink: 0.2,  life: 1.7, trail: 0.12, width: 1.6, twinkle: 0.05 },
  crackle:       { count: 54,  speed: 1.25, drag: 2.4, sink: 0.15, life: 1.2, trail: 0.1,  width: 1.3, twinkle: 0.05 },
  salute:        { count: 22,  speed: 1.9,  drag: 4.0, sink: 0.05, life: 0.55, trail: 0.06, width: 1.2, twinkle: 0 },
  comet:         { count: 16,  speed: 0.7,  drag: 1.6, sink: 0.5,  life: 1.5, trail: 0.3,  width: 1.0, twinkle: 0.15 },
};
/** Crossette stars split into four at this age (s). */
const SPLIT_AT = 0.38;

interface Spark { angle: number; speed: number; life: number; color: string; width: number; phase: number }
interface Glitter { at: number; angle: number; reach: number; size: number }
export interface Prepared extends Firework {
  sparks: Spark[];
  /** Crackle: the tiny pops after the burst (seconds after it), each where its star has got to. */
  glitter: Glitter[];
  /** Ring: the plane it lies in. */
  tilt: number; turn: number;
  /** A soft bloom behind it (false when too many began within the same second). */
  bloom: boolean;
  late: string;
}

/** Small, fast and seeded, so every visit (and every recording) draws the same show. */
export function seeded(seed: number) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Sparks per firework follow the screen's area (fewer on a small phone), between these bounds. */
export const density = (area: number) => Math.max(0.45, Math.min(1, area / 1_600_000));

export function prepareShow(area: number, show: readonly Firework[] = SHOW): Prepared[] {
  const random = seeded(2027);
  const k = density(area);
  const blooms: number[] = [];
  return show.map(f => {
    const look = LOOKS[f.kind], tone = TONES[f.tone];
    const n = Math.max(f.kind === 'palm' || f.kind === 'crossette' ? look.count : 8, Math.round(look.count * f.size * (f.kind === 'palm' || f.kind === 'crossette' ? 1 : k)));
    const even = f.kind === 'ring' || f.kind === 'palm' || f.kind === 'crossette';
    const sparks = Array.from({ length: n }, (_, i) => ({
      angle: (i / n) * Math.PI * 2 + (even ? 0.04 * random() : random() * 0.5),
      speed: even ? 0.96 + random() * 0.06 : 0.55 + random() * 0.45,
      life: look.life * (0.7 + random() * 0.3),
      color: tone.early[Math.floor(random() * tone.early.length)],
      width: 0.85 + random() * 0.4,
      phase: random() * Math.PI * 2,
    }));
    const glitter = f.kind === 'crackle' || f.kind === 'chrysanthemum'
      ? Array.from({ length: Math.round((f.kind === 'crackle' ? 150 : 40) * f.size * k) }, () => {
        // Like the sound's crackle: most pops early, thinning out (a gamma-like spread from 0.3 s).
        const spread = f.kind === 'crackle' ? 1.0 : 0.9;
        return { at: 0.28 + spread * (random() + random()) * 0.9, angle: random() * Math.PI * 2, reach: 0.35 + random() * 0.65, size: 0.8 + random() * 0.8 };
      })
      : [];
    const recent = blooms.filter(at => f.at - at < 1);
    const bloom = f.kind !== 'comet' && recent.length < MAX_BLOOMS_PER_SECOND;
    if (bloom) blooms.push(f.at);
    return { ...f, sparks, glitter, tilt: 0.32 + random() * 0.45, turn: (random() - 0.5) * 1.2, bloom, late: tone.late };
  });
}

/** Where a firework sits on this screen: tall screens spread the show from top to bottom, around the dial. */
export function placement(f: Pick<Firework, 'x' | 'y' | 'z' | 'from'>, width: number, height: number) {
  const portrait = height > width;
  const x = portrait ? 0.5 + (f.x - 0.5) * 1.08 : f.x;
  const y = portrait ? 0.08 + (f.y - 0.13) * 2.0 : f.y;
  // Bigger on wide screens (a TV across the room), smaller and fainter with distance.
  // On a phone held upright the show has the screen's height to fill, so bursts are a little larger than the width alone.
  const wide = width > height ? Math.min(1.25, width / height / 1.42) : Math.min(1.2, Math.sqrt(height / width) * 0.82);
  const reach = Math.min(width, height) * 0.36 * Math.max(1, wide) * (1 - 0.42 * f.z);
  const from = portrait ? 0.5 + (f.from - 0.5) * 1.08 : f.from;
  return { x: x * width, y: y * height, from: from * width, reach, alpha: 1 - 0.38 * f.z, weight: 1 - 0.3 * f.z };
}

export const Fireworks = memo(function Fireworks({ startedAt }: { startedAt: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const context = canvas?.getContext('2d');
    if (!canvas || !context) return;
    const g: CanvasRenderingContext2D = context;
    let width = 0, height = 0, scale = 1, show: Prepared[] = [];
    const resize = () => {
      width = window.innerWidth; height = window.innerHeight;
      // Sharp enough, never costly: at most 1.5x, and within the pixel budget on large screens (TVs, 4K).
      scale = canvasScale(width, height, window.devicePixelRatio);
      canvas.width = Math.round(width * scale); canvas.height = Math.round(height * scale);
      show = prepareShow(width * height);
    };
    resize();
    window.addEventListener('resize', resize);
    let frame = 0;

    const draw = (now: number) => {
      const t = (now - startedAt) / 1000;
      g.setTransform(scale, 0, 0, scale, 0, 0);
      g.clearRect(0, 0, width, height);
      if (t > FIREWORKS_END) return;
      g.globalCompositeOperation = 'lighter';
      g.lineCap = 'round';
      // Streaks thicken on big screens, within reason (and stay readable on a phone).
      const base = Math.max(1.2, Math.min(3.2, Math.min(width, height) / 420));
      for (const f of show) {
        const since = t - f.at, look = LOOKS[f.kind];
        if (since < -f.rise - 0.05 || since > look.life + (f.kind === 'crackle' ? 2.2 : 0.2)) continue;
        const p = placement(f, width, height), weight = base * p.weight;
        if (since < 0) { if (f.launch) climb(f, p, -since, weight); continue; }
        if (f.bloom && since < (f.kind === 'salute' ? 0.22 : 0.5)) bloomAt(f, p, since);
        burst(f, p, since, weight, look);
      }
      g.globalAlpha = 1; g.globalCompositeOperation = 'source-over';
      frame = requestAnimationFrame(draw);
    };

    /** The shell on its way up: `left` seconds before it bursts. It slows as it climbs. */
    function climb(f: Prepared, p: ReturnType<typeof placement>, left: number, weight: number) {
      const k = 1 - left / f.rise, ease = 1 - (1 - k) * (1 - k);
      const at = (e: number) => [p.from + (p.x - p.from) * e, height * 1.04 + (p.y - height * 1.04) * e] as const;
      const [x, y] = at(ease);
      if (f.launch === 'comet') {
        // A bright head and a long, tapering trail of sparks.
        const [tx, ty] = at(Math.max(0, ease - 0.22));
        const trail = g.createLinearGradient(tx, ty, x, y);
        trail.addColorStop(0, 'rgba(246,199,104,0)'); trail.addColorStop(1, `rgba(255,232,180,${0.75 * p.alpha})`);
        g.globalAlpha = 1; g.strokeStyle = trail; g.lineWidth = 2.4 * weight;
        g.beginPath(); g.moveTo(tx, ty); g.lineTo(x, y); g.stroke();
        g.globalAlpha = 0.95 * p.alpha; g.fillStyle = '#fff6dc';
        g.beginPath(); g.arc(x, y, 2.6 * weight, 0, Math.PI * 2); g.fill();
        return;
      }
      // A whistle's spark wavers a little as it climbs; a mortar shell is a plain ember.
      const wobble = f.launch === 'whistle' ? Math.sin(left * 38) * 2.2 * weight : 0;
      const [tx, ty] = at(Math.max(0, ease - (f.launch === 'whistle' ? 0.1 : 0.06)));
      g.globalAlpha = 0.28 * p.alpha; g.strokeStyle = '#ffe9c2'; g.lineWidth = 1.2 * weight;
      g.beginPath(); g.moveTo(tx, ty); g.lineTo(x + wobble, y); g.stroke();
      g.globalAlpha = 0.75 * p.alpha; g.fillStyle = '#ffe9c2';
      g.beginPath(); g.arc(x + wobble, y, 1.7 * weight, 0, Math.PI * 2); g.fill();
    }

    /** A soft glow that fades quickly, filling only its own circle. */
    function bloomAt(f: Prepared, p: ReturnType<typeof placement>, since: number) {
      const salute = f.kind === 'salute', span = salute ? 0.22 : 0.5;
      const r = p.reach * (salute ? 0.2 : 0.36) * f.size;
      const a = (salute ? 0.3 : 0.24) * p.alpha * (1 - since / span);
      const glow = g.createRadialGradient(p.x, p.y, 0, p.x, p.y, r);
      glow.addColorStop(0, salute ? `rgba(255,255,255,${a})` : `rgba(246,227,176,${a})`); glow.addColorStop(1, 'rgba(246,227,176,0)');
      g.globalAlpha = 1; g.fillStyle = glow; g.fillRect(p.x - r, p.y - r, r * 2, r * 2);
    }

    function burst(f: Prepared, p: ReturnType<typeof placement>, since: number, weight: number, look: Look) {
      const v0 = p.reach * f.size, sink = p.reach * look.sink;
      // Distance travelled with drag: fast at first, slowing. Gravity pulls the sparks down as they slow, and the air
      // holds their fall to a steady sink (no free fall), so long-lived stars droop instead of streaking off the screen.
      const dist = (s: number, drag: number) => (1 - Math.exp(-drag * s)) / drag;
      const fall = (s: number, drag = look.drag) => sink * (s - dist(s, drag));
      const ring = f.kind === 'ring';
      const cosT = Math.cos(f.turn), sinT = Math.sin(f.turn);
      const pos = (spark: Spark, s: number, ox = p.x, oy = p.y, angle = spark.angle, speed = spark.speed * look.speed, drag = look.drag) => {
        const d = dist(s, drag) * v0 * speed;
        let dx = Math.cos(angle) * d, dy = Math.sin(angle) * d;
        if (ring) { dy *= f.tilt; const rx = dx * cosT - dy * sinT, ry = dx * sinT + dy * cosT; dx = rx; dy = ry; }
        return [ox + dx, oy + dy + fall(s, drag)] as const;
      };
      for (const spark of f.sparks) {
        if (since > spark.life) continue;
        const age = since / spark.life;
        const twinkle = look.twinkle ? 1 - look.twinkle + look.twinkle * Math.sin(since * 11 + spark.phase) : 1;
        const fade = Math.pow(1 - age, f.kind === 'willow' ? 0.9 : 1.5) * twinkle * p.alpha;
        g.strokeStyle = age > 0.6 ? f.late : spark.color;
        const lw = spark.width * look.width * weight * (since < 0.25 ? 1.35 : 1);
        if (f.kind === 'crossette' && since > SPLIT_AT) {
          // Each star splits into four, flying off at right angles to one another.
          const [sx, sy] = pos(spark, SPLIT_AT);
          const after = since - SPLIT_AT;
          g.globalAlpha = Math.min(1, fade * 1.1); g.lineWidth = lw * 0.8;
          g.beginPath();
          for (let q = 0; q < 4; q++) {
            const angle = spark.angle + Math.PI / 4 + q * Math.PI / 2;
            const [x, y] = pos(spark, after, sx, sy, angle, look.speed * 0.45, 3.0);
            const [px, py] = pos(spark, Math.max(0, after - 0.1), sx, sy, angle, look.speed * 0.45, 3.0);
            g.moveTo(px, py); g.lineTo(x, y);
          }
          g.stroke();
          continue;
        }
        const [x, y] = pos(spark, since);
        const [px, py] = pos(spark, Math.max(0, since - look.trail));
        g.globalAlpha = Math.min(1, fade * 1.15); g.lineWidth = lw;
        g.beginPath(); g.moveTo(px, py); g.lineTo(x, y); g.stroke();
        if (f.kind === 'willow' || f.kind === 'palm') {
          // The long golden trail behind, fainter.
          const [qx, qy] = pos(spark, Math.max(0, since - look.trail * 2.2));
          g.globalAlpha = Math.min(1, fade * 0.45); g.lineWidth = lw * 0.7; g.strokeStyle = f.late;
          g.beginPath(); g.moveTo(qx, qy); g.lineTo(px, py); g.stroke();
        }
      }
      // Crackle: tiny pops of light, each lasting a moment, where the stars have got to.
      if (f.glitter.length) {
        g.fillStyle = '#fff6dc';
        for (const c of f.glitter) {
          const age = since - c.at;
          if (age < 0 || age > 0.08) continue;
          const d = dist(c.at, look.drag) * v0 * look.speed * c.reach;
          const x = p.x + Math.cos(c.angle) * d, y = p.y + Math.sin(c.angle) * d + fall(c.at);
          const s = c.size * weight * 1.6;
          g.globalAlpha = 0.9 * p.alpha * (1 - age / 0.08);
          g.fillRect(x - s / 2, y - s / 2, s, s);
        }
      }
    }

    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); window.removeEventListener('resize', resize); };
  }, [startedAt]);
  return <canvas ref={ref} className="cd-fireworks" aria-hidden="true" />;
});
