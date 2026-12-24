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
import { LcdDisplay, loadLcdBacklight } from './LcdDisplay';

interface NovaLcdMessageCardProps {
  onSend: (message: LcdMessage) => void;
  /** The server has heard from the Nova lately. */
  online: boolean;
}

const FIELD =
  'mt-1 min-h-[44px] w-full rounded-xl border border-white/85 bg-white/85 px-3 font-mono text-sm text-slate-900 placeholder:text-slate-500 focus:border-blue-600 focus:outline-none';

export default function NovaLcdMessageCard({ onSend, online }: NovaLcdMessageCardProps) {
  const id = useId();
  const [top, setTop] = useState('');
  const [bottom, setBottom] = useState('');
  const [seconds, setSeconds] = useState<number>(LCD_MESSAGE_DEFAULT_SECONDS);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const [backlight] = useState(loadLcdBacklight);

  useEffect(() => {
    if (!sentNote) return;
    const timer = window.setTimeout(() => setSentNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [sentNote]);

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
          backlight={backlight}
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

        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label htmlFor={`${id}-seconds`} className="block text-[11px] font-medium text-slate-600">
              Show for
            </label>
            <select
              id={`${id}-seconds`}
              value={seconds}
              onChange={(e) => setSeconds(Number(e.target.value))}
              className="mt-1 min-h-[44px] rounded-xl border border-white/85 bg-white/85 px-3 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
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
            className="inline-flex min-h-[44px] min-w-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-blue-700 px-4 text-sm font-semibold text-white transition-all hover:bg-blue-800 active:scale-95 disabled:cursor-not-allowed disabled:opacity-50"
          >
            <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
            Send to Nova
          </button>
        </div>
      </form>

      {!online && (
        <p className="rounded-xl bg-amber-100/80 px-3 py-2 text-xs font-medium text-amber-950">
          The Nova looks offline. You can still send: the server keeps the message and the Nova shows it when it is back online.
        </p>
      )}

      <p role="status" className="min-h-[1rem] text-xs font-medium text-emerald-800">
        {sentNote}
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
