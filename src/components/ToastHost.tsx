import { useEffect, useState } from 'react';
import { AlertTriangle, BellRing, X } from 'lucide-react';

export interface ToastData {
  title: string;
  body: string;
  tone?: 'info' | 'error';
  /** A button on the toast, such as Undo. The toast closes after it is pressed. */
  action?: { label: string; onClick: () => void };
}

interface ToastHostProps {
  toast: ToastData | null;
  onDismiss: () => void;
}

const EXIT_MS = 200;

/** Shows one toast at a time; it slides in and, once dismissed or timed out, slides out before it leaves the page. */
export function ToastHost({ toast, onDismiss }: ToastHostProps) {
  const [shown, setShown] = useState<ToastData | null>(toast);
  const [leaving, setLeaving] = useState(false);
  const [seq, setSeq] = useState(0);

  useEffect(() => {
    if (toast) {
      setShown(toast);
      setLeaving(false);
      setSeq((n) => n + 1);
      return;
    }
    setLeaving(true);
    const timer = window.setTimeout(() => {
      setShown(null);
      setLeaving(false);
    }, EXIT_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  if (!shown) return null;
  const isError = shown.tone === 'error';

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-[calc(6.25rem+env(safe-area-inset-bottom))] z-50 flex justify-center md:inset-x-auto md:bottom-6 md:right-6 md:justify-end">
      <div
        key={seq}
        role={isError ? 'alert' : 'status'}
        className={`pointer-events-auto flex w-full max-w-sm items-start gap-3 rounded-2xl border bg-white/95 px-4 py-3 text-slate-900 shadow-lg backdrop-blur-xl ${
          leaving ? 'animate-toast-out' : 'animate-toast-in'
        } ${isError ? 'border-red-200' : 'border-white/80'}`}
      >
        {isError ? (
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
        ) : (
          <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-blue-700" aria-hidden="true" />
        )}
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold text-slate-900">{shown.title}</p>
          <p className="mt-0.5 text-xs text-slate-600">{shown.body}</p>
          {shown.action && (
            <button
              type="button"
              onClick={() => {
                shown.action?.onClick();
                onDismiss();
              }}
              className="mt-1.5 inline-flex min-h-[36px] items-center rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white transition-colors hover:bg-slate-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              {shown.action.label}
            </button>
          )}
        </div>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="-mr-1.5 -mt-1 inline-flex h-9 w-9 items-center justify-center rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-800"
        >
          <X className="h-3.5 w-3.5" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
