import type { NovaTab } from '../types/hub';
import { formatDisplayTime } from './deskLogic';

export type QuickIntent = 'task' | 'alarm' | 'habit';

export interface ParsedQuickText {
  /** Set when the text starts with a word such as "task", "alarm" or "habit". */
  intent: QuickIntent | null;
  /** The text without the intent word and without the time. */
  text: string;
  /** 24-hour "HH:MM" when a time such as "6:30pm" or "7am" was found. */
  time: string | null;
  /** The time was the first thing typed, so the text most likely describes an alarm. */
  timeFirst: boolean;
}

export type PaletteAction =
  | { type: 'add-task'; title: string }
  | { type: 'add-alarm'; time: string; label: string }
  | { type: 'add-habit'; title: string }
  | { type: 'goto'; tab: NovaTab }
  | { type: 'toggle-focus' }
  | { type: 'upload' }
  | { type: 'open-settings' }
  | { type: 'refresh-briefing' };

export interface PaletteItem {
  id: string;
  group: 'Add' | 'Go to' | 'Do';
  label: string;
  hint: string;
  action: PaletteAction;
  /** Why this item cannot run right now; the item is shown but disabled. */
  disabledReason?: string;
}

export interface PaletteContext {
  canAddTask: boolean;
  taskBlockedReason: string;
  focusRunning: boolean;
  isDesktop: boolean;
}

const INTENT_WORDS: Record<string, QuickIntent> = {
  task: 'task',
  todo: 'task',
  t: 'task',
  alarm: 'alarm',
  wake: 'alarm',
  habit: 'habit',
  h: 'habit',
};

function pad(n: number): string {
  return String(n).padStart(2, '0');
}

function toHHMM(hours: number, minutes: number): string | null {
  if (!Number.isInteger(hours) || !Number.isInteger(minutes)) return null;
  if (hours < 0 || hours > 23 || minutes < 0 || minutes > 59) return null;
  return `${pad(hours)}:${pad(minutes)}`;
}

function applyMeridiem(hours: number, meridiem: string | undefined): number | null {
  if (!meridiem) return hours;
  if (hours < 1 || hours > 12) return null;
  const pm = meridiem.toLowerCase().startsWith('p');
  if (pm) return hours === 12 ? 12 : hours + 12;
  return hours === 12 ? 0 : hours;
}

const TIME_PATTERNS: RegExp[] = [
  // 6:30, 6.30, 18:45, 6:30pm, 6:30 p.m.
  /(?<![\d:.])(\d{1,2})[:.](\d{2})\s*([ap])\.?m?\.?(?![a-z\d])/i,
  /(?<![\d:.])(\d{1,2})[:.](\d{2})(?![\d:.]|[a-z])/i,
  // 7am, 7 pm
  /(?<![\d:.])(\d{1,2})\s*([ap])\.?m\.?(?![a-z])/i,
  // 630, 0630, 1830 (3 or 4 digits)
  /(?<![\d:.])(\d{3,4})(?![\d:.]|[a-z])/,
];

/**
 * Finds the first time in the text; "noon" and "midnight" count too.
 * Bare digits such as "630" are only a time when `allowBareDigits` is set (alarm context).
 */
export function extractTime(
  raw: string,
  allowBareDigits = false,
): { time: string; rest: string; at: number } | null {
  const cleaned = raw.trim();
  const named = /\b(noon|midnight)\b/i.exec(cleaned);
  if (named) {
    return {
      time: named[1].toLowerCase() === 'noon' ? '12:00' : '00:00',
      rest: tidy(cleaned.slice(0, named.index) + ' ' + cleaned.slice(named.index + named[0].length)),
      at: named.index,
    };
  }
  for (let i = 0; i < TIME_PATTERNS.length; i += 1) {
    if (i === 3 && !allowBareDigits) continue;
    const m = TIME_PATTERNS[i].exec(cleaned);
    if (!m) continue;
    let time: string | null = null;
    if (i === 0) {
      const h = applyMeridiem(Number(m[1]), m[3]);
      time = h === null ? null : toHHMM(h, Number(m[2]));
    } else if (i === 1) {
      time = toHHMM(Number(m[1]), Number(m[2]));
    } else if (i === 2) {
      const h = applyMeridiem(Number(m[1]), m[2]);
      time = h === null ? null : toHHMM(h, 0);
    } else {
      const digits = m[1];
      const minutes = Number(digits.slice(-2));
      const hours = Number(digits.slice(0, -2));
      time = toHHMM(hours, minutes);
    }
    if (!time) continue;
    const before = cleaned.slice(0, m.index).replace(/\b(at|for|@)\s*$/i, '');
    return { time, rest: tidy(`${before} ${cleaned.slice(m.index + m[0].length)}`), at: m.index };
  }
  return null;
}

function tidy(text: string): string {
  return text.replace(/\s+/g, ' ').replace(/^[\s:,-]+|[\s:,-]+$/g, '').trim();
}

export function parseQuickText(raw: string): ParsedQuickText {
  let text = raw.trim();
  let intent: QuickIntent | null = null;

  const first = /^([a-z]+)(?:\s*:\s*|\s+)(.*)$/i.exec(text);
  if (first) {
    const word = first[1].toLowerCase();
    if (INTENT_WORDS[word]) {
      intent = INTENT_WORDS[word];
      text = first[2];
    }
  }

  const found = intent === 'task' || intent === 'habit' ? null : extractTime(text, intent === 'alarm');
  if (found) text = found.rest;

  return { intent, text: tidy(text), time: found?.time ?? null, timeFirst: found?.at === 0 };
}

