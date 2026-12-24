import crypto from 'node:crypto';
import express, { type Router } from 'express';
import type {
  BriefingWeather,
  DeviceSnapshot,
  Esp32BackendCommand,
  Esp32CommandType,
  HubState,
  NovaDeviceStatus,
} from '../src/types/hub';
import type { RawGoogleCalendarEvent, RawGoogleTask } from '../src/types/google';
import { clampPomodoroMinutes } from '../src/utils/deskLogic';
import { FirmwareStore } from './firmware';
import type { Workspace } from './google';
import {
  emptyHubState,
  sanitizeAlarms,
  sanitizeBriefing,
  sanitizeEsp32Config,
  sanitizeRedirectMode,
  sanitizeRedirectUrl,
  sanitizeTone,
} from './sanitize';
import { buildSnapshot, dayBounds } from './snapshot';
import type { Store, UserRecord } from './store';
import { clampInt, isRecord, sanitizeText, toAscii, truncateAscii } from './util';
import { fetchWeather, type WeatherQuery } from './weather';
import type { RateLimiter } from './ratelimit';

export class CommandError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
  }
}

/** Commands the ESP32 has to act on right away. They wait in a queue until the device acknowledges them. */
const ACTION_COMMANDS: ReadonlySet<string> = new Set([
  'WIFI_CONNECT',
  'WIFI_PROFILES_SYNC',
  'BLUETOOTH_MODE',
  'HOTSPOT_MODE',
  'POMODORO_CONFIG',
  'POMODORO_START',
  'POMODORO_PAUSE',
  'POMODORO_RESET',
  'POMODORO_SWITCH_PHASE',
  'ALARM_TRIGGER',
  'ALARM_DISMISS',
  'LCD_MESSAGE',
  'FIRMWARE_UPDATE',
]);

/** Commands that only change data. The server saves them and the device reads the result from the snapshot. */
const STATE_COMMANDS: ReadonlySet<string> = new Set([
  'ALARM_ADD',
  'ALARM_TOGGLE',
  'ALARM_DELETE',
  'SYNC_ALARMS',
  'ESP32_CONFIG_SYNC',
  'SYNC_SCHEDULE',
  'SYNC_TASKS_HABITS',
  'SYNC_BRIEFING',
  'PERIODIC_SYNC',
  'PUSH_FULL_STATE',
]);

/** Only the newest command of these types matters, so older queued copies are dropped. */
const LATEST_WINS: ReadonlySet<string> = new Set([
  'WIFI_PROFILES_SYNC',
  'BLUETOOTH_MODE',
  'HOTSPOT_MODE',
  'POMODORO_CONFIG',
  'LCD_MESSAGE',
  'FIRMWARE_UPDATE',
]);

const MAX_QUEUE = 50;
const MAX_COMMANDS_PER_SYNC = 10;
const QUEUE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
/** A late alarm, timer or mode change is worse than none, so these commands expire quickly. */
const QUEUE_MAX_AGE_BY_COMMAND: Readonly<Record<string, number>> = {
  ALARM_TRIGGER: 120_000,
  ALARM_DISMISS: 120_000,
  POMODORO_START: 120_000,
  POMODORO_PAUSE: 120_000,
  POMODORO_RESET: 120_000,
  POMODORO_SWITCH_PHASE: 120_000,
  BLUETOOTH_MODE: 300_000,
  HOTSPOT_MODE: 300_000,
  WIFI_CONNECT: 300_000,
  LCD_MESSAGE: 120_000,
  FIRMWARE_UPDATE: 10 * 60_000,
};
/** A queued or running update that brings no news for this long is called failed. */
const FIRMWARE_SILENCE_MS = 10 * 60_000;
const LCD_MESSAGE_GAP_MS = 1000;
const LCD_LINE_CHARS = 16;
const EVENTS_TTL_MS = 60_000;
const TASKS_TTL_MS = 120_000;
// fetchWeather keeps its own 10 minute cache, so this only has to be short.
const WEATHER_TTL_MS = 60_000;
const RETRY_AFTER_ERROR_MS = 30_000;
const PENDING_WIFI_MS = 60_000;
const FIRST_LOAD_WAIT_MS = 2500;
const TASK_LIST_ID = /^[A-Za-z0-9_.=-]{1,200}$/;
export const POLL_SECONDS = 5;

