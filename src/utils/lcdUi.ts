// TypeScript port of firmware/nova/nova_ui.cpp: which page the Nova's display shows, how the pages rotate,
// how long text scrolls and what the Status, Ringing, Hotspot, Bluetooth and notice screens say.
// Times are milliseconds on any clock that starts anywhere; like the firmware they survive a wrap at 2^32.
import {
  alarmScreen,
  briefingPages,
  cleanText,
  fit16,
  habitsScreen,
  homeScreen,
  LCD_WIDTH,
  marquee,
  padRight,
  scheduleScreen,
  tasksScreen,
  timerScreen,
  weatherScreen,
  type LcdClock,
  type LcdLines,
  type LcdScreenContext,
  type LcdSnapshot,
  type PomodoroPhase,
} from './lcdCore';

export const NOVA_FIRMWARE_VERSION = '1.0';
/** Seconds without a button press before the pages rotate by themselves (NOVA_AUTO_START_MS). */
export const AUTO_START_MS = 20000;
/** How long each page shows while rotating (NOVA_PAGE_AUTO_MS). */
export const AUTO_PAGE_MS = 7000;

const BRIEF_PAGE_MS = 3200;
const MARQUEE_WAIT_MS = 1200;
const MARQUEE_STEP_MS = 350;
const RING_SWITCH_MS = 2000;
const SCREEN_SWITCH_MS = 3000;
const FUTURE_SLACK_MS = 1000;
const WEATHER_PARTS = 2;
const STATUS_PARTS = 3;

export type Page = 'home' | 'schedule' | 'weather' | 'tasks' | 'habits' | 'timer' | 'alarm' | 'brief' | 'status';
/** The order the buttons step through (the firmware's Page enum). */
export const PAGES: readonly Page[] = ['home', 'schedule', 'weather', 'tasks', 'habits', 'timer', 'alarm', 'brief', 'status'];

export type UiMode = 'normal' | 'ringing' | 'hotspot' | 'bluetooth' | 'notice';
export const UI_MODES: readonly UiMode[] = ['normal', 'ringing', 'hotspot', 'bluetooth', 'notice'];

export interface UiView {
  mode: UiMode;
  snapshot: LcdSnapshot | null;
  now: LcdClock;
  clockValid: boolean;
  online: boolean;

  wifiConnected: boolean;
  ssid: string;
  ip: string;
  rssi: number;
  secondsSinceSync: number;
  authFailed: boolean;
  lastError: string;

  pomodoroPhase: PomodoroPhase;
  pomodoroRunning: boolean;
  pomodoroInProgress: boolean;
  pomodoroRemaining: number;
  pomodoroTotal: number;

  ringLabel: string;
  hotspotSsid: string;
  hotspotPassword: string;

  btAvailable: boolean;
  btConnected: boolean;
  btName: string;

  noticeTop: string;
  noticeBottom: string;

  /** Web preview only: a Nova the server has never heard from shows no "!" (the firmware has no such flag). */
  hideOfflineMarker?: boolean;
}

export interface UiFrame {
  top: string;
  bottom: string;
  mode: UiMode;
  page: Page;
  part: number;
  screen: number;
  direction: number;
  /** Web preview only: the whole bottom text before it scrolls. */
  fullBottom: string;
}

export function defaultClock(): LcdClock {
  return { year: 1970, month: 1, day: 1, hour: 0, minute: 0, second: 0 };
}

export function defaultView(): UiView {
  return {
    mode: 'normal',
    snapshot: null,
    now: defaultClock(),
    clockValid: false,
    online: false,
    wifiConnected: false,
    ssid: '',
    ip: '',
    rssi: 0,
    secondsSinceSync: -1,
    authFailed: false,
    lastError: '',
    pomodoroPhase: 'focus',
    pomodoroRunning: false,
    pomodoroInProgress: false,
    pomodoroRemaining: 0,
    pomodoroTotal: 0,
    ringLabel: '',
    hotspotSsid: '',
    hotspotPassword: '',
    btAvailable: true,
    btConnected: false,
    btName: '',
    noticeTop: '',
    noticeBottom: '',
  };
}

/** Milliseconds since `thenMs`; a time slightly ahead of `nowMs` counts as 0, not as 49 days. */
function since(nowMs: number, thenMs: number): number {
  const elapsed = (nowMs - thenMs) >>> 0;
  return elapsed > 0x100000000 - FUTURE_SLACK_MS ? 0 : elapsed;
}

