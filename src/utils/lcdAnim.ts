// TypeScript port of firmware/nova/nova_anim.cpp: the transitions, the little pictures in free cells and the
// start-up animation of the Nova's 16x2 display. Everything is a function of the arguments and the Animator's
// own state, so the same calls give the same frames as the firmware (src/utils/lcdAnim.test.ts checks this
// against frames recorded from the real C++ code).
import { shortCondition, LCD_WIDTH } from './lcdCore';
import type { Page, UiFrame, UiMode, UiView } from './lcdUi';

const W = LCD_WIDTH;
const SLIDE_MS = 320;
const WIPE_MS = 220;
const IRIS_MS = 260;
const BLINK_MS = 600;
const BLINK_STEP_MS = 150;
const CELEBRATE_MS = 2600;
const DONE_WINDOW_SECONDS = 5;
const FLIGHT_PERIOD_MS = 60000;
const FLIGHT_START_MS = 30000;
const FLIGHT_STEP_MS = 70;
const FLIGHT_STEPS = 86;
const FAST_MS = 60;
const FUTURE_SLACK_MS = 1000;

export const GLYPH_SLOTS = 8;

/** 5 pixels per row, the leftmost pixel is bit 4. */
export interface Glyph {
  rows: number[];
}

export interface AnimFrame {
  /** 16 characters each; the codes 1-7 are custom characters. */
  top: string;
  bottom: string;
  glyph: Glyph[];
  /** Bit n: glyph[n] is drawn by this frame. */
  used: number;
  busy: boolean;
  nextMs: number;
}

function since(nowMs: number, thenMs: number): number {
  const elapsed = (nowMs - thenMs) >>> 0;
  return elapsed > 0x100000000 - FUTURE_SLACK_MS ? 0 : elapsed;
}

/** Which of `count` animation frames shows, each lasting `periodMs`. */
function step(nowMs: number, periodMs: number, count: number): number {
  return Math.floor(nowMs / periodMs) % count;
}

/** Exactly 16 characters; anything the display cannot show as text (also the codes 1-7) becomes a space. */
function fitRow(text: string): string {
  let row = '';
  for (const ch of text.slice(0, W)) {
    const u = ch.charCodeAt(0);
    row += u < 0x20 || u > 0x7e ? ' ' : ch;
  }
  return row.padEnd(W, ' ');
}

function trimmed(row: string): string {
  return row.trimEnd();
}

/** The text of a row with the custom characters turned into blanks. */
function plain(row: string): string {
  let out = '';
  for (const ch of row) out += ch.charCodeAt(0) < 0x20 ? ' ' : ch;
  return out;
}

// ---- Pictures ---------------------------------------------------------------------

const enum Pic {
  Nothing,
  Plane,
  Bell,
  RadarDot,
  RadarSmall,
  RadarLarge,
  CheckStart,
  CheckFull,
  Flame0,
  Flame1,
  Flame2,
  Calendar,
  HeartSmall,
  HeartBig,
  Cross,
  Bluetooth,
  SparkDot,
  SparkPlus,
  SparkStar,
  Sun0,
  Sun1,
  Moon0,
  Moon1,
  Cloud,
  CloudTop,
  Snow0,
  Snow1,
  Fog0,
  Fog1,
  Bolt,
}

