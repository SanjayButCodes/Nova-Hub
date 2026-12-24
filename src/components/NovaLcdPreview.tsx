import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowDown, BellRing, ChevronLeft, ChevronRight, Pause, Play, Plane, Timer } from 'lucide-react';
import { LCD_WIDTH } from '../utils/lcdCore';
import { LcdEngine, liveFromInput, STATIC_PREVIEW_MS, type LcdOutput } from '../utils/lcdEngine';
import type { LcdPreviewInput } from '../utils/lcdPreview';
import { PAGES } from '../utils/lcdUi';
import { LCD_BACKLIGHTS, LcdDisplay, loadLcdBacklight, saveLcdBacklight, type LcdBacklight } from './LcdDisplay';
import { useMotionAllowed } from './motion';

const MAX_DT_MS = 2000;

/** Two outputs that draw the same pixels need no new render. */
function outputKey(o: LcdOutput): string {
  const f = o.frame;
  let glyphs = '';
  for (let slot = 1; slot < 8; slot += 1) {
    if ((f.used >> slot) & 1) glyphs += `${slot}:${f.glyph[slot].rows.join('.')};`;
  }
  return `${f.top}|${f.bottom}|${glyphs}|${o.label}|${o.description}|${o.preview ?? ''}`;
}

const BUTTON =
  'inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1.5 rounded-xl bg-white/75 text-slate-700 hover:bg-white hover:text-slate-900';

interface NovaLcdPreviewProps {
  input: LcdPreviewInput;
  /** Current LCD brightness in percent (auto-dim settings applied). */
  brightnessPct: number;
}

