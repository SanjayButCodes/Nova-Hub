import { INITIAL_HABITS } from '../data/mockData';
import type {
  AlarmItem,
  AlarmTone,
  AppSettings,
  BriefingData,
  Esp32HardwareConfig,
  HabitItem,
  HotspotConfig,
  HotspotRedirectMode,
  NovaTab,
  PushNotificationConfig,
  UserLocationPref,
  WifiNetworkEntry,
} from '../types/hub';
import {
  clampPomodoroMinutes,
  DEFAULT_BREAK_MINUTES,
  DEFAULT_FOCUS_MINUTES,
  getDefaultEsp32Config,
  getDefaultPushConfig,
  isBriefingCacheValid,
} from '../utils/deskLogic';

const STORAGE_KEYS = {
  habits: 'nova_hub_habits_v1',
  activeTab: 'nova_hub_tab_v4',
  legacyAlarm: 'nova_hub_alarm_v1',
  alarms: 'nova_hub_alarms_v2',
  pomodoroConfig: 'nova_hub_pomodoro_cfg_v1',
  locationPref: 'nova_hub_location_v1',
  briefingCache: 'nova_hub_briefing_cache_v1',
  appSettings: 'nova_hub_settings_v1',
  wifiListMeta: 'nova_hub_wifi_list_v1',
  hotspotMeta: 'nova_hub_hotspot_v1',
  esp32Config: 'nova_hub_esp32_cfg_v1',
  pushConfig: 'nova_hub_push_cfg_v1',
  briefingPreferences: 'nova_hub_briefing_prefs_v1',
} as const;

function safeReadJson<T>(key: string, fallback: T): T {
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeWriteJson<T>(key: string, value: T): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private mode failures
  }
}

export function loadHabits(): HabitItem[] {
  return safeReadJson<HabitItem[]>(STORAGE_KEYS.habits, INITIAL_HABITS);
}

export function saveHabits(habits: HabitItem[]): void {
  safeWriteJson(STORAGE_KEYS.habits, habits);
}

export function loadActiveTab(): NovaTab {
  const defaultTab: NovaTab =
    typeof window !== 'undefined' && window.innerWidth >= 768
      ? 'overview'
      : 'schedule';
  const saved = safeReadJson<NovaTab>(STORAGE_KEYS.activeTab, defaultTab);
  if (
    saved === 'overview' ||
    saved === 'schedule' ||
    saved === 'tasks' ||
    saved === 'essentials' ||
    saved === 'connectivity' ||
    saved === 'device'
  ) {
    return saved;
  }
  return defaultTab;
}

export function saveActiveTab(tab: NovaTab): void {
  safeWriteJson(STORAGE_KEYS.activeTab, tab);
}

function normalizeAlarmTone(raw: unknown): AlarmTone {
  if (
    raw === 'chime' ||
    raw === 'bell' ||
    raw === 'pulse' ||
    raw === 'birds' ||
    raw === 'classic'
  ) {
    return raw;
  }
  return 'chime';
}

export function loadAlarms(): AlarmItem[] {
  const savedList = safeReadJson<AlarmItem[] | null>(STORAGE_KEYS.alarms, null);
  if (Array.isArray(savedList)) {
    return savedList.map((item) => ({
      id: item.id || `alarm-${Math.random().toString(36).slice(2, 6)}`,
      time: item.time || '07:00',
      label: item.label || 'Alarm',
      enabled: Boolean(item.enabled),
      tone: normalizeAlarmTone(item.tone),
      rampSeconds:
        typeof item.rampSeconds === 'number' && Number.isFinite(item.rampSeconds)
          ? Math.max(0, Math.min(60, Math.round(item.rampSeconds)))
          : 20,
      lastTriggeredDate: item.lastTriggeredDate ?? null,
    }));
  }

  const legacy = safeReadJson<{
    enabled?: boolean;
    time?: string;
    lastTriggeredDate?: string | null;
  } | null>(STORAGE_KEYS.legacyAlarm, null);

  if (legacy && legacy.time) {
    return [
      {
        id: 'alarm-default-1',
        time: legacy.time,
        label: 'Wake up',
        enabled: Boolean(legacy.enabled),
        tone: 'chime',
        rampSeconds: 20,
        lastTriggeredDate: legacy.lastTriggeredDate ?? null,
      },
    ];
  }

  return [
    {
      id: 'alarm-default-1',
      time: '07:00',
      label: 'Wake up',
      enabled: false,
      tone: 'chime',
      rampSeconds: 20,
      lastTriggeredDate: null,
    },
  ];
}

