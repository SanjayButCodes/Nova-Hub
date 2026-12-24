import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { BellOff, Search, UploadCloud } from 'lucide-react';
import { BriefingCard } from './components/BriefingCard';
import { BottomLiquidDock } from './components/BottomLiquidDock';
import { CommandPalette } from './components/CommandPalette';
import { DesktopSidebar } from './components/DesktopSidebar';
import { Esp32PreviewCard } from './components/Esp32PreviewCard';
import { GoogleTasksCard } from './components/GoogleTasksCard';
import { HabitsCard } from './components/HabitsCard';
import { MotionProvider, usePrefersReducedMotion } from './components/motion';
import { NovaConnectivityCard } from './components/NovaConnectivityCard';
import {
  NovaUploadPlaneOverlay,
  type NovaFlightChip,
  type NovaFlightSummary,
} from './components/NovaUploadPlaneOverlay';
import { PomodoroAlarmCard } from './components/PomodoroAlarmCard';
import { QuickAddFab } from './components/QuickAddFab';
import { ScheduleCard } from './components/ScheduleCard';
import { SettingsSheet } from './components/SettingsSheet';
import { SignedOutConnectView } from './components/SignedOutConnectView';
import { StatusBanner } from './components/StatusBanner';
import { TaskConfirmDialog } from './components/TaskConfirmDialog';
import { TodayHero } from './components/TodayHero';
import { ToastHost, type ToastData } from './components/ToastHost';
import { TopHeader } from './components/TopHeader';
import {
  AiBriefingDisabledError,
  AiBriefingUnavailableError,
  detectBrowserCoordinates,
  fetchLiveWeather,
  generatePersonalizedBriefing,
} from './services/briefingService';
import {
  dispatchEsp32Command,
  fetchNovaDeviceStatus,
} from './services/esp32CommandBridge';
import {
  AUTH_EVENT,
  fetchSession,
  reconnectGoogle,
  signOut,
  startGoogleSignIn,
  takeAuthErrorNotice,
  type AuthEventDetail,
} from './services/auth';
import { isNativeApp } from './services/api';
import { syncNativeSchedule } from './native/nativeNotifications';
import { currentTimeZone, onAppResume } from './native/lifecycle';
import { buildWidgetPayload, pushWidgetData } from './native/widget';
import { BACK_EVENT, NAVIGATE_EVENT, type NavigateDetail } from './native/events';
import { requestBrowserAlerts, showNovaNotification } from './services/notifications';
import { fetchRemoteState, saveRemoteState } from './services/stateSync';
import {
  createGoogleTask,
  deleteGoogleTask,
  fetchCalendarEventsForRange,
  fetchTaskLists,
  fetchTasksForList,
  fetchTodayCalendarEvents,
  updateGoogleTaskStatus,
  WorkspaceAuthError,
} from './services/googleWorkspace';
import {
  loadActiveTab,
  loadAlarms,
  loadAppSettings,
  loadBriefingPreferences,
  loadCachedBriefing,
  loadEsp32Config,
  loadHabits,
  loadHotspotConfigMeta,
  loadLocationPref,
  loadPomodoroConfig,
  loadPushConfig,
  loadWifiNetworksMeta,
  saveActiveTab,
  saveAlarms,
  saveAppSettings,
  saveBriefingPreferences,
  saveCachedBriefing,
  saveEsp32Config,
  saveHabits,
  saveHotspotConfigMeta,
  saveLocationPref,
  savePomodoroConfig,
  savePushConfig,
  saveWifiNetworksMeta,
} from './services/storageService';
import type {
  AlarmItem,
  AlarmTone,
  AppSettings,
  AuthUser,
  BriefingData,
  BriefingWeather,
  CalendarEvent,
  Esp32CommandType,
  Esp32HardwareConfig,
  Esp32SyncLogEntry,
  GoogleTaskItem,
  GoogleTaskList,
  HabitItem,
  HotspotConfig,
  HubState,
  NovaDeviceStatus,
  NovaTab,
  PendingTaskMutation,
  PomodoroPhase,
  PomodoroState,
  PushNotificationConfig,
  ScheduleRangeMode,
  UserLocationPref,
  WifiNetworkEntry,
} from './types/hub';
import {
  addAlarmItem,
  addDaysToDateKey,
  addHabitItem,
  analyzeSchedule,
  buildBriefingCacheKey,
  buildEsp32Payload,
  buildLocalBriefing,
  calculateHabitProgress,
  deleteAlarmItem,
  deleteHabitItem,
  describeNovaEvent,
  findDueAlarm,
  findNextEnabledAlarm,
  formatDisplayTime,
  formatHeaderDate,
  formatShortClock,
  getGreeting,
  getLocalDateKey,
  getPhaseDurationSeconds,
  getScheduleDateRange,
  isDeviceOfflineBeyondThreshold,
  normalizeWifiPriorities,
  parseTimeToMinutes,
  rolloverHabits,
  toggleAlarmItem,
  toggleHabitItem,
} from './utils/deskLogic';
import {
  BRIEFING_FALLBACK_MESSAGE,
  friendlyErrorMessage,
  isNetworkError,
} from './utils/friendlyError';
import type { PaletteAction } from './utils/quickAdd';
import { clampBriefingPreferences } from './utils/briefingPrefs';
import { isUpdateBusy } from './utils/firmware';
import { haptic } from './utils/haptic';
import { createBrowserSettingsNav, type SettingsSectionId } from './utils/settingsNav';
import { applyTheme, loadThemePref, resolveTheme, saveThemePref, type ThemePref } from './utils/theme';
import {
  BRIEFING_REFRESH_COOLDOWN_MS,
  cooldownSecondsLeft,
  restoreAtIndex,
  restoreSortedByTime,
  swipeTargetTab,
} from './utils/today';

const BROWSER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';

