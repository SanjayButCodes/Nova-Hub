import type {
  AlarmItem,
  AlarmTone,
  AnnotatedCalendarEvent,
  BriefingData,
  BriefingWeather,
  CalendarEvent,
  Esp32Field,
  Esp32HardwareConfig,
  Esp32SummaryPayload,
  Esp32SyncLogEntry,
  GoogleTaskItem,
  HabitItem,
  HabitProgress,
  PomodoroPhase,
  PomodoroState,
  PushNotificationConfig,
  ScheduleAnalysis,
  ScheduleRangeMode,
  WifiNetworkEntry,
} from '../types/hub';

export const ALARM_TONE_LABELS: Record<AlarmTone, string> = {
  chime: 'Warm Chime',
  bell: 'Soft Bell',
  pulse: 'Gentle Pulse',
  birds: 'Dawn Birds',
  classic: 'Classic Beep',
};

export const MAX_ALARMS = 20;

export function getDefaultEsp32Config(): Esp32HardwareConfig {
  const tzOffset =
    typeof Date !== 'undefined' ? -new Date().getTimezoneOffset() : 0;
  const clampedTz = Math.max(-720, Math.min(840, tzOffset));
  return {
    ntpServer: 'pool.ntp.org',
    timezoneOffsetMinutes: clampedTz,
    watchdogTimeoutSeconds: 30,
    autoDimEnabled: true,
    nightDimStart: '22:00',
    nightDimEnd: '07:00',
    idleDimSeconds: 60,
    dayBrightnessPct: 90,
    nightBrightnessPct: 15,
    defaultTone: 'chime',
    volumeRampEnabled: true,
    rampSeconds: 20,
    maxVolumePct: 85,
    soundEnabled: true,
    soundClicks: true,
    soundMessages: true,
    soundReminders: true,
    soundFocus: true,
    soundTimer: true,
    reminderLeadMinutes: 5,
    soundVolumePct: 40,
    focusVolumePct: 30,
  };
}

export function getDefaultPushConfig(): PushNotificationConfig {
  return {
    remindersEnabled: true,
    permissionState:
      typeof Notification === 'undefined' ? 'unsupported' : Notification.permission,
  };
}

export const DEFAULT_FOCUS_MINUTES = 25;
export const DEFAULT_BREAK_MINUTES = 5;

export function clampPomodoroMinutes(raw: number, fallback: number, max = 90): number {
  if (!Number.isFinite(raw)) return fallback;
  const rounded = Math.round(raw);
  if (rounded < 1) return 1;
  if (rounded > max) return max;
  return rounded;
}

export function getGreeting(date: Date): string {
  const hour = date.getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

export function formatHeaderDate(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
  }).format(date);
}

export function formatShortClock(date: Date): string {
  return new Intl.DateTimeFormat('en-US', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  }).format(date);
}

export function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function parseTimeToMinutes(timeStr: string): number {
  const [hoursStr, minutesStr] = timeStr.split(':');
  const hours = Number(hoursStr);
  const minutes = Number(minutesStr);
  if (Number.isNaN(hours) || Number.isNaN(minutes)) return 0;
  return hours * 60 + minutes;
}

export function formatDisplayTime(timeStr: string): string {
  const totalMinutes = parseTimeToMinutes(timeStr);
  const hours24 = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  const suffix = hours24 >= 12 ? 'PM' : 'AM';
  const hours12 = hours24 % 12 === 0 ? 12 : hours24 % 12;
  return `${hours12}:${String(minutes).padStart(2, '0')} ${suffix}`;
}