/** Wi-Fi names are matched exactly by the Nova, so only trim them (sanitizeText would merge inner spaces). */
function trimSsid(value: unknown, maxLen: number): string {
  if (typeof value !== 'string') return '';
  return value.replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, maxLen);
}

interface QueuedCommand {
  envelope: Esp32BackendCommand;
  queuedAt: number;
}

type CacheSlot = 'events' | 'tasks' | 'weather';

interface CacheEntry {
  key: string;
  at: number;
  ttl: number;
  value: unknown;
}

/** One refresh per slot at a time; every sync that needs it shares the same promise. */
interface Inflight {
  key: string;
  promise: Promise<void>;
}

interface Runtime {
  queue: QueuedCommand[];
  status: NovaDeviceStatus;
  pendingWifiAt: number;
  /** The Nova said it has a hotspot on and is still on the home Wi-Fi, so it keeps checking in. */
  hotspotWithWifi: boolean;
  snapshotRev: number;
  snapshotHash: string;
  caches: Partial<Record<CacheSlot, CacheEntry>>;
  inflight: Partial<Record<CacheSlot, Inflight>>;
  /** Task list the web app showed last; the Nova counts the tasks of this list. */
  taskListId: string | null;
  lastLcdMessageAt: number;
}

function waitAtMost(promise: Promise<unknown>, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, ms);
    void promise.then(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

function freshStatus(): NovaDeviceStatus {
  return {
    connectedWifi: null,
    pendingWifiSsid: null,
    wifiConnected: false,
    bluetoothMode: false,
    hotspotMode: false,
    hotspotSsid: null,
    hotspotRedirectUrl: null,
    isOnline: false,
    ntpSynced: false,
    storedAlarmCount: 0,
    lastEvent: null,
    lastEventAt: null,
    lastSeenAt: null,
    firmwareVersion: null,
    firmwareUpdate: { state: 'idle', targetVersion: null, error: null, at: null },
  };
}

/** One line for the 16x2 LCD: printable ASCII only. */
export function lcdLine(value: unknown): string {
  if (typeof value !== 'string') return '';
  return toAscii(value, true).slice(0, LCD_LINE_CHARS).trimEnd();
}

function firmwareVersionText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  return value.replace(/[^0-9A-Za-z._-]/g, '').slice(0, 16) || null;
}

function cleanPomodoroPayload(payload: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  if (payload.phase === 'focus' || payload.phase === 'break') clean.phase = payload.phase;
  if (payload.durationSeconds !== undefined) {
    clean.durationSeconds = clampInt(payload.durationSeconds, 60, 5400, 1500);
  }
  if (payload.secondsRemaining !== undefined) {
    clean.secondsRemaining = clampInt(payload.secondsRemaining, 0, 5400, 0);
  }
  if (payload.focusMinutes !== undefined) {
    clean.focusMinutes = clampPomodoroMinutes(Number(payload.focusMinutes), 25, 90);
  }
  if (payload.breakMinutes !== undefined) {
    clean.breakMinutes = clampPomodoroMinutes(Number(payload.breakMinutes), 5, 30);
  }
  return clean;
}

export interface SyncResponse {
  ok: true;
  serverTimeMs: number;
  pollSeconds: number;
  commands: Esp32BackendCommand[];
  snapshotRev: number;
  snapshot: DeviceSnapshot | null;
}

export class DeviceHub {
  private runtimes = new Map<string, Runtime>();

  constructor(
    private readonly store: Store,
    private readonly workspace: Workspace,
    private readonly weatherLookup: (query: WeatherQuery) => Promise<BriefingWeather> = fetchWeather,
    private readonly firmware: FirmwareStore = new FirmwareStore(store.dataDir),
  ) {}

