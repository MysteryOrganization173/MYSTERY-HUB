import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { soundSupported, unlockInTap } from './audioUnlock';
import type { CountdownSound, Moment, PlayerState, SoundNote } from './sound';

/**
 * The page's side of the sound: the "Play music" button's state, and the controller once it exists. The controller,
 * the player and the music list are one separate download that starts only when the visitor reaches for the button
 * (press, hover or keyboard focus), so the countdown itself loads exactly as fast as before it had music.
 *
 * The tap unlocks audio straight away (audioUnlock.ts) and, if the code is still arriving, the controller starts the
 * moment it does, from the clock's latest moment. Nothing is created, fetched or played before the tap.
 */

export const NOTE_TEXT: Record<Exclude<SoundNote, ''>, string> = {
  blocked: 'This browser didn’t allow sound. Tap play to try again.',
  lost: 'Sound paused while you were away. Tap play to continue.',
  'music-failed': 'The music couldn’t load just now. Countdown sounds still work.',
  'cues-failed': 'Countdown sounds couldn’t load. We’ll try again shortly.',
  'load-failed': 'Sound couldn’t load just now. Tap Play music to try again.',
};

export const EMPTY: PlayerState = { started: false, playing: false, effects: true, volume: 0.85, shuffle: false, segment: 'idle', trackId: null, title: '', detail: '', locked: false, waiting: false, note: '' };

type Runtime = typeof import('./Player');
let runtime: Promise<Runtime> | null = null;
/** The player, the controller and the music list: fetched once, the first time the visitor reaches for sound. */
export function loadSoundRuntime(): Promise<Runtime> {
  runtime ??= import('./Player').catch(error => { runtime = null; throw error; });
  return runtime;
}

/** A stable snapshot: the same object while nothing the player shows has changed (so it re-renders only on change). */
const last = new WeakMap<CountdownSound, PlayerState>();
function snapshot(sound: CountdownSound): PlayerState {
  const next = sound.getState(), before = last.get(sound);
  if (before && (Object.keys(next) as (keyof PlayerState)[]).every(k => before[k] === next[k])) return before;
  last.set(sound, next);
  return next;
}

export function useCountdownSound() {
  const [supported, setSupported] = useState(false);
  const [sound, setSound] = useState<CountdownSound | null>(null);
  const [loading, setLoading] = useState(false);
  const [loadNote, setLoadNote] = useState<SoundNote>('');
  const moment = useRef<Moment | null>(null), celebration = useRef<{ kind: 'live' | 'replay'; at: number } | null>(null);
  const created = useRef<CountdownSound | null>(null), closed = useRef(false), busy = useRef(false);
  useEffect(() => { setSupported(soundSupported()); }, []);
  useEffect(() => () => { closed.current = true; created.current?.close(); }, []);

  useEffect(() => {
    if (!sound) return;
    const onVisible = () => { if (document.visibilityState === 'hidden') sound.hide(); else void sound.show(); };
    const onHide = () => sound.hide();
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('pagehide', onHide);
    return () => { document.removeEventListener('visibilitychange', onVisible); window.removeEventListener('pagehide', onHide); };
  }, [sound]);

  /** The page reports each shown second; the controller hears it now, or as soon as it exists. */
  const sync = useCallback((next: Moment) => { moment.current = next; created.current?.sync(next); }, []);
  const celebrate = useCallback((kind: 'live' | 'replay', elapsed = 0) => {
    // Kept with its own start time, so a controller that arrives later joins at the right point.
    celebration.current = { kind, at: performance.now() - elapsed * 1000 };
    created.current?.celebrate(kind, elapsed);
  }, []);
  /** The server switched music off: everything stops (the page no longer offers the player). */
  const stop = useCallback(() => { created.current?.stop(); }, []);
  /** Hovering, focusing or pressing the button fetches the code a moment before the tap needs it. */
  const warm = useCallback(() => { void loadSoundRuntime().catch(() => undefined); }, []);

  /** The only way sound starts: the visitor's tap on "Play music". */
  const start = useCallback(() => {
    if (created.current) { void created.current.start(); return; }
    if (busy.current) return;
    const unlocked = unlockInTap();
    if (!unlocked) return;
    busy.current = true;
    setLoading(true); setLoadNote('');
    loadSoundRuntime().then(({ createCountdownSound, browserDeps }) => {
      const deps = browserDeps();
      if (closed.current || !deps) { void unlocked.context.close?.().catch(() => undefined); return; }
      const controller = createCountdownSound({ ...deps, unlocked });
      if (!controller) return;
      created.current = controller;
      if (moment.current) controller.sync(moment.current);
      if (celebration.current) controller.celebrate(celebration.current.kind, (performance.now() - celebration.current.at) / 1000);
      setSound(controller);
      void controller.start();
    }, () => {
      void unlocked.context.close?.().catch(() => undefined);
      setLoadNote('load-failed');
    }).finally(() => { busy.current = false; setLoading(false); });
  }, []);

  const subscribe = useCallback((listener: () => void) => sound ? sound.subscribe(listener) : () => undefined, [sound]);
  const read = useCallback(() => sound ? snapshot(sound) : EMPTY, [sound]);
  const shown = useSyncExternalStore(subscribe, read, () => EMPTY);
  const state = !sound && loadNote ? { ...shown, note: loadNote } : shown;
  return { supported, sound, state, loading, start, warm, sync, celebrate, stop };
}