function makeContext(view: UiView): LcdScreenContext {
  return {
    snap: view.snapshot,
    now: view.now,
    clockValid: view.clockValid,
    online: view.online,
    pomodoroRemaining: view.pomodoroRemaining,
    pomodoroInProgress: view.pomodoroInProgress,
    pomodoroRunning: view.pomodoroRunning,
    pomodoroPhase: view.pomodoroPhase,
  };
}

/** Cuts to one row and keeps the spaces, so right-aligned text stays aligned. */
function topRow(text: string): string {
  const row = text.slice(0, LCD_WIDTH);
  let out = '';
  for (let i = 0; i < row.length; i += 1) {
    const c = row.charCodeAt(i);
    out += c < 0x20 || c > 0x7e ? ' ' : row[i];
  }
  return out;
}

// ---- Status page ----------------------------------------------------------------

function wifiPart(view: UiView): LcdLines {
  if (!view.wifiConnected) return { top: 'WIFI OFFLINE', bottom: 'NOT CONNECTED' };
  return { top: fit16(`WIFI ${view.ssid}`), bottom: view.ip === '' ? 'NOT CONNECTED' : view.ip };
}

function syncAgeText(seconds: number): string {
  if (seconds < 0) return 'NEVER SYNCED';
  if (seconds < 60) return `SYNC ${seconds}S AGO`;
  if (seconds < 3600) return `SYNC ${Math.floor(seconds / 60)}M AGO`;
  if (seconds < 86400) return `SYNC ${Math.floor(seconds / 3600)}H AGO`;
  return `SYNC ${Math.floor(seconds / 86400)}D AGO`;
}

function serverPart(view: UiView): LcdLines {
  let top = 'NO SERVER';
  const error = fit16(view.lastError);
  if (view.online) top = 'SERVER OK';
  else if (view.authFailed) top = 'BAD TOKEN';
  else if (error !== '') top = error;
  return { top, bottom: syncAgeText(view.secondsSinceSync) };
}

function versionPart(view: UiView): LcdLines {
  const signal = view.wifiConnected ? `WIFI ${Math.trunc(view.rssi)} DBM` : 'NO WIFI';
  return { top: `NOVA HUB V${NOVA_FIRMWARE_VERSION}`, bottom: signal };
}

function statusLines(view: UiView, part: number): LcdLines {
  if (part === 1) return serverPart(view);
  if (part === 2) return versionPart(view);
  return wifiPart(view);
}

// ---- Ringing, Hotspot and Bluetooth -----------------------------------------------

function slideTimeMs(bottom: string): number {
  const length = cleanText(bottom).length;
  return length <= LCD_WIDTH ? 0 : MARQUEE_WAIT_MS + length * MARQUEE_STEP_MS;
}

/** Screens take turns for turnMs each, but one with sliding text stays until the text has gone past once. */
function currentScreen(screens: readonly LcdLines[], turnMs: number, sinceModeMs: number): number {
  const stay = screens.map((s) => Math.max(turnMs, slideTimeMs(s.bottom)));
  const cycleMs = stay.reduce((a, b) => a + b, 0);
  let leftMs = sinceModeMs % cycleMs;
  for (let i = 0; i < screens.length; i += 1) {
    if (leftMs < stay[i]) return i;
    leftMs -= stay[i];
  }
  return 0;
}

function ringingLines(view: UiView, sinceModeMs: number): LcdLines {
  const label = cleanText(view.ringLabel) === '' ? 'ALARM' : view.ringLabel;
  const screens: LcdLines[] = [
    { top: '*** WAKE UP! ***', bottom: label },
    { top: '*** WAKE UP! ***', bottom: 'A:BRIEF B:SNOOZE' },
  ];
  return screens[currentScreen(screens, RING_SWITCH_MS, sinceModeMs)];
}

function hotspotLines(view: UiView, sinceModeMs: number): LcdLines {
  const password = view.hotspotPassword === '' ? 'NONE (OPEN)' : view.hotspotPassword;
  const screens: LcdLines[] = [
    { top: 'JOIN THIS WIFI:', bottom: view.hotspotSsid },
    { top: 'PASSWORD:', bottom: password },
    { top: 'OPEN IN BROWSER:', bottom: '192.168.4.1' },
    { top: 'PRESS C TO EXIT', bottom: 'SETUP HOTSPOT' },
  ];
  return screens[currentScreen(screens, SCREEN_SWITCH_MS, sinceModeMs)];
}

