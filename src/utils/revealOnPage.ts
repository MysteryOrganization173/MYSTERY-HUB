import type { ActivePage } from '../types';

/**
 * Opens a page, then brings one of its sections into view once it has rendered. Pages are lazy chunks, so this waits
 * for the section for up to 15 seconds (checked on a timer, which keeps running in a background tab) and then gives up
 * quietly. `expand` also opens a collapsed section's own toggle, and moves focus there (to the toggle, or else to the
 * section's first field), so a keyboard user lands on what they asked for.
 */
export function revealOnPage(setActivePage: (page: ActivePage) => void, page: ActivePage, id: string, expand = false) {
  setActivePage(page);
  const started = Date.now();
  const reveal = () => {
    const target = document.getElementById(id);
    if (!target) { if (Date.now() - started < 15_000) window.setTimeout(reveal, 100); return; }
    if (expand) {
      const toggle = target.querySelector<HTMLButtonElement>('button[aria-expanded]');
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
      (toggle ?? target.querySelector<HTMLElement>('input, textarea, select'))?.focus({ preventScroll: true });
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: expand ? 'nearest' : 'start', behavior: reduced ? 'auto' : 'smooth' });
  };
  window.setTimeout(reveal, 0);
}

/** Orders with its "Track an order" panel open and focused. */
export const openTrackOrder = (setActivePage: (page: ActivePage) => void) => revealOnPage(setActivePage, 'orders', 'mh-track-order', true);
