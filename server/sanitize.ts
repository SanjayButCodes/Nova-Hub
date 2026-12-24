import type {
  AlarmItem,
  AlarmTone,
  Esp32HardwareConfig,
  HabitItem,
  HotspotRedirectMode,
  HubState,
  PushNotificationConfig,
  UserLocationPref,
  WifiNetworkEntry,
} from '../src/types/hub';
import { clampPomodoroMinutes, getDefaultEsp32Config, MAX_ALARMS } from '../src/utils/deskLogic';
import type { StoredBriefing } from './store';
import { clampInt, isRecord, sanitizeText } from './util';

const TONES: ReadonlySet<string> = new Set(['chime', 'bell', 'pulse', 'birds', 'classic']);
const PERMISSIONS: ReadonlySet<string> = new Set(['default', 'granted', 'denied', 'unsupported']);
const HHMM = /^([01]\d|2[0-3]):[0-5]\d$/;

const MAX_HABITS = 30;
const MAX_WIFI_NETWORKS = 10;

export function sanitizeTone(val: unknown, fallback: AlarmTone = 'chime'): AlarmTone {
  return typeof val === 'string' && TONES.has(val) ? (val as AlarmTone) : fallback;
}

export function sanitizeTimezone(val: unknown): string {
  if (typeof val !== 'string' || !val || val.length > 64) return 'UTC';
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: val });
    return val;
  } catch {
    return 'UTC';
  }
}

export function sanitizeAlarms(raw: unknown, previous: AlarmItem[] = []): AlarmItem[] {
  if (!Array.isArray(raw)) return [];
  const lastTriggered = new Map(previous.map((a) => [a.id, a.lastTriggeredDate]));

  return raw.slice(0, MAX_ALARMS).map((entry, idx) => {
    const a = isRecord(entry) ? entry : {};
    const id = sanitizeText(a.id, 64) || `alarm-${idx + 1}`;
    const sentDate = sanitizeText(a.lastTriggeredDate, 16);
    return {
      id,
      time: typeof a.time === 'string' && HHMM.test(a.time) ? a.time : '07:00',
      label: sanitizeText(a.label, 32) || 'Alarm',
      enabled: Boolean(a.enabled),
      tone: sanitizeTone(a.tone),
      rampSeconds: clampInt(a.rampSeconds, 0, 60, 20),
      lastTriggeredDate: sentDate || (lastTriggered.get(id) ?? null),
    };
  });
}

export function sanitizeHabits(raw: unknown): HabitItem[] {
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_HABITS).map((entry, idx) => {
    const h = isRecord(entry) ? entry : {};
    return {
      id: sanitizeText(h.id, 64) || `habit-${idx + 1}`,
      title: sanitizeText(h.title, 60),
      streak: clampInt(h.streak, 0, 100000, 0),
      completedToday: Boolean(h.completedToday),
      lastCompletedDate:
        typeof h.lastCompletedDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(h.lastCompletedDate)
          ? h.lastCompletedDate
          : null,
      createdAt: sanitizeText(h.createdAt, 40),
    };
  });
}

const flag = (val: unknown, fallback: boolean) => (typeof val === 'boolean' ? val : fallback);

