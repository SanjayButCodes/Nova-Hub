// TypeScript port of the screen texts in firmware/nova/nova_core.cpp (what each page of the Nova's 16x2
// display says). Keep it in step with the firmware: src/utils/lcdAnim.test.ts replays recorded firmware frames.

export const LCD_WIDTH = 16;

export type PomodoroPhase = 'focus' | 'break';

export interface LcdClock {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

export interface LcdEvent {
  /** Minutes after midnight; endMin <= startMin means the event runs past midnight. */
  startMin: number;
  endMin: number;
  title: string;
  allDay: boolean;
}

export interface LcdWeather {
  valid: boolean;
  tempC: number;
  highC: number;
  lowC: number;
  windKmh: number;
  hasFeelsLike: boolean;
  feelsLikeC: number;
  hasRain: boolean;
  rainPct: number;
  condition: string;
  location: string;
}

export interface LcdAlarm {
  label: string;
  hour: number;
  minute: number;
  enabled: boolean;
}

/** What the Nova keeps from the server's sync answer (the firmware's `Snapshot`). */
export interface LcdSnapshot {
  googleLinked: boolean;
  events: LcdEvent[];
  tasksOpen: number;
  topTasks: string[];
  habitsDone: number;
  habitsTotal: number;
  habitsTodo: string[];
  weather: LcdWeather;
  briefing: string;
  alarms: LcdAlarm[];
}

export interface LcdLines {
  top: string;
  bottom: string;
}

export interface LcdScreenContext {
  snap: LcdSnapshot | null;
  now: LcdClock;
  clockValid: boolean;
  online: boolean;
  pomodoroRemaining: number;
  pomodoroInProgress: boolean;
  pomodoroRunning: boolean;
  pomodoroPhase: PomodoroPhase;
}

// ---- Text helpers ------------------------------------------------------------------

/** Printable ASCII the LCD can show, single spaces, no spaces at either end. */
export function cleanText(text: string): string {
  let out = '';
  let lastSpace = true;
  for (let i = 0; i < text.length; i += 1) {
    let c = text.charCodeAt(i);
    // Many 1602 modules draw these two as a yen sign and an arrow.
    if (c === 0x5c) c = 0x2f;
    else if (c === 0x7e) c = 0x2d;
    if (c < 0x20 || c > 0x7e) c = 0x20;
    if (c === 0x20) {
      if (!lastSpace) out += ' ';
      lastSpace = true;
    } else {
      out += String.fromCharCode(c);
      lastSpace = false;
    }
  }
  return out.trimEnd();
}

export function fit16(text: string): string {
  const s = cleanText(text);
  return s.length > LCD_WIDTH ? s.slice(0, LCD_WIDTH).trimEnd() : s;
}

export function padRight(text: string, width: number): string {
  return text.length > width ? text.slice(0, width) : text + ' '.repeat(width - text.length);
}

export function joinEnds(left: string, right: string, width = LCD_WIDTH): string {
  const r = right.slice(0, width);
  const room = r.length + 1 < width ? width - r.length - 1 : 0;
  const l = left.slice(0, room);
  return l + ' '.repeat(width - l.length - r.length) + r;
}

export function mmss(seconds: number): string {
  const s = Math.max(0, Math.trunc(seconds));
  const m = Math.min(99, Math.floor(s / 60));
  return `${String(m).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function hhmm(minuteOfDay: number): string {
  const m = ((Math.trunc(minuteOfDay) % 1440) + 1440) % 1440;
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
}

export function wrapText(text: string, width = LCD_WIDTH): string[] {
  const lines: string[] = [];
  if (width === 0) return lines;
  const clean = cleanText(text);
  let current = '';
  for (const piece of clean.split(' ')) {
    let word = piece;
    while (word.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(word.slice(0, width));
      word = word.slice(width);
    }
    if (!word) continue;
    if (!current) current = word;
    else if (current.length + 1 + word.length <= width) current += ` ${word}`;
    else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/** Sliding window of a long text with a gap before it repeats; `step` 0 is the start. */
export function marquee(text: string, width: number, step: number): string {
  if (text.length <= width) return text;
  const loop = `${text}    `;
  let out = '';
  for (let i = 0; i < width; i += 1) out += loop[(step + i) % loop.length];
  return out;
}

// ---- Screens --------------------------------------------------------------------------

function eventEnd(e: LcdEvent): number {
  return e.endMin <= e.startMin ? e.endMin + 1440 : e.endMin;
}

/** Events that are not over yet according to the Nova's own clock. */
export function upcomingEvents(snap: LcdSnapshot, nowMinute: number): LcdEvent[] {
  return snap.events.filter((e) => e.allDay || eventEnd(e) > nowMinute);
}

export function nextAlarmIndex(alarms: readonly LcdAlarm[], nowMinute: number): number {
  let best = -1;
  let bestDistance = 0;
  alarms.forEach((a, i) => {
    if (!a.enabled) return;
    const t = a.hour * 60 + a.minute;
    const distance = t > nowMinute ? t - nowMinute : t - nowMinute + 1440;
    if (best < 0 || distance < bestDistance) {
      best = i;
      bestDistance = distance;
    }
  });
  return best;
}

const hasAny = (text: string, words: readonly string[]) => words.some((w) => text.includes(w));

/** Weather word for the Home top row: at most 5 uppercase letters. */
export function shortCondition(condition: string): string {
  let c = cleanText(condition).toLowerCase();
  if (hasAny(c, ['thunder'])) return 'STORM';
  if (hasAny(c, ['snow', 'sleet', 'ice', 'hail'])) return 'SNOW';
  if (hasAny(c, ['rain', 'drizzle', 'shower'])) return 'RAIN';
  if (hasAny(c, ['fog', 'mist', 'haze'])) return 'FOG';
  if (hasAny(c, ['cloud', 'overcast'])) return hasAny(c, ['partly', 'mainly']) ? 'PCLDY' : 'CLOUD';
  if (hasAny(c, ['clear', 'sunny'])) return 'CLEAR';
  const space = c.indexOf(' ');
  if (space >= 0) c = c.slice(0, space);
  return c.slice(0, 5).toUpperCase();
}

export function homeScreen(ctx: LcdScreenContext): LcdLines {
  const s = ctx.snap;
  const clock = ctx.clockValid ? hhmm(ctx.now.hour * 60 + ctx.now.minute) : '--:--';
  const top =
    s && s.weather.valid
      ? fit16(`${clock} ${Math.trunc(s.weather.tempC)}C ${shortCondition(s.weather.condition)}`)
      : fit16(`${clock} NOVA`);

  if (ctx.pomodoroInProgress) {
    return { top, bottom: `${ctx.pomodoroPhase === 'focus' ? 'FOCUS ' : 'BREAK '}${mmss(ctx.pomodoroRemaining)}` };
  }
  if (!s) return { top, bottom: ctx.online ? 'SYNCING...' : 'OFFLINE' };
  if (!s.googleLinked) return { top, bottom: 'LINK GOOGLE' };

  const nowMin = ctx.now.hour * 60 + ctx.now.minute;
  let current: LcdEvent | null = null;
  let next: LcdEvent | null = null;
  for (const e of upcomingEvents(s, nowMin)) {
    if (e.allDay) continue;
    if (e.startMin <= nowMin) {
      if (!current) current = e;
    } else if (!next) {
      next = e;
    }
  }
  const focus = current ?? next;
  let bottom: string;
  if (focus) bottom = `${hhmm(focus.startMin)} ${cleanText(focus.title)}`;
  else if (s.tasksOpen > 0) bottom = `TSK:${s.tasksOpen} HAB:${s.habitsDone}/${s.habitsTotal}`;
  else if (s.habitsTotal === 0) bottom = 'ALL CLEAR';
  else bottom = `HABITS ${s.habitsDone}/${s.habitsTotal} OK`;
  return { top, bottom };
}

export function scheduleScreen(ctx: LcdScreenContext, index: number): LcdLines {
  if (!ctx.snap) return { top: 'SCHEDULE', bottom: 'NO DATA YET' };
  if (!ctx.snap.googleLinked) return { top: 'SCHEDULE', bottom: 'LINK GOOGLE' };
  const list = upcomingEvents(ctx.snap, ctx.now.hour * 60 + ctx.now.minute);
  if (list.length === 0) return { top: 'SCHEDULE', bottom: 'NOTHING TODAY' };

  const i = index % list.length;
  const e = list[i];
  const range = e.allDay ? 'ALL DAY' : `${hhmm(e.startMin)}-${hhmm(e.endMin)}`;
  return { top: joinEnds(range, `${i + 1}/${list.length}`), bottom: cleanText(e.title) };
}

export function tasksScreen(ctx: LcdScreenContext, index: number): LcdLines {
  if (!ctx.snap) return { top: 'TASKS', bottom: 'NO DATA YET' };
  if (!ctx.snap.googleLinked) return { top: 'TASKS', bottom: 'LINK GOOGLE' };
  const s = ctx.snap;
  const top = `TASKS: ${s.tasksOpen} OPEN`;
  if (s.topTasks.length === 0) return { top, bottom: s.tasksOpen > 0 ? '...' : 'ALL CLEAR' };
  const i = index % s.topTasks.length;
  return { top, bottom: `${i + 1} ${cleanText(s.topTasks[i])}` };
}

export function habitsScreen(ctx: LcdScreenContext, index: number): LcdLines {
  if (!ctx.snap) return { top: 'HABITS', bottom: 'NO DATA YET' };
  const s = ctx.snap;
  if (s.habitsTotal === 0) return { top: 'HABITS', bottom: 'NONE YET' };
  let top = `HABITS ${s.habitsDone}/${s.habitsTotal}`;
  if (top.length + 5 <= LCD_WIDTH) top += ' DONE';
  if (s.habitsTodo.length === 0) return { top, bottom: 'ALL DONE' };
  return { top, bottom: cleanText(s.habitsTodo[index % s.habitsTodo.length]) };
}

export function weatherScreen(ctx: LcdScreenContext, part: number): LcdLines {
  if (!ctx.snap || !ctx.snap.weather.valid) return { top: 'WEATHER', bottom: 'NO DATA YET' };
  const w = ctx.snap.weather;
  if (part % 2 === 0) {
    let top = `${Math.trunc(w.tempC)}C`;
    if (w.hasFeelsLike) top += ` FEELS ${Math.trunc(w.feelsLikeC)}C`;
    let bottom = cleanText(w.condition);
    if (w.location) bottom += ` - ${cleanText(w.location)}`;
    return { top: fit16(top), bottom };
  }
  let bottom = '';
  if (w.hasRain) bottom = `RAIN ${Math.trunc(w.rainPct)}% `;
  bottom += `WIND ${Math.trunc(w.windKmh)}KMH`;
  let top = `HIGH ${Math.trunc(w.highC)}C LOW ${Math.trunc(w.lowC)}C`;
  if (top.length > LCD_WIDTH) top = `HI ${Math.trunc(w.highC)}C LO ${Math.trunc(w.lowC)}C`;
  return { top, bottom };
}

export function timerScreen(ctx: LcdScreenContext): LcdLines {
  const phase = ctx.pomodoroPhase === 'focus' ? 'FOCUS' : 'BREAK';
  const hint = ctx.pomodoroRunning ? 'B:PAUSE HOLD:RST' : ctx.pomodoroInProgress ? 'B:CONT HOLD:RST' : 'B:START HOLD:RST';
  return { top: joinEnds(phase, mmss(ctx.pomodoroRemaining)), bottom: hint };
}

export function alarmScreen(ctx: LcdScreenContext): LcdLines {
  if (!ctx.snap) return { top: 'ALARMS', bottom: 'NO DATA YET' };
  const idx = nextAlarmIndex(ctx.snap.alarms, ctx.now.hour * 60 + ctx.now.minute);
  if (idx < 0) return { top: 'ALARMS', bottom: 'NONE SET' };
  const a = ctx.snap.alarms[idx];
  return { top: 'NEXT ALARM', bottom: `${hhmm(a.hour * 60 + a.minute)} ${cleanText(a.label)}` };
}

export function briefingPages(ctx: LcdScreenContext): LcdLines[] {
  if (!ctx.snap || cleanText(ctx.snap.briefing) === '') return [{ top: 'BRIEFING', bottom: 'NOTHING YET' }];
  const lines = wrapText(ctx.snap.briefing, LCD_WIDTH);
  const pages: LcdLines[] = [];
  for (let i = 0; i < lines.length; i += 2) {
    pages.push({ top: lines[i], bottom: i + 1 < lines.length ? lines[i + 1] : '' });
  }
  return pages;
}