/** The bitmaps of the firmware (kPictures in nova_anim.cpp), in the order of Pic. */
const PICTURES: readonly (readonly number[])[] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0x00, 0x04, 0x06, 0x1f, 0x1f, 0x06, 0x04, 0x00],
  [0x04, 0x0e, 0x0e, 0x0e, 0x1f, 0x00, 0x04, 0x00],
  [0x00, 0x00, 0x00, 0x04, 0x04, 0x00, 0x00, 0x00],
  [0x00, 0x00, 0x0e, 0x0e, 0x0e, 0x0e, 0x00, 0x00],
  [0x00, 0x0e, 0x11, 0x15, 0x15, 0x11, 0x0e, 0x00],
  [0x00, 0x00, 0x00, 0x00, 0x14, 0x08, 0x00, 0x00],
  [0x00, 0x00, 0x01, 0x02, 0x14, 0x08, 0x00, 0x00],
  [0x04, 0x04, 0x0e, 0x0e, 0x1f, 0x1f, 0x0e, 0x00],
  [0x08, 0x04, 0x0e, 0x1f, 0x1f, 0x1f, 0x0e, 0x00],
  [0x04, 0x0c, 0x0e, 0x0e, 0x1f, 0x1b, 0x0e, 0x00],
  [0x0a, 0x1f, 0x11, 0x15, 0x11, 0x15, 0x1f, 0x00],
  [0x00, 0x0a, 0x1f, 0x1f, 0x0e, 0x04, 0x00, 0x00],
  [0x1b, 0x1f, 0x1f, 0x1f, 0x0e, 0x04, 0x00, 0x00],
  [0x00, 0x11, 0x0a, 0x04, 0x0a, 0x11, 0x00, 0x00],
  [0x04, 0x06, 0x15, 0x0e, 0x0e, 0x15, 0x06, 0x04],
  [0x00, 0x00, 0x00, 0x04, 0x00, 0x00, 0x00, 0x00],
  [0x00, 0x04, 0x04, 0x1f, 0x04, 0x04, 0x00, 0x00],
  [0x00, 0x15, 0x0e, 0x1f, 0x0e, 0x15, 0x00, 0x00],
  [0x04, 0x00, 0x0e, 0x1f, 0x0e, 0x00, 0x04, 0x00],
  [0x11, 0x0a, 0x0e, 0x0e, 0x0e, 0x0a, 0x11, 0x00],
  [0x06, 0x0c, 0x18, 0x18, 0x18, 0x0c, 0x06, 0x00],
  [0x06, 0x0d, 0x18, 0x18, 0x18, 0x0e, 0x06, 0x00],
  [0x00, 0x06, 0x0f, 0x1f, 0x1f, 0x0e, 0x00, 0x00],
  [0x06, 0x0f, 0x1f, 0x1f, 0x0e, 0x00, 0x00, 0x00],
  [0x06, 0x0f, 0x1f, 0x1f, 0x0e, 0x0a, 0x00, 0x05],
  [0x06, 0x0f, 0x1f, 0x1f, 0x0e, 0x05, 0x0a, 0x00],
  [0x00, 0x1e, 0x00, 0x0f, 0x00, 0x1e, 0x00, 0x00],
  [0x00, 0x0f, 0x00, 0x1e, 0x00, 0x0f, 0x00, 0x00],
  [0x06, 0x0f, 0x1f, 0x1f, 0x0e, 0x06, 0x0c, 0x04],
];

const blankGlyph = (): Glyph => ({ rows: [0, 0, 0, 0, 0, 0, 0, 0] });
const picture = (p: Pic): Glyph => ({ rows: [...PICTURES[p]] });
const same = (a: Glyph, b: Glyph): boolean => a.rows.every((r, i) => r === b.rows[i]);
const isBlank = (g: Glyph): boolean => g.rows.every((r) => r === 0);

/** Moves a picture dx pixels to the right (dx > 0) or to the left (dx < 0), at most 5. */
function shifted(g: Glyph, dx: number): Glyph {
  return { rows: g.rows.map((r) => (dx < 0 ? (r << -dx) & 0x1f : r >> dx)) };
}

const planeGlyph = (): Glyph => picture(Pic.Plane);
/** pose: 0 upright, -1 swung to the left, 1 swung to the right */
const bellGlyph = (pose: number): Glyph => shifted(picture(Pic.Bell), pose);

/** level 0-4: how many of the four stair steps are lit; the unlit ones keep only their foot. */
function wifiGlyph(level: number): Glyph {
  const g = blankGlyph();
  for (let bar = 0; bar < 4; bar += 1) {
    const column = 0x10 >> bar;
    const height = 2 * (bar + 1);
    const lit = bar < level ? height : 1;
    for (let row = 0; row < lit; row += 1) g.rows[7 - row] |= column;
  }
  return g;
}

/** 0 dot, 1 small ring, 2 large ring, 3 small ring */
const radarGlyph = (phase: number): Glyph =>
  picture(phase === 0 ? Pic.RadarDot : phase === 2 ? Pic.RadarLarge : Pic.RadarSmall);

/** 0 nothing, 1 the short stroke, 2 the whole check */
const checkGlyph = (stage: number): Glyph =>
  picture(stage <= 0 ? Pic.Nothing : stage === 1 ? Pic.CheckStart : Pic.CheckFull);