  private runtime(userId: string): Runtime {
    let rt = this.runtimes.get(userId);
    if (!rt) {
      rt = {
        queue: [],
        status: freshStatus(),
        pendingWifiAt: 0,
        hotspotWithWifi: false,
        // Starts from the clock so the number keeps growing across server restarts.
        snapshotRev: Math.floor(Date.now() / 1000),
        snapshotHash: '',
        caches: {},
        inflight: {},
        taskListId: null,
        lastLcdMessageAt: 0,
      };
      this.runtimes.set(userId, rt);
    }
    return rt;
  }

  private mutateState(user: UserRecord, change: (state: HubState) => void): void {
    // Until the web app has saved its settings once, the app's own copy is the only copy.
    if (!user.state) return;
    this.store.update(user.id, (u) => {
      if (u.state) change(u.state);
    });
  }

  // ---- Web app side -------------------------------------------------------

  getStatus(user: UserRecord): { status: NovaDeviceStatus; queuedCount: number; stateRev: number } {
    const rt = this.runtime(user.id);
    this.expirePendingWifi(rt);
    this.expireFirmwareUpdate(rt);
    this.evaluateOnline(rt, user);
    return { status: rt.status, queuedCount: rt.queue.length, stateRev: user.stateRev };
  }

  /** Mark cached Google data as old so the next device sync refreshes it (and answers from the old copy meanwhile). */
  invalidate(user: UserRecord, what: 'events' | 'tasks' | 'all' = 'all'): void {
    const rt = this.runtime(user.id);
    const slots: CacheSlot[] = what === 'all' ? ['events', 'tasks'] : [what];
    for (const slot of slots) {
      const entry = rt.caches[slot];
      if (entry) entry.at = 0;
      // A refresh that started before the change would bring back the old data.
      delete rt.inflight[slot];
    }
  }

  enqueueCommand(user: UserRecord, body: unknown): { id: string; queuedCount: number; status: NovaDeviceStatus } {
    const input = isRecord(body) ? body : {};
    const command = sanitizeText(input.command, 48);
    const isAction = ACTION_COMMANDS.has(command);
    if (!isAction && !STATE_COMMANDS.has(command)) {
      throw new CommandError('Unsupported Nova command.');
    }
    if (!isRecord(input.payload)) {
      throw new CommandError('Command payload must be a JSON object.');
    }

    const payload: Record<string, unknown> = { ...input.payload };
    const rt = this.runtime(user.id);
    const nowIso = new Date().toISOString();

    const delivered = this.applyCommand(user, rt, command, payload, nowIso);

    const envelope: Esp32BackendCommand = {
      id: sanitizeText(input.id, 64) || `cmd-${Date.now()}-${crypto.randomBytes(3).toString('hex')}`,
      timestamp: sanitizeText(input.timestamp, 40) || nowIso,
      command: command as Esp32CommandType,
      payload: delivered,
    };

    if (isAction) {
      if (LATEST_WINS.has(command)) {
        rt.queue = rt.queue.filter((q) => q.envelope.command !== command);
      }
      rt.queue.push({ envelope, queuedAt: Date.now() });
      if (rt.queue.length > MAX_QUEUE) rt.queue.splice(0, rt.queue.length - MAX_QUEUE);
    }

    return { id: envelope.id, queuedCount: rt.queue.length, status: rt.status };
  }

