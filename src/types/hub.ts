export type NovaTab = 'overview' | 'schedule' | 'tasks' | 'essentials' | 'connectivity' | 'device';

export type ScheduleRangeMode = 'today' | 'tomorrow' | 'week' | 'date';

export interface CalendarEvent {
  id: string;
  title: string;
  startTime: string; // "HH:MM" 24-hour format
  endTime: string;   // "HH:MM" 24-hour format
  dateKey?: string;  // "YYYY-MM-DD" local date
  dateLabel?: string; // e.g. "Fri, Dec 18"
  location?: string;
  category: 'meeting' | 'focus' | 'personal';
  isAllDay?: boolean;
  htmlLink?: string;
}

export type EventTimingStatus = 'past' | 'current' | 'upcoming';

export interface AnnotatedCalendarEvent extends CalendarEvent {
  startMinutes: number;
  endMinutes: number;
  status: EventTimingStatus;
  isNextUp: boolean;
}

export interface ScheduleAnalysis {
  events: AnnotatedCalendarEvent[];
  currentEvent: AnnotatedCalendarEvent | null;
  nextUpEvent: AnnotatedCalendarEvent | null;
  remainingCount: number;
  completedCount: number;
}

export interface GoogleTaskList {
  id: string;
  title: string;
}

export interface GoogleTaskItem {
  id: string;
  title: string;
  notes?: string;
  status: 'needsAction' | 'completed';
  due?: string;
  updated?: string;
  taskListId: string;
}

export type PendingTaskMutation =
  | { type: 'create'; taskListId: string; title: string; notes?: string }
  | { type: 'toggle'; taskListId: string; task: GoogleTaskItem; nextStatus: 'needsAction' | 'completed' }
  | { type: 'delete'; taskListId: string; task: GoogleTaskItem };

export interface HabitItem {
  id: string;
  title: string;
  streak: number;
  completedToday: boolean;
  /** Local date (YYYY-MM-DD) the habit was last ticked; lets "today" reset overnight. */
  lastCompletedDate?: string | null;
  createdAt: string;
}

export interface HabitProgress {
  completed: number;
  total: number;
  percentage: number;
}

export interface BriefingWeather {
  tempC: number;
  feelsLikeC?: number;
  humidityPct?: number;
  condition: string;
  highC: number;
  lowC: number;
  location: string;
  windKmh: number;
  precipChancePct?: number;
  lat?: number;
  lon?: number;
}

export interface BriefingData {
  id: string;
  weather: BriefingWeather | null;
  summaryLine?: string;
  highlights: string[];
  tips: string[];
  voiceScript?: string;
  source: 'ai' | 'weather-only' | 'loading';
  updatedAt: string;
}

export interface UserLocationPref {
  mode: 'gps' | 'city';
  city: string;
  lat?: number;
  lon?: number;
  needs: string;
}

export interface WifiNetworkEntry {
  id: string;
  ssid: string;
  password: string;
  priority: number;
}

/** What a phone sees after joining the hotspot: the Nova's own offline page, a link, or nothing. */
export type HotspotRedirectMode = 'default' | 'custom' | 'none';

export interface HotspotConfig {
  ssid: string;
  password: string;
  redirectMode: HotspotRedirectMode;
  /** Only used when redirectMode is "custom". */
  redirectUrl: string;
}

export interface AppSettings {
  animationsEnabled: boolean;
}

export type PomodoroPhase = 'focus' | 'break';

export interface PomodoroState {
  phase: PomodoroPhase;
  focusMinutes: number;
  breakMinutes: number;
  secondsRemaining: number;
  isRunning: boolean;
}

export type AlarmTone = 'chime' | 'bell' | 'pulse' | 'birds' | 'classic';

export interface AlarmItem {
  id: string;
  time: string; // "HH:MM"
  label: string;
  enabled: boolean;
  tone: AlarmTone;
  rampSeconds: number; // 0 = instant, 10..60 = gradual volume ramp-up seconds
  lastTriggeredDate: string | null; // "YYYY-MM-DD"
}

export interface Esp32HardwareConfig {
  ntpServer: string;
  timezoneOffsetMinutes: number;
  watchdogTimeoutSeconds: number;
  autoDimEnabled: boolean;
  nightDimStart: string; // "HH:MM"
  nightDimEnd: string;   // "HH:MM"
  idleDimSeconds: number;
  dayBrightnessPct: number;
  nightBrightnessPct: number;
  defaultTone: AlarmTone;
  volumeRampEnabled: boolean;
  rampSeconds: number;
  maxVolumePct: number;
  /** Sounds besides the alarms. soundEnabled mutes all of them; alarms always ring. */
  soundEnabled: boolean;
  soundClicks: boolean;
  soundMessages: boolean;
  soundReminders: boolean;
  soundFocus: boolean;
  soundTimer: boolean;
  reminderLeadMinutes: number;
  soundVolumePct: number;
  focusVolumePct: number;
}

export interface PushNotificationConfig {
  remindersEnabled: boolean;
  permissionState: 'default' | 'granted' | 'denied' | 'unsupported';
}