const flameGlyph = (frame: number): Glyph => picture(Pic.Flame0 + frame);
const calendarGlyph = (): Glyph => picture(Pic.Calendar);
const heartGlyph = (big: boolean): Glyph => picture(big ? Pic.HeartBig : Pic.HeartSmall);
const crossGlyph = (): Glyph => picture(Pic.Cross);
const bluetoothGlyph = (): Glyph => picture(Pic.Bluetooth);
/** 0 dot, 1 plus, 2 star, 3 plus */
const sparkGlyph = (frame: number): Glyph =>
  picture(frame === 0 ? Pic.SparkDot : frame === 2 ? Pic.SparkStar : Pic.SparkPlus);

/** One cell of a progress bar: 0 = an empty track, 5 = full, 1-4 = that many pixel columns filled. */
function barGlyph(filled: number): Glyph {
  const g = blankGlyph();
  const middle = filled <= 0 ? 0x00 : (0x1f << (5 - Math.min(filled, 5))) & 0x1f;
  g.rows[2] = 0x1f;
  g.rows[3] = middle;
  g.rows[4] = middle;
  g.rows[5] = 0x1f;
  return g;
}

type Sky = 'none' | 'clear' | 'partlyCloudy' | 'cloud' | 'rain' | 'snow' | 'fog' | 'storm';

function skyOf(condition: string): Sky {
  switch (shortCondition(condition)) {
    case 'STORM':
      return 'storm';
    case 'SNOW':
      return 'snow';
    case 'RAIN':
      return 'rain';
    case 'FOG':
      return 'fog';
    case 'PCLDY':
      return 'partlyCloudy';
    case 'CLOUD':
      return 'cloud';
    case 'CLEAR':
      return 'clear';
  }
  return 'none';
}

const sunGlyph = (frame: number): Glyph => picture(frame === 0 ? Pic.Sun0 : Pic.Sun1);
const moonGlyph = (frame: number): Glyph => picture(frame === 0 ? Pic.Moon0 : Pic.Moon1);
const cloudGlyph = (drift: number): Glyph => (drift === 0 ? picture(Pic.Cloud) : shifted(picture(Pic.Cloud), 1));

function rainGlyph(phase: number): Glyph {
  const g = picture(Pic.CloudTop);
  g.rows[5 + (phase % 3)] |= 0x0a;
  g.rows[5 + ((phase + 1) % 3)] |= 0x05;
  return g;
}

const snowGlyph = (phase: number): Glyph => picture(phase === 0 ? Pic.Snow0 : Pic.Snow1);
const fogGlyph = (phase: number): Glyph => picture(phase === 0 ? Pic.Fog0 : Pic.Fog1);
const stormGlyph = (bolt: boolean): Glyph => picture(bolt ? Pic.Bolt : Pic.CloudTop);

function skyGlyph(sky: Sky, night: boolean, nowMs: number): Glyph {
  switch (sky) {
    case 'clear':
      return night ? moonGlyph(step(nowMs, 700, 2)) : sunGlyph(step(nowMs, 600, 2));
    case 'partlyCloudy':
      if (step(nowMs, 1200, 2) === 0) return night ? moonGlyph(0) : sunGlyph(0);
      return cloudGlyph(0);
    case 'cloud':
      return cloudGlyph(step(nowMs, 700, 2));
    case 'rain':
      return rainGlyph(step(nowMs, 200, 3));
    case 'snow':
      return snowGlyph(step(nowMs, 400, 2));
    case 'fog':
      return fogGlyph(step(nowMs, 600, 2));
    case 'storm':
      return stormGlyph(step(nowMs, 350, 2) === 0);
    case 'none':
      break;
  }
  return blankGlyph();
}

// ---- A frame being put together --------------------------------------------------------

class Builder {
  private rows: string[];
  private original: string[];
  private slots: Glyph[] = Array.from({ length: GLYPH_SLOTS }, blankGlyph);
  private used = 0;
  private busy_ = false;
  private nextMs = 1000;

  constructor(top: string, bottom: string) {
    this.original = [fitRow(top), fitRow(bottom)];
    this.rows = [...this.original];
  }

  top(): string {
    return this.rows[0];
  }
  topText(): string {
    return trimmed(this.rows[0]);
  }
  bottomText(): string {
    return trimmed(this.rows[1]);
  }

  /** Free: blank now and blank in the text the Ui gave (a blinking colon leaves a blank that is not free). */
  isFree(row: number, col: number): boolean {
    return col >= 0 && col < W && this.rows[row][col] === ' ' && this.original[row][col] === ' ';
  }