export function sanitizeEsp32Config(raw: unknown): Esp32HardwareConfig {
  const defaults = getDefaultEsp32Config();
  const cfg = isRecord(raw) ? raw : {};
  const time = (val: unknown, fallback: string) =>
    typeof val === 'string' && HHMM.test(val) ? val : fallback;

  return {
    ntpServer: sanitizeText(cfg.ntpServer, 64) || defaults.ntpServer,
    timezoneOffsetMinutes: clampInt(cfg.timezoneOffsetMinutes, -720, 840, defaults.timezoneOffsetMinutes),
    watchdogTimeoutSeconds: clampInt(cfg.watchdogTimeoutSeconds, 10, 120, defaults.watchdogTimeoutSeconds),
    autoDimEnabled: typeof cfg.autoDimEnabled === 'boolean' ? cfg.autoDimEnabled : defaults.autoDimEnabled,
    nightDimStart: time(cfg.nightDimStart, defaults.nightDimStart),
    nightDimEnd: time(cfg.nightDimEnd, defaults.nightDimEnd),
    idleDimSeconds: clampInt(cfg.idleDimSeconds, 10, 600, defaults.idleDimSeconds),
    dayBrightnessPct: clampInt(cfg.dayBrightnessPct, 20, 100, defaults.dayBrightnessPct),
    nightBrightnessPct: clampInt(cfg.nightBrightnessPct, 5, 60, defaults.nightBrightnessPct),
    defaultTone: sanitizeTone(cfg.defaultTone, defaults.defaultTone),
    volumeRampEnabled:
      typeof cfg.volumeRampEnabled === 'boolean' ? cfg.volumeRampEnabled : defaults.volumeRampEnabled,
    rampSeconds: clampInt(cfg.rampSeconds, 0, 60, defaults.rampSeconds),
    maxVolumePct: clampInt(cfg.maxVolumePct, 20, 100, defaults.maxVolumePct),
    soundEnabled: flag(cfg.soundEnabled, defaults.soundEnabled),
    soundClicks: flag(cfg.soundClicks, defaults.soundClicks),
    soundMessages: flag(cfg.soundMessages, defaults.soundMessages),
    soundReminders: flag(cfg.soundReminders, defaults.soundReminders),
    soundFocus: flag(cfg.soundFocus, defaults.soundFocus),
    soundTimer: flag(cfg.soundTimer, defaults.soundTimer),
    reminderLeadMinutes: clampInt(cfg.reminderLeadMinutes, 1, 30, defaults.reminderLeadMinutes),
    soundVolumePct: clampInt(cfg.soundVolumePct, 10, 100, defaults.soundVolumePct),
    focusVolumePct: clampInt(cfg.focusVolumePct, 5, 100, defaults.focusVolumePct),
  };
}

export function sanitizeRedirectUrl(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) return '';
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    return parsed.toString().slice(0, 256);
  } catch {
    return '';
  }
}

/** Settings saved before the mode existed only have a link: a link means "custom", none means the default page. */
export function sanitizeRedirectMode(raw: unknown, cleanUrl: string): HotspotRedirectMode {
  if (raw === 'none') return 'none';
  if (raw === 'default') return 'default';
  return cleanUrl ? 'custom' : 'default';
}

function sanitizeLocationPref(raw: unknown): UserLocationPref {
  const loc = isRecord(raw) ? raw : {};
  const lat = typeof loc.lat === 'number' && Number.isFinite(loc.lat) ? loc.lat : undefined;
  const lon = typeof loc.lon === 'number' && Number.isFinite(loc.lon) ? loc.lon : undefined;
  return {
    mode: loc.mode === 'city' ? 'city' : 'gps',
    city: sanitizeText(loc.city, 80),
    needs: sanitizeText(loc.needs, 240),
    lat: lat === undefined ? undefined : Math.max(-90, Math.min(90, lat)),
    lon: lon === undefined ? undefined : Math.max(-180, Math.min(180, lon)),
  };
}

function sanitizeWifiMeta(raw: unknown): WifiNetworkEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .slice(0, MAX_WIFI_NETWORKS)
    .map((entry, idx) => {
      const w = isRecord(entry) ? entry : {};
      return {
        id: sanitizeText(w.id, 64) || `wifi-${idx + 1}`,
        ssid: sanitizeText(w.ssid, 64),
        // Wi-Fi passwords are never stored on the server.
        password: '',
        priority: idx + 1,
      };
    })
    .filter((w) => w.ssid);
}

function sanitizePushAlerts(raw: unknown): PushNotificationConfig {
  const p = isRecord(raw) ? raw : {};
  return {
    remindersEnabled: typeof p.remindersEnabled === 'boolean' ? p.remindersEnabled : true,
    permissionState:
      typeof p.permissionState === 'string' && PERMISSIONS.has(p.permissionState)
        ? (p.permissionState as PushNotificationConfig['permissionState'])
        : 'default',
  };
}

