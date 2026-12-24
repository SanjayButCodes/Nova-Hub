import { useEffect, useState } from 'react';
import { Plus } from 'lucide-react';

/** Phone-only floating button that opens quick add. It slides away while scrolling down so it never covers a row for long. */
export function QuickAddFab({ onClick }: { onClick: () => void }) {
  const [hidden, setHidden] = useState(false);

  useEffect(() => {
    let lastY = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y < 40 || y - lastY < -6) setHidden(false);
      else if (y - lastY > 6) setHidden(true);
      lastY = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Quick add"
      aria-keyshortcuts="Control+K Meta+K"
      tabIndex={hidden ? -1 : 0}
      className={`tap-auto fixed bottom-[calc(6.25rem+env(safe-area-inset-bottom))] right-4 z-30 inline-flex h-14 w-14 min-h-14 min-w-14 items-center justify-center rounded-full bg-slate-900 text-white shadow-lg shadow-slate-900/25 transition-all duration-200 hover:bg-slate-800 focus-visible:translate-y-0 focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700 md:hidden ${
        hidden ? 'pointer-events-none translate-y-6 opacity-0' : 'active:scale-90'
      }`}
    >
      <Plus className="h-6 w-6" aria-hidden="true" />
    </button>
  );
}