export function saveAlarms(alarms: AlarmItem[]): void {
  safeWriteJson(STORAGE_KEYS.alarms, alarms);
}

export function loadPomodoroConfig(): { focusMinutes: number; breakMinutes: number } {
  const saved = safeReadJson<{ focusMinutes: number; breakMinutes: number }>(
    STORAGE_KEYS.pomodoroConfig,
    {
      focusMinutes: DEFAULT_FOCUS_MINUTES,
      breakMinutes: DEFAULT_BREAK_MINUTES,
    },
  );
  return {
    focusMinutes: clampPomodoroMinutes(saved.focusMinutes, DEFAULT_FOCUS_MINUTES, 90),
    breakMinutes: clampPomodoroMinutes(saved.breakMinutes, DEFAULT_BREAK_MINUTES, 30),
  };
}

export function savePomodoroConfig(config: {
  focusMinutes: number;
  breakMinutes: number;
}): void {
  safeWriteJson(STORAGE_KEYS.pomodoroConfig, config);
}

export function loadLocationPref(): UserLocationPref {
  const saved = safeReadJson<Partial<UserLocationPref>>(
    STORAGE_KEYS.locationPref,
    {},
  );
  return {
    mode: saved.mode === 'city' ? 'city' : 'gps',
    city: typeof saved.city === 'string' ? saved.city : '',
    lat: typeof saved.lat === 'number' ? saved.lat : undefined,
    lon: typeof saved.lon === 'number' ? saved.lon : undefined,
    needs:
      typeof saved.needs === 'string' && saved.needs.trim()
        ? saved.needs
        : 'Stay hydrated, protect focus blocks, keep streaks steady',
  };
}

export function saveLocationPref(pref: UserLocationPref): void {
  safeWriteJson(STORAGE_KEYS.locationPref, pref);
}

interface StoredBriefingCache {
  cacheKey: string;
  savedAtMs: number;
  briefing: BriefingData;
}

export function loadCachedBriefing(
  expectedKey: string,
  nowMs: number = Date.now(),
): BriefingData | null {
  const cached = safeReadJson<StoredBriefingCache | null>(
    STORAGE_KEYS.briefingCache,
    null,
  );
  if (!cached || !cached.briefing || cached.briefing.source !== 'ai') {
    return null;
  }
  if (
    !isBriefingCacheValid({
      cachedKey: cached.cacheKey,
      expectedKey,
      savedAtMs: cached.savedAtMs,
      nowMs,
    })
  ) {
    return null;
  }
  return cached.briefing;
}

export function saveCachedBriefing(
  cacheKey: string,
  briefing: BriefingData,
  savedAtMs: number = Date.now(),
): void {
  if (briefing.source !== 'ai') return;
  safeWriteJson<StoredBriefingCache>(STORAGE_KEYS.briefingCache, {
    cacheKey,
    savedAtMs,
    briefing,
  });
}

export function loadAppSettings(): AppSettings {
  const saved = safeReadJson<Partial<AppSettings>>(STORAGE_KEYS.appSettings, {});
  return {
    animationsEnabled:
      typeof saved.animationsEnabled === 'boolean' ? saved.animationsEnabled : true,
  };
}

export function saveAppSettings(settings: AppSettings): void {
  safeWriteJson(STORAGE_KEYS.appSettings, settings);
}

