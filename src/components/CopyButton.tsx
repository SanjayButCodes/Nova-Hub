import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Copy, X } from 'lucide-react';
import { copyText } from '../utils/clipboard';

type CopyStatus = 'idle' | 'copied' | 'failed';

const RESET_MS = 1500;

interface CopyButtonProps {
  value: string;
  /** Lower-case noun for screen readers, e.g. "server address". */
  label: string;
  disabled?: boolean;
}

const ICON_BASE = 'absolute h-4 w-4 transition-[opacity,transform] duration-150 ease-out';

/** Copy-to-clipboard button: icon swap and a small floating note, no layout shift, never launches the Nova flight. */
export function CopyButton({ value, label, disabled = false }: CopyButtonProps) {
  const [status, setStatus] = useState<CopyStatus>('idle');
  const timerRef = useRef<number | null>(null);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const handleClick = useCallback(
    async (e: React.MouseEvent<HTMLButtonElement>) => {
      // The click is handled here only; it must not reach a parent form or card handler.
      e.stopPropagation();
      const ok = await copyText(value);
      if (!aliveRef.current) return;
      setStatus(ok ? 'copied' : 'failed');
      if (timerRef.current !== null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        setStatus('idle');
      }, RESET_MS);
    },
    [value],
  );

  const tone =
    status === 'copied'
      ? 'bg-emerald-700 hover:bg-emerald-700'
      : status === 'failed'
        ? 'bg-red-700 hover:bg-red-700'
        : 'bg-slate-900 hover:bg-slate-800';

  return (
    <span className="relative inline-flex shrink-0">
      <button
        type="button"
        onClick={(e) => void handleClick(e)}
        disabled={disabled || !value}
        aria-label={`Copy ${label}`}
        className={`press relative inline-flex min-h-[44px] w-11 shrink-0 items-center justify-center rounded-xl text-white duration-150 disabled:opacity-50 ${tone}`}
      >
        <Copy
          aria-hidden="true"
          className={`${ICON_BASE} ${status === 'idle' ? 'scale-100 opacity-100' : 'scale-50 opacity-0'}`}
        />
        <Check
          aria-hidden="true"
          className={`${ICON_BASE} ${status === 'copied' ? 'scale-100 opacity-100' : 'scale-50 opacity-0'}`}
        />
        <X
          aria-hidden="true"
          className={`${ICON_BASE} ${status === 'failed' ? 'scale-100 opacity-100' : 'scale-50 opacity-0'}`}
        />
      </button>
      <span
        aria-hidden="true"
        className={`pointer-events-none absolute bottom-full right-0 mb-1 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold text-white shadow-sm transition-[opacity,transform] duration-150 ease-out ${
          status === 'copied' ? 'bg-emerald-700' : 'bg-red-700'
        } ${status === 'idle' ? 'translate-y-1 opacity-0' : 'translate-y-0 opacity-100'}`}
      >
        {status === 'failed' ? 'Copy failed' : 'Copied'}
      </span>
      <span role="status" aria-live="polite" className="sr-only">
        {status === 'copied' ? 'Copied' : status === 'failed' ? 'Copy failed' : ''}
      </span>
    </span>
  );
}