  /** Updates saved settings and device status for a command, and returns the payload the ESP32 should receive. */
  private applyCommand(
    user: UserRecord,
    rt: Runtime,
    command: string,
    payload: Record<string, unknown>,
    nowIso: string,
  ): Record<string, unknown> {
    const status = rt.status;

    switch (command) {
      case 'WIFI_CONNECT': {
        const ssid = trimSsid(payload.ssid, 64);
        if (!ssid) throw new CommandError('Wi-Fi SSID is required.');
        payload.ssid = ssid;
        payload.password = typeof payload.password === 'string' ? payload.password.slice(0, 128) : '';
        status.pendingWifiSsid = ssid;
        rt.pendingWifiAt = Date.now();
        status.lastEvent = 'WIFI_CONNECT_QUEUED';
        status.lastEventAt = nowIso;
        break;
      }
      case 'WIFI_PROFILES_SYNC': {
        const raw = Array.isArray(payload.networks) ? payload.networks.slice(0, 10) : [];
        const networks = raw
          .map((entry, idx) => {
            const item = isRecord(entry) ? entry : {};
            const ssid = trimSsid(item.ssid, 64);
            const password = typeof item.password === 'string' ? item.password.slice(0, 128) : '';
            const priority =
              typeof item.priority === 'number' && Number.isFinite(item.priority)
                ? Math.max(1, Math.round(item.priority))
                : idx + 1;
            return ssid ? { priority, ssid, password } : null;
          })
          .filter((x): x is { priority: number; ssid: string; password: string } => x !== null)
          .sort((a, b) => a.priority - b.priority)
          .map((item, idx) => ({ ...item, priority: idx + 1 }));

        if (networks.length === 0) throw new CommandError('At least one Wi-Fi network is required.');
        payload.networks = networks;
        status.lastEvent = 'WIFI_PROFILES_QUEUED';
        status.lastEventAt = nowIso;
        break;
      }
      case 'BLUETOOTH_MODE': {
        const enabled = Boolean(payload.enabled);
        payload.enabled = enabled;
        status.bluetoothMode = enabled;
        if (enabled) {
          status.wifiConnected = false;
          status.hotspotMode = false;
        }
        status.lastEvent = enabled ? 'BLUETOOTH_MODE_ENABLED' : 'BLUETOOTH_MODE_DISABLED';
        status.lastEventAt = nowIso;
        break;
      }
      case 'HOTSPOT_MODE': {
        const enabled = Boolean(payload.enabled);
        const ssid = sanitizeText(payload.ssid, 32) || 'Nova-Hub';
        const password = typeof payload.password === 'string' ? payload.password.slice(0, 64) : '';
        const wantsLink = payload.redirectMode !== 'default' && payload.redirectMode !== 'none';
        const rawUrl = wantsLink && typeof payload.redirectUrl === 'string' ? payload.redirectUrl.trim() : '';
        const redirectUrl = sanitizeRedirectUrl(rawUrl);
        if (rawUrl && !redirectUrl) {
          throw new CommandError('Hotspot redirect URL must be a valid http:// or https:// link.');
        }
        const redirectMode = sanitizeRedirectMode(payload.redirectMode, redirectUrl);
        payload.enabled = enabled;
        payload.ssid = ssid;
        payload.password = password;
        payload.redirectMode = redirectMode;
        payload.redirectUrl = redirectMode === 'custom' ? redirectUrl : '';

        status.hotspotMode = enabled;
        status.hotspotSsid = enabled ? ssid : null;
        status.hotspotRedirectUrl = enabled && redirectMode === 'custom' ? redirectUrl : null;
        if (enabled) {
          status.bluetoothMode = false;
        }
        status.lastEvent = enabled ? 'HOTSPOT_MODE_ENABLED' : 'HOTSPOT_MODE_DISABLED';
        status.lastEventAt = nowIso;
        break;
      }
      case 'POMODORO_CONFIG': {
        this.mutateState(user, (state) => {
          state.pomodoro.focusMinutes = clampPomodoroMinutes(
            Number(payload.focusMinutes),
            state.pomodoro.focusMinutes,
            90,
          );
          state.pomodoro.breakMinutes = clampPomodoroMinutes(
            Number(payload.breakMinutes),
            state.pomodoro.breakMinutes,
            30,
          );
        });
        return cleanPomodoroPayload(payload);
      }
      case 'SYNC_ALARMS': {
        this.mutateState(user, (state) => {
          state.alarms = sanitizeAlarms(payload.alarms, state.alarms);
        });
        status.storedAlarmCount = user.state?.alarms.length ?? 0;
        break;
      }
      case 'ESP32_CONFIG_SYNC': {
        this.mutateState(user, (state) => {
          state.esp32Config = sanitizeEsp32Config(payload);
        });
        break;
      }
      case 'PUSH_FULL_STATE': {
        this.mutateState(user, (state) => {
          if (Array.isArray(payload.alarms)) state.alarms = sanitizeAlarms(payload.alarms, state.alarms);
          if (isRecord(payload.esp32Config)) state.esp32Config = sanitizeEsp32Config(payload.esp32Config);
        });
        status.storedAlarmCount = user.state?.alarms.length ?? 0;
        this.invalidate(user);
        break;
      }
      case 'SYNC_BRIEFING': {
        const briefing = sanitizeBriefing(payload);
        if (briefing) {
          this.store.update(user.id, (u) => {
            u.briefing = briefing;
          });
        }
        break;
      }
      case 'LCD_MESSAGE': {
        const top = lcdLine(payload.top);
        const bottom = lcdLine(payload.bottom);
        if (!top && !bottom) {
          throw new CommandError('Type a message: at least one line needs printable text (letters, digits, punctuation).');
        }
        if (Date.now() - rt.lastLcdMessageAt < LCD_MESSAGE_GAP_MS) {
          throw new CommandError('One message per second, please wait a moment.', 429);
        }
        rt.lastLcdMessageAt = Date.now();
        const seconds = payload.seconds === undefined || payload.seconds === null ? 8 : clampInt(payload.seconds, 2, 3600, 8);
        return { top, bottom, seconds };
      }
      case 'FIRMWARE_UPDATE': {
        const image = this.firmware.info();
        if (!image.available || !image.version || !image.sha256) {
          throw new CommandError('No firmware image is stored on the server. Upload one first.', 409);
        }
        if (payload.force !== true && status.firmwareVersion === image.version) {
          throw new CommandError(
            `The Nova already runs version ${image.version}. Upload a newer image, or send force: true to install it again.`,
            409,
          );
        }
        status.firmwareUpdate = { state: 'queued', targetVersion: image.version, error: null, at: nowIso };
        status.lastEvent = 'FIRMWARE_UPDATE_QUEUED';
        status.lastEventAt = nowIso;
        // Never trust values from the browser: the Nova gets what is really stored.
        return { version: image.version, size: image.size, sha256: image.sha256 };
      }
      case 'SYNC_SCHEDULE':
        this.invalidate(user, 'events');
        break;
      case 'SYNC_TASKS_HABITS': {
        const listId = typeof payload.taskListId === 'string' ? payload.taskListId.trim() : '';
        if (TASK_LIST_ID.test(listId)) rt.taskListId = listId;
        this.invalidate(user, 'tasks');
        break;
      }
      case 'PERIODIC_SYNC':
        this.invalidate(user, 'tasks');
        break;
      case 'POMODORO_START':
      case 'POMODORO_PAUSE':
      case 'POMODORO_RESET':
      case 'POMODORO_SWITCH_PHASE':
        return cleanPomodoroPayload(payload);
      case 'ALARM_TRIGGER':
        return {
          alarmId: sanitizeText(payload.alarmId, 64),
          label: truncateAscii(sanitizeText(payload.label, 32) || 'Alarm', 32),
          time: typeof payload.time === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(payload.time) ? payload.time : '',
          tone: sanitizeTone(payload.tone),
          rampSeconds: clampInt(payload.rampSeconds, 0, 60, 0),
          maxVolumePct: clampInt(payload.maxVolumePct, 20, 100, 85),
          display: truncateAscii(sanitizeText(payload.display, 16) || 'WAKE UP!', 16),
          test: payload.test === true,
        };
      case 'ALARM_DISMISS':
        return {
          speakMorningBrief: payload.speakMorningBrief === true,
          voiceScript: truncateAscii(sanitizeText(payload.voiceScript, 400), 280),
        };
      default:
        break;
    }
    return payload;
  }