export function analyzeSchedule(
  events: CalendarEvent[],
  nowMinutes: number,
): ScheduleAnalysis {
  const sorted = [...events].sort(
    (a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime),
  );

  let nextUpAssigned = false;
  let currentEvent: AnnotatedCalendarEvent | null = null;
  let nextUpEvent: AnnotatedCalendarEvent | null = null;
  let remainingCount = 0;
  let completedCount = 0;

  const annotated: AnnotatedCalendarEvent[] = sorted.map((event) => {
    const startMinutes = parseTimeToMinutes(event.startTime);
    const endMinutes = parseTimeToMinutes(event.endTime);

    // All-day events are background context, never "in progress" or "next up".
    if (event.isAllDay) {
      return { ...event, startMinutes, endMinutes, status: 'upcoming', isNextUp: false };
    }

    let status: 'past' | 'current' | 'upcoming';
    if (endMinutes <= nowMinutes) {
      status = 'past';
      completedCount += 1;
    } else if (startMinutes <= nowMinutes && endMinutes > nowMinutes) {
      status = 'current';
      remainingCount += 1;
    } else {
      status = 'upcoming';
      remainingCount += 1;
    }

    const isNextUp = status === 'upcoming' && !nextUpAssigned;
    if (isNextUp) {
      nextUpAssigned = true;
    }

    const item: AnnotatedCalendarEvent = {
      ...event,
      startMinutes,
      endMinutes,
      status,
      isNextUp,
    };

    if (status === 'current' && !currentEvent) {
      currentEvent = item;
    }
    if (isNextUp) {
      nextUpEvent = item;
    }

    return item;
  });

  return {
    events: annotated,
    currentEvent,
    nextUpEvent,
    remainingCount,
    completedCount,
  };
}

export function calculateHabitProgress(habits: HabitItem[]): HabitProgress {
  const total = habits.length;
  if (total === 0) {
    return { completed: 0, total: 0, percentage: 0 };
  }
  const completed = habits.filter((habit) => habit.completedToday).length;
  const percentage = Math.round((completed / total) * 100);
  return { completed, total, percentage };
}

export function shiftDateKey(dateKey: string, days: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const shifted = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + days));
  return `${shifted.getUTCFullYear()}-${String(shifted.getUTCMonth() + 1).padStart(2, '0')}-${String(shifted.getUTCDate()).padStart(2, '0')}`;
}

export function toggleHabitItem(
  habits: HabitItem[],
  id: string,
  todayKey: string = getLocalDateKey(new Date()),
): HabitItem[] {
  return habits.map((habit) => {
    if (habit.id !== id) return habit;
    const nextCompleted = !habit.completedToday;
    const nextStreak = nextCompleted
      ? habit.streak + 1
      : Math.max(0, habit.streak - 1);
    return {
      ...habit,
      completedToday: nextCompleted,
      streak: nextStreak,
      // Un-ticking a habit hands its streak back to yesterday.
      lastCompletedDate: nextCompleted
        ? todayKey
        : nextStreak > 0
          ? shiftDateKey(todayKey, -1)
          : null,
    };
  });
}

/** Clears yesterday's ticks and resets broken streaks. Returns the same array when nothing changed. */
export function rolloverHabits(habits: HabitItem[], todayKey: string): HabitItem[] {
  const yesterday = shiftDateKey(todayKey, -1);
  let changed = false;

  const next = habits.map((habit) => {
    // Habits saved before dates were tracked keep today's tick.
    const last = habit.lastCompletedDate ?? (habit.completedToday ? todayKey : null);
    const doneToday = last === todayKey;
    const streak = doneToday || last === yesterday ? habit.streak : 0;
    if (
      doneToday === habit.completedToday &&
      streak === habit.streak &&
      last === (habit.lastCompletedDate ?? null)
    ) {
      return habit;
    }
    changed = true;
    return { ...habit, completedToday: doneToday, streak, lastCompletedDate: last };
  });

  return changed ? next : habits;
}

