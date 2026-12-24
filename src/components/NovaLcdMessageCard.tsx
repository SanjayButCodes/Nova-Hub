import { useEffect, useId, useMemo, useState, type FormEvent } from 'react';
import { Send } from 'lucide-react';
import {
  buildLcdMessage,
  formatLcdDuration,
  isLcdMessageEmpty,
  lcdMessageRows,
  LCD_MESSAGE_DEFAULT_SECONDS,
  LCD_MESSAGE_MAX,
  LCD_MESSAGE_PRESETS,
  LCD_MESSAGE_SECONDS,
  sanitizeLcdInput,
  type LcdMessage,
} from '../utils/lcdMessage';
import { LcdDisplay } from './LcdDisplay';

interface NovaLcdMessageCardProps {
  onSend: (message: LcdMessage) => void;
  /** The server has heard from the Nova lately. */
  online: boolean;
}

const FIELD = 'nova-input mt-1 font-mono';

function Tick({ className = 'h-4 w-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" aria-hidden="true" className={className}>
      <path
        d="M4.5 10.5l3.5 3.5 7.5-8"
        pathLength="1"
        stroke="currentColor"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
        className="nova-tick"
      />
    </svg>
  );
}

export default function NovaLcdMessageCard({ onSend, online }: NovaLcdMessageCardProps) {
  const id = useId();
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [seconds, setSeconds] = useState<number>(LCD_MESSAGE_DEFAULT_SECONDS);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [justSent, setJustSent] = useState(false);

  useEffect(() => {
    if (!sentNote) return;
    const timer = window.setTimeout(() => setSentNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [sentNote]);

  useEffect(() => {
    if (!justSent) return;
    const timer = window.setTimeout(() => setJustSent(false), 1600);
    return () => window.clearTimeout(timer);
  }, [justSent]);

  const rows = useMemo(() => lcdMessageRows(top, bottom), [top, bottom]);
  const empty = isLcdMessageEmpty(top, bottom);

  const edit = (setter: (value: string) => void) => (value: string) => {
    setter(sanitizeLcdInput(value));
    if (sentNote) setSentNote(null);
  };

  const send = (event: FormEvent) => {
    event.preventDefault();
    if (empty) return;
    const message = buildLcdMessage(top, bottom, seconds);
    onSend(message);
    setJustSent(true);
    setSentNote(
      online
        ? `Sent. The Nova shows it for ${formatLcdDuration(message.seconds)}.`
        : `Queued. The Nova shows it for ${formatLcdDuration(message.seconds)} once it is back online.`,
    );
  };

  const preset = (index: number) => {
    setTop(LCD_MESSAGE_PRESETS[index].top);
    setBottom(LCD_MESSAGE_PRESETS[index].bottom);
    setSentNote(null);
  };

  return (
    <section
      aria-labelledby={`${id}-heading`}
      className="liquid-glass animate-card-in flex min-w-0 flex-col gap-3.5 rounded-3xl p-5"
    >
      <div className="border-b border-slate-200/60 pb-3">
        <h3 id={`${id}-heading`} className="text-base font-semibold tracking-tight text-slate-900">
          Send text to the Nova screen
        </h3>
        <p className="mt-0.5 text-xs text-slate-600">Two lines of up to {LCD_MESSAGE_MAX} characters, shown for as long as you choose. Any button on the Nova puts a message away early.</p>
      </div>

      <div className="rounded-2xl bg-[#1e293b] p-2.5 shadow-inner sm:p-3">
        <LcdDisplay
          top={rows.top}
          bottom={rows.bottom}
          glyphs={rows.frame.glyph}
          label={`How the Nova will show it: ${rows.top.trim() || 'empty'}, ${rows.bottom.trim() || 'empty'}`}
          className="mx-auto max-w-sm"
        />
      </div>

      <form onSubmit={send} className="flex flex-col gap-3" noValidate>
        {(
          [
            ['top', 'Top line', top, edit(setTop)],
            ['bottom', 'Bottom line', bottom, edit(setBottom)],
          ] as const
        ).map(([key, label, value, onChange]) => (
          <div key={key} className="min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <label htmlFor={`${id}-${key}`} className="text-[11px] font-medium text-slate-600">
                {label}
              </label>
              <span id={`${id}-${key}-count`} className="text-[11px] tabular-nums text-slate-600">
                {value.length}/{LCD_MESSAGE_MAX}
              </span>
            </div>
            <input
              id={`${id}-${key}`}
              type="text"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              aria-describedby={`${id}-${key}-count`}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="send"
              placeholder={key === 'top' ? 'Time to focus!' : 'Optional'}
              className={FIELD}
            />
          </div>
        ))}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(10rem,14rem)_minmax(0,1fr)] sm:items-end">
          <div className="min-w-0">
            <label htmlFor={`${id}-seconds`} className="block text-[11px] font-medium text-slate-600">
              Show for
            </label>
            <select
              id={`${id}-seconds`}
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
              className="nova-select mt-1"
            >
              {LCD_MESSAGE_SECONDS.map((s) => (
                <option key={s} value={s}>
                  {formatLcdDuration(s)}
                </option>
              ))}
            </select>
          </div>

          <button
            type="submit"
            disabled={empty}
            className={`inline-flex h-11 min-w-0 items-center justify-center gap-1.5 rounded-xl px-4 text-sm font-semibold text-white transition-[background-color,opacity,scale] duration-200 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50 ${
              justSent ? 'bg-emerald-700 hover:bg-emerald-800' : 'bg-blue-700 hover:bg-blue-800'
            }`}
          >
            {justSent ? (
              <>
                <Tick className="h-4 w-4 shrink-0" />
                <span>{online ? 'Sent' : 'Queued'}</span>
              </>
            ) : (
              <>
                <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">Send to Nova</span>
              </>
            )}
          </button>
        </div>
      </form>

      {!online && (
        <p className="rounded-xl bg-amber-100/80 px-3 py-2 text-xs font-medium text-amber-950">
          The Nova looks offline. You can still send: the server keeps the message and the Nova shows it when it is back online.
        </p>
      )}

      <p role="status" className="min-h-[1rem] text-xs font-medium text-emerald-800">
        {sentNote && (
          <span key={sentNote} className="nova-pop-in flex items-start gap-1.5">
            <span className="mt-px inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-emerald-100">
              <Tick className="h-3 w-3" />
            </span>
            <span className="min-w-0">{sentNote}</span>
          </span>
        )}
      </p>

      <div role="group" aria-label="Quick messages" className="flex flex-wrap gap-2 border-t border-slate-200/60 pt-3">
        {LCD_MESSAGE_PRESETS.map((p, i) => (
          <button
            key={p.label}
            type="button"
            onClick={() => preset(i)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl bg-white/75 px-3 text-xs font-medium text-slate-700 hover:bg-white hover:text-slate-900"
          >
            {p.label}
          </button>
        ))}
      </div>
    </section>
  );
}
