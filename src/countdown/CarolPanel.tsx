import { memo, useEffect, useId, useRef, useState } from 'react';
import { ExternalLink, X } from 'lucide-react';
import { CAROLS, YT_API, YT_HOST, ytWatchUrl } from './carols';

/**
 * The optional "Christmas classics" panel: YouTube's own player (visible, with its controls, never autoplaying), and a
 * list of official performances. Loaded only when the visitor opens it. It pauses our piano playlist when a video
 * plays (`onPlaying`), and it is closed by the page before the final countdown, so nothing outside the page's control
 * can sound at midnight. If YouTube cannot load (blocked, offline, a video unavailable here), the panel says so and
 * offers the song on YouTube instead; the countdown is unaffected.
 */

interface YTPlayer { loadVideoById: (id: string) => void; pauseVideo: () => void; destroy: () => void }
interface YTNamespace { Player: new (el: HTMLElement, opts: object) => YTPlayer; PlayerState: { PLAYING: number } }
type YTWindow = Window & { YT?: YTNamespace; onYouTubeIframeAPIReady?: () => void };

let apiPromise: Promise<YTNamespace> | null = null;
function loadApi(win: YTWindow = window): Promise<YTNamespace> {
  if (win.YT?.Player) return Promise.resolve(win.YT);
  apiPromise ??= new Promise<YTNamespace>((resolve, reject) => {
    const previous = win.onYouTubeIframeAPIReady;
    win.onYouTubeIframeAPIReady = () => { previous?.(); if (win.YT) resolve(win.YT); };
    const s = document.createElement('script');
    s.src = YT_API; s.async = true;
    s.onerror = () => { apiPromise = null; reject(new Error('youtube')); };
    document.head.appendChild(s);
    window.setTimeout(() => reject(new Error('timeout')), 12_000);
  });
  return apiPromise;
}

export const CarolPanel = memo(function CarolPanel({ onClose, onPlaying }: { onClose: () => void; onPlaying: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const player = useRef<YTPlayer | null>(null);
  const [current, setCurrent] = useState<string | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  const title = useId();
  const closeRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let alive = true;
    closeRef.current?.focus();
    loadApi().then(YT => {
      if (!alive || !box.current) return;
      player.current = new YT.Player(box.current, {
        host: YT_HOST, width: '100%', height: '100%',
        playerVars: { playsinline: 1, rel: 0, modestbranding: 1, origin: window.location.origin },
        events: {
          onReady: () => alive && setState('ready'),
          onStateChange: (e: { data: number }) => { if (e.data === YT.PlayerState.PLAYING) onPlaying(); },
          onError: () => alive && setState('failed'),
        },
      });
    }, () => alive && setState('failed'));
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { alive = false; document.removeEventListener('keydown', onKey); try { player.current?.destroy(); } catch { /* already gone */ } player.current = null; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const play = (id: string) => { setCurrent(id); if (state === 'ready') player.current?.loadVideoById(id); };
  const song = CAROLS.find(c => c.id === current);

  return (
    <section className="cd-carols" role="dialog" aria-modal="false" aria-labelledby={title}>
      <header className="cd-carols-head">
        <div>
          <h2 id={title}>Christmas classics</h2>
          <p>Official performances, played on YouTube. Ads may appear. They pause before the final countdown.</p>
        </div>
        <button ref={closeRef} type="button" className="cd-pbtn" onClick={onClose} aria-label="Close Christmas classics"><X className="cd-icon" aria-hidden="true" /></button>
      </header>
      <div className="cd-carols-screen" data-state={state}>
        <div ref={box} className="cd-carols-player" />
        {state === 'loading' && <p className="cd-carols-msg">Loading YouTube…</p>}
        {state === 'failed' && (
          <p className="cd-carols-msg">YouTube is not available here right now.{song && <> <a href={ytWatchUrl(song.id)} target="_blank" rel="noopener noreferrer">Open “{song.title}” on YouTube<span className="cd-sr"> (opens in a new tab)</span><ExternalLink className="cd-icon" aria-hidden="true" /></a></>}</p>
        )}
        {state === 'ready' && !current && <p className="cd-carols-msg">Choose a song below.</p>}
      </div>
      <ol className="cd-carols-list">
        {CAROLS.map(c => (
          <li key={c.id}>
            <button type="button" aria-current={c.id === current || undefined} onClick={() => play(c.id)}>
              <b>{c.title}</b><span>{c.artist}</span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
});