  blanks(row: number): number {
    let n = 0;
    for (let col = 0; col < W; col += 1) n += this.isFree(row, col) ? 1 : 0;
    return n;
  }

  /** Something short-lived is animated, and the next frame is wanted within ms. */
  busy(ms = FAST_MS): void {
    this.busy_ = true;
    this.refresh(ms);
  }

  refresh(ms: number): void {
    this.nextMs = Math.min(this.nextMs, ms);
  }

  /** The character that draws `g`. The same picture shares a slot; a plain space when all seven are taken. */
  glyph(g: Glyph): string {
    for (let i = 1; i < GLYPH_SLOTS; i += 1) {
      if ((this.used >> i) & 1 && same(this.slots[i], g)) return String.fromCharCode(i);
    }
    for (let i = 1; i < GLYPH_SLOTS; i += 1) {
      if (!((this.used >> i) & 1)) {
        this.slots[i] = g;
        this.used |= 1 << i;
        return String.fromCharCode(i);
      }
    }
    return ' ';
  }

  topRoom(col: number): boolean {
    return blankFrom(this.rows[0], col);
  }
  bottomRoom(col: number): boolean {
    return blankFrom(this.rows[1], col);
  }

  put(row: number, col: number, c: string): void {
    if (col >= 0 && col < W) this.rows[row] = this.rows[row].slice(0, col) + c + this.rows[row].slice(col + 1);
  }
  putTop(col: number, c: string): void {
    this.put(0, col, c);
  }
  putBottom(col: number, c: string): void {
    this.put(1, col, c);
  }

  /** A progress bar of `cells` characters: filled pixels out of cells * 5. */
  bar(cells: number, filledPixels: number): string {
    let out = '';
    for (let i = 0; i < cells; i += 1) {
      const here = Math.max(0, Math.min(5, filledPixels - i * 5));
      out += this.glyph(barGlyph(here));
    }
    return out;
  }

  finish(): AnimFrame {
    return {
      top: this.rows[0],
      bottom: this.rows[1],
      glyph: this.slots.map((g) => ({ rows: [...g.rows] })),
      used: this.used,
      busy: this.busy_,
      nextMs: this.nextMs,
    };
  }
}

function blankFrom(row: string, col: number): boolean {
  for (let i = col; i < W; i += 1) if (row[i] !== ' ') return false;
  return true;
}

// ---- Decorations ------------------------------------------------------------------------

function oddSecond(view: UiView, nowMs: number): boolean {
  return (view.clockValid ? view.now.second : Math.floor(nowMs / 1000)) % 2 === 1;
}

function progressPixels(view: UiView, cells: number): number {
  const total = view.pomodoroTotal;
  if (total <= 0) return 0;
  const remaining = Math.max(0, Math.min(total, view.pomodoroRemaining));
  return Math.floor(((total - remaining) * cells * 5) / total);
}

/** Puts the weather picture in the last cell of the top row. False when there is none or no room. */
function putSky(b: Builder, view: UiView, nowMs: number): boolean {
  const snap = view.snapshot;
  if (!snap || !snap.weather.valid || !b.topRoom(15)) return false;
  const sky = skyOf(snap.weather.condition);
  if (sky === 'none') return false;
  const night = view.clockValid && (view.now.hour >= 19 || view.now.hour < 6);
  b.putTop(15, b.glyph(skyGlyph(sky, night, nowMs)));
  b.refresh(skyPeriodMs(sky));
  return true;
}

function skyPeriodMs(sky: Sky): number {
  switch (sky) {
    case 'rain':
      return 200;
    case 'storm':
      return 350;
    case 'snow':
      return 400;
    case 'clear':
    case 'fog':
      return 600;
    case 'cloud':
      return 700;
    default:
      return 1000;
  }
}

/** Wi-Fi bars from the signal strength; while searching the bars climb. */
function putWifi(b: Builder, view: UiView, nowMs: number): void {
  let level: number;
  if (view.wifiConnected) {
    level = view.rssi >= -55 ? 4 : view.rssi >= -65 ? 3 : view.rssi >= -75 ? 2 : 1;
  } else {
    level = step(nowMs, 300, 5);
    b.refresh(300);
  }
  b.putTop(15, b.glyph(wifiGlyph(level)));
}

