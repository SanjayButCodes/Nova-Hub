import { useEffect, useId, useMemo, useRef, useState } from 'react';
import {
  ArrowRight,
  CheckSquare,
  Compass,
  CornerDownLeft,
  Repeat,
  Search,
  Settings,
  Timer,
  UploadCloud,
  AlarmClock,
  RefreshCw,
} from 'lucide-react';
import { buildPaletteItems, type PaletteAction, type PaletteContext, type PaletteItem } from '../utils/quickAdd';

interface CommandPaletteProps {
  open: boolean;
  /** Text to start with, e.g. "task " when the + button on the Tasks card opens it. */
  initialQuery?: string;
  context: PaletteContext;
  onClose: () => void;
  /** Runs the action. Return a message to keep the palette open and show it; return nothing to close. */
  onRun: (action: PaletteAction) => string | null | void;
}

function iconFor(item: PaletteItem) {
  switch (item.action.type) {
    case 'add-task':
      return CheckSquare;
    case 'add-alarm':
      return AlarmClock;
    case 'add-habit':
      return Repeat;
    case 'goto':
      return Compass;
    case 'toggle-focus':
      return Timer;
    case 'upload':
      return UploadCloud;
    case 'refresh-briefing':
      return RefreshCw;
    default:
      return Settings;
  }
}

const EXAMPLES = ['task buy milk', 'alarm 6:30am gym', 'habit stretch', 'focus'];

export function CommandPalette({ open, initialQuery = '', context, onClose, onRun }: CommandPaletteProps) {
  const [query, setQuery] = useState(initialQuery);
  const [active, setActive] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const baseId = useId();

  const items = useMemo(() => buildPaletteItems(query, context), [query, context]);

  useEffect(() => {
    if (!open) return;
    setQuery(initialQuery);
    setActive(0);
    setMessage(null);
    const previous = document.activeElement as HTMLElement | null;
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      const end = inputRef.current?.value.length ?? 0;
      inputRef.current?.setSelectionRange(end, end);
    });
    return () => {
      window.cancelAnimationFrame(raf);
      previous?.focus?.();
    };
  }, [open, initialQuery]);

  useEffect(() => {
    setActive((prev) => Math.min(prev, Math.max(0, items.length - 1)));
  }, [items.length]);

  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const run = (item: PaletteItem | undefined) => {
    if (!item) return;
    if (item.disabledReason) {
      setMessage(item.disabledReason);
      return;
    }
    const result = onRun(item.action);
    if (typeof result === 'string' && result) {
      setMessage(result);
      return;
    }
    closeRef.current();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      closeRef.current();
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (items.length === 0 ? 0 : (i + 1) % items.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (items.length === 0 ? 0 : (i - 1 + items.length) % items.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      run(items[active]);
    } else if (e.key === 'Tab') {
      // Everything happens in the search box and the list, so Tab stays on the box.
      e.preventDefault();
      inputRef.current?.focus();
    }
  };

  let lastGroup = '';

  return (
    <div
      className="fixed inset-0 z-[55] flex items-start justify-center bg-slate-900/35 px-3 pt-[max(0.75rem,env(safe-area-inset-top))] backdrop-blur-xs sm:pt-[12vh]"
      role="presentation"
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Quick add and commands"
        onKeyDown={onKeyDown}
        onMouseDown={(e) => e.stopPropagation()}
        className="liquid-popover animate-origin-menu origin-top flex max-h-[min(34rem,calc(100dvh-1.5rem))] w-full max-w-xl flex-col overflow-hidden rounded-3xl"
      >
        <div className="flex items-center gap-3 border-b border-slate-200/60 px-4">
          <Search className="h-4 w-4 shrink-0 text-slate-500" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActive(0);
              setMessage(null);
            }}
            role="combobox"
            aria-expanded="true"
            aria-controls={`${baseId}-list`}
            aria-activedescendant={items[active] ? `${baseId}-${items[active].id}-${active}` : undefined}
            aria-label="Type a task, alarm, habit or command"
            placeholder="Add a task, alarm or habit, or jump somewhere"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            className="min-h-[52px] min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none"
          />
          <kbd className="hidden shrink-0 rounded-md border border-slate-200 px-1.5 py-0.5 font-mono text-[10px] text-slate-500 sm:inline">
            Esc
          </kbd>
        </div>

        <ul
          ref={listRef}
          id={`${baseId}-list`}
          role="listbox"
          aria-label="Suggestions"
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain p-2"
        >
          {items.map((item, index) => {
            const Icon = iconFor(item);
            const showGroup = item.group !== lastGroup;
            lastGroup = item.group;
            const isActive = index === active;
            return (
              <li key={`${item.id}-${index}`} role="presentation">
                {showGroup && (
                  <p className="px-3 pb-1 pt-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                    {item.group}
                  </p>
                )}
                <div
                  id={`${baseId}-${item.id}-${index}`}
                  role="option"
                  aria-selected={isActive}
                  aria-disabled={item.disabledReason ? true : undefined}
                  onMouseMove={() => setActive(index)}
                  onClick={() => run(item)}
                  className={`flex min-h-[48px] cursor-pointer items-center gap-3 rounded-2xl px-3 py-2 text-sm ${
                    isActive ? 'bg-white/80 shadow-xs' : ''
                  } ${item.disabledReason ? 'opacity-60' : ''}`}
                >
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-white/80 text-slate-700">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium text-slate-900">{item.label}</span>
                    <span className="block truncate text-[11px] text-slate-600">
                      {item.disabledReason ?? item.hint}
                    </span>
                  </span>
                  {isActive && (
                    <span className="hidden shrink-0 items-center gap-1 text-[11px] text-slate-500 sm:inline-flex">
                      <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
                    </span>
                  )}
                  {!isActive && <ArrowRight className="h-3.5 w-3.5 shrink-0 text-slate-400 sm:hidden" aria-hidden="true" />}
                </div>
              </li>
            );
          })}
          {items.length === 0 && (
            <li role="presentation" className="px-3 py-6 text-center text-xs text-slate-600">
              {query.trim() ? (
                <p className="font-medium text-slate-800">
                  Add a time to set an alarm, for example “alarm 6:30am gym”.
                </p>
              ) : (
                <p>Nothing to show.</p>
              )}
            </li>
          )}
        </ul>

        <div aria-live="polite" className="px-4">
          {message && (
            <p role="alert" className="mb-2 rounded-xl bg-amber-50/90 px-3 py-2 text-xs font-medium text-amber-900">
              {message}
            </p>
          )}
        </div>

        <div className="hidden flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-200/60 px-4 py-2.5 text-[11px] text-slate-600 sm:flex">
          <span>Try</span>
          {EXAMPLES.map((example) => (
            <button
              key={example}
              type="button"
              onClick={() => {
                setQuery(example);
                setActive(0);
                inputRef.current?.focus();
              }}
              className="rounded-lg bg-white/70 px-2 py-1 font-mono text-[11px] text-slate-700 hover:bg-white"
            >
              {example}
            </button>
          ))}
        </div>
      </div>
    </div>
  );
}