/**
 * Persists Wi-Fi SSID names and priority order without storing plaintext passwords in localStorage.
 */
export function loadWifiNetworksMeta(): WifiNetworkEntry[] {
  const saved = safeReadJson<Array<Partial<WifiNetworkEntry>>>(
    STORAGE_KEYS.wifiListMeta,
    [],
  );
  if (!Array.isArray(saved)) return [];
  return saved
    .filter((item) => typeof item?.ssid === 'string' && item.ssid.trim().length > 0)
    .map((item, idx) => ({
      id: typeof item.id === 'string' ? item.id : `wifi-${idx + 1}`,
      ssid: item.ssid!.trim(),
      password: '',
      priority: idx + 1,
    }));
}

export function saveWifiNetworksMeta(networks: WifiNetworkEntry[]): void {
  const stripped = networks.map((n, idx) => ({
    id: n.id,
    ssid: n.ssid,
    priority: idx + 1,
  }));
  safeWriteJson(STORAGE_KEYS.wifiListMeta, stripped);
}

export function loadHotspotConfigMeta(): HotspotConfig {
  const saved = safeReadJson<Partial<HotspotConfig>>(
    STORAGE_KEYS.hotspotMeta,
    {},
  );
  const savedUrl = typeof saved.redirectUrl === 'string' ? saved.redirectUrl.trim() : '';
  // Older saves only have a link, and the old default link was the Nova's own address.
  const ownPage = !savedUrl || /^http:\/\/192\.168\.4\.1\/?$/.test(savedUrl);
  let redirectMode: HotspotRedirectMode = ownPage ? 'default' : 'custom';
  if (saved.redirectMode === 'none' || saved.redirectMode === 'default') redirectMode = saved.redirectMode;
  else if (saved.redirectMode === 'custom' && savedUrl) redirectMode = 'custom';
  return {
    ssid: typeof saved.ssid === 'string' && saved.ssid.trim() ? saved.ssid : 'Nova-Hub',
    password: '',
    redirectMode,
    redirectUrl: redirectMode === 'custom' ? savedUrl : '',
  };
}

export function saveHotspotConfigMeta(config: HotspotConfig): void {
  safeWriteJson(STORAGE_KEYS.hotspotMeta, {
    ssid: config.ssid,
    redirectMode: config.redirectMode,
    redirectUrl: config.redirectUrl,
  });
}

function savedNumber(value: unknown, min: number, max: number, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
}