export function addHabitItem(
  habits: HabitItem[],
  rawTitle: string,
  nowIso: string = new Date().toISOString(),
): { habits: HabitItem[]; error: string | null } {
  const trimmed = rawTitle.trim().replace(/\s+/g, ' ');
  if (!trimmed) {
    return { habits, error: 'Enter a habit title before adding.' };
  }
  if (trimmed.length > 60) {
    return { habits, error: 'Keep habit names under 60 characters.' };
  }
  const duplicate = habits.some(
    (h) => h.title.toLowerCase() === trimmed.toLowerCase(),
  );
  if (duplicate) {
    return { habits, error: 'That habit is already on your list.' };
  }

  const newHabit: HabitItem = {
    id: `habit-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    title: trimmed,
    streak: 0,
    completedToday: false,
    createdAt: nowIso,
  };

  return {
    habits: [...habits, newHabit],
    error: null,
  };
}

export function deleteHabitItem(habits: HabitItem[], id: string): HabitItem[] {
  return habits.filter((habit) => habit.id !== id);
}

export function stripEmojisAndNormalize(text: string): string {
  return text
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/&/g, 'and')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function formatLcd16Line(text: string): string {
  const clean = stripEmojisAndNormalize(text);
  if (clean.length <= 16) return clean;
  return clean.slice(0, 16).trimEnd();
}

export function truncateForEsp32(text: string, maxChars: number): string {
  const clean = stripEmojisAndNormalize(text);
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 3) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

export function normalizeWifiPriorities(
  networks: WifiNetworkEntry[],
): WifiNetworkEntry[] {
  return networks.map((item, idx) => ({
    ...item,
    priority: idx + 1,
  }));
}

export function setWifiNetworkPriority(
  networks: WifiNetworkEntry[],
  id: string,
  targetPriority: number,
): WifiNetworkEntry[] {
  const currentIndex = networks.findIndex((n) => n.id === id);
  if (currentIndex === -1 || networks.length <= 1) {
    return normalizeWifiPriorities(networks);
  }
  const clampedIndex = Math.max(
    0,
    Math.min(networks.length - 1, Math.round(targetPriority) - 1),
  );
  const reordered = [...networks];
  const [moved] = reordered.splice(currentIndex, 1);
  reordered.splice(clampedIndex, 0, moved);
  return normalizeWifiPriorities(reordered);
}

export function addWifiNetworkEntry(
  networks: WifiNetworkEntry[],
  rawSsid: string,
  password: string,
): { networks: WifiNetworkEntry[]; error: string | null } {
  const ssid = rawSsid.trim();
  if (!ssid) {
    return { networks, error: 'Enter a Wi-Fi network name (SSID).' };
  }
  if (ssid.length > 64) {
    return { networks, error: 'Keep Wi-Fi names under 64 characters.' };
  }

  const existingIndex = networks.findIndex(
    (n) => n.ssid.toLowerCase() === ssid.toLowerCase(),
  );
  if (existingIndex !== -1) {
    const updated = networks.map((n, idx) =>
      idx === existingIndex ? { ...n, ssid, password } : n,
    );
    return { networks: normalizeWifiPriorities(updated), error: null };
  }

  if (networks.length >= 10) {
    return { networks, error: 'You can save up to 10 Wi-Fi networks.' };
  }

  const nextEntry: WifiNetworkEntry = {
    id: `wifi-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    ssid,
    password: password.slice(0, 128),
    priority: networks.length + 1,
  };
  return {
    networks: normalizeWifiPriorities([...networks, nextEntry]),
    error: null,
  };
}

export function validateHotspotRedirectUrl(rawUrl: string): {
  url: string;
  error: string | null;
} {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { url: '', error: null };
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return {
        url: '',
        error: 'Redirect link must start with http:// or https://.',
      };
    }
    return { url: parsed.toString(), error: null };
  } catch {
    return {
      url: '',
      error: 'Enter a valid redirect link (e.g. http://192.168.4.1 or https://...).',
    };
  }
}