export default function App() {
  const [now, setNow] = useState<Date>(() => new Date());

  // Sign-in state: the server keeps the Google login, this browser only holds a session cookie.
  const [isCheckingAuth, setIsCheckingAuth] = useState(true);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [googleLinked, setGoogleLinked] = useState(false);
  const [googleConfigured, setGoogleConfigured] = useState(true);
  const [aiEnabled, setAiEnabled] = useState(false);
  const aiEnabledRef = useRef(false);
  aiEnabledRef.current = aiEnabled;
  const [isDemo, setIsDemo] = useState(false);
  const [isLoggingIn, setIsLoggingIn] = useState(false);
  const [authNotice, setAuthNotice] = useState<string | null>(() => takeAuthErrorNotice());
  const [sessionNonce, setSessionNonce] = useState(0);

  // Responsive desktop vs mobile workspace tracking
  const [isDesktop, setIsDesktop] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 768 : true,
  );
  const [activeTab, setActiveTab] = useState<NovaTab>(() => loadActiveTab());

  // App Settings (plane animations toggle persisted locally)
  const [appSettings, setAppSettings] = useState<AppSettings>(() =>
    loadAppSettings(),
  );
  const prefersReducedMotion = usePrefersReducedMotion();
  const motionOn = appSettings.animationsEnabled && !prefersReducedMotion;

  // Live Google Calendar State
  const [calendarEvents, setCalendarEvents] = useState<CalendarEvent[]>([]);
  const [laterEvents, setLaterEvents] = useState<CalendarEvent[]>([]);
  const [scheduleRangeMode, setScheduleRangeMode] = useState<ScheduleRangeMode>('today');
  const [selectedScheduleDate, setSelectedScheduleDate] = useState<string>(() =>
    getLocalDateKey(new Date()),
  );
  const [calendarLoading, setCalendarLoading] = useState(false);
  const [calendarError, setCalendarError] = useState<string | null>(null);
  const [calendarSyncedAt, setCalendarSyncedAt] = useState<string>(() =>
    new Date().toISOString(),
  );

  // Live Google Tasks State
  const [taskLists, setTaskLists] = useState<GoogleTaskList[]>([]);
  const [selectedTaskListId, setSelectedTaskListId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<GoogleTaskItem[]>([]);
  const [tasksLoading, setTasksLoading] = useState(false);
  const [tasksError, setTasksError] = useState<string | null>(null);
  const [pendingTaskMutation, setPendingTaskMutation] =
    useState<PendingTaskMutation | null>(null);
  const [isMutatingTask, setIsMutatingTask] = useState(false);

  // Personal Habits, Location/Weather & AI Briefing State
  const [habits, setHabits] = useState<HabitItem[]>(() => loadHabits());
  const [locationPref, setLocationPref] = useState<UserLocationPref>(() =>
    loadLocationPref(),
  );
  const [briefing, setBriefing] = useState<BriefingData>(() => ({
    id: 'live-briefing',
    weather: null,
    highlights: [],
    tips: [],
    source: 'loading',
    updatedAt: new Date().toISOString(),
  }));
  const [briefingError, setBriefingError] = useState<string | null>(null);
  const [isRefreshingBriefing, setIsRefreshingBriefing] = useState(false);

  // Pomodoro (with custom limits) & Multi-Alarm State
  const [pomodoro, setPomodoro] = useState<PomodoroState>(() => {
    const cfg = loadPomodoroConfig();
    return {
      phase: 'focus',
      focusMinutes: cfg.focusMinutes,
      breakMinutes: cfg.breakMinutes,
      secondsRemaining: cfg.focusMinutes * 60,
      isRunning: false,
    };
  });
  const [alarms, setAlarms] = useState<AlarmItem[]>(() => loadAlarms());
  const [firingAlarmId, setFiringAlarmId] = useState<string | null>(null);

  // Hardware Watchdog, Auto-Dim & Sound Config + Browser Alerts State
  const [esp32Config, setEsp32Config] = useState<Esp32HardwareConfig>(() =>
    loadEsp32Config(),
  );
  const [pushConfig, setPushConfig] = useState<PushNotificationConfig>(() =>
    loadPushConfig(),
  );
  const [pushStatusNotice, setPushStatusNotice] = useState<string | null>(null);
  const [alertToast, setAlertToast] = useState<ToastData | null>(null);

  // Theme: auto follows the operating system.
  const [themePref, setThemePref] = useState<ThemePref>(() => loadThemePref());
  const [systemDark, setSystemDark] = useState<boolean>(() =>
    typeof window !== 'undefined' && window.matchMedia
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
      : false,
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSectionId | null>(null);
  const [briefingPreferences, setBriefingPreferences] = useState<string>(() => loadBriefingPreferences());
  const [lastBriefingTapMs, setLastBriefingTapMs] = useState<number | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');
  const swipeStartRef = useRef<{ x: number; y: number } | null>(null);

  // Nova Connectivity State (Prioritized Wi-Fi list, Bluetooth, Hotspot)
  const [wifiNetworks, setWifiNetworks] = useState<WifiNetworkEntry[]>(() =>
    loadWifiNetworksMeta(),
  );
  const [hotspotConfig, setHotspotConfig] = useState<HotspotConfig>(() =>
    loadHotspotConfigMeta(),
  );

  // Live Nova Sync Activity & Device Status
  const [esp32Logs, setEsp32Logs] = useState<Esp32SyncLogEntry[]>([]);
  const [lastPeriodicSyncAt, setLastPeriodicSyncAt] = useState<string | null>(null);
  const [novaStatus, setNovaStatus] = useState<NovaDeviceStatus>(() => ({
    connectedWifi: null,
    pendingWifiSsid: null,
    wifiConnected: false,
    bluetoothMode: false,
    hotspotMode: false,
    hotspotSsid: null,
    hotspotRedirectUrl: null,
    isOnline: false,
    ntpSynced: false,
    storedAlarmCount: loadAlarms().length,
    lastEvent: null,
    lastEventAt: null,
    lastSeenAt: null,
    firmwareVersion: null,
    firmwareUpdate: { state: 'idle', targetVersion: null, error: null, at: null },
  }));
  const [novaFlight, setNovaFlight] = useState<NovaFlightSummary | null>(null);
  const [serverReachable, setServerReachable] = useState(true);
  const [sessionEnded, setSessionEnded] = useState(false);
  const [novaArrivedKey, setNovaArrivedKey] = useState(0);
  const flightSeqRef = useRef(0);
  const lastProcessedEventAtRef = useRef<string | null>(null);
  const latestNovaStatusRef = useRef(novaStatus);
  useEffect(() => {
    latestNovaStatusRef.current = novaStatus;
  }, [novaStatus]);

  // Settings saved on the server, plus notification deduplication refs
  const stateLoadedRef = useRef(false);
  const stateRevRef = useRef<number | null>(null);
  const timezoneSyncedRef = useRef(false);
  const applyingRemoteStateRef = useRef(false);
  const lastSavedFingerprintRef = useRef<string | null>(null);
  const offlineAlertNotifiedRef = useRef(false);
  const notifiedEventKeysRef = useRef<Set<string>>(new Set());

  const launchNovaFlight = useCallback(
    (chips: NovaFlightChip[], origin?: { x: number; y: number }) => {
      if (!motionOn || document.hidden) return;
      // A newer flight replaces the running one: the overlay remounts per flightId.
      setNovaFlight({
        flightId: ++flightSeqRef.current,
        chips,
        origin,
      });
    },
    [motionOn],
  );

  useEffect(() => {
    if (!novaFlight) return;
    const t = window.setTimeout(() => setNovaFlight(null), 3100);
    return () => window.clearTimeout(t);
  }, [novaFlight]);

  // Each tab remembers its own scroll position; a tab seen for the first time starts at the top.
  const tabScrollRef = useRef<Partial<Record<NovaTab, number>>>({});
  useLayoutEffect(() => {
    window.scrollTo(0, tabScrollRef.current[activeTab] ?? 0);
  }, [activeTab]);

  useEffect(() => {
    if (!alertToast) return;
    const t = window.setTimeout(() => setAlertToast(null), alertToast.action ? 8000 : 6000);
    return () => window.clearTimeout(t);
  }, [alertToast]);

  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = () => setSystemDark(mq.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  useEffect(() => {
    applyTheme(resolveTheme(themePref, systemDark));
  }, [themePref, systemDark]);

  const handleThemePref = (pref: ThemePref) => {
    setThemePref(pref);
    saveThemePref(pref);
  };

  // The navigator keeps the view and the #settings URL in step (see utils/settingsNav.ts).
  const [settingsNav] = useState(() =>
    createBrowserSettingsNav((view) => {
      setSettingsOpen(view.open);
      setSettingsSection(view.section);
    }),
  );

  const openSettings = useCallback(
    (section: SettingsSectionId | null = null, opts?: { replace?: boolean }) => settingsNav.open(section, opts),
    [settingsNav],
  );
  const closeSettings = useCallback(() => void settingsNav.close(), [settingsNav]);
  const settingsUp = useCallback(() => void settingsNav.up(), [settingsNav]);

  // Deep links (#settings/ai) and the Back button open and close Settings.
  useEffect(() => {
    if (!user) return;
    const syncFromHash = () => settingsNav.sync();
    syncFromHash();
    window.addEventListener('hashchange', syncFromHash);
    window.addEventListener('popstate', syncFromHash);
    return () => {
      window.removeEventListener('hashchange', syncFromHash);
      window.removeEventListener('popstate', syncFromHash);
    };
  }, [user, settingsNav]);

  // Ctrl/Cmd+K opens quick add from anywhere once signed in.
  useEffect(() => {
    if (!user) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        closeSettings();
        setPaletteQuery('');
        setPaletteOpen((open) => !open);
      }
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [closeSettings, user]);

  const pushEsp32Log = useCallback(
    (message: string, category: Esp32SyncLogEntry['category']) => {
      setEsp32Logs((prev) => [
        {
          id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          message,
          timestamp: new Date().toISOString(),
          category,
        },
        ...prev.slice(0, 14),
      ]);
    },
    [],
  );

  const emitBackendCommand = useCallback(
    /** Resolves null when the server took the command, or the reason it did not. */
    (command: Esp32CommandType, payload: Record<string, unknown>): Promise<string | null> => {
      return dispatchEsp32Command(command, payload).then((result) => {
        if (result.ok) {
          setServerReachable(true);
          return null;
        }
        const reason = result.error ?? 'unknown error';
        const unreachable = isNetworkError(reason);
        if (unreachable) setServerReachable(false);
        if (reason === 'signed out') setSessionEnded(true);
        pushEsp32Log(`Command ${command} not sent: ${reason}`, 'connectivity');
        setNovaFlight(null);
        setAlertToast({
          title: 'Command not sent',
          body: unreachable
            ? 'The Nova Hub server cannot be reached right now. Try again in a moment.'
            : `Nova Hub could not send this to your Nova (${reason}).`,
          tone: 'error',
        });
        return reason;
      });
    },
    [pushEsp32Log],
  );

  const syncAlarmsToNova = useCallback(
    (nextAlarms: AlarmItem[]) => {
      setNovaStatus((prev) => ({
        ...prev,
        storedAlarmCount: nextAlarms.length,
      }));
      emitBackendCommand('SYNC_ALARMS', {
        alarms: nextAlarms.map((a) => ({
          id: a.id,
          time: a.time,
          label: a.label,
          enabled: a.enabled,
          tone: a.tone,
          rampSeconds: a.rampSeconds,
        })),
      });
    },
    [emitBackendCommand],
  );

  // Track desktop vs mobile breakpoint cleanly
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return;
    const mq = window.matchMedia('(min-width: 768px)');
    setIsDesktop(mq.matches);
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    mq.addEventListener('change', onChange);
    return () => mq.removeEventListener('change', onChange);
  }, []);

  // Live clock tick (1s) without any in-app Pomodoro countdown
  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  // New day: clear yesterday's habit ticks and reset streaks that were broken
  const habitDayKey = getLocalDateKey(now);
  useEffect(() => {
    const rolled = rolloverHabits(habits, habitDayKey);
    if (rolled !== habits) {
      setHabits(rolled);
      saveHabits(rolled);
    }
  }, [habits, habitDayKey]);

  // Forward scheduled alarm triggers straight to Nova (not played inside the app)
  useEffect(() => {
    if (firingAlarmId) return;
    const due = findDueAlarm(alarms, now);
    if (!due) return;

    const todayKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const updatedAlarms = alarms.map((a) =>
      a.id === due.id ? { ...a, lastTriggeredDate: todayKey } : a,
    );
    setAlarms(updatedAlarms);
    saveAlarms(updatedAlarms);
    setFiringAlarmId(due.id);
    pushEsp32Log(`WAKE UP alarm (${due.label}) triggered on Nova`, 'alarm');
    emitBackendCommand('ALARM_TRIGGER', {
      alarmId: due.id,
      label: due.label,
      time: due.time,
      tone: due.tone,
      rampSeconds: due.rampSeconds,
      maxVolumePct: esp32Config.maxVolumePct,
      display: '*** WAKE UP! ***',
      beepOnNova: true,
    });
    if (pushConfig.remindersEnabled) {
      const title = `Nova Alarm · ${due.time}`;
      const body = `${due.label} is ringing on Nova.`;
      setAlertToast({ title, body });
      void showNovaNotification({
        title,
        body,
        tag: `nova-alarm-${due.id}`,
      });
    }
  }, [
    alarms,
    emitBackendCommand,
    esp32Config.maxVolumePct,
    firingAlarmId,
    now,
    pushConfig.remindersEnabled,
    pushEsp32Log,
  ]);

  const handleWorkspaceTokenNeeded = useCallback(() => {
    workspaceLoadedForUidRef.current = null;
    setGoogleLinked(false);
    setCalendarError('Tap Reconnect Google to sync Calendar.');
    setTasksError('Tap Reconnect Google to sync Tasks.');
  }, []);

  const loadCalendar = useCallback(
    async (
      mode: ScheduleRangeMode = scheduleRangeMode,
      customDateKey: string = selectedScheduleDate,
    ) => {
      setCalendarLoading(true);
      setCalendarError(null);
      try {
        if (mode === 'today') {
          const events = await fetchTodayCalendarEvents(new Date());
          setCalendarEvents(events);
          setCalendarSyncedAt(new Date().toISOString());
          pushEsp32Log('Schedule updated to Nova', 'schedule');
          emitBackendCommand('SYNC_SCHEDULE', {
            eventCount: events.length,
            events: events.slice(0, 5).map((e) => ({
              title: e.title,
              startTime: e.startTime,
              endTime: e.endTime,
            })),
          });
        } else {
          const { start, end } = getScheduleDateRange(
            mode,
            new Date(),
            customDateKey,
          );
          const events = await fetchCalendarEventsForRange(start, end);
          setLaterEvents(events);
          setCalendarSyncedAt(new Date().toISOString());
        }
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleWorkspaceTokenNeeded();
          return;
        }
        setCalendarError(friendlyErrorMessage(err, 'Unable to load Google Calendar.'));
      } finally {
        setCalendarLoading(false);
      }
    },
    [
      emitBackendCommand,
      handleWorkspaceTokenNeeded,
      pushEsp32Log,
      scheduleRangeMode,
      selectedScheduleDate,
    ],
  );

  const handleChangeScheduleRange = (
    nextMode: ScheduleRangeMode,
    customDateKey?: string,
  ) => {
    const today = new Date();
    const resolvedDateKey =
      nextMode === 'today'
        ? getLocalDateKey(today)
        : nextMode === 'tomorrow'
          ? addDaysToDateKey(today, 1)
          : nextMode === 'date' && customDateKey
            ? customDateKey
            : selectedScheduleDate;

    setScheduleRangeMode(nextMode);
    setSelectedScheduleDate(resolvedDateKey);
    if (googleLinked) {
      void loadCalendar(nextMode, resolvedDateKey);
    }
  };

  const loadTasksForSelectedList = useCallback(
    async (listId: string) => {
      setTasksLoading(true);
      setTasksError(null);
      try {
        const listTasks = await fetchTasksForList(listId);
        setTasks(listTasks);
        pushEsp32Log('Tasks synced to Nova', 'tasks');
        emitBackendCommand('SYNC_TASKS_HABITS', {
          openTasks: listTasks.filter((t) => t.status === 'needsAction').length,
          taskListId: listId,
        });
      } catch (err) {
        if (err instanceof WorkspaceAuthError) {
          handleWorkspaceTokenNeeded();
          return;
        }
        setTasksError(friendlyErrorMessage(err, 'Unable to load Google Tasks.'));
      } finally {
        setTasksLoading(false);
      }
    },
    [emitBackendCommand, handleWorkspaceTokenNeeded, pushEsp32Log],
  );

  const latestContextRef = useRef({
    calendarEvents,
    tasks,
    habits,
    locationPref,
    user,
    briefingPreferences,
  });
  latestContextRef.current = {
    calendarEvents,
    tasks,
    habits,
    locationPref,
    user,
    briefingPreferences,
  };

  const briefingInFlightRef = useRef(false);
  const workspaceLoadInFlightRef = useRef(false);
  const workspaceLoadedForUidRef = useRef<string | null>(null);

  const refreshWeatherAndBriefing = useCallback(
    async (overrides?: {
      pref?: UserLocationPref;
      events?: CalendarEvent[];
      tasksList?: GoogleTaskItem[];
      habitsList?: HabitItem[];
      userDisplayName?: string;
      userUid?: string;
      forceAi?: boolean;
    }) => {
      if (briefingInFlightRef.current) return;
      briefingInFlightRef.current = true;

      const ctx = latestContextRef.current;
      const activePref = overrides?.pref ?? ctx.locationPref;
      const activeEvents = overrides?.events ?? ctx.calendarEvents;
      const activeTasks = overrides?.tasksList ?? ctx.tasks;
      const activeHabits = overrides?.habitsList ?? ctx.habits;
      const activeUid = overrides?.userUid ?? ctx.user?.id ?? 'anon';
      const activePreferences = ctx.briefingPreferences;
      const activeName =
        overrides?.userDisplayName ||
        ctx.user?.name?.split(' ')[0] ||
        'there';

      setIsRefreshingBriefing(true);
      setBriefingError(null);

      try {
        let resolvedWeather: BriefingWeather | null = null;
        try {
          let coords: { lat: number; lon: number } | null = null;
          if (activePref.mode === 'gps') {
            if (typeof activePref.lat === 'number' && typeof activePref.lon === 'number') {
              coords = { lat: activePref.lat, lon: activePref.lon };
            } else {
              coords = await detectBrowserCoordinates();
              if (coords) {
                const savedWithCoords: UserLocationPref = {
                  ...activePref,
                  lat: coords.lat,
                  lon: coords.lon,
                };
                setLocationPref(savedWithCoords);
                saveLocationPref(savedWithCoords);
              }
            }
          }

          const tz =
            typeof Intl !== 'undefined'
              ? Intl.DateTimeFormat().resolvedOptions().timeZone
              : '';

          resolvedWeather = await fetchLiveWeather({
            lat: activePref.mode === 'gps' ? coords?.lat : undefined,
            lon: activePref.mode === 'gps' ? coords?.lon : undefined,
            city: activePref.mode === 'city' ? activePref.city : undefined,
            tz,
          });

          const weatherNow = new Date();
          const local = buildLocalBriefing({
            schedule: analyzeSchedule(
              activeEvents,
              weatherNow.getHours() * 60 + weatherNow.getMinutes(),
            ),
            habits: activeHabits,
            tasks: activeTasks,
            weather: resolvedWeather,
          });

          setBriefing((prev) =>
            prev.source === 'ai'
              ? { ...prev, weather: resolvedWeather, updatedAt: weatherNow.toISOString() }
              : {
                  ...prev,
                  weather: resolvedWeather,
                  summaryLine: local.summaryLine,
                  highlights: local.highlights,
                  tips: [],
                  source: 'weather-only',
                  updatedAt: weatherNow.toISOString(),
                },
          );
        } catch (err) {
          setBriefingError(friendlyErrorMessage(err, 'Could not load the weather right now.'));
          return;
        }

        // Without a Gemini key on the server the local summary above is all there is.
        if (!aiEnabledRef.current) {
          return;
        }

        const currentNow = new Date();
        const cacheKey = buildBriefingCacheKey({
          uid: activeUid,
          dateKey: getLocalDateKey(currentNow),
          locationMode: activePref.mode,
          city: activePref.city,
          needs: `${activePref.needs}||${activePreferences}`,
        });

        if (!overrides?.forceAi) {
          const cached = loadCachedBriefing(cacheKey, currentNow.getTime());
          if (cached) {
            const hydrated: BriefingData = {
              ...cached,
              weather: resolvedWeather,
            };
            setBriefing(hydrated);
            pushEsp32Log('Smart briefing synced to Nova', 'briefing');
            emitBackendCommand('SYNC_BRIEFING', {
              weather: resolvedWeather,
              summaryLine: hydrated.summaryLine,
              highlights: hydrated.highlights,
              tips: hydrated.tips,
              voiceScript: hydrated.voiceScript,
            });
            return;
          }
        }

        try {
          if (!resolvedWeather) {
            return;
          }
          const currentAnalysis = analyzeSchedule(
            activeEvents,
            currentNow.getHours() * 60 + currentNow.getMinutes(),
          );

          const aiResult = await generatePersonalizedBriefing({
            userName: activeName,
            weather: resolvedWeather,
            events: currentAnalysis.events,
            tasks: activeTasks,
            habits: activeHabits,
            userNeeds: activePref.needs,
            briefingPreferences: activePreferences,
            now: currentNow,
          });

          const nextBriefing: BriefingData = {
            id: `ai-${Date.now()}`,
            weather: resolvedWeather,
            summaryLine: aiResult.summaryLine,
            highlights: aiResult.highlights,
            tips: aiResult.tips,
            voiceScript: aiResult.voiceScript,
            source: 'ai',
            updatedAt: aiResult.generatedAt,
          };

          setBriefing(nextBriefing);
          saveCachedBriefing(cacheKey, nextBriefing, currentNow.getTime());
          pushEsp32Log('Smart briefing uploaded to Nova', 'briefing');
          emitBackendCommand('SYNC_BRIEFING', {
            weather: resolvedWeather,
            summaryLine: aiResult.summaryLine,
            highlights: aiResult.highlights,
            tips: aiResult.tips,
            voiceScript: aiResult.voiceScript,
          });
        } catch (err) {
          // No GEMINI_API_KEY on the server: keep the plain weather + schedule view.
          if (!(err instanceof AiBriefingDisabledError)) {
            if (err instanceof AiBriefingUnavailableError && err.fallback) {
              const plain = err.fallback.summaryLine;
              setBriefing((prev) =>
                prev.source === 'ai' || prev.summaryLine ? prev : { ...prev, summaryLine: plain },
              );
            }
            setBriefingError(isNetworkError(err) ? friendlyErrorMessage(err, '') : BRIEFING_FALLBACK_MESSAGE);
          }
        }
      } finally {
        briefingInFlightRef.current = false;
        setIsRefreshingBriefing(false);
      }
    },
    [emitBackendCommand, pushEsp32Log],
  );

  const loadInitialWorkspaceData = useCallback(
    async (
      linked: boolean,
      userDisplayName?: string,
      userUid?: string,
    ) => {
      const sessionKey = userUid || 'signed-in';
      if (
        workspaceLoadInFlightRef.current ||
        workspaceLoadedForUidRef.current === sessionKey
      ) {
        return;
      }
      workspaceLoadInFlightRef.current = true;
      workspaceLoadedForUidRef.current = sessionKey;

      let loadedEvents: CalendarEvent[] = [];
      let loadedTasks: GoogleTaskItem[] = [];

      try {
        if (linked) {
          setTasksLoading(true);
          setTasksError(null);
          setCalendarLoading(true);
          setCalendarError(null);

          await Promise.all([
            (async () => {
              try {
                loadedEvents = await fetchTodayCalendarEvents(new Date());
                setCalendarEvents(loadedEvents);
                setCalendarSyncedAt(new Date().toISOString());
                pushEsp32Log('Schedule updated to Nova', 'schedule');
                emitBackendCommand('SYNC_SCHEDULE', {
                  eventCount: loadedEvents.length,
                  events: loadedEvents.slice(0, 5).map((e) => ({
                    title: e.title,
                    startTime: e.startTime,
                    endTime: e.endTime,
                  })),
                });
              } catch (err) {
                if (err instanceof WorkspaceAuthError) {
                  handleWorkspaceTokenNeeded();
                  return;
                }
                setCalendarError(
                  friendlyErrorMessage(err, 'Unable to load Google Calendar.'),
                );
              } finally {
                setCalendarLoading(false);
              }
            })(),
            (async () => {
              try {
                const lists = await fetchTaskLists();
                setTaskLists(lists);
                if (lists.length > 0) {
                  const targetId = lists[0].id;
                  setSelectedTaskListId(targetId);
                  loadedTasks = await fetchTasksForList(targetId);
                  setTasks(loadedTasks);
                  emitBackendCommand('SYNC_TASKS_HABITS', {
                    openTasks: loadedTasks.filter((t) => t.status === 'needsAction')
                      .length,
                    taskListId: targetId,
                  });
                } else {
                  setSelectedTaskListId(null);
                  setTasks([]);
                }
              } catch (err) {
                if (err instanceof WorkspaceAuthError) {
                  handleWorkspaceTokenNeeded();
                  return;
                }
                setTasksError(
                  friendlyErrorMessage(err, 'Unable to load Google Tasks.'),
                );
              } finally {
                setTasksLoading(false);
              }
            })(),
          ]);
        } else {
          setCalendarLoading(false);
          setTasksLoading(false);
          setCalendarError('Tap Reconnect Google to refresh Calendar.');
          setTasksError('Tap Reconnect Google to refresh Tasks.');
        }

        await refreshWeatherAndBriefing({
          events: loadedEvents,
          tasksList: loadedTasks,
          userDisplayName,
          userUid: sessionKey,
          forceAi: false,
        });
      } finally {
        workspaceLoadInFlightRef.current = false;
      }
    },
    [
      emitBackendCommand,
      handleWorkspaceTokenNeeded,
      pushEsp32Log,
      refreshWeatherAndBriefing,
    ],
  );

  const loadInitialWorkspaceDataRef = useRef(loadInitialWorkspaceData);
  loadInitialWorkspaceDataRef.current = loadInitialWorkspaceData;

  useEffect(() => {
    let cancelled = false;
    void fetchSession().then((session) => {
      if (cancelled) return;
      setGoogleConfigured(session.googleConfigured);
      setAiEnabled(session.aiBriefing);
      aiEnabledRef.current = session.aiBriefing;
      setIsDemo(session.demo);
      setGoogleLinked(session.googleLinked);
      setUser(session.user);
      setIsCheckingAuth(false);
      if (session.user) {
        void loadInitialWorkspaceDataRef.current(
          session.googleLinked,
          session.user.name.split(' ')[0],
          session.user.id,
        );
      }
    });
    return () => {
      cancelled = true;
    };
  }, [sessionNonce]);

  // The Android app signs in through the system browser; its result arrives as an event.
  useEffect(() => {
    const onAuth = (event: Event) => {
      const detail = (event as CustomEvent<AuthEventDetail>).detail;
      if (detail.type === 'signed-in') {
        setAuthNotice(detail.notice ?? null);
        if (detail.notice) setAlertToast({ title: 'Google access incomplete', body: detail.notice });
        setSessionNonce((n) => n + 1);
        return;
      }
      if (detail.type === 'signed-out') {
        setIsLoggingIn(false);
        setAuthNotice('You were signed out. Please sign in again.');
        setSessionNonce((n) => n + 1);
        return;
      }
      setIsLoggingIn(false);
      if (detail.type === 'error') setAuthNotice(detail.message);
    };
    window.addEventListener(AUTH_EVENT, onAuth);
    return () => window.removeEventListener(AUTH_EVENT, onAuth);
  }, []);

  // Android: keep phone alarms, event reminders and the home-screen widget in step with the app.
  const [timeZone, setTimeZone] = useState(currentTimeZone);
  useEffect(() => {
    if (!isNativeApp()) return;
    const run = () => {
      void syncNativeSchedule({
        alarms,
        events: calendarEvents,
        remindersEnabled: pushConfig.remindersEnabled,
        leadMinutes: esp32Config.reminderLeadMinutes,
      });
    };
    const timer = window.setTimeout(run, 500);
    const stopResume = onAppResume(() => {
      setTimeZone(currentTimeZone());
      run();
    });
    return () => {
      window.clearTimeout(timer);
      stopResume();
    };
  }, [
    alarms,
    calendarEvents,
    esp32Config.reminderLeadMinutes,
    pushConfig.permissionState,
    pushConfig.remindersEnabled,
    timeZone,
  ]);

  // Android: the five home-screen widgets (alarm/meeting, focus, tasks, habits, Nova status).
  useEffect(() => {
    if (!isNativeApp()) return;
    const run = () =>
      void pushWidgetData(
        buildWidgetPayload({ alarms, events: calendarEvents, pomodoro, tasks, habits, novaStatus }, new Date()),
      );
    const timer = window.setTimeout(run, 500);
    const stopResume = onAppResume(run);
    return () => {
      window.clearTimeout(timer);
      stopResume();
    };
    // pomodoro and novaStatus are listed by field: their other fields change every sync and would restart the debounce.
  }, [
    alarms,
    calendarEvents,
    tasks,
    habits,
    pomodoro.phase,
    pomodoro.isRunning,
    pomodoro.secondsRemaining,
    novaStatus.isOnline,
    novaStatus.wifiConnected,
    novaStatus.connectedWifi,
    novaStatus.lastSeenAt,
  ]);

  // Android: widget taps (novahub://open/<tab>) and the hardware Back button, see src/native/events.ts.
  useEffect(() => {
    if (!isNativeApp()) return;
    const onNavigate = (event: Event) => {
      const { tab } = (event as CustomEvent<NavigateDetail>).detail;
      if (window.location.hash.startsWith('#settings')) closeSettings();
      setActiveTab(tab);
      saveActiveTab(tab);
    };
    const onBack = (event: Event) => {
      // Settings (and anything else with its own listener) closes first; its URL hash is handled by history.
      if (event.defaultPrevented || window.location.hash.startsWith('#settings')) return;
      const home = loadActiveTab();
      if (home === 'overview' || home === 'schedule') return;
      event.preventDefault();
      setActiveTab('overview');
      saveActiveTab('overview');
    };
    window.addEventListener(NAVIGATE_EVENT, onNavigate);
    window.addEventListener(BACK_EVENT, onBack);
    return () => {
      window.removeEventListener(NAVIGATE_EVENT, onNavigate);
      window.removeEventListener(BACK_EVENT, onBack);
    };
  }, [closeSettings]);

  // Settings saved on the server (never includes Wi-Fi/Hotspot passwords)
  const hubStateToPersist = useMemo<HubState>(
    () => ({
      alarms,
      pomodoro,
      habits,
      locationPref,
      appSettings,
      wifiNetworksMeta: wifiNetworks.map((n, idx) => ({
        id: n.id,
        ssid: n.ssid,
        password: '',
        priority: idx + 1,
      })),
      hotspotMeta: {
        ssid: hotspotConfig.ssid,
        redirectUrl: hotspotConfig.redirectUrl,
        redirectMode: hotspotConfig.redirectMode,
      },
      esp32Config,
      pushAlerts: pushConfig,
      timezone: BROWSER_TIMEZONE,
      briefingPreferences,
    }),
    [
      alarms,
      pomodoro,
      habits,
      locationPref,
      appSettings,
      wifiNetworks,
      hotspotConfig.ssid,
      hotspotConfig.redirectUrl,
      hotspotConfig.redirectMode,
      esp32Config,
      pushConfig,
      briefingPreferences,
    ],
  );

  const hubFingerprint = useMemo(
    () => JSON.stringify(hubStateToPersist),
    [hubStateToPersist],
  );

  const latestHubSyncRef = useRef({
    hubStateToPersist,
    hubFingerprint,
  });
  latestHubSyncRef.current = {
    hubStateToPersist,
    hubFingerprint,
  };

  const signedInUid = user?.id ?? null;

  const applyRemoteState = useCallback((remote: HubState) => {
    applyingRemoteStateRef.current = true;

    const livePermission: PushNotificationConfig['permissionState'] =
      typeof Notification !== 'undefined'
        ? Notification.permission
        : remote.pushAlerts.permissionState;
    const nextPush: PushNotificationConfig = {
      ...remote.pushAlerts,
      permissionState: livePermission,
    };

    setAlarms(remote.alarms);
    saveAlarms(remote.alarms);

    setPomodoro(remote.pomodoro);
    savePomodoroConfig({
      focusMinutes: remote.pomodoro.focusMinutes,
      breakMinutes: remote.pomodoro.breakMinutes,
    });

    setHabits(remote.habits);
    saveHabits(remote.habits);

    setLocationPref(remote.locationPref);
    saveLocationPref(remote.locationPref);

    setAppSettings(remote.appSettings);
    saveAppSettings(remote.appSettings);

    // Wi-Fi passwords only exist in this browser, so keep the ones already typed in.
    setWifiNetworks((prev) => {
      const merged = remote.wifiNetworksMeta.map((rw) => {
        const match = prev.find(
          (pw) => pw.id === rw.id || pw.ssid.toLowerCase() === rw.ssid.toLowerCase(),
        );
        return { ...rw, password: match?.password || '' };
      });
      saveWifiNetworksMeta(merged);
      return merged;
    });

    setHotspotConfig((prev) => {
      const merged: HotspotConfig = {
        ssid: remote.hotspotMeta.ssid,
        redirectUrl: remote.hotspotMeta.redirectUrl,
        redirectMode: remote.hotspotMeta.redirectMode,
        password: prev.password,
      };
      saveHotspotConfigMeta(merged);
      return merged;
    });

    setEsp32Config(remote.esp32Config);
    saveEsp32Config(remote.esp32Config);

    setPushConfig(nextPush);
    savePushConfig(nextPush);

    const nextPreferences = clampBriefingPreferences(remote.briefingPreferences ?? '');
    setBriefingPreferences(nextPreferences);
    saveBriefingPreferences(nextPreferences);

    window.setTimeout(() => {
      applyingRemoteStateRef.current = false;
    }, 100);
  }, []);

  const loadSeqRef = useRef(0);
  const stateLoadInFlightRef = useRef(false);

  // Fetches the saved settings from the server and applies them (or saves this browser's settings on a new account).
  const loadRemoteState = useCallback(async (): Promise<void> => {
    if (stateLoadInFlightRef.current) return;
    stateLoadInFlightRef.current = true;
    const seq = loadSeqRef.current;

    try {
      const remote = await fetchRemoteState();
      if (!remote || seq !== loadSeqRef.current) return;
      stateRevRef.current = remote.rev;

      if (remote.state) {
        applyRemoteState(remote.state);

        // The server needs the browser's time zone to know what "today" means for the ESP32.
        if (remote.state.timezone !== BROWSER_TIMEZONE && !timezoneSyncedRef.current) {
          timezoneSyncedRef.current = true;
          void saveRemoteState({ ...remote.state, timezone: BROWSER_TIMEZONE }).then((rev) => {
            if (rev !== null) stateRevRef.current = rev;
          });
        }
      } else {
        const snap = latestHubSyncRef.current;
        lastSavedFingerprintRef.current = snap.hubFingerprint;
        timezoneSyncedRef.current = true;
        const rev = await saveRemoteState(snap.hubStateToPersist);
        if (seq !== loadSeqRef.current) return;
        if (rev !== null) stateRevRef.current = rev;
      }
      stateLoadedRef.current = true;
    } finally {
      stateLoadInFlightRef.current = false;
    }
  }, [applyRemoteState]);

  useEffect(() => {
    if (!signedInUid) return;
    loadSeqRef.current += 1;
    stateLoadedRef.current = false;
    stateRevRef.current = null;
    timezoneSyncedRef.current = false;
    lastSavedFingerprintRef.current = null;
    void loadRemoteState();
    return () => {
      loadSeqRef.current += 1;
    };
  }, [loadRemoteState, signedInUid]);

  // Settings that just arrived from the server are already saved, so they are not sent back.
  useEffect(() => {
    if (applyingRemoteStateRef.current) {
      lastSavedFingerprintRef.current = hubFingerprint;
    }
  }, [hubFingerprint]);

  // Debounced save of changed settings to the server
  useEffect(() => {
    if (!signedInUid || !stateLoadedRef.current || applyingRemoteStateRef.current) return;
    if (hubFingerprint === lastSavedFingerprintRef.current) return;

    const timer = window.setTimeout(() => {
      if (applyingRemoteStateRef.current || !stateLoadedRef.current) return;
      if (hubFingerprint === lastSavedFingerprintRef.current) return;
      lastSavedFingerprintRef.current = hubFingerprint;
      void saveRemoteState(hubStateToPersist).then((rev) => {
        if (rev !== null) {
          stateRevRef.current = rev;
        } else {
          lastSavedFingerprintRef.current = null;
        }
      });
    }, 800);

    return () => window.clearTimeout(timer);
  }, [hubFingerprint, hubStateToPersist, signedInUid]);

  // Watchdog offline notification & upcoming calendar reminders
  useEffect(() => {
    if (!user) return;

    const watchdogThresholdSec = Math.max(30, esp32Config.watchdogTimeoutSeconds * 3);
    const isOfflineWatchdog =
      (novaStatus.lastSeenAt !== null && !novaStatus.isOnline) ||
      isDeviceOfflineBeyondThreshold(
        novaStatus.lastSeenAt,
        now.getTime(),
        watchdogThresholdSec,
        novaStatus.bluetoothMode,
        novaStatus.hotspotMode && !novaStatus.wifiConnected,
      );

    if (isOfflineWatchdog) {
      if (novaStatus.isOnline) {
        setNovaStatus((prev) => ({ ...prev, isOnline: false }));
      }
      if (!offlineAlertNotifiedRef.current) {
        offlineAlertNotifiedRef.current = true;
        const title = 'Nova device offline';
        const body = 'Wi-Fi or power check needed. Stored NTP alarms keep working offline.';
        pushEsp32Log('Nova device offline alert triggered', 'alerts');
        setAlertToast({ title, body });
        void showNovaNotification({ title, body, tag: 'nova-device-offline' });
      }
    } else if (novaStatus.isOnline) {
      offlineAlertNotifiedRef.current = false;
    }

    if (pushConfig.remindersEnabled && calendarEvents.length > 0) {
      const todayKey = getLocalDateKey(now);
      const currentMin = now.getHours() * 60 + now.getMinutes();
      for (const ev of calendarEvents) {
        if (ev.isAllDay) continue;
        const startMin = parseTimeToMinutes(ev.startTime);
        const diff = startMin - currentMin;
        if (diff >= 0 && diff <= 5) {
          const eventKey = `${todayKey}::${ev.id}`;
          if (!notifiedEventKeysRef.current.has(eventKey)) {
            notifiedEventKeysRef.current.add(eventKey);
            const title = `Upcoming: ${ev.title}`;
            const body = `Starts at ${formatDisplayTime(ev.startTime)}`;
            pushEsp32Log(`Reminder alert: ${ev.title}`, 'alerts');
            setAlertToast({ title, body });
            void showNovaNotification({
              title,
              body,
              tag: `nova-cal-${ev.id}`,
            });
          }
        }
      }
    }
  }, [
    calendarEvents,
    esp32Config.watchdogTimeoutSeconds,
    novaStatus.bluetoothMode,
    novaStatus.hotspotMode,
    novaStatus.isOnline,
    novaStatus.lastSeenAt,
    novaStatus.wifiConnected,
    now,
    pushConfig.remindersEnabled,
    pushEsp32Log,
    user,
  ]);

  const handleLogin = () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    startGoogleSignIn();
  };

  const handleRelinkWorkspace = () => {
    reconnectGoogle();
  };

  const handleToggleAnimations = (enabled: boolean) => {
    const next: AppSettings = { animationsEnabled: enabled };
    setAppSettings(next);
    saveAppSettings(next);
  };

  const handleSignOut = async () => {
    await signOut();
    loadSeqRef.current += 1;
    workspaceLoadedForUidRef.current = null;
    stateLoadedRef.current = false;
    lastSavedFingerprintRef.current = null;
    setUser(null);
    setGoogleLinked(false);
    setIsLoggingIn(false);
    setCalendarEvents([]);
    setLaterEvents([]);
    setScheduleRangeMode('today');
    setTaskLists([]);
    setTasks([]);
    setSelectedTaskListId(null);
    setAuthNotice(null);
  };

  const handleSelectTab = (tab: NovaTab) => {
    if (tab !== activeTab) {
      haptic(8);
      tabScrollRef.current[activeTab] = window.scrollY;
    }
    setActiveTab(tab);
    saveActiveTab(tab);
  };

  const handleSelectTaskList = (listId: string) => {
    setSelectedTaskListId(listId);
    if (googleLinked) {
      void loadTasksForSelectedList(listId);
    }
  };

  const handleConfirmTaskMutation = async (origin?: { x: number; y: number }) => {
    if (!pendingTaskMutation || !googleLinked) return;
    setIsMutatingTask(true);
    try {
      if (pendingTaskMutation.type === 'create') {
        const created = await createGoogleTask(
          pendingTaskMutation.taskListId,
          pendingTaskMutation.title,
          pendingTaskMutation.notes,
        );
        const nextTasks = [created, ...tasks];
        setTasks(nextTasks);
        pushEsp32Log('New task synced to Nova', 'tasks');
        emitBackendCommand('SYNC_TASKS_HABITS', {
          action: 'create',
          title: created.title,
          openTasks: nextTasks.filter((t) => t.status === 'needsAction').length,
        });
        launchNovaFlight(
          [
            { icon: 'tasks', label: created.title.slice(0, 22) },
            { icon: 'tasks', label: 'Task to Nova' },
          ],
          origin,
        );
      } else if (pendingTaskMutation.type === 'toggle') {
        const updated = await updateGoogleTaskStatus(
          pendingTaskMutation.taskListId,
          pendingTaskMutation.task.id,
          pendingTaskMutation.nextStatus,
        );
        const nextTasks = tasks.map((t) => (t.id === updated.id ? updated : t));
        setTasks(nextTasks);
        pushEsp32Log('Task status updated on Nova', 'tasks');
        emitBackendCommand('SYNC_TASKS_HABITS', {
          action: 'toggle',
          title: updated.title,
          status: updated.status,
          openTasks: nextTasks.filter((t) => t.status === 'needsAction').length,
        });
        launchNovaFlight(
          [
            { icon: 'tasks', label: updated.title.slice(0, 22) },
            {
              icon: 'tasks',
              label: updated.status === 'completed' ? 'Done on Nova' : 'Reopened',
            },
          ],
          origin,
        );
      } else if (pendingTaskMutation.type === 'delete') {
        await deleteGoogleTask(
          pendingTaskMutation.taskListId,
          pendingTaskMutation.task.id,
        );
        const nextTasks = tasks.filter((t) => t.id !== pendingTaskMutation.task.id);
        setTasks(nextTasks);
        pushEsp32Log('Task removal synced to Nova', 'tasks');
        emitBackendCommand('SYNC_TASKS_HABITS', {
          action: 'delete',
          title: pendingTaskMutation.task.title,
          openTasks: nextTasks.filter((t) => t.status === 'needsAction').length,
        });
        launchNovaFlight(
          [
            { icon: 'tasks', label: pendingTaskMutation.task.title.slice(0, 22) },
            { icon: 'tasks', label: 'Removed on Nova' },
          ],
          origin,
        );
      }
      setPendingTaskMutation(null);
    } catch (err) {
      if (err instanceof WorkspaceAuthError) {
        setPendingTaskMutation(null);
        handleWorkspaceTokenNeeded();
        return;
      }
      setTasksError(friendlyErrorMessage(err, 'Unable to update Google Task.'));
      setPendingTaskMutation(null);
    } finally {
      setIsMutatingTask(false);
    }
  };

  const handleToggleHabit = (id: string, origin?: { x: number; y: number }) => {
    haptic(12);
    const updated = toggleHabitItem(habits, id);
    const target = updated.find((h) => h.id === id);
    setHabits(updated);
    saveHabits(updated);
    const prog = calculateHabitProgress(updated);
    pushEsp32Log('Habits updated on Nova', 'tasks');
    emitBackendCommand('SYNC_TASKS_HABITS', {
      habitsCompleted: prog.completed,
      habitsTotal: prog.total,
    });
    launchNovaFlight(
      [
        { icon: 'habits', label: target ? target.title.slice(0, 22) : 'Habit' },
        { icon: 'habits', label: `${prog.completed}/${prog.total} habits` },
      ],
      origin,
    );
  };

  const handleAddHabit = (
    title: string,
    origin?: { x: number; y: number },
  ): string | null => {
    const result = addHabitItem(habits, title);
    if (result.error) return result.error;
    setHabits(result.habits);
    saveHabits(result.habits);
    const prog = calculateHabitProgress(result.habits);
    pushEsp32Log('Habit list updated on Nova', 'tasks');
    emitBackendCommand('SYNC_TASKS_HABITS', {
      habitsCompleted: prog.completed,
      habitsTotal: prog.total,
    });
    launchNovaFlight(
      [
        { icon: 'habits', label: title.trim().slice(0, 22) },
        { icon: 'habits', label: `${prog.completed}/${prog.total} habits` },
      ],
      origin,
    );
    return null;
  };

  const handleDeleteHabit = (id: string, origin?: { x: number; y: number }) => {
    const index = habits.findIndex((h) => h.id === id);
    const removed = habits[index];
    const updated = deleteHabitItem(habits, id);
    setHabits(updated);
    saveHabits(updated);
    const prog = calculateHabitProgress(updated);
    pushEsp32Log('Habit list updated on Nova', 'tasks');
    emitBackendCommand('SYNC_TASKS_HABITS', {
      habitsCompleted: prog.completed,
      habitsTotal: prog.total,
    });
    if (removed) {
      setAlertToast({
        title: 'Habit removed',
        body: removed.streak > 0 ? `${removed.title} (${removed.streak}-day streak)` : removed.title,
        action: { label: 'Undo', onClick: () => undoDeleteHabit(removed, index) },
      });
    }
    launchNovaFlight(
      [
        { icon: 'habits', label: `${prog.completed}/${prog.total} habits` },
        { icon: 'habits', label: 'Habits synced' },
      ],
      origin,
    );
  };

  const handleRefreshBriefing = (origin?: { x: number; y: number }) => {
    const tapMs = Date.now();
    if (cooldownSecondsLeft(lastBriefingTapMs, tapMs, BRIEFING_REFRESH_COOLDOWN_MS) > 0) return;
    setLastBriefingTapMs(tapMs);
    launchNovaFlight(
      [
        {
          icon: 'weather',
          label: briefing.weather
            ? `${briefing.weather.tempC}°C ${briefing.weather.condition}`
            : 'Live weather',
        },
        { icon: 'weather', label: 'Briefing to Nova' },
      ],
      origin,
    );
    void refreshWeatherAndBriefing({ forceAi: true });
  };

  const handleBriefingPreferences = (next: string) => {
    const clamped = clampBriefingPreferences(next);
    setBriefingPreferences(clamped);
    saveBriefingPreferences(clamped);
  };

  const handleSendLcdMessage = (message: { top: string; bottom: string; seconds: number }) => {
    void emitBackendCommand('LCD_MESSAGE', { ...message }).then((failure) => {
      if (failure !== null) return;
      if (!latestNovaStatusRef.current.isOnline) {
        // The message card and the offline banner already say it is queued.
        pushEsp32Log('Message queued for the Nova screen', 'hardware');
        return;
      }
      pushEsp32Log('Message sent to the Nova screen', 'hardware');
      setAlertToast({
        title: 'Message sent',
        body: `Showing on your Nova for ${message.seconds} seconds.`,
      });
    });
  };

  const handleRequestFirmwareUpdate = async (
    targetVersion: string | null,
    force: boolean,
  ): Promise<string | null> => {
    pushEsp32Log('Nova firmware update requested', 'hardware');
    const failure = await emitBackendCommand('FIRMWARE_UPDATE', force ? { force: true } : {});
    if (failure === null) {
      setNovaStatus((prev) => ({
        ...prev,
        firmwareUpdate: { state: 'queued', targetVersion, error: null, at: new Date().toISOString() },
      }));
    }
    return failure;
  };

  const handleUpdateLocationPref = (
    nextPref: UserLocationPref,
    origin?: { x: number; y: number },
  ) => {
    setLocationPref(nextPref);
    saveLocationPref(nextPref);
    launchNovaFlight(
      [
        { icon: 'weather', label: nextPref.city || 'Location updated' },
        { icon: 'weather', label: 'Briefing to Nova' },
      ],
      origin,
    );
    void refreshWeatherAndBriefing({ pref: nextPref, forceAi: true });
  };

  const handleDetectGpsLocation = async (origin?: { x: number; y: number }) => {
    const coords = await detectBrowserCoordinates();
    if (!coords) {
      setBriefingError('Location access denied. Type a city name instead.');
      return;
    }
    const nextPref: UserLocationPref = {
      ...locationPref,
      mode: 'gps',
      city: '',
      lat: coords.lat,
      lon: coords.lon,
    };
    setLocationPref(nextPref);
    saveLocationPref(nextPref);
    launchNovaFlight(
      [
        { icon: 'weather', label: 'GPS weather' },
        { icon: 'weather', label: 'Briefing to Nova' },
      ],
      origin,
    );
    void refreshWeatherAndBriefing({ pref: nextPref, forceAi: true });
  };


  const handleTogglePomodoro = (origin?: { x: number; y: number }) => {
    const nextRunning = !pomodoro.isRunning;
    setPomodoro((prev) => ({ ...prev, isRunning: nextRunning }));
    pushEsp32Log(
      nextRunning
        ? `Pomodoro ${pomodoro.phase} started on Nova`
        : 'Pomodoro paused on Nova',
      'pomodoro',
    );
    emitBackendCommand(nextRunning ? 'POMODORO_START' : 'POMODORO_PAUSE', {
      phase: pomodoro.phase,
      secondsRemaining: pomodoro.secondsRemaining,
      durationSeconds: getPhaseDurationSeconds(pomodoro),
    });
    if (nextRunning) {
      launchNovaFlight(
        [
          {
            icon: 'timer',
            label: `${pomodoro.phase === 'focus' ? pomodoro.focusMinutes : pomodoro.breakMinutes}m ${pomodoro.phase}`,
          },
          { icon: 'timer', label: 'Start on Nova' },
        ],
        origin,
      );
    }
  };

  const handleResetPomodoro = (_origin?: { x: number; y: number }) => {
    const nextSeconds = getPhaseDurationSeconds(pomodoro);
    setPomodoro((prev) => ({
      ...prev,
      isRunning: false,
      secondsRemaining: nextSeconds,
    }));
    pushEsp32Log('Pomodoro reset on Nova', 'pomodoro');
    emitBackendCommand('POMODORO_RESET', {
      phase: pomodoro.phase,
      durationSeconds: nextSeconds,
    });
  };

  const handleSwitchPomodoroPhase = (
    phase: PomodoroPhase,
    _origin?: { x: number; y: number },
  ) => {
    const nextSeconds =
      (phase === 'focus' ? pomodoro.focusMinutes : pomodoro.breakMinutes) * 60;
    setPomodoro((prev) => ({
      ...prev,
      phase,
      isRunning: false,
      secondsRemaining: nextSeconds,
    }));
    pushEsp32Log(`Pomodoro switched to ${phase} on Nova`, 'pomodoro');
    emitBackendCommand('POMODORO_SWITCH_PHASE', {
      phase,
      durationSeconds: nextSeconds,
    });
  };

  const handleUpdatePomodoroDurations = (
    focusMinutes: number,
    breakMinutes: number,
    origin?: { x: number; y: number },
  ) => {
    savePomodoroConfig({ focusMinutes, breakMinutes });
    setPomodoro((prev) => ({
      ...prev,
      focusMinutes,
      breakMinutes,
      isRunning: false,
      secondsRemaining:
        (prev.phase === 'focus' ? focusMinutes : breakMinutes) * 60,
    }));
    pushEsp32Log(
      `Timer limits (${focusMinutes}m/${breakMinutes}m) sent to Nova`,
      'pomodoro',
    );
    emitBackendCommand('POMODORO_CONFIG', {
      focusMinutes,
      breakMinutes,
    });
    launchNovaFlight(
      [
        { icon: 'timer', label: `${focusMinutes}m focus` },
        { icon: 'timer', label: `${breakMinutes}m break` },
      ],
      origin,
    );
  };

  const handleAddAlarm = (
    time: string,
    label: string,
    tone: AlarmTone = esp32Config.defaultTone,
    rampSeconds: number = esp32Config.volumeRampEnabled
      ? esp32Config.rampSeconds
      : 0,
    origin?: { x: number; y: number },
  ): string | null => {
    const res = addAlarmItem(alarms, time, label, tone, rampSeconds);
    if (res.error || !res.added) return res.error || 'Could not add alarm.';
    setAlarms(res.alarms);
    saveAlarms(res.alarms);
    pushEsp32Log(`Alarm ${res.added.time} stored on Nova`, 'alarm');
    emitBackendCommand('ALARM_ADD', {
      alarmId: res.added.id,
      time: res.added.time,
      label: res.added.label,
      tone: res.added.tone,
      rampSeconds: res.added.rampSeconds,
      ntpBacked: true,
      enabled: true,
    });
    syncAlarmsToNova(res.alarms);
    launchNovaFlight(
      [
        { icon: 'alarm', label: res.added.time },
        { icon: 'alarm', label: res.added.label.slice(0, 20) },
      ],
      origin,
    );
    return null;
  };

  const handleToggleAlarm = (id: string, origin?: { x: number; y: number }) => {
    const target = alarms.find((a) => a.id === id);
    if (!target) return;
    const nextEnabled = !target.enabled;
    if (!nextEnabled && firingAlarmId === id) {
      setFiringAlarmId(null);
    }
    const next = toggleAlarmItem(alarms, id);
    setAlarms(next);
    saveAlarms(next);
    pushEsp32Log(
      nextEnabled
        ? `Alarm ${target.time} enabled on Nova`
        : `Alarm ${target.time} turned off on Nova`,
      'alarm',
    );
    emitBackendCommand('ALARM_TOGGLE', {
      alarmId: id,
      time: target.time,
      enabled: nextEnabled,
    });
    syncAlarmsToNova(next);
    launchNovaFlight(
      [
        { icon: 'alarm', label: target.time },
        { icon: 'alarm', label: nextEnabled ? 'Alarm on' : 'Alarm off' },
      ],
      origin,
    );
  };

  const handleDeleteAlarm = (id: string, origin?: { x: number; y: number }) => {
    const target = alarms.find((a) => a.id === id);
    if (firingAlarmId === id) {
      setFiringAlarmId(null);
    }
    const next = deleteAlarmItem(alarms, id);
    setAlarms(next);
    saveAlarms(next);
    pushEsp32Log('Alarm removed from Nova', 'alarm');
    emitBackendCommand('ALARM_DELETE', {
      alarmId: id,
      time: target?.time,
    });
    syncAlarmsToNova(next);
    if (target) {
      setAlertToast({
        title: 'Alarm removed',
        body: `${formatDisplayTime(target.time)} ${target.label}`,
        action: { label: 'Undo', onClick: () => undoDeleteAlarm(target) },
      });
    }
    launchNovaFlight(
      [
        { icon: 'alarm', label: target?.time || 'Alarm' },
        { icon: 'alarm', label: 'Removed on Nova' },
      ],
      origin,
    );
  };

  const alarmsRef = useRef(alarms);
  alarmsRef.current = alarms;
  const habitsRef = useRef(habits);
  habitsRef.current = habits;

  // Undo reads the lists at tap time: they may have changed since the toast appeared.
  const undoDeleteAlarm = (removed: AlarmItem) => {
    const current = alarmsRef.current;
    if (current.some((a) => a.id === removed.id)) return;
    const next = restoreSortedByTime(current, removed);
    setAlarms(next);
    saveAlarms(next);
    pushEsp32Log(`Alarm ${removed.time} restored on Nova`, 'alarm');
    emitBackendCommand('ALARM_ADD', {
      alarmId: removed.id,
      time: removed.time,
      label: removed.label,
      tone: removed.tone,
      rampSeconds: removed.rampSeconds,
      ntpBacked: true,
      enabled: removed.enabled,
    });
    syncAlarmsToNova(next);
  };

  const undoDeleteHabit = (removed: HabitItem, index: number) => {
    const current = habitsRef.current;
    if (current.some((h) => h.id === removed.id)) return;
    const next = restoreAtIndex(current, removed, index);
    setHabits(next);
    saveHabits(next);
    const prog = calculateHabitProgress(next);
    pushEsp32Log('Habit restored on Nova', 'tasks');
    emitBackendCommand('SYNC_TASKS_HABITS', {
      habitsCompleted: prog.completed,
      habitsTotal: prog.total,
    });
  };

  const handleTriggerAlarmNow = (id: string, origin?: { x: number; y: number }) => {
    const target = alarms.find((a) => a.id === id);
    setFiringAlarmId(id);
    pushEsp32Log(
      `Test alarm (${target?.label || 'Alarm'}) triggered on Nova`,
      'alarm',
    );
    emitBackendCommand('ALARM_TRIGGER', {
      alarmId: id,
      label: target?.label || 'Alarm',
      time: target?.time,
      tone: target?.tone || esp32Config.defaultTone,
      rampSeconds:
        target?.rampSeconds ??
        (esp32Config.volumeRampEnabled ? esp32Config.rampSeconds : 0),
      maxVolumePct: esp32Config.maxVolumePct,
      display: '*** WAKE UP! ***',
      beepOnNova: true,
      test: true,
    });
    launchNovaFlight(
      [
        { icon: 'alarm', label: target?.time || 'Alarm' },
        { icon: 'alarm', label: target?.label || 'Test on Nova' },
      ],
      origin,
    );
  };

  const nowMinutes = now.getHours() * 60 + now.getMinutes();

  const scheduleAnalysis = useMemo(
    () => analyzeSchedule(calendarEvents, nowMinutes),
    [calendarEvents, nowMinutes],
  );

  const firingAlarm = useMemo(
    () => alarms.find((a) => a.id === firingAlarmId) ?? null,
    [alarms, firingAlarmId],
  );

  const esp32Payload = useMemo(
    () =>
      buildEsp32Payload({
        now,
        schedule: scheduleAnalysis,
        habits,
        tasks,
        briefing,
        pomodoro,
        isAlarmFiring: Boolean(firingAlarm),
      }),
    [now, scheduleAnalysis, habits, tasks, briefing, pomodoro, firingAlarm],
  );

  const esp32VoiceRef = useRef(esp32Payload.voiceScript);
  esp32VoiceRef.current = esp32Payload.voiceScript;

  const periodicSnapshotRef = useRef({
    calendarEvents,
    tasks,
    habits,
    alarms,
    esp32Payload,
  });
  periodicSnapshotRef.current = {
    calendarEvents,
    tasks,
    habits,
    alarms,
    esp32Payload,
  };

  // Periodic background upload of tasks, schedule, habits & alarms to Nova (every 5 minutes)
  useEffect(() => {
    if (!user) return;
    const syncId = window.setInterval(() => {
      const snap = periodicSnapshotRef.current;
      const openTasks = snap.tasks.filter((t) => t.status === 'needsAction');
      const prog = calculateHabitProgress(snap.habits);
      const stamp = new Date().toISOString();
      setLastPeriodicSyncAt(stamp);
      pushEsp32Log('Periodic tasks & schedule uploaded to Nova', 'periodic');
      emitBackendCommand('PERIODIC_SYNC', {
        intervalMinutes: 5,
        scheduleCount: snap.calendarEvents.length,
        openTasksCount: openTasks.length,
        openTaskTitles: openTasks.slice(0, 5).map((t) => t.title),
        habitsCompleted: prog.completed,
        habitsTotal: prog.total,
        activeAlarms: snap.alarms
          .filter((a) => a.enabled)
          .map((a) => ({ time: a.time, label: a.label })),
        lcdLines: snap.esp32Payload.lcdLines,
      });
    }, 300_000);
    return () => window.clearInterval(syncId);
  }, [emitBackendCommand, pushEsp32Log, user]);

  const handleDismissAlarm = (origin?: { x: number; y: number }) => {
    setFiringAlarmId(null);
    pushEsp32Log('Alarm dismissed on Nova; morning brief queued', 'alarm');
    emitBackendCommand('ALARM_DISMISS', {
      speakMorningBrief: true,
      voiceScript: esp32VoiceRef.current,
    });
    launchNovaFlight(
      [
        { icon: 'alarm', label: 'Alarm dismissed' },
        { icon: 'weather', label: 'Brief queued' },
      ],
      origin,
    );
  };

  const handlePushFullEsp32 = (origin?: { x: number; y: number }) => {
    const openTasks = tasks.filter((t) => t.status === 'needsAction');
    const prog = calculateHabitProgress(habits);
    const stamp = new Date().toISOString();
    setLastPeriodicSyncAt(stamp);
    launchNovaFlight(
      [
        { icon: 'schedule', label: `${calendarEvents.length} events` },
        { icon: 'tasks', label: `${openTasks.length} tasks` },
        {
          icon: 'weather',
          label: briefing.weather
            ? `${briefing.weather.tempC}°C ${briefing.weather.condition}`
            : 'Briefing',
        },
        { icon: 'habits', label: `${prog.completed}/${prog.total} habits` },
      ],
      origin,
    );
    pushEsp32Log('Full state uploaded to Nova', 'briefing');
    emitBackendCommand('PUSH_FULL_STATE', {
      lcdLines: esp32Payload.lcdLines,
      voiceScript: esp32Payload.voiceScript,
      scheduleCount: calendarEvents.length,
      openTasksCount: openTasks.length,
      habitsCompleted: prog.completed,
      habitsTotal: prog.total,
      pomodoro: {
        phase: pomodoro.phase,
        focusMinutes: pomodoro.focusMinutes,
        breakMinutes: pomodoro.breakMinutes,
        secondsRemaining: pomodoro.secondsRemaining,
        isRunning: pomodoro.isRunning,
      },
      alarms: alarms.map((a) => ({
        id: a.id,
        time: a.time,
        label: a.label,
        enabled: a.enabled,
        tone: a.tone,
        rampSeconds: a.rampSeconds,
      })),
      esp32Config,
    });
  };

  const handleSaveEsp32Config = (
    nextConfig: Esp32HardwareConfig,
    origin?: { x: number; y: number },
  ) => {
    setEsp32Config(nextConfig);
    saveEsp32Config(nextConfig);
    pushEsp32Log('Display, watchdog & sound settings synced to Nova', 'hardware');
    emitBackendCommand('ESP32_CONFIG_SYNC', { ...nextConfig });
    launchNovaFlight(
      [
        {
          icon: 'timer',
          label: nextConfig.autoDimEnabled ? 'Auto-dim on' : 'LCD settings',
        },
        {
          icon: 'alarm',
          label: `${nextConfig.defaultTone} tone`,
        },
      ],
      origin,
    );
  };

  const handleEnablePushAlerts = async () => {
    const result = await requestBrowserAlerts();
    const updated: PushNotificationConfig = {
      ...pushConfig,
      permissionState: result.permissionState,
    };
    setPushConfig(updated);
    savePushConfig(updated);
    setPushStatusNotice(result.message);
    if (result.permissionState === 'granted') {
      pushEsp32Log('Browser alerts enabled', 'alerts');
    }
  };

  const handleUpdatePushConfig = (next: PushNotificationConfig) => {
    setPushConfig(next);
    savePushConfig(next);
  };

  const handleTestPushAlert = async () => {
    const title = 'Nova Hub Test Alert';
    const body = 'Calendar & alarm reminders are active.';
    setAlertToast({ title, body });
    const shown = await showNovaNotification({
      title,
      body,
      tag: 'nova-test-alert',
    });
    setPushStatusNotice(shown ? 'Notification delivered.' : 'In-app alert shown.');
  };

  const applyIncomingNovaStatus = useCallback(
    (incoming: NovaDeviceStatus) => {
      const novaEvent = describeNovaEvent(incoming.lastEvent);
      if (
        novaEvent &&
        incoming.lastEventAt !== null &&
        incoming.lastEventAt !== lastProcessedEventAtRef.current
      ) {
        lastProcessedEventAtRef.current = incoming.lastEventAt;
        pushEsp32Log(novaEvent.message, novaEvent.category);
        // The Nova already stopped the alarm, so no ALARM_DISMISS command goes back.
        if (novaEvent.endsFiringAlarm) setFiringAlarmId(null);
        // The Nova stops after a phase and waits for a button press.
        if (novaEvent.endsPomodoroPhase) {
          setPomodoro((prev) => {
            const phase: PomodoroPhase = prev.phase === 'focus' ? 'break' : 'focus';
            const minutes = phase === 'focus' ? prev.focusMinutes : prev.breakMinutes;
            return { ...prev, phase, isRunning: false, secondsRemaining: minutes * 60 };
          });
        }
      }

      // Side effects run here, not in a state updater (StrictMode runs updaters twice).
      const prev = latestNovaStatusRef.current;
      const isNewBluetoothExit =
        incoming.lastEvent === 'BLUETOOTH_EXITED' &&
        incoming.lastEventAt !== null &&
        incoming.lastEventAt !== lastProcessedEventAtRef.current;

      const isNewHotspotExit =
        incoming.lastEvent === 'HOTSPOT_EXITED' &&
        incoming.lastEventAt !== null &&
        incoming.lastEventAt !== lastProcessedEventAtRef.current;

      if ((prev.bluetoothMode && !incoming.bluetoothMode) || isNewBluetoothExit) {
        lastProcessedEventAtRef.current = incoming.lastEventAt;
        pushEsp32Log('Nova exited Bluetooth mode', 'connectivity');
        setNovaArrivedKey((k) => k + 1);
      } else if ((prev.hotspotMode && !incoming.hotspotMode) || isNewHotspotExit) {
        lastProcessedEventAtRef.current = incoming.lastEventAt;
        pushEsp32Log('Nova exited Hotspot mode', 'connectivity');
        setNovaArrivedKey((k) => k + 1);
      } else if (
        incoming.connectedWifi &&
        incoming.connectedWifi !== prev.connectedWifi
      ) {
        pushEsp32Log(
          `Nova connected to Wi-Fi "${incoming.connectedWifi}"`,
          'connectivity',
        );
        setNovaArrivedKey((k) => k + 1);
      }
      latestNovaStatusRef.current = incoming;
      setNovaStatus(incoming);
    },
    [pushEsp32Log],
  );

  // Poll faster while the Nova is installing an update so progress shows up quickly.
  const firmwareBusy = isUpdateBusy(novaStatus.firmwareUpdate);

  useEffect(() => {
    if (!user) return;
    let cancelled = false;

    const pollStatus = async () => {
      const next = await fetchNovaDeviceStatus();
      if (cancelled) return;
      if (!next.ok) {
        setSessionEnded(next.reason === 'signed-out');
        setServerReachable(next.reason === 'signed-out');
        return;
      }
      setSessionEnded(false);
      setServerReachable(true);
      applyIncomingNovaStatus(next.status);
      // Another browser changed the saved settings, or the first load did not finish.
      if (!stateLoadedRef.current || next.stateRev !== stateRevRef.current) {
        void loadRemoteState();
      }
    };

    void pollStatus();
    const intervalMs =
      novaStatus.bluetoothMode ||
      novaStatus.hotspotMode ||
      novaStatus.pendingWifiSsid ||
      firmwareBusy
        ? 4000
        : 15000;
    const timer = window.setInterval(() => {
      void pollStatus();
    }, intervalMs);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [
    applyIncomingNovaStatus,
    loadRemoteState,
    novaStatus.bluetoothMode,
    novaStatus.hotspotMode,
    novaStatus.pendingWifiSsid,
    firmwareBusy,
    user,
  ]);

  const handleUpdateWifiNetworks = (next: WifiNetworkEntry[]) => {
    const normalized = normalizeWifiPriorities(next);
    setWifiNetworks(normalized);
    saveWifiNetworksMeta(normalized);
  };

  const handleSendWifiPriorityList = (
    networks: WifiNetworkEntry[],
    origin?: { x: number; y: number },
  ) => {
    const normalized = normalizeWifiPriorities(networks);
    if (normalized.length === 0) return;

    setWifiNetworks(normalized);
    saveWifiNetworksMeta(normalized);
    setNovaStatus((prev) => ({
      ...prev,
      pendingWifiSsid: normalized[0].ssid,
    }));

    pushEsp32Log(
      `Sent ${normalized.length} prioritized Wi-Fi ${
        normalized.length === 1 ? 'network' : 'networks'
      } to Nova`,
      'connectivity',
    );
    emitBackendCommand('WIFI_PROFILES_SYNC', {
      networks: normalized.map((n) => ({
        ssid: n.ssid,
        password: n.password,
        priority: n.priority,
      })),
    });
    launchNovaFlight(
      [
        { icon: 'wifi', label: `#1 ${normalized[0].ssid}` },
        { icon: 'wifi', label: `${normalized.length} Wi-Fi priority` },
      ],
      origin,
    );
  };

  const handleToggleHotspotMode = (
    config: HotspotConfig,
    enabled: boolean,
    origin?: { x: number; y: number },
  ) => {
    const nowIso = new Date().toISOString();
    lastProcessedEventAtRef.current = nowIso;
    setHotspotConfig(config);
    saveHotspotConfigMeta(config);

    setNovaStatus((prev) => ({
      ...prev,
      hotspotMode: enabled,
      hotspotSsid: enabled ? config.ssid : null,
      hotspotRedirectUrl: enabled && config.redirectMode === 'custom' ? config.redirectUrl : null,
      bluetoothMode: enabled ? false : prev.bluetoothMode,
      lastEvent: enabled ? 'HOTSPOT_MODE_ENABLED' : 'HOTSPOT_MODE_DISABLED',
      lastEventAt: nowIso,
    }));

    pushEsp32Log(
      enabled
        ? `Hotspot "${config.ssid}" started on Nova`
        : 'Hotspot stopped on Nova',
      'connectivity',
    );
    emitBackendCommand('HOTSPOT_MODE', {
      enabled,
      ssid: config.ssid,
      password: config.password,
      redirectMode: config.redirectMode,
      redirectUrl: config.redirectUrl,
    });
    launchNovaFlight(
      [
        {
          icon: 'hotspot',
          label: enabled ? config.ssid : 'Hotspot off',
        },
        {
          icon: 'hotspot',
          label: enabled ? 'Host mode active' : 'Nova',
        },
      ],
      origin,
    );
  };

  const handleRefreshDeviceStatus = () => {
    void fetchNovaDeviceStatus().then((next) => {
      setSessionEnded(!next.ok && next.reason === 'signed-out');
      setServerReachable(next.ok || next.reason === 'signed-out');
      if (next.ok) {
        applyIncomingNovaStatus(next.status);
      }
    });
  };

  const openPalette = (query = '') => {
    closeSettings();
    setPaletteQuery(query);
    setPaletteOpen(true);
  };

  /** Runs a quick-add or command. A returned message keeps the palette open and is shown in it. */
  const handlePaletteAction = (action: PaletteAction): string | null => {
    switch (action.type) {
      case 'add-task': {
        if (!googleLinked || !selectedTaskListId) return 'Connect Google first, then try again.';
        setPendingTaskMutation({ type: 'create', taskListId: selectedTaskListId, title: action.title });
        return null;
      }
      case 'add-alarm': {
        const error = handleAddAlarm(action.time, action.label);
        if (error) return error;
        setAlertToast({
          title: 'Alarm added',
          body: `${formatDisplayTime(action.time)}${action.label ? ` ${action.label}` : ''} is stored on your Nova.`,
        });
        return null;
      }
      case 'add-habit': {
        const error = handleAddHabit(action.title);
        if (error) return error;
        setAlertToast({ title: 'Habit added', body: action.title });
        return null;
      }
      case 'goto':
        handleSelectTab(action.tab);
        return null;
      case 'toggle-focus':
        handleTogglePomodoro();
        return null;
      case 'upload':
        handlePushFullEsp32();
        return null;
      case 'refresh-briefing':
        handleRefreshBriefing();
        return null;
      case 'open-settings':
        openSettings();
        return null;
    }
  };

  if (isCheckingAuth || !user) {
    return (
      <MotionProvider enabled={appSettings.animationsEnabled}>
        <SignedOutConnectView
          onSignIn={handleLogin}
          isSigningIn={isLoggingIn}
          isCheckingAuth={isCheckingAuth}
          notice={authNotice}
          demo={isDemo}
          googleConfigured={googleConfigured}
        />
      </MotionProvider>
    );
  }

  const activeListTitle =
    taskLists.find((l) => l.id === selectedTaskListId)?.title || 'My Tasks';

  const effectiveTab: NovaTab =
    !isDesktop && activeTab === 'schedule' ? 'overview' : activeTab;

  const MOBILE_TAB_ORDER: NovaTab[] = ['overview', 'tasks', 'essentials', 'connectivity', 'device'];
  const handleSwipeStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement;
    // Sliders, text fields and scrolling lists keep their own horizontal gestures.
    if (isDesktop || e.touches.length !== 1 || target.closest('input, textarea, select, [data-no-swipe]')) {
      swipeStartRef.current = null;
      return;
    }
    swipeStartRef.current = { x: e.touches[0].clientX, y: e.touches[0].clientY };
  };
  const handleSwipeEnd = (e: React.TouchEvent) => {
    const start = swipeStartRef.current;
    swipeStartRef.current = null;
    if (!start || e.changedTouches.length === 0) return;
    const dx = e.changedTouches[0].clientX - start.x;
    const dy = e.changedTouches[0].clientY - start.y;
    const target = swipeTargetTab(effectiveTab, dx, dy, MOBILE_TAB_ORDER);
    if (target) handleSelectTab(target);
  };

  const openTasksCount = tasks.filter((t) => t.status === 'needsAction').length;
  const habitProgress = calculateHabitProgress(habits);
  const nextEnabledAlarm = findNextEnabledAlarm(alarms, now);

  const firstName = user.name?.split(' ')[0] || user.email.split('@')[0] || '';
  const greeting = getGreeting(now);
  const dateLabel = formatHeaderDate(now);
  const shortClock = formatShortClock(now);

  const desktopTitleMap: Record<NovaTab, string> = {
    overview: 'Overview',
    schedule: 'Schedule',
    tasks: 'Tasks & Habits',
    essentials: 'Essentials',
    connectivity: 'Connectivity',
    device: 'Nova',
  };

  const renderScheduleCard = () => (
    <ScheduleCard
      schedule={scheduleAnalysis}
      rangeMode={scheduleRangeMode}
      selectedDateKey={selectedScheduleDate}
      laterEvents={laterEvents}
      lastSyncedAt={calendarSyncedAt}
      isLoading={calendarLoading}
      error={calendarError}
      onChangeRange={handleChangeScheduleRange}
      onRefreshSchedule={(origin) => {
        if (!googleLinked) {
          handleRelinkWorkspace();
          return;
        }
        launchNovaFlight(
          [
            { icon: 'schedule', label: `${calendarEvents.length} events` },
            { icon: 'schedule', label: 'Schedule synced' },
          ],
          origin,
        );
        void loadCalendar(scheduleRangeMode, selectedScheduleDate);
      }}
      onReauth={handleRelinkWorkspace}
    />
  );

  const renderBriefingCard = () => (
    <BriefingCard
      briefing={briefing}
      locationPref={locationPref}
      onUpdateLocationPref={handleUpdateLocationPref}
      onDetectGpsLocation={(origin) => void handleDetectGpsLocation(origin)}
      onRefreshBriefing={handleRefreshBriefing}
      isRefreshing={isRefreshingBriefing}
      error={briefingError}
      lastRefreshTapMs={lastBriefingTapMs}
    />
  );

  const renderTasksCard = () => (
    <GoogleTasksCard
      taskLists={taskLists}
      selectedListId={selectedTaskListId}
      tasks={tasks}
      isLoading={tasksLoading}
      error={tasksError}
      onSelectList={handleSelectTaskList}
      onRefreshTasks={(origin) => {
        if (!googleLinked) {
          handleRelinkWorkspace();
          return;
        }
        launchNovaFlight(
          [
            { icon: 'tasks', label: `${openTasksCount} open tasks` },
            { icon: 'tasks', label: 'Tasks to Nova' },
          ],
          origin,
        );
        if (selectedTaskListId) {
          void loadTasksForSelectedList(selectedTaskListId);
        }
      }}
      onRequestMutation={setPendingTaskMutation}
      onReauth={handleRelinkWorkspace}
    />
  );

  const renderHabitsCard = () => (
    <HabitsCard
      habits={habits}
      onToggleHabit={handleToggleHabit}
      onAddHabit={handleAddHabit}
      onDeleteHabit={handleDeleteHabit}
    />
  );

  return (
    <MotionProvider enabled={appSettings.animationsEnabled}>
    <div
      id="top"
      className="relative min-h-dvh pb-[calc(9rem+env(safe-area-inset-bottom))] md:pb-8 text-slate-900"
    >
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-3 focus:top-3 focus:z-[60] focus:rounded-xl focus:bg-slate-900 focus:px-4 focus:py-2.5 focus:text-sm focus:font-semibold focus:text-white"
      >
        Skip to content
      </a>
      {/* Subtle Drifting Ambient Field */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="animate-orb-slow absolute -left-24 -top-24 h-80 w-80 rounded-full bg-slate-300/20 blur-3xl sm:h-[420px] sm:w-[420px]" />
        <div className="animate-orb-slow-alt absolute -bottom-24 -right-24 h-80 w-80 rounded-full bg-slate-200/25 blur-3xl sm:h-[420px] sm:w-[420px]" />
      </div>

      {/* Mobile Top Bar */}
      <TopHeader
        now={now}
        onOpenSettings={() => openSettings()}
        onOpenQuickAdd={() => openPalette()}
      />

      {/* Responsive Desktop Rail + Main Workspace */}
      <div className="relative z-10 md:mx-auto md:flex md:max-w-[1440px] md:items-start md:gap-6 md:px-6 md:pt-4 lg:px-8">
        <DesktopSidebar
          user={user}
          activeTab={effectiveTab}
          onSelectTab={handleSelectTab}
          novaStatus={novaStatus}
          novaArrivedKey={novaArrivedKey}
          animationsEnabled={appSettings.animationsEnabled}
          onOpenSettings={() => openSettings()}
          onOpenQuickAdd={() => openPalette()}
        />

        <div className="min-w-0 flex-1">
          <StatusBanner
            now={now}
            serverReachable={serverReachable}
            signedOut={sessionEnded}
            novaStatus={novaStatus}
            onRetry={handleRefreshDeviceStatus}
          />

          {/* Desktop Workspace Header Bar */}
          <div className="hidden md:flex items-center justify-between gap-4 pb-4">
            <div className="min-w-0">
              <h1 className="text-xl font-bold tracking-tight text-slate-900">
                {desktopTitleMap[effectiveTab]}
              </h1>
              <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-600 tabular-nums">
                {firstName && (
                  <>
                    <span>
                      {greeting}, <span className="font-medium text-slate-800">{firstName}</span>
                    </span>
                    <span aria-hidden="true" className="text-slate-300">
                      ·
                    </span>
                  </>
                )}
                <span>{dateLabel}</span>
                <span aria-hidden="true" className="text-slate-300">
                  ·
                </span>
                <time dateTime={now.toISOString()} className="font-mono font-medium text-slate-800">
                  {shortClock}
                </time>
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {firingAlarm && (
                <button
                  type="button"
                  onClick={(e) => {
                    const rect = e.currentTarget.getBoundingClientRect();
                    handleDismissAlarm({
                      x: rect.left + rect.width / 2,
                      y: rect.top + rect.height / 2,
                    });
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-amber-700 px-3.5 text-xs font-semibold text-white transition-transform hover:bg-amber-800 active:scale-95 whitespace-nowrap"
                >
                  <BellOff className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Dismiss on Nova</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => openPalette()}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-white/70 px-3.5 text-xs font-semibold text-slate-800 transition-all hover:bg-white active:scale-95 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <Search className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Quick add</span>
              </button>

              <button
                type="button"
                onClick={(e) => {
                  const rect = e.currentTarget.getBoundingClientRect();
                  handlePushFullEsp32({
                    x: rect.left + rect.width / 2,
                    y: rect.top + rect.height / 2,
                  });
                }}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-xs font-semibold text-white transition-all hover:bg-slate-800 hover:shadow-md active:scale-95 whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
              >
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Upload to Nova</span>
              </button>
            </div>
          </div>

          <main
            key={effectiveTab}
            id="main-content"
            tabIndex={-1}
            onTouchStart={handleSwipeStart}
            onTouchEnd={handleSwipeEnd}
            className="animate-tab-in px-3 pt-4 focus:outline-none sm:px-6 md:px-0 md:pt-0"
          >
            {/* 0. Desktop Overview Command Workspace */}
            {effectiveTab === 'overview' && (
              <div className="flex flex-col gap-5">
                <TodayHero
                  now={now}
                  greeting={greeting}
                  firstName={firstName}
                  dateLabel={dateLabel}
                  schedule={scheduleAnalysis}
                  nowMinutes={nowMinutes}
                  tasks={tasks}
                  habits={habits}
                  habitProgress={habitProgress}
                  nextAlarm={nextEnabledAlarm}
                  pomodoro={pomodoro}
                  weather={briefing.weather}
                  novaStatus={novaStatus}
                  googleLinked={googleLinked}
                  calendarLoading={calendarLoading}
                  tasksLoading={tasksLoading}
                  onSelectTab={handleSelectTab}
                  onToggleFocus={handleTogglePomodoro}
                  onAddTask={() => openPalette('task ')}
                  onAddAlarm={() => openPalette('alarm ')}
                  onUpload={handlePushFullEsp32}
                  onConnectNova={() => openSettings('nova')}
                />

                {/* Desktop 12-Col Bento Grid */}
                <div className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
                  <div className="flex flex-col gap-5 xl:col-span-7">
                    {renderScheduleCard()}
                    {isDesktop && renderTasksCard()}
                  </div>
                  <div className="flex flex-col gap-5 xl:col-span-5">
                    {renderBriefingCard()}
                    {isDesktop && renderHabitsCard()}
                  </div>
                </div>
              </div>
            )}

            {/* 1. Schedule + Briefing */}
            {effectiveTab === 'schedule' && (
              <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-12 items-start">
                <div className="lg:col-span-7">{renderScheduleCard()}</div>
                <div className="flex flex-col gap-4 sm:gap-5 lg:col-span-5">
                  {renderBriefingCard()}
                </div>
              </div>
            )}

            {/* 2. Tasks & Habits */}
            {effectiveTab === 'tasks' && (
              <div className="grid grid-cols-1 gap-4 sm:gap-5 lg:grid-cols-2 items-start">
                {renderTasksCard()}
                {renderHabitsCard()}
              </div>
            )}

            {/* 3. Essentials (Nova-only Custom Pomodoro & NTP Alarms + Sound) */}
            {effectiveTab === 'essentials' && (
              <PomodoroAlarmCard
                pomodoro={pomodoro}
                alarms={alarms}
                firingAlarm={firingAlarm}
                esp32Config={esp32Config}
                onTogglePomodoroOnNova={handleTogglePomodoro}
                onResetPomodoroOnNova={handleResetPomodoro}
                onSwitchPomodoroPhase={handleSwitchPomodoroPhase}
                onUpdatePomodoroDurations={handleUpdatePomodoroDurations}
                onAddAlarm={handleAddAlarm}
                onToggleAlarm={handleToggleAlarm}
                onDeleteAlarm={handleDeleteAlarm}
                onTriggerAlarmOnNova={handleTriggerAlarmNow}
                onDismissAlarmOnNova={handleDismissAlarm}
                onSaveSoundConfig={handleSaveEsp32Config}
              />
            )}

            {/* 4. Connectivity (Wi-Fi Priority, Time & Watchdog, Bluetooth & Hotspot Mode) */}
            {effectiveTab === 'connectivity' && (
              <NovaConnectivityCard
                status={novaStatus}
                wifiNetworks={wifiNetworks}
                hotspotConfig={hotspotConfig}
                esp32Config={esp32Config}
                onUpdateWifiNetworks={handleUpdateWifiNetworks}
                onSendWifiPriorityList={handleSendWifiPriorityList}
                onToggleHotspotMode={handleToggleHotspotMode}
                onSaveWatchdogConfig={handleSaveEsp32Config}
                onRefreshDeviceStatus={handleRefreshDeviceStatus}
              />
            )}

            {/* 5. Nova (screen preview, Auto-Dim LCD & live sync activity) */}
            {effectiveTab === 'device' && (
              <div className="mx-auto flex max-w-[1380px] flex-col gap-4 sm:gap-5">
                <Esp32PreviewCard
                  now={now}
                  lcdData={{
                    schedule: scheduleAnalysis,
                    tasks,
                    habits,
                    weather: briefing.weather,
                    alarms,
                    pomodoro,
                    googleLinked,
                  }}
                  ringingLabel={firingAlarm ? firingAlarm.label : null}
                  logs={esp32Logs}
                  novaStatus={novaStatus}
                  esp32Config={esp32Config}
                  lastPeriodicSyncAt={lastPeriodicSyncAt}
                  isAlarmFiring={Boolean(firingAlarm)}
                  onDismissAlarm={handleDismissAlarm}
                  onSaveEsp32Config={handleSaveEsp32Config}
                  onOpenSettings={openSettings}
                  onSendLcdMessage={handleSendLcdMessage}
                />
              </div>
            )}
          </main>
        </div>
      </div>

      <ToastHost toast={alertToast} onDismiss={() => setAlertToast(null)} />

      {effectiveTab !== 'overview' && <QuickAddFab onClick={() => openPalette()} />}

      <CommandPalette
        open={paletteOpen}
        initialQuery={paletteQuery}
        context={{
          canAddTask: googleLinked && Boolean(selectedTaskListId),
          taskBlockedReason: googleLinked
            ? 'No task list found yet.'
            : 'Connect Google first to add tasks.',
          focusRunning: pomodoro.isRunning,
          isDesktop,
        }}
        onClose={() => setPaletteOpen(false)}
        onRun={handlePaletteAction}
      />

      <SettingsSheet
        open={settingsOpen}
        section={settingsSection}
        onSectionChange={openSettings}
        onUp={settingsUp}
        onClose={closeSettings}
        user={user}
        isDemo={isDemo}
        googleLinked={googleLinked}
        googleConfigured={googleConfigured}
        aiEnabled={aiEnabled}
        themePref={themePref}
        onThemePref={handleThemePref}
        animationsEnabled={appSettings.animationsEnabled}
        onToggleAnimations={handleToggleAnimations}
        pushConfig={pushConfig}
        pushStatusNotice={pushStatusNotice}
        onEnablePushAlerts={() => void handleEnablePushAlerts()}
        onUpdatePushConfig={handleUpdatePushConfig}
        onTestPushAlert={() => void handleTestPushAlert()}
        novaStatus={novaStatus}
        onReconnectGoogle={handleRelinkWorkspace}
        onSignOut={() => void handleSignOut()}
        briefingPreferences={briefingPreferences}
        onBriefingPreferences={handleBriefingPreferences}
        onRefreshBriefing={() => handleRefreshBriefing()}
        isRefreshingBriefing={isRefreshingBriefing}
        lastBriefingTapMs={lastBriefingTapMs}
        onRequestFirmwareUpdate={handleRequestFirmwareUpdate}
      />

      <BottomLiquidDock
        activeTab={activeTab}
        onSelectTab={handleSelectTab}
        novaArrivedKey={novaArrivedKey}
        animationsEnabled={motionOn}
        novaOnline={novaStatus.isOnline}
      />

      <NovaUploadPlaneOverlay
        flight={novaFlight}
        disabled={!motionOn}
        onArrive={() => setNovaArrivedKey((k) => k + 1)}
      />

      <TaskConfirmDialog
        mutation={pendingTaskMutation}
        listTitle={activeListTitle}
        isSubmitting={isMutatingTask}
        onConfirm={handleConfirmTaskMutation}
        onCancel={() => !isMutatingTask && setPendingTaskMutation(null)}
      />
    </div>
    </MotionProvider>
  );
}
