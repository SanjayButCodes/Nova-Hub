// Runs the ported firmware Ui and Animator for the Nova screen preview: it keeps the clock of the preview, turns
// the buttons of the preview card into the Nova's button presses and plays the "preview" scenes (boot splash,
// ringing alarm, finished timer). Pure and deterministic: the component only tells it how much time passed.
import { Animator, bootSplashFrame, SPLASH_FLIGHT_MS, SPLASH_MS, type AnimFrame } from './lcdAnim';
import { AUTO_START_MS, NOVA_FIRMWARE_VERSION, Ui, type Page, type UiFrame, type UiMode, type UiView } from './lcdUi';
import { nextAlarmIndex } from './lcdCore';
import { buildLcdSnapshot, buildLcdView, clockOf, type LcdPreviewInput } from './lcdPreview';

export const PAGE_LABELS: Record<Page, string> = {
  home: 'Home',
  schedule: 'Schedule',
  weather: 'Weather',
  tasks: 'Tasks',
  habits: 'Habits',
  timer: 'Timer',
  alarm: 'Alarm',
  brief: 'Briefing',
  status: 'Status',
};

/** The preview scenes the user can start; the Nova only shows them for real at boot, on an alarm or a finished timer. */
export type LcdPreviewKind = 'boot' | 'alarm' | 'timer';

/** How long the alarm preview rings when nobody stops it. */
export const ALARM_PREVIEW_MS = 12000;
/** In the static (reduced motion) mode a preview scene stays this long. */
export const STATIC_PREVIEW_MS = 2500;

// The engine clock starts at a minute boundary, so the once-a-minute plane flight comes 30 s after the start.
const START_MS = 120000;
const MAX_STEP_MS = 2000;

/** What the app tells the engine about the Nova and the world; rebuilt whenever the app data changes. */
export interface LcdLive {
  view: UiView;
  ringing: boolean;
  wall: Date;
  focusSeconds: number;
  breakSeconds: number;
}

export function liveFromInput(input: LcdPreviewInput): LcdLive {
  const view = buildLcdView(input, buildLcdSnapshot(input));
  return {
    view,
    ringing: input.ringingLabel !== null,
    wall: input.now,
    focusSeconds: input.pomodoro.focusMinutes * 60,
    breakSeconds: input.pomodoro.breakMinutes * 60,
  };
}

export interface LcdOutput {
  frame: AnimFrame;
  /** The page the Ui is on (Home during the boot scene). */
  page: Page;
  /** What is shown: a page name or the name of a preview scene. */
  label: string;
  /** Plain text of the whole screen, stable while the screen is the same (for assistive technology). */
  description: string;
  /** The full bottom row before it scrolls. */
  fullBottom: string;
  preview: LcdPreviewKind | null;
}

const PREVIEW_LABELS: Record<LcdPreviewKind, string> = {
  boot: 'Boot animation (preview)',
  alarm: 'Alarm ringing (preview)',
  timer: 'Timer finished (preview)',
};

function describe(top: string, bottom: string): string {
  return `${top.trim()}. ${bottom.trim()}`.trim();
}

export class LcdEngine {
  private ui = new Ui();
  private anim = new Animator();
  private live: LcdLive | null = null;
  private nowMs = START_MS;
  private anchorWallMs = 0;
  private anchorMs = START_MS;
  private animated: boolean;

  private bootStartMs: number | null = null;
  private alarmUntilMs: number | null = null;
  private timerStage: 'start' | 'celebrating' | null = null;
  private held = false;
  private paused = false;

  constructor(animated = true) {
    this.animated = animated;
    this.restart();
  }

  /** With animations off the screen shows still frames: no transitions, no moving icons, no rotation. */
  setAnimated(animated: boolean): void {
    if (animated === this.animated) return;
    this.animated = animated;
    this.endPreview();
    this.anim.reset();
  }

  isAnimated(): boolean {
    return this.animated;
  }

  /** A hand over the preview: the pages stay where they are, like a Nova whose button was just pressed. */
  hold(held: boolean): void {
    this.held = held;
  }

  /** The clock is stopped by the caller; a button press then shows its page at once, without a transition. */
  setPaused(paused: boolean): void {
    this.paused = paused;
  }

  setLive(live: LcdLive): void {
    this.live = live;
    this.anchorWallMs = live.wall.getTime();
    this.anchorMs = this.nowMs;
  }

  /** Moves the preview clock on; call it with the real time that passed (not while paused). */
  advance(ms: number): void {
    this.nowMs += Math.max(0, Math.min(MAX_STEP_MS, Math.round(ms)));
  }

  // ---- The Nova's buttons -----------------------------------------------------------

  nextPage(): void {
    this.press(() => this.ui.nextPage(this.nowMs));
  }

  previousPage(): void {
    this.press(() => this.ui.previousPage(this.nowMs));
  }

  /** Button B on pages with several items or parts. */
  nextItem(): void {
    this.press(() => this.ui.nextItem(this.nowMs));
  }

  private press(action: () => void): void {
    this.endPreview();
    action();
    if (!this.animated || this.paused) this.anim.reset();
  }

  // ---- Preview scenes ------------------------------------------------------------------

  preview(): LcdPreviewKind | null {
    if (this.bootStartMs !== null) return 'boot';
    if (this.alarmUntilMs !== null) return 'alarm';
    if (this.timerStage !== null) return 'timer';
    return null;
  }

