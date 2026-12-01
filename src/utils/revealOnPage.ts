import type { ActivePage } from '../types';

/**
 * Opens a page, then brings one of its sections into view once it has rendered (pages are lazy, so this waits a
 * bounded number of frames and then gives up quietly). `expand` also opens a collapsed section's own toggle and
 * focuses it, so a keyboard user lands on what they asked for.
 */
export function revealOnPage(setActivePage: (page: ActivePage) => void, page: ActivePage, id: string, expand = false) {
  setActivePage(page);
  let frames = 0;
  const reveal = () => {
    const target = document.getElementById(id);
    if (!target) { if (++frames < 60) requestAnimationFrame(reveal); return; }
    if (expand) {
      const toggle = target.querySelector<HTMLButtonElement>('button[aria-expanded]');
      if (toggle?.getAttribute('aria-expanded') === 'false') toggle.click();
      toggle?.focus({ preventScroll: true });
    }
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    target.scrollIntoView({ block: expand ? 'nearest' : 'start', behavior: reduced ? 'auto' : 'smooth' });
  };
  requestAnimationFrame(reveal);
}

/** Orders with its "Track an order" panel open and focused. */
export const openTrackOrder = (setActivePage: (page: ActivePage) => void) => revealOnPage(setActivePage, 'orders', 'mh-track-order', true);
