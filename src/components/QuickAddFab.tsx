import { useEffect, useRef, useState } from 'react';
import { Plus } from 'lucide-react';

const CONTROLS = 'input, select, textarea, button, a[href], summary, [role="switch"], [role="button"]';

/** True when a control other than the button itself sits under the button's slot. */
function coversControl(slot: HTMLElement): boolean {
  const r = slot.getBoundingClientRect();
  const pad = 6;
  for (const el of document.querySelectorAll<HTMLElement>(CONTROLS)) {
    if (slot.contains(el) || el.closest('.keyboard-hide, [aria-hidden="true"]')) continue;
    const b = el.getBoundingClientRect();
    if (b.width === 0 || b.height === 0) continue;
    if (b.right > r.left - pad && b.left < r.right + pad && b.bottom > r.top - pad && b.top < r.bottom + pad) {
      return true;
    }
  }
  return false;
}

/**
 * Phone-only floating button that opens quick add. It slides away while scrolling down, while a text field has
 * focus (keyboard-hide), and whenever it would sit on top of a control, so it never covers a field or toggle.
 */
export function QuickAddFab({ onClick }: { onClick: () => void }) {
  const slotRef = useRef<HTMLDivElement>(null);
  const [scrolledAway, setScrolledAway] = useState(false);
  const [overControl, setOverControl] = useState(false);

  useEffect(() => {
    let lastY = window.scrollY;
    let frame = 0;
    let idleTimer = 0;
    let mutationTimer = 0;
    const measure = () => {
      frame = 0;
      if (slotRef.current) setOverControl(coversControl(slotRef.current));
    };
    const schedule = () => {
      if (!frame) frame = window.requestAnimationFrame(measure);
    };
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 40 || y - lastY < -6) setScrolledAway(false);
      else if (y - lastY > 6) setScrolledAway(true);
      lastY = y;
      // Once scrolling stops the button comes back, unless a control is under it.
      window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => setScrolledAway(false), 250);
      schedule();
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', schedule);
    const observer = new MutationObserver(() => {
      window.clearTimeout(mutationTimer);
      mutationTimer = window.setTimeout(schedule, 150);
    });
    observer.observe(document.body, { childList: true, subtree: true });
    schedule();
    return () => {
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', schedule);
      observer.disconnect();
      window.clearTimeout(idleTimer);
      window.clearTimeout(mutationTimer);
      if (frame) window.cancelAnimationFrame(frame);
    };
  }, []);

  const hidden = scrolledAway || overControl;

  return (
    <div
      ref={slotRef}
      className="pointer-events-none fixed bottom-[calc(6.25rem+env(safe-area-inset-bottom))] right-4 z-30 h-14 w-14 md:hidden"
    >
      <button
        type="button"
        onClick={onClick}
        aria-label="Quick add"
        aria-keyshortcuts="Control+K Meta+K"
        className={`tap-auto press keyboard-hide [--press-scale:0.9] inline-flex h-14 w-14 min-h-14 min-w-14 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg shadow-slate-900/25 transition-[opacity,translate,background-color] duration-200 hover:bg-slate-800 focus-visible:translate-y-0 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 ${
          hidden ? 'pointer-events-none translate-y-6 opacity-0' : 'pointer-events-auto'
        }`}
      >
        <Plus className="h-6 w-6" aria-hidden="true" />
      </button>
    </div>
  );
}