function bluetoothLines(view: UiView, sinceModeMs: number): LcdLines {
  if (!view.btAvailable) return { top: 'BLUETOOTH MODE', bottom: 'NOT BUILT IN' };
  const pairing = view.btConnected ? 'CONNECTED' : `PAIR: ${view.btName}`;
  const screens: LcdLines[] = [
    { top: 'BT SPEAKER', bottom: pairing },
    { top: 'BT SPEAKER', bottom: 'C: EXIT MODE' },
  ];
  return screens[currentScreen(screens, SCREEN_SWITCH_MS, sinceModeMs)];
}

function nextRotationPage(current: Page, timerInProgress: boolean): Page {
  const list: Page[] = ['home'];
  if (timerInProgress) list.push('timer');
  list.push('schedule', 'weather', 'tasks', 'habits');
  const i = list.indexOf(current);
  return i < 0 ? 'home' : list[(i + 1) % list.length];
}

// ---- The Ui ----------------------------------------------------------------------------

export class Ui {
  private page_: Page = 'home';
  private briefingActive_ = false;
  private item_ = 0;
  private part_ = 0;
  private direction_ = 1;
  private briefIndex_ = 0;
  private lastTouchMs_ = 0;
  private pageSinceMs_ = 0;
  private briefingStartMs_ = 0;
  private shownMode_: UiMode = 'normal';
  private modeSinceMs_ = 0;
  private marqueeText_ = '';
  private marqueeSinceMs_ = 0;

  reset(nowMs: number): void {
    this.page_ = 'home';
    this.briefingActive_ = false;
    this.item_ = 0;
    this.part_ = 0;
    this.direction_ = 1;
    this.briefIndex_ = 0;
    this.shownMode_ = 'normal';
    this.marqueeText_ = '';
    this.lastTouchMs_ = nowMs;
    this.pageSinceMs_ = nowMs;
    this.briefingStartMs_ = nowMs;
    this.modeSinceMs_ = nowMs;
    this.marqueeSinceMs_ = nowMs;
  }

  /** The user pressed something: the pages stop rotating by themselves for a while. */
  touch(nowMs: number): void {
    this.lastTouchMs_ = nowMs;
  }

  page(): Page {
    return this.page_;
  }

  briefingActive(): boolean {
    return this.briefingActive_;
  }

  private showPage(page: Page, nowMs: number): void {
    this.page_ = page;
    this.item_ = 0;
    this.part_ = 0;
    this.direction_ = 1;
    this.briefingActive_ = false;
    this.briefingStartMs_ = nowMs;
    this.pageSinceMs_ = nowMs;
    this.marqueeText_ = '';
  }

  nextPage(nowMs: number): void {
    this.touch(nowMs);
    this.showPage(PAGES[(PAGES.indexOf(this.page_) + 1) % PAGES.length], nowMs);
  }

  previousPage(nowMs: number): void {
    this.touch(nowMs);
    this.showPage(PAGES[(PAGES.indexOf(this.page_) + PAGES.length - 1) % PAGES.length], nowMs);
    this.direction_ = -1;
  }

  /** Next item on Schedule, Tasks and Habits; the other part of the Weather and Status pages. */
  nextItem(nowMs: number): void {
    this.touch(nowMs);
    if (this.page_ === 'schedule' || this.page_ === 'tasks' || this.page_ === 'habits') this.item_ += 1;
    else if (this.page_ === 'weather') this.part_ = (this.part_ + 1) % WEATHER_PARTS;
    else if (this.page_ === 'status') this.part_ = (this.part_ + 1) % STATUS_PARTS;
    else return;
    this.marqueeText_ = '';
  }

  gotoPage(page: Page, nowMs: number): void {
    this.showPage(page, nowMs);
  }

  /** Shows the briefing from the start, two lines at a time, then returns to Home. */
  startBriefing(nowMs: number): void {
    this.showPage('brief', nowMs);
    this.briefingActive_ = true;
  }

  private followMode(mode: UiMode, nowMs: number): void {
    if (mode === this.shownMode_) return;
    this.shownMode_ = mode;
    this.modeSinceMs_ = nowMs;
    this.pageSinceMs_ = nowMs;
    this.marqueeText_ = '';
  }

  private pageTimeMs(view: UiView): number {
    if (this.page_ !== 'brief') return AUTO_PAGE_MS;
    return Math.max(AUTO_PAGE_MS, briefingPages(makeContext(view)).length * BRIEF_PAGE_MS);
  }