  /** Plays the start-up animation again, then the Nova starts over on its Home page. */
  replayBoot(): void {
    this.endPreview();
    this.bootStartMs = this.nowMs;
  }

  /** Starts the ringing screen, or stops it when it is already showing. */
  toggleAlarmPreview(): void {
    if (this.alarmUntilMs !== null) {
      this.endPreview();
      return;
    }
    this.endPreview();
    this.alarmUntilMs = this.nowMs + ALARM_PREVIEW_MS;
    if (!this.animated) this.anim.reset();
  }

  /** The celebration of a finished Pomodoro phase (the phase the timer shows now ends). */
  previewTimerFinished(): void {
    this.endPreview();
    this.timerStage = 'start';
  }

  endPreview(): void {
    const kind = this.preview();
    this.bootStartMs = null;
    this.alarmUntilMs = null;
    this.timerStage = null;
    if (kind === 'boot') this.restart();
    if (kind) this.anim.reset();
  }

  private restart(): void {
    this.ui.reset(this.nowMs);
    // A Nova that nobody touched for a while rotates its pages by itself right away.
    this.ui.touch(this.nowMs - AUTO_START_MS);
    this.anim.reset();
  }

  // ---- Frames -------------------------------------------------------------------------------

  private clock() {
    const wall = new Date(this.anchorWallMs + (this.nowMs - this.anchorMs));
    const clock = clockOf(this.animated ? wall : (this.live?.wall ?? wall));
    if (!this.animated) clock.second = 0;
    return clock;
  }

  private viewFor(mode: UiMode): UiView {
    const live = this.live;
    if (!live) throw new Error('setLive() first');
    const view: UiView = { ...live.view, now: this.clock(), mode };
    if (mode === 'ringing' && !live.ringing) {
      const snap = view.snapshot;
      const next = snap ? nextAlarmIndex(snap.alarms, view.now.hour * 60 + view.now.minute) : -1;
      view.ringLabel = snap && next >= 0 ? snap.alarms[next].label : 'Wake up';
    }
    return view;
  }

  private timerViews(live: LcdLive): { lead: UiView; done: UiView } {
    const focusDone = live.view.pomodoroPhase === 'focus';
    const fromTotal = focusDone ? live.focusSeconds : live.breakSeconds;
    const toTotal = focusDone ? live.breakSeconds : live.focusSeconds;
    const base = this.viewFor('normal');
    return {
      lead: {
        ...base,
        pomodoroPhase: focusDone ? 'focus' : 'break',
        pomodoroRunning: true,
        pomodoroInProgress: true,
        pomodoroRemaining: 2,
        pomodoroTotal: fromTotal,
      },
      done: {
        ...base,
        pomodoroPhase: focusDone ? 'break' : 'focus',
        pomodoroRunning: false,
        pomodoroInProgress: false,
        pomodoroRemaining: toTotal,
        pomodoroTotal: toTotal,
      },
    };
  }

  /** The frame to draw now. */
  render(): LcdOutput {
    const live = this.live;
    if (!live) throw new Error('setLive() first');

    if (this.bootStartMs !== null) {
      const elapsed = this.animated ? this.nowMs - this.bootStartMs : SPLASH_FLIGHT_MS;
      if (!this.animated || elapsed < SPLASH_MS) {
        const frame = bootSplashFrame(this.anim, elapsed, NOVA_FIRMWARE_VERSION);
        return {
          frame,
          page: 'home',
          label: PREVIEW_LABELS.boot,
          description: `Nova Hub starting, version ${NOVA_FIRMWARE_VERSION}`,
          fullBottom: '',
          preview: 'boot',
        };
      }
      this.endPreview();
    }

    if (this.alarmUntilMs !== null && this.animated && this.nowMs >= this.alarmUntilMs) this.endPreview();

    if (!this.animated || this.held || this.paused) this.ui.touch(this.nowMs);

    const ringingPreview = this.alarmUntilMs !== null;
    const mode: UiMode = live.ringing || ringingPreview ? 'ringing' : 'normal';

    if (this.timerStage === 'start' && mode === 'normal') {
      const { lead, done } = this.timerViews(live);
      this.anim.compose(this.ui.render(lead, this.nowMs), lead, this.nowMs);
      this.timerStage = 'celebrating';
      const first = this.finish(done, 'timer');
      if (this.animated) return first;
      this.nowMs += 500; // the words have opened by the time the still frame shows
      return this.finish(done, 'timer');
    }
    if (this.timerStage === 'celebrating') {
      const { done } = this.timerViews(live);
      const out = this.finish(done, 'timer');
      if (this.animated && !this.anim.celebrating()) this.timerStage = null;
      return out;
    }
    if (this.timerStage !== null) this.timerStage = null; // an alarm is ringing: the timer has nothing to celebrate

    return this.finish(this.viewFor(mode), ringingPreview ? 'alarm' : null);
  }

  private finish(view: UiView, preview: LcdPreviewKind | null): LcdOutput {
    const uiFrame: UiFrame = this.ui.render(view, this.nowMs);
    if (!this.animated && preview !== 'timer') this.anim.reset();
    const frame = this.anim.compose(uiFrame, view, this.nowMs);
    const page = uiFrame.page;
    return {
      frame,
      page,
      label: preview ? PREVIEW_LABELS[preview] : view.mode === 'ringing' ? 'Alarm ringing' : PAGE_LABELS[page],
      description: describe(uiFrame.top, uiFrame.fullBottom),
      fullBottom: uiFrame.fullBottom,
      preview,
    };
  }
}