  // ---- ESP32 side ---------------------------------------------------------

  async sync(user: UserRecord, body: unknown): Promise<SyncResponse> {
    const input = isRecord(body) ? body : {};
    const rt = this.runtime(user.id);
    const now = new Date();

    if (Array.isArray(input.ack)) {
      const acked = new Set(input.ack.filter((id): id is string => typeof id === 'string').slice(0, 100));
      rt.queue = rt.queue.filter((q) => !acked.has(q.envelope.id));
    }
    const nowMs = Date.now();
    rt.queue = rt.queue.filter(
      (q) => nowMs - q.queuedAt < (QUEUE_MAX_AGE_BY_COMMAND[q.envelope.command] ?? QUEUE_MAX_AGE_MS),
    );

    this.applyDeviceStatus(rt, isRecord(input.status) ? input.status : {}, now);

    const snapshot = await this.currentSnapshot(user, rt, now);
    const deviceRev = typeof input.snapshotRev === 'number' ? input.snapshotRev : -1;

    return {
      ok: true,
      serverTimeMs: now.getTime(),
      pollSeconds: POLL_SECONDS,
      commands: rt.queue.slice(0, MAX_COMMANDS_PER_SYNC).map((q) => q.envelope),
      snapshotRev: rt.snapshotRev,
      snapshot: deviceRev === rt.snapshotRev ? null : snapshot,
    };
  }

