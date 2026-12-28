import { useState, useEffect, useRef } from 'react';
import { render, type Source } from './media';
import type { Options, Page } from './model';
// A single decode at a time, even when scrolling quickly.
let queue = Promise.resolve();
export function Preview({ source, page, options }: { source: Source; page: Page; options: Options }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const [failed, error] = useState(false);
  useEffect(() => {
    const canvas = ref.current!;
    let active: AbortController | undefined;
    const observer = new IntersectionObserver(
      ([entry]) => {
        active?.abort();
        if (!entry.isIntersecting) {
          canvas.width = canvas.height = 0;
          return;
        }
        const controller = (active = new AbortController());
        queue = queue.then(async () => {
          if (controller.signal.aborted) return;
          error(false);
          try {
            await render(canvas, source, page, options, controller.signal);
          } catch {
            if (!controller.signal.aborted) error(true);
          }
        });
      },
      { rootMargin: '120px' },
    );
    observer.observe(canvas);
    return () => {
      observer.disconnect();
      active?.abort();
      canvas.width = canvas.height = 0;
    };
  }, [source, page, options]);
  return (
    <>
      <canvas ref={ref} />
      {failed && <span>Preview unavailable</span>}
    </>
  );
}