/** The plane at pixel position xi (0 = just outside the left edge). It only shows on blank cells. */
function putPlane(b: Builder, row: number, xi: number): boolean {
  const cell = Math.floor(xi / 5) - 1;
  const offset = xi % 5;
  let drawn = false;
  for (let k = 0; k < 2; k += 1) {
    const col = cell + k;
    if (col < 0 || col >= W || !b.isFree(row, col)) continue;
    const part = shifted(planeGlyph(), k === 0 ? offset : offset - 5);
    if (isBlank(part)) continue;
    b.put(row, col, b.glyph(part));
    drawn = true;
  }
  return drawn;
}

/** "WORD..." with one to three dots at the end that come and go. */
function animateDots(b: Builder, row: number, nowMs: number): void {
  const text = row === 0 ? b.topText() : b.bottomText();
  const n = text.length;
  if (n < 4 || !text.endsWith('...') || text[n - 4] === '.') return;
  const shown = step(nowMs, 350, 4);
  for (let i = 0; i < 3; i += 1) b.put(row, n - 3 + i, i < shown ? '.' : ' ');
  b.refresh(350);
}

/** Once a minute a plane crosses the row that has more free cells. */
function idlePlane(b: Builder, nowMs: number): void {
  const phase = nowMs % FLIGHT_PERIOD_MS;
  if (phase < FLIGHT_START_MS) return;
  const xi = Math.floor((phase - FLIGHT_START_MS) / FLIGHT_STEP_MS);
  if (xi >= FLIGHT_STEPS) return;
  const row = b.blanks(0) >= b.blanks(1) ? 0 : 1;
  if (putPlane(b, row, xi)) b.busy(FLIGHT_STEP_MS);
}

function decorateHome(b: Builder, view: UiView, nowMs: number, calm: boolean): void {
  if (view.clockValid && b.top()[2] === ':' && oddSecond(view, nowMs)) b.putTop(2, ' ');

  if (!putSky(b, view, nowMs) && b.topRoom(15)) putWifi(b, view, nowMs);

  const bottom = b.bottomText();
  if (view.pomodoroInProgress && (bottom.startsWith('FOCUS ') || bottom.startsWith('BREAK ')) && b.bottomRoom(12)) {
    if (view.pomodoroRunning && bottom.length > 8 && bottom[8] === ':' && oddSecond(view, nowMs)) b.putBottom(8, ' ');
    const bar = b.bar(4, progressPixels(view, 4));
    for (let i = 0; i < bar.length; i += 1) b.putBottom(12 + i, bar[i]);
  } else if (bottom === 'SYNCING...') {
    animateDots(b, 1, nowMs);
  }
  if (calm) idlePlane(b, nowMs);
}

function decorateTimer(b: Builder, view: UiView, nowMs: number): void {
  if (b.topText().length !== W || b.top().slice(5, 11) !== ' '.repeat(6)) return;
  if (view.pomodoroRunning && b.top()[13] === ':' && oddSecond(view, nowMs)) b.putTop(13, ' ');
  const bar = b.bar(4, progressPixels(view, 4));
  for (let i = 0; i < bar.length; i += 1) b.putTop(6 + i, bar[i]);
}

function decorateStatus(b: Builder, frame: UiFrame, view: UiView, nowMs: number): void {
  if (!b.topRoom(15)) return;
  if (frame.part === 0 && b.topText().startsWith('WIFI')) {
    putWifi(b, view, nowMs);
  } else if (frame.part === 1) {
    b.putTop(15, b.glyph(view.online ? heartGlyph(step(nowMs, 450, 2) === 0) : crossGlyph()));
    if (view.online) b.refresh(450);
  }
}

const SWING = [0, -1, 0, 1];

function decorateNormal(b: Builder, frame: UiFrame, view: UiView, nowMs: number, calm: boolean): void {
  const snap = view.snapshot;
  const hasData = snap !== null;
  switch (frame.page) {
    case 'home':
      decorateHome(b, view, nowMs, calm);
      break;
    case 'timer':
      decorateTimer(b, view, nowMs);
      break;
    case 'weather':
      if (frame.part === 0) putSky(b, view, nowMs);
      break;
    case 'alarm':
      if (b.topRoom(15)) {
        const set = hasData && b.bottomText() !== 'NONE SET';
        b.putTop(15, b.glyph(bellGlyph(set ? SWING[step(nowMs, 400, 4)] : 0)));
        if (set) b.refresh(400);
      }
      break;
    case 'tasks':
      if (snap && snap.googleLinked && b.topRoom(15)) {
        const s = step(nowMs, 280, 6);
        b.putTop(15, b.glyph(checkGlyph(s === 0 ? 0 : s === 1 ? 1 : 2)));
        b.refresh(280);
      }
      break;
    case 'habits':
      if (snap && snap.habitsTotal > 0 && b.topRoom(15)) {
        b.putTop(15, b.glyph(flameGlyph(step(nowMs, 220, 3))));
        b.refresh(220);
      }
      break;
    case 'schedule':
      if (hasData && b.topRoom(15)) b.putTop(15, b.glyph(calendarGlyph()));
      break;
    case 'status':
      decorateStatus(b, frame, view, nowMs);
      break;
    case 'brief':
      break;
  }
}