  private applyDeviceStatus(rt: Runtime, report: Record<string, unknown>, now: Date): void {
    const status = rt.status;
    const nowIso = now.toISOString();
    status.lastSeenAt = nowIso;
    status.isOnline = true;

    if (typeof report.firmwareVersion === 'string') status.firmwareVersion = firmwareVersionText(report.firmwareVersion);

    if (typeof report.connectedWifi === 'string') {
      const ssid = trimSsid(report.connectedWifi, 64);
      status.connectedWifi = ssid || null;
      const pending = status.pendingWifiSsid;
      if (ssid && pending && ssid.toLowerCase() === pending.toLowerCase()) status.pendingWifiSsid = null;
    }
    if (typeof report.wifiConnected === 'boolean') status.wifiConnected = report.wifiConnected;
    if (typeof report.hotspotMode === 'boolean') {
      rt.hotspotWithWifi = report.hotspotMode && status.wifiConnected;
    }
    // The sync that delivers an enable command is built before the Nova knows about it and says false.
    const enablePending = (command: string) =>
      rt.queue.some((q) => q.envelope.command === command && q.envelope.payload.enabled === true);
    if (typeof report.bluetoothMode === 'boolean' && (report.bluetoothMode || !enablePending('BLUETOOTH_MODE'))) {
      status.bluetoothMode = report.bluetoothMode;
    }
    if (typeof report.hotspotMode === 'boolean' && (report.hotspotMode || !enablePending('HOTSPOT_MODE'))) {
      status.hotspotMode = report.hotspotMode;
      if (!report.hotspotMode) status.hotspotSsid = null;
    }
    if (typeof report.hotspotSsid === 'string') {
      status.hotspotSsid = sanitizeText(report.hotspotSsid, 32) || null;
    }
    if (typeof report.ntpSynced === 'boolean') status.ntpSynced = report.ntpSynced;
    if (typeof report.storedAlarmCount === 'number') {
      status.storedAlarmCount = clampInt(report.storedAlarmCount, 0, 20, 0);
    }

    const event = sanitizeText(report.event, 48);
    if (event) {
      if (event === 'BLUETOOTH_EXITED') status.bluetoothMode = false;
      if (event === 'HOTSPOT_EXITED') {
        status.hotspotMode = false;
        status.hotspotSsid = null;
        status.hotspotRedirectUrl = null;
      }
      if (event === 'WIFI_CONNECTED' || event === 'WIFI_CONNECT_FAILED') status.pendingWifiSsid = null;
      this.applyFirmwareEvent(rt, event, report, nowIso);
      status.lastEvent = event;
      status.lastEventAt = nowIso;
    }
    this.expirePendingWifi(rt);
    this.expireFirmwareUpdate(rt);
  }

  private applyFirmwareEvent(rt: Runtime, event: string, report: Record<string, unknown>, nowIso: string): void {
    const status = rt.status;
    const update = status.firmwareUpdate;
    const open = update.state === 'queued' || update.state === 'running';

    if (event === 'FIRMWARE_UPDATE_STARTED') {
      status.firmwareUpdate = { ...update, state: 'running', error: null, at: nowIso };
    } else if (event === 'FIRMWARE_UPDATE_FAILED') {
      const error = truncateAscii(sanitizeText(report.firmwareError, 80), 60) || 'The update failed.';
      status.firmwareUpdate = { ...update, state: 'failed', error, at: nowIso };
      rt.queue = rt.queue.filter((q) => q.envelope.command !== 'FIRMWARE_UPDATE');
    } else if (event === 'BOOT' && open) {
      if (update.targetVersion && status.firmwareVersion === update.targetVersion) {
        status.firmwareUpdate = { ...update, state: 'ok', error: null, at: nowIso };
      } else if (update.state === 'running' && status.firmwareVersion) {
        status.firmwareUpdate = {
          ...update,
          state: 'failed',
          error: 'The Nova restarted on the old version.',
          at: nowIso,
        };
      }
    }
  }