export const MAX_BRIEFING_PREFERENCES = 400;

/** Plain text only: no control characters, no angle-bracket runs (they could fake a prompt delimiter). */
export function sanitizeBriefingPreferences(val: unknown): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff]/g, ' ')
    .replace(/<{2,}|>{2,}/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_BRIEFING_PREFERENCES)
    .trim();
}

export function emptyHubState(timezone = 'UTC'): HubState {
  return {
    alarms: [],
    pomodoro: {
      phase: 'focus',
      focusMinutes: 25,
      breakMinutes: 5,
      secondsRemaining: 25 * 60,
      isRunning: false,
    },
    habits: [],
    locationPref: { mode: 'gps', city: '', needs: '' },
    appSettings: { animationsEnabled: true },
    wifiNetworksMeta: [],
    hotspotMeta: { ssid: 'Nova-Hub', redirectUrl: '', redirectMode: 'default' },
    esp32Config: sanitizeEsp32Config({}),
    pushAlerts: { remindersEnabled: true, permissionState: 'default' },
    timezone,
    briefingPreferences: '',
  };
}

/** Cleans whatever the browser sent. Returns null when it is not an object. */
export function sanitizeHubState(raw: unknown, previous: HubState | null = null): HubState | null {
  if (!isRecord(raw)) return null;

  const pomodoro = isRecord(raw.pomodoro) ? raw.pomodoro : {};
  const hotspot = isRecord(raw.hotspotMeta) ? raw.hotspotMeta : {};
  const settings = isRecord(raw.appSettings) ? raw.appSettings : {};

  return {
    alarms: sanitizeAlarms(raw.alarms, previous?.alarms),
    pomodoro: {
      phase: pomodoro.phase === 'break' ? 'break' : 'focus',
      focusMinutes: clampPomodoroMinutes(Number(pomodoro.focusMinutes), 25, 90),
      breakMinutes: clampPomodoroMinutes(Number(pomodoro.breakMinutes), 5, 30),
      secondsRemaining: clampInt(pomodoro.secondsRemaining, 0, 5400, 0),
      isRunning: Boolean(pomodoro.isRunning),
    },
    habits: sanitizeHabits(raw.habits),
    locationPref: sanitizeLocationPref(raw.locationPref),
    appSettings: { animationsEnabled: settings.animationsEnabled !== false },
    wifiNetworksMeta: sanitizeWifiMeta(raw.wifiNetworksMeta),
    hotspotMeta: {
      ssid: sanitizeText(hotspot.ssid, 32) || 'Nova-Hub',
      redirectUrl: sanitizeRedirectUrl(hotspot.redirectUrl),
      redirectMode: sanitizeRedirectMode(hotspot.redirectMode, sanitizeRedirectUrl(hotspot.redirectUrl)),
    },
    esp32Config: sanitizeEsp32Config(raw.esp32Config),
    pushAlerts: sanitizePushAlerts(raw.pushAlerts),
    timezone: sanitizeTimezone(raw.timezone),
    briefingPreferences: sanitizeBriefingPreferences(raw.briefingPreferences),
  };
}

export function sanitizeBriefing(raw: unknown): StoredBriefing | null {
  if (!isRecord(raw)) return null;
  const list = (val: unknown, maxItems: number, maxLen: number) =>
    Array.isArray(val) ? val.map((x) => sanitizeText(x, maxLen)).filter(Boolean).slice(0, maxItems) : [];

  const voiceScript = sanitizeText(raw.voiceScript, 265);
  const summaryLine = sanitizeText(raw.summaryLine, 180);
  if (!voiceScript && !summaryLine) return null;

  return {
    summaryLine,
    highlights: list(raw.highlights, 4, 180),
    tips: list(raw.tips, 4, 160),
    voiceScript,
    updatedAt: new Date().toISOString(),
  };
}