  private rotateByItself(view: UiView, nowMs: number): void {
    if (!view.snapshot || this.briefingActive_) return;
    if (since(nowMs, this.lastTouchMs_) < AUTO_START_MS) return;
    if (since(nowMs, this.pageSinceMs_) < this.pageTimeMs(view)) return;
    this.showPage(nextRotationPage(this.page_, view.pomodoroInProgress), nowMs);
  }

  private briefingLines(ctx: LcdScreenContext, nowMs: number): LcdLines {
    const pages = briefingPages(ctx);
    const index = Math.floor(since(nowMs, this.briefingStartMs_) / BRIEF_PAGE_MS);
    if (pages.length === 0 || (this.briefingActive_ && index >= pages.length)) {
      this.showPage('home', nowMs);
      return homeScreen(ctx);
    }
    this.briefIndex_ = index % pages.length;
    return pages[this.briefIndex_];
  }

  private pageLines(view: UiView, ctx: LcdScreenContext, nowMs: number): LcdLines {
    switch (this.page_) {
      case 'home':
        return homeScreen(ctx);
      case 'schedule':
        return scheduleScreen(ctx, this.item_);
      case 'weather':
        return weatherScreen(ctx, this.part_);
      case 'tasks':
        return tasksScreen(ctx, this.item_);
      case 'habits':
        return habitsScreen(ctx, this.item_);
      case 'timer':
        return timerScreen(ctx);
      case 'alarm':
        return alarmScreen(ctx);
      case 'brief':
        return this.briefingLines(ctx, nowMs);
      case 'status':
        return statusLines(view, this.part_);
    }
  }

  private normalLines(view: UiView, nowMs: number): LcdLines {
    this.rotateByItself(view, nowMs);
    const lines = this.pageLines(view, makeContext(view), nowMs);
    // A full row has no free column for the marker and stays as it is.
    const marker = view.snapshot !== null && !view.online && !view.hideOfflineMarker;
    if (marker && lines.top.length < LCD_WIDTH) lines.top = `${padRight(lines.top, LCD_WIDTH - 1)}!`;
    return lines;
  }

  private scrollBottom(text: string, nowMs: number): string {
    if (text !== this.marqueeText_) {
      this.marqueeText_ = text;
      this.marqueeSinceMs_ = nowMs;
    }
    if (text.length <= LCD_WIDTH) return text;
    const age = since(nowMs, this.marqueeSinceMs_);
    const step = age < MARQUEE_WAIT_MS ? 0 : 1 + Math.floor((age - MARQUEE_WAIT_MS) / MARQUEE_STEP_MS);
    return marquee(text, LCD_WIDTH, step);
  }

  render(view: UiView, nowMs: number): UiFrame {
    this.followMode(view.mode, nowMs);
    const sinceMode = since(nowMs, this.modeSinceMs_);

    let lines: LcdLines;
    switch (view.mode) {
      case 'normal':
        lines = this.normalLines(view, nowMs);
        break;
      case 'ringing':
        lines = ringingLines(view, sinceMode);
        break;
      case 'hotspot':
        lines = hotspotLines(view, sinceMode);
        break;
      case 'bluetooth':
        lines = bluetoothLines(view, sinceMode);
        break;
      case 'notice':
        lines = { top: fit16(view.noticeTop), bottom: view.noticeBottom };
        break;
    }

    const frame: UiFrame = {
      top: topRow(lines.top),
      bottom: this.scrollBottom(cleanText(lines.bottom), nowMs),
      fullBottom: cleanText(lines.bottom),
      mode: view.mode,
      page: this.page_,
      part: this.page_ === 'weather' || this.page_ === 'status' ? this.part_ : 0,
      direction: this.direction_,
      screen: 0,
    };
    if (view.mode === 'normal') {
      const pageIndex = PAGES.indexOf(this.page_);
      frame.screen =
        (Math.imul(pageIndex * 31 + this.part_, 1000003) +
          Math.imul(this.item_, 131) +
          (this.page_ === 'brief' ? this.briefIndex_ + 1 : 0)) >>>
        0;
    } else {
      // These screens are made of fixed texts, so a new text is a new screen.
      let hash = (2166136261 ^ UI_MODES.indexOf(view.mode)) >>> 0;
      for (const c of `${lines.top}\n${lines.bottom}`) hash = Math.imul(hash ^ (c.charCodeAt(0) & 0xff), 16777619) >>> 0;
      frame.screen = hash;
    }
    return frame;
  }
}