function decorateRinging(b: Builder, nowMs: number): void {
  if (b.topText() !== '*** WAKE UP! ***') return;
  const swing = step(nowMs, 160, 2) === 0 ? -1 : 1;
  b.putTop(0, b.glyph(bellGlyph(swing)));
  b.putTop(15, b.glyph(bellGlyph(-swing)));
  const waves = step(nowMs, 200, 3); // 0-2 waves have left each bell
  b.putTop(1, waves >= 1 ? ')' : ' ');
  b.putTop(2, waves >= 2 ? ')' : ' ');
  b.putTop(14, waves >= 1 ? '(' : ' ');
  b.putTop(13, waves >= 2 ? '(' : ' ');
  b.refresh(100);
}

/** Hotspot: radio waves. Bluetooth: the rune, which pulses while it waits for a phone. */
function decorateBroadcast(b: Builder, frame: UiFrame, view: UiView, nowMs: number): void {
  if (!b.topRoom(15)) return;
  if (frame.mode === 'hotspot') {
    b.putTop(15, b.glyph(radarGlyph(step(nowMs, 220, 4))));
    b.refresh(220);
  } else if (!view.btAvailable || view.btConnected) {
    b.putTop(15, b.glyph(bluetoothGlyph()));
  } else {
    const phase = step(nowMs, 250, 4);
    b.putTop(15, b.glyph(phase < 2 ? bluetoothGlyph() : radarGlyph(phase)));
    b.refresh(250);
  }
}

// ---- The celebration when a timer phase ends ------------------------------------------------

function celebrationFrame(focusDone: boolean, t: number): AnimFrame {
  const b = new Builder('', '');
  const words = [focusDone ? 'FOCUS DONE!' : 'BREAK DONE!', focusDone ? 'TAKE A BREAK' : 'BACK TO FOCUS'];
  const reach = t >= 300 ? 8 : Math.floor((t * 8) / 300); // the words open from the middle
  for (let row = 0; row < 2; row += 1) {
    const word = words[row];
    const start = Math.floor((W - word.length) / 2);
    for (let col = 0; col < W; col += 1) {
      if (col >= start && col < start + word.length) {
        if (col + reach >= 8 && col < 8 + reach) b.put(row, col, word[col - start]);
      } else {
        b.put(row, col, b.glyph(sparkGlyph((step(t, 110, 4) + col + row * 2) % 4)));
      }
    }
  }
  b.busy();
  return b.finish();
}

function decorate(frame: UiFrame, view: UiView, nowMs: number, calm: boolean): AnimFrame {
  const b = new Builder(frame.top, frame.bottom);
  switch (frame.mode) {
    case 'normal':
      decorateNormal(b, frame, view, nowMs, calm);
      break;
    case 'ringing':
      decorateRinging(b, nowMs);
      break;
    case 'hotspot':
    case 'bluetooth':
      decorateBroadcast(b, frame, view, nowMs);
      break;
    case 'notice':
      animateDots(b, 0, nowMs);
      animateDots(b, 1, nowMs);
      break;
  }
  return b.finish();
}

// ---- Transitions ------------------------------------------------------------------------

type Effect = 'none' | 'slide' | 'wipe' | 'iris' | 'blink';

function effectLength(effect: Effect): number {
  switch (effect) {
    case 'slide':
      return SLIDE_MS;
    case 'wipe':
      return WIPE_MS;
    case 'iris':
      return IRIS_MS;
    case 'blink':
      return BLINK_MS;
    case 'none':
      return 0;
  }
}

export class Animator {
  private haveLast_ = false;
  private lastScreen_ = 0;
  private lastMode_: UiMode = 'normal';
  private lastPage_: Page = 'home';
  private lastTop_ = '';
  private lastBottom_ = '';