export function getPhaseDurationSeconds(state: Pick<PomodoroState, 'phase' | 'focusMinutes' | 'breakMinutes'>): number {
  return (state.phase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;
}

export function stepPomodoro(state: PomodoroState): {
  nextState: PomodoroState;
  completedPhase: PomodoroPhase | null;
} {
  if (!state.isRunning) {
    return { nextState: state, completedPhase: null };
  }
  if (state.secondsRemaining > 1) {
    return {
      nextState: {
        ...state,
        secondsRemaining: state.secondsRemaining - 1,
      },
      completedPhase: null,
    };
  }

  const nextPhase: PomodoroPhase = state.phase === 'focus' ? 'break' : 'focus';
  const nextDuration =
    (nextPhase === 'focus' ? state.focusMinutes : state.breakMinutes) * 60;

  return {
    nextState: {
      ...state,
      phase: nextPhase,
      secondsRemaining: nextDuration,
      isRunning: false,
    },
    completedPhase: state.phase,
  };
}

export function findDueAlarm(alarms: AlarmItem[], now: Date): AlarmItem | null {
  const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentHHMM = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;

  return (
    alarms.find(
      (alarm) =>
        alarm.enabled &&
        alarm.lastTriggeredDate !== todayKey &&
        alarm.time === currentHHMM,
    ) ?? null
  );
}

export function normalizeAlarmTimeInput(rawTime: string): string | null {
  const trimmed = rawTime.trim();
  if (!trimmed) return null;

  // Match 24h formats: "7:30", "07:30", "07:30:00"
  const match24 = /^(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?$/.exec(trimmed);
  if (match24) {
    const hours = Number(match24[1]);
    const minutes = Number(match24[2]);
    if (hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59) {
      return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
    }
    return null;
  }

  // Match 12h formats: "7:30 AM", "12:05 pm"
  const match12 = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(trimmed);
  if (match12) {
    let hours = Number(match12[1]);
    const minutes = Number(match12[2]);
    const meridiem = match12[3].toLowerCase();
    if (hours < 1 || hours > 12 || minutes < 0 || minutes > 59) {
      return null;
    }
    if (meridiem === 'pm' && hours !== 12) hours += 12;
    if (meridiem === 'am' && hours === 12) hours = 0;
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`;
  }

  return null;
}

export function to24HourTime(
  hour12: string | number,
  minute: string | number,
  period: 'AM' | 'PM',
): string | null {
  const h = Number(hour12);
  const m = Number(minute);
  if (!Number.isInteger(h) || h < 1 || h > 12) return null;
  if (!Number.isInteger(m) || m < 0 || m > 59) return null;
  let hours24 = h;
  if (period === 'PM' && h !== 12) hours24 += 12;
  if (period === 'AM' && h === 12) hours24 = 0;
  return `${String(hours24).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function addAlarmItem(
  alarms: AlarmItem[],
  time: string,
  rawLabel = '',
  tone: AlarmTone = 'chime',
  rampSeconds = 20,
): { alarms: AlarmItem[]; added: AlarmItem | null; error: string | null } {
  if (alarms.length >= MAX_ALARMS) {
    return { alarms, added: null, error: 'You can store up to 20 alarms on Nova.' };
  }
  const cleanTime = normalizeAlarmTimeInput(time);
  if (!cleanTime) {
    return { alarms, added: null, error: 'Pick a valid alarm time.' };
  }
  const cleanLabel = rawLabel.trim().replace(/\s+/g, ' ').slice(0, 32);
  const safeRamp = Math.max(0, Math.min(60, Math.round(rampSeconds)));
  const newAlarm: AlarmItem = {
    id: `alarm-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    time: cleanTime,
    label: cleanLabel || 'Alarm',
    enabled: true,
    tone,
    rampSeconds: safeRamp,
    lastTriggeredDate: null,
  };
  const next = [...alarms, newAlarm].sort((a, b) => a.time.localeCompare(b.time));
  return { alarms: next, added: newAlarm, error: null };
}

export function toggleAlarmItem(alarms: AlarmItem[], id: string): AlarmItem[] {
  return alarms.map((a) => (a.id === id ? { ...a, enabled: !a.enabled } : a));
}

export function deleteAlarmItem(alarms: AlarmItem[], id: string): AlarmItem[] {
  return alarms.filter((a) => a.id !== id);
}

export function findNextEnabledAlarm(
  alarms: AlarmItem[],
  now: Date,
): AlarmItem | null {
  const enabled = alarms
    .filter((a) => a.enabled && /^\d{2}:\d{2}$/.test(a.time))
    .sort((a, b) => a.time.localeCompare(b.time));
  if (enabled.length === 0) return null;

  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  const upcomingToday = enabled.find(
    (a) => parseTimeToMinutes(a.time) > nowMinutes,
  );
  return upcomingToday ?? enabled[0];
}

export function isNightDimWindow(
  now: Date,
  nightStartHHMM: string,
  nightEndHHMM: string,
): boolean {
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const startMin = parseTimeToMinutes(nightStartHHMM);
  const endMin = parseTimeToMinutes(nightEndHHMM);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return nowMin >= startMin && nowMin < endMin;
  }
  // Wraps across midnight (e.g. 22:00 -> 07:00)
  return nowMin >= startMin || nowMin < endMin;
}

export function computeEffectiveLcdBrightness(
  config: Esp32HardwareConfig,
  now: Date,
  idleSeconds = 0,
): number {
  if (!config.autoDimEnabled) {
    return config.dayBrightnessPct;
  }
  const inNight = isNightDimWindow(now, config.nightDimStart, config.nightDimEnd);
  const isIdle = idleSeconds >= config.idleDimSeconds;
  return inNight || isIdle ? config.nightBrightnessPct : config.dayBrightnessPct;
}

export function isDeviceOfflineBeyondThreshold(
  lastSeenAtIso: string | null,
  nowMs: number,
  thresholdSeconds: number,
  bluetoothMode: boolean,
  hotspotMode: boolean,
): boolean {
  if (!lastSeenAtIso || bluetoothMode || hotspotMode) return false;
  const lastSeenMs = new Date(lastSeenAtIso).getTime();
  if (!Number.isFinite(lastSeenMs) || lastSeenMs <= 0) return false;
  return nowMs - lastSeenMs >= thresholdSeconds * 1000;
}

export interface NovaEventReaction {
  message: string;
  category: Esp32SyncLogEntry['category'];
  endsFiringAlarm: boolean;
  /** The Nova stopped at the end of a Pomodoro phase and waits for a button press. */
  endsPomodoroPhase?: boolean;
}

/** Null means the app ignores the event (Bluetooth and hotspot exits are handled in App). */
export function describeNovaEvent(event: string | null): NovaEventReaction | null {
  switch (event) {
    case 'ALARM_RINGING':
      return { message: 'Alarm ringing on the Nova', category: 'alarm', endsFiringAlarm: false };
    case 'ALARM_DISMISSED':
      return { message: 'Alarm dismissed on the Nova', category: 'alarm', endsFiringAlarm: true };
    case 'ALARM_SNOOZED':
      return { message: 'Alarm snoozed on the Nova', category: 'alarm', endsFiringAlarm: true };
    case 'POMODORO_PHASE_DONE':
      return {
        message: 'Pomodoro phase finished on the Nova',
        category: 'pomodoro',
        endsFiringAlarm: false,
        endsPomodoroPhase: true,
      };
    default:
      return null;
  }
}

export function buildNaturalVoiceScript(params: {
  now: Date;
  schedule: ScheduleAnalysis;
  habits: HabitItem[];
  tasks: GoogleTaskItem[];
  briefing: BriefingData;
}): string {
  const { now, schedule, habits, tasks, briefing } = params;
  if (briefing.voiceScript && briefing.voiceScript.trim().length > 12) {
    return truncateForEsp32(briefing.voiceScript, 280);
  }

  const greeting = stripEmojisAndNormalize(getGreeting(now));
  const progress = calculateHabitProgress(habits);
  const openTasks = tasks.filter((t) => t.status === 'needsAction').length;

  const weatherSentence = briefing.weather
    ? `It is ${briefing.weather.tempC} degrees and ${stripEmojisAndNormalize(briefing.weather.condition).toLowerCase()} in ${stripEmojisAndNormalize(briefing.weather.location)}.`
    : 'Weather is syncing now.';

  const focusEvent = schedule.currentEvent ?? schedule.nextUpEvent;
  let scheduleSentence = 'Your calendar looks clear for the rest of the day.';
  if (focusEvent) {
    const cleanTitle = stripEmojisAndNormalize(focusEvent.title);
    if (schedule.currentEvent) {
      scheduleSentence = `You are in ${cleanTitle} until ${formatDisplayTime(focusEvent.endTime)}.`;
    } else {
      scheduleSentence = `Up next is ${cleanTitle} at ${formatDisplayTime(focusEvent.startTime)}.`;
    }
  }

  let workloadSentence = '';
  if (openTasks > 0 && progress.total > 0) {
    workloadSentence = `You have ${openTasks} open ${openTasks === 1 ? 'task' : 'tasks'} and ${progress.completed} of ${progress.total} habits done.`;
  } else if (openTasks > 0) {
    workloadSentence = `You have ${openTasks} open ${openTasks === 1 ? 'task' : 'tasks'} waiting on your list.`;
  } else if (progress.total > 0) {
    workloadSentence = `You have completed ${progress.completed} of ${progress.total} daily habits so far.`;
  }

  const raw = `${greeting}. ${weatherSentence} ${scheduleSentence} ${workloadSentence}`.trim();
  return truncateForEsp32(raw, 280);
}

/** A short summary built from the data itself, used when no AI briefing is available. */
export function buildLocalBriefing(params: {
  schedule: ScheduleAnalysis;
  habits: HabitItem[];
  tasks: GoogleTaskItem[];
  weather: BriefingWeather | null;
}): { summaryLine: string; highlights: string[] } {
  const { schedule, habits, tasks, weather } = params;

  let summaryLine = 'Nothing else on your calendar today.';
  if (schedule.currentEvent) {
    summaryLine = `You are in ${schedule.currentEvent.title} until ${formatDisplayTime(schedule.currentEvent.endTime)}.`;
  } else if (schedule.nextUpEvent) {
    summaryLine = `Next up is ${schedule.nextUpEvent.title} at ${formatDisplayTime(schedule.nextUpEvent.startTime)}.`;
  }

  const highlights: string[] = [];
  const left = schedule.remainingCount;
  if (left > 0) {
    highlights.push(`${left} ${left === 1 ? 'event' : 'events'} left on your calendar today`);
  }

  const openTasks = tasks.filter((t) => t.status === 'needsAction');
  if (openTasks.length > 0) {
    highlights.push(
      `${openTasks.length} open ${openTasks.length === 1 ? 'task' : 'tasks'}, starting with "${openTasks[0].title}"`,
    );
  }

  const progress = calculateHabitProgress(habits);
  if (progress.total > 0) {
    highlights.push(`${progress.completed} of ${progress.total} daily habits done`);
  }

  if (weather && typeof weather.precipChancePct === 'number' && weather.precipChancePct >= 40) {
    highlights.push(`${weather.precipChancePct}% chance of rain, so plan for an umbrella`);
  }

  return { summaryLine, highlights };
}

/** Weather word for the top LCD row, at most 5 letters. Keep in step with shortCondition in nova_core.cpp. */
export function shortCondition(condition: string): string {
  const c = stripEmojisAndNormalize(condition).toLowerCase();
  const has = (...words: string[]) => words.some((w) => c.includes(w));
  if (has('thunder')) return 'STORM';
  if (has('snow', 'sleet', 'ice', 'hail')) return 'SNOW';
  if (has('rain', 'drizzle', 'shower')) return 'RAIN';
  if (has('fog', 'mist', 'haze')) return 'FOG';
  if (has('cloud', 'overcast')) return has('partly', 'mainly') ? 'PCLDY' : 'CLOUD';
  if (has('clear', 'sunny')) return 'CLEAR';
  return c.split(' ')[0].slice(0, 5).toUpperCase();
}

export function buildEsp32Payload(params: {
  now: Date;
  schedule: ScheduleAnalysis;
  habits: HabitItem[];
  tasks?: GoogleTaskItem[];
  briefing: BriefingData;
  pomodoro?: PomodoroState;
  isAlarmFiring?: boolean;
  googleLinked?: boolean;
}): Esp32SummaryPayload {
  const {
    now,
    schedule,
    habits,
    tasks = [],
    briefing,
    pomodoro,
    isAlarmFiring = false,
    googleLinked = true,
  } = params;

  const progress = calculateHabitProgress(habits);
  const openTasks = tasks.filter((t) => t.status === 'needsAction').length;

  let line1 = '';
  let line2 = '';

  if (isAlarmFiring) {
    line1 = formatLcd16Line('*** WAKE UP! ***');
    line2 = formatLcd16Line('DISMISS FOR BRF');
  } else {
    const time24 = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    if (briefing.weather) {
      const condShort = shortCondition(briefing.weather.condition);
      line1 = formatLcd16Line(`${time24} ${briefing.weather.tempC}C ${condShort}`);
    } else {
      line1 = formatLcd16Line(`${time24} NOVA`);
    }

    const phaseMaxSeconds = pomodoro ? getPhaseDurationSeconds(pomodoro) : 0;
    if (pomodoro && (pomodoro.isRunning || pomodoro.secondsRemaining < phaseMaxSeconds)) {
      const phaseTag = pomodoro.phase === 'focus' ? 'FOCUS' : 'BREAK';
      line2 = formatLcd16Line(`${phaseTag} ${formatCountdown(pomodoro.secondsRemaining)}`);
    } else {
      const focusEvent = schedule.currentEvent ?? schedule.nextUpEvent;
      if (!googleLinked) {
        line2 = 'LINK GOOGLE';
      } else if (focusEvent) {
        line2 = formatLcd16Line(`${focusEvent.startTime} ${focusEvent.title}`);
      } else if (openTasks > 0) {
        line2 = formatLcd16Line(`TSK:${openTasks} HAB:${progress.completed}/${progress.total}`);
      } else if (progress.total === 0) {
        line2 = 'ALL CLEAR';
      } else {
        line2 = formatLcd16Line(`HABITS ${progress.completed}/${progress.total} OK`);
      }
    }
  }

  const voiceScript = buildNaturalVoiceScript({
    now,
    schedule,
    habits,
    tasks,
    briefing,
  });

  const makeField = (
    key: string,
    label: string,
    value: string,
    maxLength: number,
  ): Esp32Field => ({
    key,
    label,
    value,
    length: value.length,
    maxLength,
    withinLimit: value.length <= maxLength,
  });

  return {
    lcdLines: [line1, line2],
    fields: [
      makeField('lcd1', 'LCD Line 1 (16 cols)', line1, 16),
      makeField('lcd2', 'LCD Line 2 (16 cols)', line2, 16),
    ],
    voiceScript,
    voiceCharCount: voiceScript.length,
    voiceMaxChars: 280,
  };
}

export const BRIEFING_CACHE_TTL_MS = 2 * 60 * 60 * 1000;

export function getLocalDateKey(now: Date): string {
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

export function buildBriefingCacheKey(params: {
  uid: string;
  dateKey: string;
  locationMode: 'gps' | 'city';
  city: string;
  needs: string;
}): string {
  const cleanUid = params.uid.trim() || 'anon';
  const cleanCity = params.locationMode === 'city' ? params.city.trim().toLowerCase() : 'gps';
  const cleanNeeds = params.needs.trim().toLowerCase();
  return `${cleanUid}::${params.dateKey}::${params.locationMode}:${cleanCity}::${cleanNeeds}`;
}

export function isBriefingCacheValid(params: {
  cachedKey: string;
  expectedKey: string;
  savedAtMs: number;
  nowMs: number;
  ttlMs?: number;
}): boolean {
  const ttl = params.ttlMs ?? BRIEFING_CACHE_TTL_MS;
  if (!params.cachedKey || params.cachedKey !== params.expectedKey) return false;
  if (!Number.isFinite(params.savedAtMs) || params.savedAtMs <= 0) return false;
  const age = params.nowMs - params.savedAtMs;
  return age >= 0 && age < ttl;
}

export function addDaysToDateKey(date: Date, days: number): string {
  const shifted = new Date(date);
  shifted.setDate(shifted.getDate() + days);
  return getLocalDateKey(shifted);
}

export function formatDateKeyHeading(dateKey: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) return dateKey;
  const dt = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return formatHeaderDate(dt);
}

export function getScheduleDateRange(
  mode: ScheduleRangeMode,
  baseDate: Date = new Date(),
  customDateKey?: string,
): { start: Date; end: Date } {
  const makeBounds = (d: Date) => {
    const start = new Date(d);
    start.setHours(0, 0, 0, 0);
    const end = new Date(d);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  };

  if (mode === 'tomorrow') {
    const tomorrow = new Date(baseDate);
    tomorrow.setDate(tomorrow.getDate() + 1);
    return makeBounds(tomorrow);
  }

  if (mode === 'week') {
    const start = new Date(baseDate);
    start.setDate(start.getDate() + 1);
    start.setHours(0, 0, 0, 0);
    const end = new Date(baseDate);
    end.setDate(end.getDate() + 7);
    end.setHours(23, 59, 59, 999);
    return { start, end };
  }

  if (mode === 'date' && customDateKey) {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(customDateKey);
    if (match) {
      const picked = new Date(
        Number(match[1]),
        Number(match[2]) - 1,
        Number(match[3]),
      );
      if (!Number.isNaN(picked.getTime())) {
        return makeBounds(picked);
      }
    }
  }

  return makeBounds(baseDate);
}

export interface GroupedCalendarDay {
  dateKey: string;
  dateLabel: string;
  events: CalendarEvent[];
}

export function groupCalendarEventsByDate(
  events: CalendarEvent[],
  fallbackDateKey: string = getLocalDateKey(new Date()),
): GroupedCalendarDay[] {
  const buckets = new Map<string, CalendarEvent[]>();

  for (const event of events) {
    const key = event.dateKey || fallbackDateKey;
    const list = buckets.get(key) ?? [];
    list.push(event);
    buckets.set(key, list);
  }

  return Array.from(buckets.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([dateKey, dayEvents]) => ({
      dateKey,
      dateLabel: dayEvents[0]?.dateLabel || formatDateKeyHeading(dateKey),
      events: [...dayEvents].sort(
        (a, b) => parseTimeToMinutes(a.startTime) - parseTimeToMinutes(b.startTime),
      ),
    }));
}

export function createRandomNovaFlightPath(params: {
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  viewportWidth: number;
  viewportHeight: number;
  rng?: () => number;
}): {
  d: string;
  midX: number;
  midY: number;
} {
  const {
    startX,
    startY,
    endX,
    endY,
    viewportWidth,
    viewportHeight,
    rng = Math.random,
  } = params;

  const clampX = (x: number) => Math.max(28, Math.min(viewportWidth - 28, x));
  const clampArcY = (y: number) => Math.max(36, Math.min(viewportHeight - 20, y));

  const dir = rng() > 0.5 ? 1 : -1;
  const maxSwing = Math.min(viewportWidth * 0.34, 220);

  const cp1x = clampX(startX + dir * (maxSwing * (0.4 + rng() * 0.55)));
  const cp1y = clampArcY(
    endY < startY
      ? startY - (70 + rng() * 90)
      : startY - (60 + rng() * 90),
  );

  const secondDir = rng() > 0.3 ? dir : -dir;
  const cp2x = clampX(endX + secondDir * (maxSwing * (0.28 + rng() * 0.45)));
  const cp2y = clampArcY(
    endY < startY
      ? endY + (70 + rng() * 90)
      : endY - (130 + rng() * 100),
  );

  // Exact midpoint of cubic Bezier at t = 0.5
  const midX = 0.125 * startX + 0.375 * cp1x + 0.375 * cp2x + 0.125 * endX;
  const midY = 0.125 * startY + 0.375 * cp1y + 0.375 * cp2y + 0.125 * endY;

  const d = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${cp1x.toFixed(1)} ${cp1y.toFixed(1)}, ${cp2x.toFixed(1)} ${cp2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;

  return { d, midX, midY };
}