  private expireFirmwareUpdate(rt: Runtime): void {
    const update = rt.status.firmwareUpdate;
    if (update.state !== 'queued' && update.state !== 'running') return;
    const since = update.at ? Date.parse(update.at) : NaN;
    if (Number.isFinite(since) && Date.now() - since < FIRMWARE_SILENCE_MS) return;
    rt.status.firmwareUpdate = { ...update, state: 'failed', error: 'No answer from the Nova', at: new Date().toISOString() };
    rt.queue = rt.queue.filter((q) => q.envelope.command !== 'FIRMWARE_UPDATE');
  }

  private expirePendingWifi(rt: Runtime): void {
    if (rt.status.pendingWifiSsid && Date.now() - rt.pendingWifiAt >= PENDING_WIFI_MS) {
      rt.status.pendingWifiSsid = null;
    }
  }

  private evaluateOnline(rt: Runtime, user: UserRecord): void {
    const status = rt.status;
    if (!status.lastSeenAt) {
      status.isOnline = false;
      return;
    }
    // In Bluetooth mode or a setup hotspot the device cannot check in, so keep the last known state.
    if ((status.bluetoothMode || status.hotspotMode) && !rt.hotspotWithWifi) return;

    const lastSeenMs = new Date(status.lastSeenAt).getTime();
    if (!Number.isFinite(lastSeenMs)) return;
    const watchdog = user.state?.esp32Config.watchdogTimeoutSeconds ?? 30;
    status.isOnline = Date.now() - lastSeenMs < Math.max(30, watchdog * 3) * 1000;
  }

  /**
   * Returns the cached value for `key` without waiting for the slow service: an old copy is answered at once
   * while one shared refresh runs in the background. Only when nothing exists for this key (first load) the
   * caller waits, at most FIRST_LOAD_WAIT_MS, and then gets whatever exists (`empty` if nothing).
   */
  private async cached<T>(
    rt: Runtime,
    slot: CacheSlot,
    key: string,
    ttlMs: number,
    empty: T,
    load: () => Promise<T>,
  ): Promise<T> {
    const entry = rt.caches[slot];
    const sameKey = entry !== undefined && entry.key === key;
    if (sameKey && Date.now() - entry.at < entry.ttl) return entry.value as T;

    const refresh = this.refresh(rt, slot, key, ttlMs, empty, load);
    if (sameKey) return entry.value as T;

    await waitAtMost(refresh, FIRST_LOAD_WAIT_MS);
    const now = rt.caches[slot];
    return now && now.key === key ? (now.value as T) : empty;
  }

  private refresh<T>(
    rt: Runtime,
    slot: CacheSlot,
    key: string,
    ttlMs: number,
    empty: T,
    load: () => Promise<T>,
  ): Promise<void> {
    const running = rt.inflight[slot];
    if (running && running.key === key) return running.promise;

    const job: Inflight = { key, promise: Promise.resolve() };
    rt.inflight[slot] = job;
    job.promise = (async () => {
      let entry: CacheEntry;
      try {
        entry = { key, at: Date.now(), ttl: ttlMs, value: await load() };
      } catch (err) {
        console.warn(`Nova ${slot} refresh failed:`, err instanceof Error ? err.message : err);
        const old = rt.caches[slot];
        // A failed refresh keeps the old data and tries again later.
        entry = { key, at: Date.now(), ttl: RETRY_AFTER_ERROR_MS, value: old && old.key === key ? old.value : empty };
      }
      if (rt.inflight[slot] === job) {
        rt.caches[slot] = entry;
        delete rt.inflight[slot];
      }
    })();
    return job.promise;
  }