  private effect_: Effect = 'none';
  private effectSinceMs_ = 0;
  private effectDirection_ = 1;
  private fromTop_ = '';
  private fromBottom_ = '';

  private lastRunning_ = false;
  private lastTimerPhase_: 'focus' | 'break' = 'focus';
  private lastRemaining_ = 0;
  private celebrating_ = false;
  private celebrateFocus_ = true;
  private celebrateSinceMs_ = 0;

  reset(): void {
    this.haveLast_ = false;
    this.lastScreen_ = 0;
    this.lastMode_ = 'normal';
    this.lastPage_ = 'home';
    this.lastTop_ = '';
    this.lastBottom_ = '';
    this.effect_ = 'none';
    this.effectSinceMs_ = 0;
    this.effectDirection_ = 1;
    this.fromTop_ = '';
    this.fromBottom_ = '';
    this.lastRunning_ = false;
    this.lastTimerPhase_ = 'focus';
    this.lastRemaining_ = 0;
    this.celebrating_ = false;
    this.celebrateFocus_ = true;
    this.celebrateSinceMs_ = 0;
  }

  /** True while the timer celebration plays. */
  celebrating(): boolean {
    return this.celebrating_;
  }

  private beginEffect(frame: UiFrame, nowMs: number): void {
    let effect: Effect;
    if (frame.mode !== this.lastMode_) {
      effect = frame.mode === 'ringing' ? 'blink' : frame.mode === 'normal' ? 'wipe' : 'iris';
    } else if (frame.mode === 'normal' && frame.page !== this.lastPage_) {
      effect = 'slide';
    } else {
      effect = 'wipe';
    }

    // Two screens that read the same cannot be told apart, so there is nothing to animate.
    if (frame.mode === this.lastMode_ && fitRow(frame.top) === this.lastTop_ && fitRow(frame.bottom) === this.lastBottom_) {
      effect = 'none';
    }

    this.effect_ = effect;
    this.effectSinceMs_ = nowMs;
    this.effectDirection_ = frame.direction;
    this.fromTop_ = this.lastTop_;
    this.fromBottom_ = this.lastBottom_;
  }

  private applyEffect(frame: AnimFrame, elapsedMs: number): void {
    const length = effectLength(this.effect_);
    const p = Math.min(1000, Math.floor((Math.min(elapsedMs, length) * 1000) / length));
    const eased = Math.floor((p * p * (3000 - 2 * p)) / 1000000); // smoothstep, 0-1000
    const shift = Math.floor((16 * eased + 500) / 1000); // Slide: how far the strip has moved
    const covered = Math.floor((16 * p + 500) / 1000); // Wipe: columns that show the new text
    const half = Math.floor((8 * p + 500) / 1000); // Iris: half width of the opening
    const dark = Math.floor(elapsedMs / BLINK_STEP_MS) % 2 === 1; // Blink
    const forward = this.effectDirection_ >= 0;

    const rows: ('top' | 'bottom')[] = ['top', 'bottom'];
    const froms = [this.fromTop_, this.fromBottom_];
    rows.forEach((key, row) => {
      const to = frame[key];
      const from = froms[row];
      let out = '';
      for (let col = 0; col < W; col += 1) {
        let c = to[col];
        switch (this.effect_) {
          case 'slide': {
            // A 32 character strip, old text then new (new then old when going back), seen through a 16 wide window.
            const i = forward ? col + shift : col + W - shift;
            c = (i < W === forward ? from : to)[i % W];
            break;
          }
          case 'wipe':
            c = col < covered ? to[col] : from[col];
            break;
          case 'iris':
            c = col + half >= 8 && col < 8 + half ? to[col] : from[col];
            break;
          case 'blink':
            c = dark ? ' ' : to[col];
            break;
          case 'none':
            break;
        }
        out += c;
      }
      frame[key] = out;
    });
    frame.busy = true;
    frame.nextMs = Math.min(frame.nextMs, FAST_MS);
  }

  /** A running timer that stops on the other phase right before its end has finished: celebrate. */
  private watchTimer(frame: UiFrame, view: UiView, nowMs: number): void {
    const finished =
      this.lastRunning_ &&
      !view.pomodoroRunning &&
      view.pomodoroPhase !== this.lastTimerPhase_ &&
      this.lastRemaining_ <= DONE_WINDOW_SECONDS;
    if (finished && frame.mode === 'normal') {
      this.celebrating_ = true;
      this.celebrateSinceMs_ = nowMs;
      this.celebrateFocus_ = this.lastTimerPhase_ === 'focus';
    }
    this.lastRunning_ = view.pomodoroRunning;
    this.lastTimerPhase_ = view.pomodoroPhase;
    this.lastRemaining_ = view.pomodoroRemaining;
  }

