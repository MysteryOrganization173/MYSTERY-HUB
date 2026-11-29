/**
 * The small part of the countdown's sound that the page carries from the start: whether this browser can play it, and
 * what the first tap must do before anything waits. The rest (the controller, the player and the music list) loads
 * only after that tap, so a visitor who never taps never downloads it.
 *
 * Phones allow sound only from inside a tap. So the tap itself creates the audio context, asks it to run, and plays a
 * tiny silent clip on each of the four audio elements; the controller then takes these over when it arrives, and the
 * elements may play later without another tap.
 */
export type AudioCtor = typeof AudioContext;
type AudioWindow = Window & { AudioContext?: AudioCtor; webkitAudioContext?: AudioCtor; Audio?: typeof Audio };

export const audioConstructor = (win: Window | undefined): AudioCtor | null =>
  win ? ((win as AudioWindow).AudioContext || (win as AudioWindow).webkitAudioContext || null) : null;

export const soundSupported = (win: Window | undefined = typeof window === 'undefined' ? undefined : window) =>
  audioConstructor(win) !== null && typeof (win as AudioWindow).Audio === 'function';

/** A tiny silent clip: played on each deck within the first tap, so phones let the decks play later without one. */
export const SILENCE = 'data:audio/wav;base64,UklGRnQAAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YVAAAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgA==';

/** Two playlist decks, the final-minute deck, and the celebration's effects (the fourth). */
export const DECKS = 4;
export const FX_DECK = 3;

export interface UnlockedAudio { context: AudioContext; elements: HTMLAudioElement[] }

/** Prepares an audio element exactly as the controller uses it: nothing is fetched until a track is chosen. */
export function prepareElement(el: HTMLAudioElement) {
  el.preload = 'none';
  el.crossOrigin = 'anonymous';
  return el;
}

/** Called inside the tap, before anything is awaited. Returns null where sound is not available. */
export function unlockInTap(win: Window | undefined = typeof window === 'undefined' ? undefined : window): UnlockedAudio | null {
  const Ctor = audioConstructor(win);
  if (!win || !Ctor || !soundSupported(win)) return null;
  let context: AudioContext;
  try { context = new Ctor(); } catch { return null; }
  void context.resume?.().catch(() => undefined);
  const elements = Array.from({ length: DECKS }, () => {
    const el = prepareElement(new (win as AudioWindow).Audio!());
    try { el.src = SILENCE; void el.play()?.catch(() => undefined); } catch { /* unlocked or not, it still works on desktops */ }
    return el;
  });
  return { context, elements };
}