interface CommandDef {
  id: string;
  group: PaletteItem['group'];
  label: string;
  hint: string;
  keywords: string;
  action: PaletteAction;
}

function commandList(ctx: PaletteContext): CommandDef[] {
  const tabs: { tab: NovaTab; label: string; keywords: string }[] = [
    ...(ctx.isDesktop
      ? [{ tab: 'overview' as const, label: 'Overview', keywords: 'home dashboard' }]
      : [{ tab: 'overview' as const, label: 'Today', keywords: 'home overview dashboard' }]),
    ...(ctx.isDesktop
      ? [{ tab: 'schedule' as const, label: 'Schedule', keywords: 'calendar events agenda' }]
      : []),
    { tab: 'tasks', label: 'Tasks & Habits', keywords: 'todo streak' },
    { tab: 'essentials', label: 'Essentials', keywords: 'focus timer pomodoro alarms' },
    { tab: 'connectivity', label: 'Connectivity', keywords: 'wifi hotspot bluetooth network' },
    { tab: 'device', label: 'Nova', keywords: 'device lcd pairing token' },
  ];

  return [
    ...tabs.map<CommandDef>((t) => ({
      id: `go-${t.tab}`,
      group: 'Go to',
      label: t.label,
      hint: 'Open',
      keywords: `go open ${t.keywords}`,
      action: { type: 'goto', tab: t.tab },
    })),
    {
      id: 'toggle-focus',
      group: 'Do',
      label: ctx.focusRunning ? 'Pause focus timer on Nova' : 'Start focus timer on Nova',
      hint: ctx.focusRunning ? 'Pause' : 'Start',
      keywords: 'pomodoro timer focus break start pause',
      action: { type: 'toggle-focus' },
    },
    {
      id: 'upload',
      group: 'Do',
      label: 'Upload everything to Nova',
      hint: 'Sync',
      keywords: 'push send sync nova',
      action: { type: 'upload' },
    },
    {
      id: 'refresh-briefing',
      group: 'Do',
      label: 'Refresh the daily briefing',
      hint: 'Refresh',
      keywords: 'weather summary gemini',
      action: { type: 'refresh-briefing' },
    },
    {
      id: 'open-settings',
      group: 'Do',
      label: 'Open settings',
      hint: 'Theme, account, notifications',
      keywords: 'preferences theme dark light account sign out google notifications about',
      action: { type: 'open-settings' },
    },
  ];
}

function matchesQuery(def: CommandDef, query: string): boolean {
  if (!query) return true;
  const hay = `${def.label} ${def.keywords}`.toLowerCase();
  return query
    .toLowerCase()
    .split(/\s+/)
    .filter(Boolean)
    .every((word) => hay.includes(word));
}

/** Every typed word starts a word of the label, e.g. "focus" in "Start focus timer". */
function labelStartsWords(def: CommandDef, query: string): boolean {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return false;
  const labelWords = def.label.toLowerCase().split(/[^a-z0-9]+/);
  return words.every((w) => labelWords.some((lw) => lw.startsWith(w)));
}

/** The list shown in the command palette for what the user has typed so far. */
export function buildPaletteItems(query: string, ctx: PaletteContext): PaletteItem[] {
  const trimmed = query.trim();
  const parsed = parseQuickText(trimmed);
  const items: PaletteItem[] = [];

  const addTask = (title: string): PaletteItem => ({
    id: 'add-task',
    group: 'Add',
    label: `Add task "${title}"`,
    hint: 'Google Tasks',
    action: { type: 'add-task', title },
    disabledReason: ctx.canAddTask ? undefined : ctx.taskBlockedReason,
  });
  const addAlarm = (time: string, label: string): PaletteItem => ({
    id: 'add-alarm',
    group: 'Add',
    label: `Add alarm for ${formatDisplayTime(time)}${label ? ` "${label}"` : ''}`,
    hint: 'Alarm on Nova',
    action: { type: 'add-alarm', time, label },
  });
  const addHabit = (title: string): PaletteItem => ({
    id: 'add-habit',
    group: 'Add',
    label: `Add habit "${title}"`,
    hint: 'Daily habit',
    action: { type: 'add-habit', title },
  });

  if (parsed.intent === 'task' && parsed.text) {
    items.push(addTask(parsed.text));
  } else if (parsed.intent === 'habit' && parsed.text) {
    items.push(addHabit(parsed.text));
  } else if (parsed.intent === 'alarm') {
    if (parsed.time) items.push(addAlarm(parsed.time, parsed.text));
  } else if (trimmed) {
    const alarm = parsed.time ? addAlarm(parsed.time, parsed.text) : null;
    if (alarm && parsed.timeFirst) items.push(alarm);
    // A time in the middle of a sentence is probably part of a task name.
    items.push(addTask(trimmed), addHabit(trimmed));
    if (alarm && !parsed.timeFirst) items.splice(1, 0, alarm);
  }

  const matching =
    parsed.intent !== null ? [] : commandList(ctx).filter((def) => matchesQuery(def, trimmed));
  const strong = matching.filter((def) => labelStartsWords(def, trimmed));
  const rest = matching.filter((def) => !strong.includes(def));
  const toItem = (def: CommandDef): PaletteItem => ({
    id: def.id,
    group: def.group,
    label: def.label,
    hint: def.hint,
    action: def.action,
  });

  // Typing "tasks" should offer the Tasks tab before it offers to create a task called "tasks".
  if (trimmed && strong.length > 0) return [...strong.map(toItem), ...items, ...rest.map(toItem)];
  return [...items, ...strong.map(toItem), ...rest.map(toItem)];
}