export function NovaLcdPreview({ input, brightnessPct }: NovaLcdPreviewProps) {
  const motion = useMotionAllowed();
  const live = useMemo(() => liveFromInput(input), [input]);

  const engineRef = useRef<LcdEngine | null>(null);
  if (engineRef.current === null) engineRef.current = new LcdEngine(motion);
  const engine = engineRef.current;

  const [backlight, setBacklight] = useState<LcdBacklight>(loadLcdBacklight);
  const [playing, setPlaying] = useState(true);
  const [kick, setKick] = useState(0);
  const [out, setOut] = useState<LcdOutput>(() => {
    engine.setLive(live);
    return engine.render();
  });

  const lastKey = useRef('');
  const lastTick = useRef<number | null>(null);
  const running = motion && playing;

  const show = useCallback((next: LcdOutput) => {
    const key = outputKey(next);
    if (key === lastKey.current) return;
    lastKey.current = key;
    setOut(next);
  }, []);

  // Animations off (the app setting or the system asks for less motion): still frames only.
  useEffect(() => {
    engine.setAnimated(motion);
    show(engine.render());
  }, [engine, motion, show]);

  useEffect(() => {
    engine.setPaused(!running);
    if (!running) lastTick.current = null;
  }, [engine, running]);

  // New data from the app.
  useEffect(() => {
    engine.setLive(live);
    show(engine.render());
  }, [engine, live, show]);

  // The frame loop: animation frames while something moves, a timer while the screen is still.
  useEffect(() => {
    if (!running) return;
    let raf = 0;
    let timer = 0;
    let due = 0;
    if (lastTick.current === null) lastTick.current = performance.now();

    const compute = () => {
      const t = performance.now();
      engine.advance(Math.min(MAX_DT_MS, t - (lastTick.current ?? t)));
      lastTick.current = t;
      const next = engine.render();
      show(next);
      due = t + next.frame.nextMs;
      if (next.frame.busy) raf = window.requestAnimationFrame(poll);
      else timer = window.setTimeout(compute, next.frame.nextMs);
    };
    const poll = () => {
      if (performance.now() >= due) compute();
      else raf = window.requestAnimationFrame(poll);
    };
    compute();
    return () => {
      window.cancelAnimationFrame(raf);
      window.clearTimeout(timer);
    };
  }, [engine, running, kick, show]);

  // Without motion a preview scene shows one still picture for a moment.
  useEffect(() => {
    if (motion || out.preview === null) return;
    const id = window.setTimeout(() => {
      engine.endPreview();
      show(engine.render());
    }, STATIC_PREVIEW_MS);
    return () => window.clearTimeout(id);
  }, [engine, motion, out.preview, show]);

  const act = (action: () => void, resume = false) => {
    if (resume) setPlaying(true);
    engine.setPaused(resume ? false : !running);
    action();
    show(engine.render());
    setKick((k) => k + 1);
  };

  const chooseBacklight = (next: LcdBacklight) => {
    setBacklight(next);
    saveLcdBacklight(next);
  };

  const pageIndex = PAGES.indexOf(out.page);
  const previewing = out.preview;

  return (
    <section
      aria-labelledby="nova-screen-heading"
      className="liquid-glass animate-card-in flex flex-col gap-3.5 rounded-3xl p-5"
      onPointerEnter={(e) => e.pointerType === 'mouse' && engine.hold(true)}
      onPointerLeave={(e) => e.pointerType === 'mouse' && engine.hold(false)}
      onFocus={(e) => {
        // Mouse clicks also focus a button; only keyboard focus holds the rotation.
        if (e.target.matches(':focus-visible')) engine.hold(true);
      }}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) engine.hold(false);
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 border-b border-slate-200/60 pb-3">
        <div className="min-w-0">
          <h3 id="nova-screen-heading" className="text-base font-semibold tracking-tight text-slate-900">
            Nova Screen
          </h3>
          <p className="mt-0.5 text-xs text-slate-600">Mirror of the 16x2 display, animations included</p>
        </div>

        <div role="group" aria-label="Backlight colour" className="inline-flex items-center gap-1 rounded-xl bg-slate-900/5 p-1">
          {(Object.keys(LCD_BACKLIGHTS) as LcdBacklight[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={backlight === key}
              onClick={() => chooseBacklight(key)}
              className={`min-h-[34px] rounded-lg px-2.5 text-xs font-medium transition-colors ${
                backlight === key ? 'bg-white text-slate-900 shadow-xs' : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {LCD_BACKLIGHTS[key].label}
            </button>
          ))}
        </div>
      </div>

      <div className="rounded-2xl bg-[#1e293b] p-2.5 shadow-inner sm:p-3">
        <LcdDisplay
          top={out.frame.top}
          bottom={out.frame.bottom}
          glyphs={out.frame.glyph}
          backlight={backlight}
          brightnessPct={brightnessPct}
          label={`Nova screen preview: ${out.description}`}
        />
      </div>

      {previewing && (
        <p role="status" className="rounded-xl bg-amber-100/80 px-3 py-2 text-xs font-medium text-amber-950">
          Preview only: {out.label.replace(' (preview)', '')}. The Nova shows this{' '}
          {previewing === 'boot'
            ? 'when it powers on.'
            : previewing === 'alarm'
              ? 'while an alarm rings.'
              : 'when a Pomodoro phase ends.'}
        </p>
      )}

      {!motion && out.fullBottom.length > LCD_WIDTH && (
        <p className="font-mono text-xs text-slate-700">
          <span className="font-sans font-medium text-slate-600">Full text: </span>
          {out.fullBottom}
        </p>
      )}

      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="min-w-0">
          <p className="truncate text-xs font-medium text-slate-800">
            {out.label}
            {!previewing && (
              <span className="font-normal text-slate-600 tabular-nums">
                {' '}
                · {pageIndex + 1} of {PAGES.length}
              </span>
            )}
          </p>
          <div aria-hidden="true" className="mt-1.5 flex items-center gap-1">
            {PAGES.map((page, i) => (
              <span
                key={page}
                className={`h-1.5 rounded-full transition-all duration-300 ${
                  !previewing && i === pageIndex ? 'w-4 bg-blue-700' : 'w-1.5 bg-slate-300'
                }`}
              />
            ))}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          <button type="button" onClick={() => act(() => engine.previousPage())} aria-label="Previous page" className={BUTTON}>
            <ChevronLeft className="h-4 w-4" aria-hidden="true" />
          </button>
          {motion && (
            <button
              type="button"
              onClick={() => setPlaying((p) => !p)}
              aria-pressed={!playing}
              aria-label={playing ? 'Pause the preview' : 'Resume the preview'}
              className={BUTTON}
            >
              {playing ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
            </button>
          )}
          <button type="button" onClick={() => act(() => engine.nextItem())} aria-label="Next item on this page" className={BUTTON}>
            <ArrowDown className="h-4 w-4" aria-hidden="true" />
          </button>
          <button type="button" onClick={() => act(() => engine.nextPage())} aria-label="Next page" className={BUTTON}>
            <ChevronRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div role="group" aria-label="Preview scenes" className="flex flex-wrap gap-2 border-t border-slate-200/60 pt-3">
        <button
          type="button"
          onClick={() => act(() => engine.replayBoot(), true)}
          aria-pressed={previewing === 'boot'}
          className={`${BUTTON} px-3 text-xs font-medium`}
        >
          <Plane className="h-4 w-4 shrink-0" aria-hidden="true" />
          Replay boot animation
        </button>
        <button
          type="button"
          onClick={() => act(() => engine.toggleAlarmPreview(), true)}
          className={`${BUTTON} px-3 text-xs font-medium`}
        >
          <BellRing className="h-4 w-4 shrink-0" aria-hidden="true" />
          {previewing === 'alarm' ? 'Stop alarm preview' : 'Preview alarm ringing'}
        </button>
        <button
          type="button"
          onClick={() => act(() => engine.previewTimerFinished(), true)}
          aria-pressed={previewing === 'timer'}
          className={`${BUTTON} px-3 text-xs font-medium`}
        >
          <Timer className="h-4 w-4 shrink-0" aria-hidden="true" />
          Preview timer finished
        </button>
      </div>
    </section>
  );
}