  /** The frame to draw now. Call it with every UiFrame, also when nothing changed. */
  compose(frame: UiFrame, view: UiView, nowMs: number): AnimFrame {
    this.watchTimer(frame, view, nowMs);
    if (this.haveLast_ && (frame.screen !== this.lastScreen_ || frame.mode !== this.lastMode_)) this.beginEffect(frame, nowMs);

    if (this.celebrating_ && frame.mode !== 'normal') this.celebrating_ = false;
    if (this.celebrating_ && since(nowMs, this.celebrateSinceMs_) >= CELEBRATE_MS) {
      // Back to the page: wipe away from the last picture of the celebration.
      const last = celebrationFrame(this.celebrateFocus_, CELEBRATE_MS - 1);
      this.celebrating_ = false;
      this.effect_ = 'wipe';
      this.effectSinceMs_ = nowMs;
      this.effectDirection_ = 1;
      this.fromTop_ = plain(last.top);
      this.fromBottom_ = plain(last.bottom);
    }

    if (this.effect_ !== 'none' && since(nowMs, this.effectSinceMs_) >= effectLength(this.effect_)) this.effect_ = 'none';

    let out: AnimFrame;
    if (this.celebrating_) {
      out = celebrationFrame(this.celebrateFocus_, since(nowMs, this.celebrateSinceMs_));
    } else {
      out = decorate(frame, view, nowMs, this.effect_ === 'none');
      if (this.effect_ !== 'none') this.applyEffect(out, since(nowMs, this.effectSinceMs_));
    }

    this.haveLast_ = true;
    this.lastScreen_ = frame.screen;
    this.lastMode_ = frame.mode;
    this.lastPage_ = frame.page;
    this.lastTop_ = fitRow(frame.top);
    this.lastBottom_ = fitRow(frame.bottom);
    return out;
  }

  /** Start-up animation: a plane flies over the title and reveals it while a bar fills. */
  splash(elapsedMs: number, totalMs: number, title: string): AnimFrame {
    const total = Math.max(totalMs, 1);
    const elapsed = Math.min(elapsedMs, total);

    // The title is centred. The plane crosses the row in the first 55 % of the time and leaves the title behind it.
    const text = trimmed(fitRow(title));
    const lead = text.trim() === '' ? 0 : Math.floor((W - text.length) / 2);
    const name = fitRow(' '.repeat(lead) + text);
    const flightMs = Math.max(Math.floor((total * 55) / 100), 1);
    const xi = elapsed >= flightMs ? FLIGHT_STEPS : Math.floor((elapsed * FLIGHT_STEPS) / flightMs);
    const passed = Math.min(Math.floor(xi / 5) - 1, W); // cells the plane has left behind
    let top = ' '.repeat(W);
    for (let col = 0; col < passed; col += 1) top = top.slice(0, col) + name[col] + top.slice(col + 1);

    const b = new Builder(top, '');
    const bar = b.bar(W, Math.floor((elapsed * W * 5) / total));
    for (let i = 0; i < bar.length; i += 1) b.putBottom(i, bar[i]);
    putPlane(b, 0, xi);
    if (elapsed < total) b.busy();
    return b.finish();
  }
}

/** The whole start-up animation lasts this long (kSplashMs in app.cpp): the plane flight, then the version. */
export const SPLASH_MS = 1800;
export const SPLASH_FLIGHT_MS = 1400;
/** The firmware draws a splash frame about this often. */
export const SPLASH_FRAME_MS = 50;

/** What App::drawSplash draws `elapsedMs` after power-on. */
export function bootSplashFrame(anim: Animator, elapsedMs: number, version: string): AnimFrame {
  const frame = anim.splash(Math.min(elapsedMs, SPLASH_FLIGHT_MS), SPLASH_FLIGHT_MS, 'NOVA HUB');
  if (elapsedMs >= SPLASH_FLIGHT_MS) {
    const text = `v${version}`;
    frame.bottom = ' '.repeat(Math.floor((W - Math.min(text.length, W)) / 2)) + text;
  }
  return frame;
}