export interface Esp32SyncLogEntry {
  id: string;
  message: string;
  timestamp: string; // ISO string
  category:
    | 'briefing'
    | 'schedule'
    | 'tasks'
    | 'pomodoro'
    | 'alarm'
    | 'periodic'
    | 'connectivity'
    | 'hardware'
    | 'alerts';
}

export type Esp32CommandType =
  | 'WIFI_CONNECT'
  | 'WIFI_PROFILES_SYNC'
  | 'BLUETOOTH_MODE'
  | 'HOTSPOT_MODE'
  | 'POMODORO_CONFIG'
  | 'POMODORO_START'
  | 'POMODORO_PAUSE'
  | 'POMODORO_RESET'
  | 'POMODORO_SWITCH_PHASE'
  | 'ALARM_ADD'
  | 'ALARM_TOGGLE'
  | 'ALARM_DELETE'
  | 'ALARM_TRIGGER'
  | 'ALARM_DISMISS'
  | 'SYNC_ALARMS'
  | 'ESP32_CONFIG_SYNC'
  | 'SYNC_SCHEDULE'
  | 'SYNC_TASKS_HABITS'
  | 'SYNC_BRIEFING'
  | 'PERIODIC_SYNC'
  | 'PUSH_FULL_STATE'
  | 'LCD_MESSAGE'
  | 'FIRMWARE_UPDATE';

export interface Esp32BackendCommand {
  id: string;
  timestamp: string;
  command: Esp32CommandType;
  payload: Record<string, unknown>;
}

export type FirmwareUpdateState = 'idle' | 'queued' | 'running' | 'ok' | 'failed';

export interface FirmwareUpdateStatus {
  state: FirmwareUpdateState;
  targetVersion: string | null;
  error: string | null;
  /** ISO time of the last change. */
  at: string | null;
}

/** The firmware image stored on the server for over-the-air updates. */
export interface FirmwareInfo {
  available: boolean;
  version: string | null;
  size: number;
  sha256: string | null;
  uploadedAt: string | null;
  notes: string | null;
}

export interface NovaDeviceStatus {
  connectedWifi: string | null;
  pendingWifiSsid: string | null;
  wifiConnected: boolean;
  bluetoothMode: boolean;
  hotspotMode: boolean;
  hotspotSsid: string | null;
  hotspotRedirectUrl: string | null;
  isOnline: boolean;
  ntpSynced: boolean;
  storedAlarmCount: number;
  lastEvent: string | null;
  lastEventAt: string | null;
  lastSeenAt: string | null;
  /** Version the Nova reported in its last sync (max 16 chars). */
  firmwareVersion: string | null;
  firmwareUpdate: FirmwareUpdateStatus;
}

export interface Esp32Field {
  key: string;
  label: string;
  value: string;
  length: number;
  maxLength: number;
  withinLimit: boolean;
}

export interface Esp32SummaryPayload {
  lcdLines: [string, string];
  fields: Esp32Field[];
  voiceScript: string;
  voiceCharCount: number;
  voiceMaxChars: number;
}

export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

export interface SessionInfo {
  user: AuthUser | null;
  googleLinked: boolean;
  googleConfigured: boolean;
  demo: boolean;
  /** The server has a Gemini API key, so AI briefings are available. */
  aiBriefing: boolean;
}

/** Everything the server remembers for the signed-in user (no Wi-Fi passwords). */
export interface HubState {
  alarms: AlarmItem[];
  pomodoro: PomodoroState;
  habits: HabitItem[];
  locationPref: UserLocationPref;
  appSettings: AppSettings;
  wifiNetworksMeta: WifiNetworkEntry[];
  hotspotMeta: { ssid: string; redirectUrl: string; redirectMode: HotspotRedirectMode };
  esp32Config: Esp32HardwareConfig;
  pushAlerts: PushNotificationConfig;
  /** IANA time zone of the browser, e.g. "Asia/Kolkata". Used for "today" on the server. */
  timezone: string;
  /** Free text (max 400 chars) that steers the style and focus of AI briefings. */
  briefingPreferences: string;
}

export interface DeviceInfo {
  deviceToken: string;
  serverUrl: string;
  /** Addresses of this computer on the local network, e.g. http://192.168.1.20:3000 */
  lanUrls: string[];
}

/** Compact, ASCII-only data the ESP32 downloads and shows on its LCD / speaks. */
export interface DeviceSnapshot {
  dateKey: string;
  timezone: string;
  /** Minutes the user's wall clock is ahead of UTC right now (daylight saving included). */
  utcOffsetMinutes: number;
  googleLinked: boolean;
  events: Array<{ start: string; end: string; title: string; allDay: boolean }>;
  tasks: { open: number; top: string[] };
  habits: { done: number; total: number; todo: string[] };
  weather: {
    tempC: number;
    feelsLikeC: number | null;
    condition: string;
    highC: number;
    lowC: number;
    rainPct: number | null;
    windKmh: number;
    location: string;
  } | null;
  briefing: string;
  alarms: Array<{
    id: string;
    time: string;
    label: string;
    enabled: boolean;
    tone: AlarmTone;
    rampSeconds: number;
  }>;
  pomodoro: { focusMinutes: number; breakMinutes: number };
  config: Esp32HardwareConfig;
}