  private async currentSnapshot(user: UserRecord, rt: Runtime, now: Date): Promise<DeviceSnapshot> {
    const state = user.state ?? emptyHubState();
    const googleLinked = this.workspace.isLinked(user);
    const { start, end, dateKey } = dayBounds(now, state.timezone);

    // The three lookups run side by side so a first load waits 2.5 s in total, not per service.
    const [events, tasks, weather] = await Promise.all([
      googleLinked
        ? this.cached<RawGoogleCalendarEvent[]>(rt, 'events', dateKey, EVENTS_TTL_MS, [], () =>
            this.workspace.listEvents(user, start.toISOString(), end.toISOString()),
          )
        : [],
      googleLinked ? this.tasksFor(user, rt) : [],
      this.weatherFor(rt, state),
    ]);

    const snapshot = buildSnapshot({
      now,
      state,
      googleLinked,
      events,
      tasks,
      weather,
      briefing: user.briefing,
    });

    const hash = crypto.createHash('sha1').update(JSON.stringify(snapshot)).digest('hex');
    if (hash !== rt.snapshotHash) {
      rt.snapshotHash = hash;
      rt.snapshotRev += 1;
    }
    return snapshot;
  }

  private tasksFor(user: UserRecord, rt: Runtime): Promise<RawGoogleTask[]> {
    const wanted = rt.taskListId;
    return this.cached<RawGoogleTask[]>(rt, 'tasks', wanted ?? 'first-list', TASKS_TTL_MS, [], async () => {
      const lists = await this.workspace.listTaskLists(user);
      // A list that no longer exists falls back to the first one.
      const list = lists.find((l) => l.id === wanted) ?? lists[0];
      return list ? this.workspace.listTasks(user, list.id) : [];
    });
  }

  private weatherFor(rt: Runtime, state: HubState): Promise<BriefingWeather | null> {
    const loc = state.locationPref;
    const query: WeatherQuery =
      loc.mode === 'gps' && typeof loc.lat === 'number' && typeof loc.lon === 'number'
        ? { lat: loc.lat, lon: loc.lon }
        : { city: loc.mode === 'city' ? loc.city : '', tz: state.timezone };

    return this.cached<BriefingWeather | null>(rt, 'weather', JSON.stringify(query), WEATHER_TTL_MS, null, () =>
      this.weatherLookup(query),
    );
  }
}

function bearerToken(header: string | undefined): string {
  return header?.startsWith('Bearer ') ? header.slice(7).trim() : '';
}

/** Routes the ESP32 calls. They use the device token instead of a browser session. */
export function deviceRouter(hub: DeviceHub, store: Store): Router {
  const router = express.Router();
  router.use(express.json({ limit: '16kb' }));

  router.post('/sync', async (req, res) => {
    const token = bearerToken(req.get('authorization'));
    const user = token ? store.findByDeviceToken(token) : undefined;
    if (!user) {
      res.status(401).json({ error: 'Invalid device token.' });
      return;
    }
    res.json(await hub.sync(user, req.body));
  });

  return router;
}

/** The Nova downloads its update here (GET, or HEAD for the size). Needs the device token and has its own limit per device. */
export function deviceFirmwareRouter(store: Store, firmware: FirmwareStore, limiter: RateLimiter): Router {
  const router = express.Router();

  router.get('/nova.bin', (req, res) => {
    const token = bearerToken(req.get('authorization'));
    const user = token ? store.findByDeviceToken(token) : undefined;
    if (!user) {
      res.status(401).json({ error: 'Invalid device token.' });
      return;
    }
    const hit = limiter.hit(user.id);
    if (!hit.allowed) {
      res.setHeader('Retry-After', String(hit.retryAfterSeconds));
      res.status(429).json({ error: 'Too many firmware downloads. Wait a minute.', code: 'rate_limited' });
      return;
    }
    const image = firmware.read();
    if (!image) {
      res.status(404).json({ error: 'No firmware image is stored on the server.' });
      return;
    }
    res.status(200);
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('Content-Length', String(image.data.length));
    res.setHeader('X-Nova-Sha256', image.meta.sha256);
    res.setHeader('X-Nova-Version', image.meta.version);
    if (req.method === 'HEAD') res.end();
    else res.end(image.data);
  });

  return router;
}