export function loadEsp32Config(): Esp32HardwareConfig {
  const defaults = getDefaultEsp32Config();
  const saved = safeReadJson<Partial<Esp32HardwareConfig>>(
    STORAGE_KEYS.esp32Config,
    {},
  );
  return {
    ntpServer:
      typeof saved.ntpServer === 'string' && saved.ntpServer.trim()
        ? saved.ntpServer.trim().slice(0, 64)
        : defaults.ntpServer,
    timezoneOffsetMinutes:
      typeof saved.timezoneOffsetMinutes === 'number' &&
      Number.isFinite(saved.timezoneOffsetMinutes)
        ? Math.max(-720, Math.min(840, Math.round(saved.timezoneOffsetMinutes)))
        : defaults.timezoneOffsetMinutes,
    watchdogTimeoutSeconds:
      typeof saved.watchdogTimeoutSeconds === 'number' &&
      Number.isFinite(saved.watchdogTimeoutSeconds)
        ? Math.max(10, Math.min(120, Math.round(saved.watchdogTimeoutSeconds)))
        : defaults.watchdogTimeoutSeconds,
    autoDimEnabled:
      typeof saved.autoDimEnabled === 'boolean'
        ? saved.autoDimEnabled
        : defaults.autoDimEnabled,
    nightDimStart:
      typeof saved.nightDimStart === 'string' &&
      /^[0-2]\d:[0-5]\d$/.test(saved.nightDimStart)
        ? saved.nightDimStart
        : defaults.nightDimStart,
    nightDimEnd:
      typeof saved.nightDimEnd === 'string' &&
      /^[0-2]\d:[0-5]\d$/.test(saved.nightDimEnd)
        ? saved.nightDimEnd
        : defaults.nightDimEnd,
    idleDimSeconds:
      typeof saved.idleDimSeconds === 'number' &&
      Number.isFinite(saved.idleDimSeconds)
        ? Math.max(10, Math.min(600, Math.round(saved.idleDimSeconds)))
        : defaults.idleDimSeconds,
    dayBrightnessPct:
      typeof saved.dayBrightnessPct === 'number' &&
      Number.isFinite(saved.dayBrightnessPct)
        ? Math.max(20, Math.min(100, Math.round(saved.dayBrightnessPct)))
        : defaults.dayBrightnessPct,
    nightBrightnessPct:
      typeof saved.nightBrightnessPct === 'number' &&
      Number.isFinite(saved.nightBrightnessPct)
        ? Math.max(5, Math.min(60, Math.round(saved.nightBrightnessPct)))
        : defaults.nightBrightnessPct,
    defaultTone: normalizeAlarmTone(saved.defaultTone),
    volumeRampEnabled:
      typeof saved.volumeRampEnabled === 'boolean'
        ? saved.volumeRampEnabled
        : defaults.volumeRampEnabled,
    rampSeconds:
      typeof saved.rampSeconds === 'number' && Number.isFinite(saved.rampSeconds)
        ? Math.max(0, Math.min(60, Math.round(saved.rampSeconds)))
        : defaults.rampSeconds,
    maxVolumePct:
      typeof saved.maxVolumePct === 'number' && Number.isFinite(saved.maxVolumePct)
        ? Math.max(20, Math.min(100, Math.round(saved.maxVolumePct)))
        : defaults.maxVolumePct,
    soundEnabled: typeof saved.soundEnabled === 'boolean' ? saved.soundEnabled : defaults.soundEnabled,
    soundClicks: typeof saved.soundClicks === 'boolean' ? saved.soundClicks : defaults.soundClicks,
    soundMessages: typeof saved.soundMessages === 'boolean' ? saved.soundMessages : defaults.soundMessages,
    soundReminders: typeof saved.soundReminders === 'boolean' ? saved.soundReminders : defaults.soundReminders,
    soundFocus: typeof saved.soundFocus === 'boolean' ? saved.soundFocus : defaults.soundFocus,
    soundTimer: typeof saved.soundTimer === 'boolean' ? saved.soundTimer : defaults.soundTimer,
    reminderLeadMinutes: savedNumber(saved.reminderLeadMinutes, 1, 30, defaults.reminderLeadMinutes),
    soundVolumePct: savedNumber(saved.soundVolumePct, 10, 100, defaults.soundVolumePct),
    focusVolumePct: savedNumber(saved.focusVolumePct, 5, 100, defaults.focusVolumePct),
  };
}

export function saveEsp32Config(config: Esp32HardwareConfig): void {
  safeWriteJson(STORAGE_KEYS.esp32Config, config);
}

export function loadPushConfig(): PushNotificationConfig {
  const defaults = getDefaultPushConfig();
  const saved = safeReadJson<Partial<PushNotificationConfig>>(
    STORAGE_KEYS.pushConfig,
    {},
  );
  return {
    remindersEnabled:
      typeof saved.remindersEnabled === 'boolean'
        ? saved.remindersEnabled
        : defaults.remindersEnabled,
    permissionState: defaults.permissionState,
  };
}

export function savePushConfig(config: PushNotificationConfig): void {
  safeWriteJson(STORAGE_KEYS.pushConfig, config);
}

export function loadBriefingPreferences(): string {
  const saved = safeReadJson<unknown>(STORAGE_KEYS.briefingPreferences, '');
  return typeof saved === 'string' ? saved.slice(0, 400) : '';
}

export function saveBriefingPreferences(text: string): void {
  safeWriteJson(STORAGE_KEYS.briefingPreferences, text);
}
